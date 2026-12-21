// Calendario UPV — servidor local sin dependencias (Node >= 18)
// Ejecuta:  node server.js   y abre http://localhost:3210
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ASIGNATURAS, resumen } = require('./public/criterios.js');

const PORT = process.env.PORT || 3210;
const MCP_PORT = process.env.MCP_PORT || 3211; // conector MCP para Muse (mcp.js); solo escucha en 127.0.0.1
const ROOT = __dirname;
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data'); // DATA_DIR: otra carpeta para pruebas
const EVENTS_FILE = path.join(DATA, 'events.json');
const CONFIG_FILE = path.join(DATA, 'config.json');
const SYNC_EVERY_MS = 6 * 60 * 60 * 1000; // PoliformaT y calendarios UPV cada 6 h

// ---------- almacenamiento ----------
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}
const loadEvents = () => readJson(EVENTS_FILE, []);
const saveEvents = (ev) => writeJson(EVENTS_FILE, ev);
const TRASH_FILE = path.join(DATA, 'mcp-deleted.json'); // eventos borrados por Muse (DELETE …?trash=1), para poder recuperarlos
const loadConfig = () => readJson(CONFIG_FILE, {});
const NOTAS_FILE = path.join(DATA, 'notas.json'); // { aic: { p1: { v: 5.5, supuesta: false } } }
const AVISOS_FILE = path.join(DATA, 'avisos.json'); // [{ id, clave, texto, creado, enviado, ofrecido? }]: los manda Muse; enviado = null hasta que lo confirma; ofrecido = cuándo se le ha dado
// Un archivo dañado da error en vez de contar como vacío: si no, se perderían los avisos y se repetirían los ya enviados.
const loadAvisos = () => (fs.existsSync(AVISOS_FILE) ? JSON.parse(fs.readFileSync(AVISOS_FILE, 'utf8')) : []);
const OFERTAS_MAX = 2, OFERTAS_CADA_MS = 5 * 60 * 1000; // Muse no siempre confirma: cada aviso se le da 2 veces como mucho
function saveAvisos(avisos) { // de una vez: un corte a medias no deja el archivo a medio escribir
  writeJson(AVISOS_FILE + '.tmp', avisos);
  fs.renameSync(AVISOS_FILE + '.tmp', AVISOS_FILE);
}

// Ajustes del plan de estudio (panel del día). Se guardan en config.json bajo `studyPlan`.
const PLAN_DEFAULTS = {
  start: '09:00', end: '21:00', lunch: true, lunchStart: '14:00', lunchEnd: '15:00', block: 60, days: 14,
  types: { examen: { on: true, w: 1 }, entrega: { on: true, w: 1 }, tarea: { on: false, w: 1 }, convocatoria: { on: false, w: 1 } },
  exclude: [],
};
const planConfig = (c) => ({ ...PLAN_DEFAULTS, ...c.studyPlan, types: { ...PLAN_DEFAULTS.types, ...c.studyPlan?.types } });
// Devuelve los ajustes limpios o un mensaje de error (entrada del navegador: no se guarda nada sin validar).
function cleanPlan(b) {
  const hhmm = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  if (!b || typeof b !== 'object') return 'Ajustes no válidos.';
  if (![b.start, b.end, b.lunchStart, b.lunchEnd].every(hhmm)) return 'Horas no válidas (HH:MM).';
  if (b.start >= b.end) return 'La hora de inicio debe ser anterior a la de fin.';
  if (b.lunch && b.lunchStart >= b.lunchEnd) return 'La pausa para comer debe empezar antes de acabar.';
  if (!int(b.block, 15, 240)) return 'El bloque debe durar entre 15 y 240 minutos.';
  if (!int(b.days, 1, 60)) return 'Los días hacia delante deben estar entre 1 y 60.';
  const types = {};
  for (const t of Object.keys(PLAN_DEFAULTS.types)) {
    const x = b.types?.[t] || {};
    if (typeof x.w !== 'number' || !(x.w >= 0.1 && x.w <= 10)) return `Peso de ${t} no válido (0,1–10).`;
    types[t] = { on: !!x.on, w: x.w };
  }
  if (!Array.isArray(b.exclude)) return 'Lista de asignaturas no válida.';
  const exclude = [...new Set(b.exclude.map((x) => String(x).trim().slice(0, 60)).filter(Boolean))].slice(0, 200);
  return { start: b.start, end: b.end, lunch: !!b.lunch, lunchStart: b.lunchStart, lunchEnd: b.lunchEnd, block: b.block, days: b.days, types, exclude };
}
const saveConfig = (c) => writeJson(CONFIG_FILE, c);

// ---------- iCal ----------
function unfold(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
}
function unescapeIcs(v) {
  return v.replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\');
}
function parseIcsDate(value, params) {
  // 20250115  |  20250115T093000  |  20250115T093000Z
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (!h || /VALUE=DATE(?!-)/.test(params)) return { value: `${y}-${mo}-${d}`, allDay: true };
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}`;
  // Hora "flotante" o con TZID: PoliformaT usa Europe/Madrid, la dejamos como hora local
  return { value: z ? new Date(iso + 'Z').toISOString() : iso, allDay: false };
}
function parseIcs(text) {
  const out = [];
  let cur = null;
  for (const line of unfold(text).split('\n')) {
    if (line === 'BEGIN:VEVENT') { cur = {}; continue; }
    if (line === 'END:VEVENT') { if (cur) out.push(cur); cur = null; continue; }
    if (!cur) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const [name, ...paramParts] = line.slice(0, idx).split(';');
    const params = paramParts.join(';');
    const value = line.slice(idx + 1);
    switch (name.toUpperCase()) {
      case 'UID': cur.uid = value; break;
      case 'SUMMARY': cur.title = unescapeIcs(value); break;
      case 'DESCRIPTION': cur.notes = unescapeIcs(value); break;
      case 'LOCATION': cur.location = unescapeIcs(value); break;
      case 'URL': cur.url = value; break;
      case 'CATEGORIES': cur.categories = unescapeIcs(value); break;
      case 'DTSTART': { const d = parseIcsDate(value, params); if (d) { cur.start = d.value; cur.allDay = d.allDay; } break; }
      case 'DTEND': { const d = parseIcsDate(value, params); if (d) cur.end = d.value; break; }
    }
  }
  return out;
}
function guessType(text) {
  const t = (text || '').toLowerCase();
  if (/autoevaluaci|self-assess|cuestionario de pr[aá]ctica/.test(t)) return 'tarea';
  if (/examen|exam|parcial|prueba final|recuperaci/.test(t)) return 'examen';
  if (/entrega|due|deadline|plazo|assignment|tarea|práctica|practica|memoria/.test(t)) return 'entrega';
  if (/convocatoria/.test(t)) return 'convocatoria';
  if (/clase|teor|laboratorio|seminario/.test(t)) return 'clase';
  return 'tarea';
}
function toIcsDate(value, allDay) {
  if (allDay) return ';VALUE=DATE:' + value.slice(0, 10).replace(/-/g, '');
  return ':' + value.replace(/[-:]/g, '').replace(/\.\d+/, '').slice(0, 15) + (value.endsWith('Z') ? 'Z' : '');
}
function escIcs(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;'); }
// Recordatorio semanal (`repeat.days`, 0 = domingo … 6 = sábado; hora y "desde" en `start`) →
// una aparición por cada día que toca entre from y to (YYYY-MM-DD, inclusive). Hecho = la fecha está en `doneDates`.
function expandWeekly(e, from, to) {
  const out = [], first = String(e.start || '').slice(0, 10), time = String(e.start || '').slice(10);
  for (const d = new Date((from > first ? from : first) + 'T12:00:00Z'); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.toISOString().slice(0, 10);
    if (e.repeat.days.includes(d.getUTCDay())) out.push({ ...e, id: `${e.id}@${day}`, repeatOf: e.id, start: day + time, allDay: !time, done: (e.doneDates || []).includes(day) });
  }
  return out;
}
const isWeekly = (e) => Array.isArray(e.repeat?.days) && e.repeat.days.length > 0;
const plusDays = (date, n) => { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
function buildIcs(events) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Calendario UPV personal//ES', 'X-WR-CALNAME:Calendario UPV'];
  for (let e of events) {
    if (!e.start && !isWeekly(e)) continue; // recordatorios ARK sin fecha
    if (isWeekly(e)) { // DTSTART = primera aparición, y la regla semanal
      const today = toMadrid(new Date().toISOString()).slice(0, 10), from = String(e.start || '').slice(0, 10) || today;
      e = { ...expandWeekly(e, from, plusDays(from, 6))[0], id: e.id, repeat: e.repeat };
    }
    lines.push('BEGIN:VEVENT', `UID:${e.id}@calendario-upv`, `SUMMARY:${escIcs(`[${e.type}] ${e.title}`)}`,
      'DTSTART' + toIcsDate(e.start, e.allDay));
    if (e.end) lines.push('DTEND' + toIcsDate(e.end, e.allDay));
    if (e.repeat) lines.push(`RRULE:FREQ=WEEKLY;BYDAY=${e.repeat.days.map(d => BYDAY[d]).join(',')}`);
    if (e.location) lines.push(`LOCATION:${escIcs(e.location)}`);
    const desc = [e.subject && `Asignatura: ${e.subject}`, e.notes, e.url && `Convocatoria: ${e.url}`].filter(Boolean).join('\n');
    if (desc) lines.push(`DESCRIPTION:${escIcs(desc)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

// ---------- filtro por grupo ----------
const myGroup = (cfg = loadConfig()) => cfg.myGroup || ''; // vacío = se ve todo
// "2C1" → { year: '2', letter: 'C', num: '1' }
function parseGroup(g) {
  const m = String(g || '').trim().toUpperCase().match(/^(\d)?([A-Z])(\d)?$/);
  return m ? { year: m[1] || '', letter: m[2], num: m[3] || '' } : null;
}
// ¿Algún grupo citado en el título contradice el mío? Solo compara las partes presentes en ambos.
function isOtherGroup(title, group) {
  const mine = parseGroup(group);
  if (!mine) return false;
  const t = String(title || '');
  const found = [];
  for (const m of t.matchAll(/\b[Gg]rupo\s+(\d)?([A-Z])(\d)?\b/g)) found.push({ year: m[1] || '', letter: m[2], num: m[3] || '' }); // Grupo 3F1, Grupo B1
  for (const m of t.matchAll(/\b(\d)([A-Z])-L\d+\b/g)) found.push({ year: m[1], letter: m[2], num: '' }); // 3G-L2
  for (const m of t.matchAll(/\bL\d+-(\d)([A-Z])\b/g)) found.push({ year: m[1], letter: m[2], num: '' }); // L1-3G
  for (const m of t.matchAll(/(?<![-\w])(\d)([A-Z])(\d)(?![-\w])/g)) found.push({ year: m[1], letter: m[2], num: m[3] }); // 2C1 suelto
  return found.some(g => g.letter.toUpperCase() !== mine.letter
    || (g.year && mine.year && g.year !== mine.year)
    || (g.num && mine.num && g.num !== mine.num));
}
// Tests de autoevaluación sin fecha real: PoliformaT les pone fin a finales de julio / 1 de agosto.
function isPlaceholderSelfTest(e) {
  if (!/autoevaluaci/i.test(e.title || '')) return false;
  const d = String(e.end || e.start || '').slice(5, 10);
  return (d >= '07-25' && d <= '07-31') || d === '08-01';
}
function isHidden(e, group = myGroup()) {
  if (e.source !== 'poliformat') return false; // lo añadido a mano / por Claude / correo nunca se filtra
  return isOtherGroup(e.title, group) || isPlaceholderSelfTest(e);
}
const visibleEvents = (events = loadEvents()) => { const g = myGroup(); return events.filter(e => !isHidden(e, g)); };

// ---------- sincronización PoliformaT ----------
async function syncPoliformat() {
  const cfg = loadConfig();
  if (!cfg.poliformatIcsUrl) throw new Error('Falta la URL iCal de PoliformaT (Conexiones → PoliformaT).');
  const res = await fetch(cfg.poliformatIcsUrl, { headers: { 'User-Agent': 'calendario-personal' } });
  if (!res.ok) throw new Error(`PoliformaT respondió ${res.status}`);
  const text = await res.text();
  if (!text.includes('BEGIN:VCALENDAR')) throw new Error('La URL no devuelve un calendario iCal válido.');
  const remote = parseIcs(text);
  const group = myGroup(cfg);
  const deleted = new Set(loadConfig().deletedSyncUids || []); // relee: pudo borrarse o recuperarse algo durante el fetch
  // purga los de otros grupos que ya estuvieran guardados
  const stored = loadEvents();
  const events = stored.filter(e => !isHidden(e, group));
  const removed = stored.length - events.length;
  const byUid = new Map(events.filter(e => e.source === 'poliformat').map(e => [e.uid, e]));
  let added = 0, updated = 0, skipped = 0;
  for (const r of remote) {
    if (!r.start) continue;
    if (isHidden({ ...r, source: 'poliformat' }, group) || deleted.has(`poliformat:${r.uid}`)) { skipped++; continue; }
    const subject = (r.title.match(/^\[?([^\]\-:]+)\]?\s*[-:]/) || [])[1]?.trim();
    const patch = {
      title: r.title, start: r.start, end: r.end, allDay: r.allDay, location: r.location || '',
      notes: r.notes || '', type: guessType(`${r.title} ${r.categories || ''} ${r.notes || ''}`),
    };
    const existing = byUid.get(r.uid);
    if (existing) { Object.assign(existing, patch, { url: existing.url || r.url || '' }); updated++; }
    else {
      events.push({ id: crypto.randomUUID(), uid: r.uid, source: 'poliformat', subject: subject || '', url: r.url || '', done: false, ...patch });
      added++;
    }
  }
  saveEvents(events);
  const c2 = loadConfig(); c2.poliformatLastSync = new Date().toISOString(); saveConfig(c2); // relee: un DELETE durante el fetch añade a deletedSyncUids
  return { added, updated, skipped, removed, total: remote.length };
}

// ---------- fuentes iCal oficiales de la UPV (exámenes y horario) ----------
// Enlaces privados: solo viven en data/config.json (claves upvExamenesIcsUrl / upvClasesIcsUrl).
const UPV_FEEDS = {
  'upv-examenes': { cfgKey: 'upvExamenesIcsUrl', syncKey: 'upvExamenesLastSync', type: 'examen', label: 'Exámenes oficiales UPV' },
  'upv-clases': { cfgKey: 'upvClasesIcsUrl', syncKey: 'upvClasesLastSync', type: 'clase', label: 'Horario de clases UPV' },
};
const madridFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
// "2027-01-11T14:00:00.000Z" → "2027-01-11T15:00:00" (hora local de Valencia, sin Z)
function toMadrid(v) {
  if (!v || !/Z$/.test(v)) return v;
  const p = Object.fromEntries(madridFmt.formatToParts(new Date(v)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}
const htmlToText = (s) => String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').split('\n').map(l => l.trim()).filter(Boolean).join('\n');

async function syncUpvFeed(source) {
  const feed = UPV_FEEDS[source];
  const cfg = loadConfig();
  const icsUrl = cfg[feed.cfgKey];
  if (!icsUrl) throw new Error(`Falta la URL iCal de ${feed.label} (Conexiones).`);
  const res = await fetch(icsUrl, { headers: { 'User-Agent': 'calendario-personal' } });
  if (!res.ok) throw new Error(`${feed.label}: upv.es respondió ${res.status}`);
  const text = await res.text();
  if (!text.includes('BEGIN:VCALENDAR')) throw new Error(`${feed.label}: la URL no devuelve un calendario iCal válido.`);
  const remote = parseIcs(text).filter(r => r.start && r.uid);
  const events = loadEvents();
  const byUid = new Map(events.filter(e => e.source === source).map(e => [e.uid, e]));
  const seen = new Set();
  const deleted = new Set(loadConfig().deletedSyncUids || []); // relee: pudo borrarse o recuperarse algo durante el fetch
  let added = 0, updated = 0;
  for (const r of remote) {
    if (seen.has(r.uid) || deleted.has(`${source}:${r.uid}`)) continue;
    seen.add(r.uid);
    const notes = htmlToText(r.notes);
    const subject = source === 'upv-clases' ? r.title.trim() : (notes.split('\n')[0] || r.title.replace(/^Examen\s+/i, '')).trim();
    const patch = { title: r.title, start: toMadrid(r.start), end: toMadrid(r.end) || '', allDay: r.allDay,
      location: r.location || '', notes, subject, type: feed.type };
    const existing = byUid.get(r.uid);
    if (existing) { Object.assign(existing, patch); updated++; }
    else { events.push({ id: crypto.randomUUID(), uid: r.uid, source, url: '', done: false, ...patch }); added++; }
  }
  // lo que la UPV ya no publica (p. ej. examen cambiado de UID o clase anulada) se elimina
  const kept = events.filter(e => e.source !== source || seen.has(e.uid));
  const removed = events.length - kept.length;
  saveEvents(kept);
  const c2 = loadConfig(); c2[feed.syncKey] = new Date().toISOString(); saveConfig(c2);
  return { source, added, updated, removed, total: remote.length };
}
async function syncAll() {
  const cfg = loadConfig();
  const jobs = [];
  if (cfg.poliformatIcsUrl) jobs.push(['poliformat', syncPoliformat]);
  for (const s of Object.keys(UPV_FEEDS)) if (cfg[UPV_FEEDS[s].cfgKey]) jobs.push([s, () => syncUpvFeed(s)]);
  for (const [name, fn] of jobs) { // en serie: cada sincronización reescribe events.json
    try { console.log(`${name} sincronizado`, await fn()); } catch (e) { console.log(`${name}:`, e.message); }
  }
}
const maskUrl = (u) => (u ? u.replace(/(\/ical\/|\/opaq\/)(.{4}).*(.{4})$/, '$1$2…$3') : '');

// ---------- avisos al móvil (ntfy) ----------
// El topic es secreto (quien lo sepa lee los avisos): no sale entero en /api/status ni en el log.
const NTFY_SENT_FILE = path.join(DATA, 'ntfy-sent.json');
const LOG_FILE = path.join(DATA, 'server.log');
const NTFY_LATE_MS = 15 * 60 * 1000; // más tarde que esto, el aviso ya no se manda (PC apagado)
const NTFY_DEFAULT_SERVER = 'https://ntfy.sh';
const maskTopic = (t) => (t ? `${t.slice(0, 2)}…${t.slice(-2)}` : '');
const logLine = (msg) => { try { fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${msg}\n`); } catch {} };
// Fechas en hora local sin Z: el PC está en Europe/Madrid, así que new Date('2026-12-13T18:00:00') ya es la hora de Valencia.
const localIso = (d) => toMadrid(d.toISOString()).slice(0, 19);
const hhmm = (s) => String(s).slice(11, 16);
const brief = (...parts) => parts.filter(Boolean).join('\n').slice(0, 300);
// Avisos que tocan en el minuto `now`: vencidos hace como mucho 15 min. Cada uno con `key` = id de aparición + tipo de aviso.
function dueAlerts(events, now = new Date()) {
  const today = localIso(now).slice(0, 10), out = [];
  const add = (key, at, msg) => { const t = new Date(at).getTime(); if (t <= now.getTime() && now.getTime() - t <= NTFY_LATE_MS) out.push({ key, at, ...msg }); };
  for (const e of events) {
    if (e.type === 'ark') {
      const list = isWeekly(e) ? expandWeekly(e, plusDays(today, -1), today) : e.start ? [e] : [];
      for (const a of list) {
        if (a.done) continue;
        const timed = String(a.start).includes('T');
        add(`${a.id}|ark`, timed ? toMadrid(a.start) : `${a.start.slice(0, 10)}T09:00:00`,
          { title: timed ? `${a.title} · ${hhmm(toMadrid(a.start))}` : a.title, message: brief(a.location, a.notes) || 'Recordatorio ARK', tags: 'bell' });
      }
    } else if ((e.type === 'examen' || e.type === 'entrega') && e.start && !e.done) {
      const start = toMadrid(e.start), timed = start.includes('T') && !e.allDay;
      const what = `${e.type} ${e.title}`, where = [timed && hhmm(start), e.location].filter(Boolean).join(', ');
      const tags = e.type === 'examen' ? 'pencil2' : 'inbox_tray';
      add(`${e.id}|dia-antes`, `${plusDays(start.slice(0, 10), -1)}T20:00:00`, { title: `Mañana: ${what}${where ? ' · ' + where : ''}`, message: brief(e.location, e.notes) || what, tags });
      if (timed) add(`${e.id}|1h`, localIso(new Date(new Date(start).getTime() - 3600e3)), { title: `En 1 h: ${what}${e.location ? ' · ' + e.location : ''}`, message: brief(e.location, e.notes) || what, tags, priority: 4 });
    }
  }
  return out;
}
async function ntfySend(cfg, msg) {
  const res = await fetch(cfg.server || NTFY_DEFAULT_SERVER, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: cfg.topic, title: msg.title, message: msg.message, tags: msg.tags ? [msg.tags] : [], priority: msg.priority || 3 }) });
  if (!res.ok) throw new Error(`ntfy respondió ${res.status}`);
}
let ntfyBusy = false;
async function checkNtfy(now = new Date()) {
  const cfg = loadConfig().ntfy;
  if (!cfg?.topic || ntfyBusy) return;
  ntfyBusy = true;
  try {
    const sent = readJson(NTFY_SENT_FILE, {});
    for (const a of dueAlerts(visibleEvents(), now)) {
      if (sent[a.key] === a.at) continue; // si se cambió la fecha, avisa otra vez
      try { await ntfySend(cfg, a); sent[a.key] = a.at; writeJson(NTFY_SENT_FILE, sent); } // si falla, se reintenta el minuto siguiente
      catch (err) { logLine(`ntfy: no se pudo enviar «${a.title}»: ${err.message}`); }
    }
    const old = localIso(new Date(now.getTime() - 3 * 864e5)); // olvida lo enviado hace más de 3 días
    const kept = Object.fromEntries(Object.entries(sent).filter(([, at]) => at >= old));
    if (Object.keys(kept).length !== Object.keys(sent).length) writeJson(NTFY_SENT_FILE, kept);
  } finally { ntfyBusy = false; }
}

// ---------- ARK: hechos solos al pasar su hora ----------
// Con hora: pasada la ventana del aviso ntfy; de día completo: al acabar el día. Cada fecha se marca una sola vez
// (`autoDone` = la fecha ya marcada, `autoDates` en los semanales), así que lo que se desmarca a mano se queda desmarcado.
// Si una fecha ya marcada pasa a ser futura, vuelve a estar pendiente. Modifica `events`; devuelve si cambió algo.
function autoDoneArks(events, now = new Date()) {
  const today = localIso(now).slice(0, 10), limit = localIso(new Date(now.getTime() - NTFY_LATE_MS));
  const past = (a) => { const at = toMadrid(a.start); return at.includes('T') && !a.allDay ? at < limit : at.slice(0, 10) < today; };
  let changed = false;
  for (const e of events) {
    if (e.type !== 'ark') continue;
    if (isWeekly(e)) {
      if (!e.start) { e.start = today; changed = true; } // semanal sin fecha (Muse): desde hoy, como en la web
      const auto = new Set(e.autoDates), done = new Set(e.doneDates);
      for (const a of expandWeekly(e, '', today)) {
        const day = a.start.slice(0, 10), isPast = past(a);
        if (isPast === auto.has(day)) continue;
        for (const s of [auto, done]) isPast ? s.add(day) : s.delete(day);
        e.autoDates = [...auto].sort(); e.doneDates = [...done].sort(); changed = true;
      }
    } else if (e.start) {
      const at = toMadrid(e.start).slice(0, 16), isPast = past(e); // sin segundos: la web los añade al guardar
      if (isPast ? e.autoDone === at : !e.autoDone) continue;
      e.done = isPast; e.autoDone = isPast ? at : ''; changed = true;
    }
  }
  return changed;
}
function checkArks(now = new Date()) { // lee y guarda sin esperas en medio: no pisa otros cambios
  try { const events = loadEvents(); if (autoDoneArks(events, now)) saveEvents(events); }
  catch (err) { logLine(`ark: no se pudieron marcar los pasados: ${err.message}`); }
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
  });
}
const EDITABLE = ['title', 'start', 'end', 'allDay', 'type', 'subject', 'location', 'notes', 'url', 'emailLink', 'done', 'repeat', 'doneDates', 'comments', 'commentsAt'];
// Valida la repetición semanal, las fechas hechas y los comentarios (entrada del navegador). Devuelve un mensaje de error o null.
function badRepeat(b) {
  if ('repeat' in b && b.repeat !== null) {
    const d = b.repeat?.days;
    if (!Array.isArray(d) || !d.length || !d.every(x => Number.isInteger(x) && x >= 0 && x <= 6)) return 'Días de repetición no válidos (0 = domingo … 6 = sábado).';
    b.repeat = { days: [...new Set(d)].sort() };
  }
  // comentarios: los syncs iCal solo reescriben sus propios campos, así que sobreviven a una resincronización
  if ('comments' in b) {
    if (typeof b.comments !== 'string' || b.comments.length > 10000) return 'Comentario no válido (texto, máx. 10000 caracteres).';
    b.commentsAt = new Date().toISOString();
  } else if ('commentsAt' in b && isNaN(Date.parse(b.commentsAt))) return 'commentsAt no válido (ISO).';
  if ('doneDates' in b && !(Array.isArray(b.doneDates) && b.doneDates.every(x => /^\d{4}-\d{2}-\d{2}$/.test(x)))) return 'Fechas hechas no válidas (YYYY-MM-DD).';
  return null;
}
// Valida { prueba: { v, supuesta } } de una asignatura (v vacío = borrar). Devuelve un mensaje de error o null.
function badNotas(asig, b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'Notas no válidas.';
  for (const [id, n] of Object.entries(b)) {
    const prueba = ASIGNATURAS[asig].pruebas.find(x => x.id === id);
    if (!prueba) return `Prueba desconocida: ${id.slice(0, 40)}.`;
    if (!n || typeof n !== 'object' || !('v' in n)) return `${prueba.nombre}: falta la nota.`;
    if (n.v !== null && n.v !== '' && !(typeof n.v === 'number' && n.v >= 0 && n.v <= prueba.escala)) return `${prueba.nombre}: la nota va de 0 a ${String(prueba.escala).replace('.', ',')}.`;
    if ('supuesta' in n && typeof n.supuesta !== 'boolean') return `${prueba.nombre}: «supuesta» debe ser true o false.`;
  }
  return null;
}
// Valida un aviso nuevo. Devuelve un mensaje de error o null.
function badAviso(b) {
  for (const [k, max] of [['clave', 200], ['texto', 2000]]) if (typeof b?.[k] !== 'string' || !b[k].trim() || b[k].length > max) return `${k} es obligatorio (texto, máx. ${max} caracteres).`;
  if (b.asignatura !== undefined && !(typeof b.asignatura === 'string' && Object.hasOwn(ASIGNATURAS, b.asignatura))) return `asignatura debe ser una de: ${Object.keys(ASIGNATURAS).join(', ')}.`;
  return null;
}
// La app no tiene contraseña: solo contesta a las direcciones conocidas, y no deja escribir a otra web abierta en el mismo navegador.
// `allowedHosts` (config.json, solo a mano): direcciones de más, tal como salen en el navegador, p. ej. la de Tailscale Serve.
// Devuelve un mensaje de error o null.
function badOrigin(req) {
  const host = String(req.headers.host || '').toLowerCase(), port = req.socket.localPort;
  const local = ['localhost', '127.0.0.1'].some(h => host === `${h}:${port}` || (port === 80 && host === h));
  const extra = loadConfig().allowedHosts;
  if (!local && !(Array.isArray(extra) && extra.some(h => String(h).toLowerCase() === host && host))) {
    return `Dirección no permitida: ${host.slice(0, 200) || '(vacía)'}. Si es tuya, añádela tal cual a la lista "allowedHosts" de data/config.json, en el PC de la app.`;
  }
  const origin = req.headers.origin; // sin Origin: no es otra web (curl, mcp.js, scripts)
  if (['GET', 'HEAD'].includes(req.method) || origin === undefined || origin === `${local ? 'http' : 'https'}://${host}`) return null;
  return `Origen no permitido: ${origin.slice(0, 200)}. Solo se puede escribir desde la propia app; sus direcciones están en "allowedHosts" de data/config.json.`;
}
const pick = (o) => Object.fromEntries(EDITABLE.filter(k => k in o).map(k => [k, o[k]]));

const server = http.createServer(async (req, res) => {
  try {
    const prohibido = badOrigin(req);
    if (prohibido) return send(res, 403, { error: prohibido });
    const url = new URL(req.url, `http://${req.headers.host}`);
    const p = url.pathname;
    if (p === '/api/events' && req.method === 'GET') {
      // ?from=YYYY-MM-DD&to=YYYY-MM-DD (inclusive, por fecha local de inicio); ?source=upv-clases,upv-examenes
      const from = url.searchParams.get('from'), to = url.searchParams.get('to');
      const sources = url.searchParams.get('source')?.split(',').filter(Boolean);
      const day = (e) => (String(e.start).endsWith('Z') ? toMadrid(e.start) : String(e.start || '')).slice(0, 10);
      // con rango, los recordatorios semanales salen expandidos (una entrada por día que toca); sin rango, tal cual
      // shortcut: con solo ?from= se expanden 366 días; con solo ?to=, desde su "desde" (o hoy si no tiene)
      const today = toMadrid(new Date().toISOString()).slice(0, 10);
      const all = from || to ? visibleEvents().flatMap(e => isWeekly(e) ? expandWeekly(e, from || String(e.start || '').slice(0, 10) || today, to || plusDays(from, 366)) : [e]) : visibleEvents();
      const list = all.filter(e => (!from || day(e) >= from) && (!to || day(e) <= to)
        && (!sources || sources.includes(e.source)));
      if (from || to) list.sort((a, b) => toMadrid(String(a.start)).localeCompare(toMadrid(String(b.start))));
      return send(res, 200, list);
    }
    if (p === '/api/events' && req.method === 'POST') {
      const body = await readBody(req);
      // los recordatorios ARK pueden no tener fecha
      if (!body.title || (!body.start && body.type !== 'ark')) return send(res, 400, { error: 'title y start son obligatorios' });
      if (badRepeat(body)) return send(res, 400, { error: badRepeat(body) });
      const ev = { id: crypto.randomUUID(), source: 'manual', type: 'tarea', allDay: !String(body.start || '').includes('T'), done: false, ...pick(body) };
      const events = loadEvents(); events.push(ev); saveEvents(events);
      return send(res, 201, ev);
    }
    const m = p.match(/^\/api\/events\/([\w-]+)$/);
    if (m && (req.method === 'PUT' || req.method === 'DELETE')) {
      const body = await readBody(req); // antes de leer los eventos: dos cambios a la vez no se pisan
      const events = loadEvents();
      const i = events.findIndex(e => e.id === m[1]);
      if (i < 0) return send(res, 404, { error: 'no existe' });
      if (req.method === 'DELETE') {
        const [e] = events.splice(i, 1);
        if (url.searchParams.has('trash')) writeJson(TRASH_FILE, [...readJson(TRASH_FILE, []), e]); // antes de borrar: si falla, no se borra
        saveEvents(events);
        // lo borrado de una sincronización no vuelve: las syncs se saltan "source:uid"
        if (e.uid && (e.source === 'poliformat' || e.source in UPV_FEEDS)) {
          const c = loadConfig(); c.deletedSyncUids = [...(c.deletedSyncUids || []), `${e.source}:${e.uid}`]; saveConfig(c);
        }
        return send(res, 200, { ok: true });
      }
      if (badRepeat(body)) return send(res, 400, { error: badRepeat(body) });
      Object.assign(events[i], pick(body));
      autoDoneArks([events[i]]); // al cambiar la fecha, sin esperar al temporizador
      if ('done' in body) events[i].done = body.done; // lo que se marca a mano manda
      saveEvents(events);
      return send(res, 200, events[i]);
    }
    const mr = p.match(/^\/api\/events\/([\w-]+)\/restore$/);
    if (mr && req.method === 'POST') {
      const trash = readJson(TRASH_FILE, []), e = trash.findLast(x => x.id === mr[1]);
      if (!e) return send(res, 404, { error: 'No hay ningún evento borrado con ese id.' });
      const events = loadEvents();
      if (events.some(x => x.id === e.id || (e.uid && x.uid === e.uid && x.source === e.source))) return send(res, 409, { error: 'Ese evento ya está en el calendario.' });
      events.push(e); saveEvents(events);
      const c = loadConfig(), key = `${e.source}:${e.uid}`;
      if (c.deletedSyncUids?.includes(key)) { c.deletedSyncUids = c.deletedSyncUids.filter(k => k !== key); saveConfig(c); } // vuelve a sincronizar
      writeJson(TRASH_FILE, trash.filter(x => x.id !== e.id));
      return send(res, 200, e);
    }
    if (p === '/api/status') {
      const c = loadConfig();
      return send(res, 200, {
        poliformat: { configured: !!c.poliformatIcsUrl, lastSync: c.poliformatLastSync || null },
        upvExamenes: { configured: !!c.upvExamenesIcsUrl, lastSync: c.upvExamenesLastSync || null, masked: maskUrl(c.upvExamenesIcsUrl) },
        upvClases: { configured: !!c.upvClasesIcsUrl, lastSync: c.upvClasesLastSync || null, masked: maskUrl(c.upvClasesIcsUrl) },
        outlook: { connected: !!c.outlookConnected, lastScan: c.outlookLastScan || null, account: c.outlookAccount || null },
        dismissed: c.dismissed || [],
        myGroup: myGroup(c),
        studyPlan: planConfig(c),
        ntfy: { configured: !!c.ntfy?.topic, masked: maskTopic(c.ntfy?.topic), server: c.ntfy?.server || NTFY_DEFAULT_SERVER },
      });
    }
    if (p === '/api/config' && req.method === 'POST') {
      const body = await readBody(req);
      const c = loadConfig();
      if ('poliformatIcsUrl' in body) {
        const u = String(body.poliformatIcsUrl).trim().replace(/^webcal:/i, 'https:');
        if (u && !/^https:\/\/[^/]*upv\.es\//i.test(u)) return send(res, 400, { error: 'La URL debe ser de upv.es (https o webcal).' });
        c.poliformatIcsUrl = u;
      }
      for (const { cfgKey } of Object.values(UPV_FEEDS)) {
        if (!(cfgKey in body)) continue;
        const u = String(body[cfgKey] || '').trim().replace(/^webcal:/i, 'https:');
        if (u && !/^https:\/\/[^/]*upv\.es\//i.test(u)) return send(res, 400, { error: 'La URL debe ser de upv.es (https o webcal).' });
        c[cfgKey] = u;
      }
      if ('myGroup' in body) {
        const g = String(body.myGroup || '').trim().toUpperCase();
        if (g && !parseGroup(g)) return send(res, 400, { error: 'Grupo no válido (ejemplo: 2C1).' });
        c.myGroup = g;
      }
      if ('studyPlan' in body) {
        const plan = cleanPlan(body.studyPlan);
        if (typeof plan === 'string') return send(res, 400, { error: plan });
        c.studyPlan = plan;
      }
      if ('ntfy' in body) {
        const topic = String(body.ntfy?.topic || '').trim(), server = String(body.ntfy?.server || NTFY_DEFAULT_SERVER).trim().replace(/\/+$/, '');
        if (topic && !/^[\w-]{1,64}$/.test(topic)) return send(res, 400, { error: 'Topic no válido: letras, números, - y _ (máx. 64).' });
        if (!/^https?:\/\/[^/\s]+$/i.test(server)) return send(res, 400, { error: 'Servidor ntfy no válido (ejemplo: https://ntfy.sh).' });
        c.ntfy = { topic, server };
      }
      if (body.dismiss) c.dismissed = [...new Set([...(c.dismissed || []), body.dismiss])];
      saveConfig(c);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/sync/poliformat' && req.method === 'POST') return send(res, 200, await syncPoliformat());
    const ms = p.match(/^\/api\/sync\/(upv-examenes|upv-clases)$/);
    if (ms && req.method === 'POST') return send(res, 200, await syncUpvFeed(ms[1]));
    if (p === '/api/ntfy/test' && req.method === 'POST') {
      const cfg = loadConfig().ntfy;
      if (!cfg?.topic) return send(res, 400, { error: 'Primero guarda un topic.' });
      try { await ntfySend(cfg, { title: 'Calendario UPV · prueba', message: 'Los avisos llegan bien a este móvil.', tags: 'white_check_mark' }); }
      catch (err) { logLine(`ntfy: prueba fallida: ${err.message}`); return send(res, 502, { error: `No se pudo enviar: ${err.message}` }); }
      return send(res, 200, { ok: true });
    }
    if (p === '/api/notas' && req.method === 'GET') return send(res, 200, readJson(NOTAS_FILE, {}));
    const mn = p.match(/^\/api\/notas\/([\w-]+)$/);
    if (mn && req.method === 'PUT') {
      const body = await readBody(req); // antes de leer las notas: dos cambios a la vez no se pisan
      const asig = mn[1];
      if (!Object.hasOwn(ASIGNATURAS, asig)) return send(res, 404, { error: 'Asignatura desconocida.' });
      if (badNotas(asig, body)) return send(res, 400, { error: badNotas(asig, body) });
      const notas = readJson(NOTAS_FILE, {});
      const suyas = notas[asig] = { ...notas[asig] }; // solo cambian las pruebas que llegan
      for (const [id, { v, supuesta }] of Object.entries(body)) {
        if (v === null || v === '') delete suyas[id];
        else suyas[id] = { v, supuesta: !!supuesta };
      }
      writeJson(NOTAS_FILE, notas);
      return send(res, 200, suyas);
    }
    if (p === '/api/avisos' && req.method === 'GET') return send(res, 200, loadAvisos());
    if (p === '/api/avisos' && req.method === 'POST') {
      const body = await readBody(req); // antes de leer los avisos: dos cambios a la vez no se pisan
      if (badAviso(body)) return send(res, 400, { error: badAviso(body) });
      const avisos = loadAvisos(), clave = body.clave.trim(), ya = avisos.find(a => a.clave === clave);
      if (ya) return send(res, 200, ya);
      const texto = body.texto.trim() + (body.asignatura ? `\n\n${resumen(body.asignatura, readJson(NOTAS_FILE, {})[body.asignatura])}` : '');
      const aviso = { id: crypto.randomUUID(), clave, texto, creado: new Date().toISOString(), enviado: null };
      saveAvisos([...avisos, aviso]);
      return send(res, 201, aviso);
    }
    if (p === '/api/avisos/ofrecer' && req.method === 'POST') { // los que toca mandar ahora; apunta que se han dado
      const ahora = Date.now(), avisos = loadAvisos();
      const tocan = avisos.filter(a => { const o = a.ofrecido || []; return !a.enviado && o.length < OFERTAS_MAX && !(ahora - Date.parse(o.at(-1)) < OFERTAS_CADA_MS); });
      for (const a of tocan) a.ofrecido = [...(a.ofrecido || []), new Date(ahora).toISOString()];
      if (tocan.length) saveAvisos(avisos);
      return send(res, 200, tocan);
    }
    if (p === '/api/avisos/confirmar' && req.method === 'POST') {
      const ids = (await readBody(req))?.ids;
      if (!Array.isArray(ids) || !ids.length || !ids.every(x => typeof x === 'string')) return send(res, 400, { error: 'ids debe ser una lista con los id de los avisos.' });
      const avisos = loadAvisos(), suyos = avisos.filter(a => ids.includes(a.id)), nuevos = suyos.filter(a => !a.enviado);
      for (const a of nuevos) a.enviado = new Date().toISOString();
      if (nuevos.length) saveAvisos(avisos);
      return send(res, 200, { confirmados: suyos.map(a => a.id), desconocidos: ids.filter(id => !suyos.some(a => a.id === id)) });
    }
    if (p === '/calendario.ics') return send(res, 200, buildIcs(visibleEvents()), 'text/calendar; charset=utf-8');

    // estáticos
    const file = path.join(ROOT, 'public', p === '/' ? 'index.html' : path.normalize(p).replace(/^([/\\])+/, ''));
    if (!file.startsWith(path.join(ROOT, 'public'))) return send(res, 403, 'no');
    fs.readFile(file, (err, buf) => {
      if (err) return send(res, 404, 'No encontrado', 'text/plain');
      send(res, 200, buf, MIME[path.extname(file)] || 'application/octet-stream');
    });
  } catch (err) {
    send(res, 500, { error: err.message });
  }
});

module.exports = { server, syncPoliformat, syncUpvFeed, dueAlerts, checkNtfy, autoDoneArks, checkArks, expandWeekly, toMadrid, htmlToText, parseIcs, guessType, buildIcs, isOtherGroup, isPlaceholderSelfTest };

if (require.main === module) { // después de module.exports: mcp.js usa toMadrid
  fs.mkdirSync(DATA, { recursive: true }); // recién clonado no existe, y server.log y mcp.log se escriben ahí
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Calendario UPV en http://localhost:${PORT}`);
    syncAll();
    setInterval(syncAll, SYNC_EVERY_MS);
    const everyMinute = () => { checkNtfy(); checkArks(); };
    everyMinute();
    setInterval(everyMinute, 60 * 1000);
  });
  require('./mcp').createMcpServer({ appUrl: `http://127.0.0.1:${PORT}/api`, dataDir: DATA })
    .on('error', (e) => logLine(`mcp: no arranca en el puerto ${MCP_PORT}: ${e.message}`)) // que no tumbe la app
    .listen(MCP_PORT, '127.0.0.1', () => console.log(`MCP para Muse en http://127.0.0.1:${MCP_PORT}/mcp`));
}
