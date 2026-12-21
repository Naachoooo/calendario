const TYPES = {
  examen: 'Examen', entrega: 'Entrega', tarea: 'Tarea', convocatoria: 'Convocatoria', clase: 'Clase', personal: 'Personal', estudio: 'Estudio', ark: 'ARK',
};
const SOURCES = { manual: 'Añadido a mano', claude: 'Añadido por Claude', poliformat: 'PoliformaT', outlook: 'Correo UPV',
  'upv-examenes': 'Calendario oficial de exámenes UPV', 'upv-clases': 'Horario de clases UPV' };
const color = (t) => `var(--${TYPES[t] ? t : 'personal'})`;
const $ = (s) => document.querySelector(s);

let events = []; // solo con fecha (los recordatorios ARK sin fecha van aparte, en `arks`), más las apariciones de los semanales
let arks = [];
let dated = [], weekly = []; // lo que llega del servidor: con fecha / recordatorios semanales (sin expandir)
let status = null;
let cursor = new Date(); cursor.setDate(1);
const hidden = new Set(JSON.parse(localStorage.getItem('hiddenTypes') || '[]').filter((t) => t !== 'clase'));
// Las clases (≈750 del horario UPV) nunca salen en la cuadrícula del mes ni en "Próximos 14 días":
// solo en el panel de cada día (clic en la celda). Se limpia el estado viejo del antiguo chip "Clases".
localStorage.removeItem('showClases');
const typeHidden = (t) => t === 'clase' || hidden.has(t);

// ---------- utilidades de fecha ----------
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const evDate = (e) => (e.start.endsWith('Z') ? ymd(new Date(e.start)) : e.start.slice(0, 10));
const evTime = (e) => {
  if (e.allDay || !e.start.includes('T')) return '';
  const d = new Date(e.start);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const longDate = (e) => new Date(evDate(e) + 'T12:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(/^./, (c) => c.toUpperCase());
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');

function toast(msg) {
  const t = $('#toast'); t.textContent = msg;
  if (t.showPopover) { t.hidePopover(); t.showPopover(); t.offsetWidth; } // por encima del panel abierto, no detrás
  t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), Math.max(2600, msg.length * 60));
}
const OFFLINE = 'No llego a la app: comprueba que el PC está encendido y, si entras desde fuera, que Tailscale está activo';
async function api(path, opts = {}) {
  // con el PC apagado la conexión se queda colgada: límite corto, salvo en lo que espera a otro servidor (sincronizar)
  const signal = AbortSignal.timeout(/^\/api\/sync\//.test(path) ? 120000 : 10000);
  let res, data;
  try {
    res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, signal, ...opts, body: opts.body && JSON.stringify(opts.body) });
    data = await res.json().catch((err) => { if (signal.aborted) throw err; return {}; });
  } catch { res = null; }
  // 502-504 sin mensaje propio: contesta Tailscale, pero el servidor del PC no
  $('#offline').hidden = !!res && !(res.status >= 502 && res.status <= 504 && !data.error);
  if (!$('#offline').hidden) throw new Error(OFFLINE);
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

// ---------- render ----------
function renderFilters() {
  $('#filters').innerHTML = Object.entries(TYPES).filter(([k]) => k !== 'clase').map(([k, label]) =>
    `<button class="chip" data-type="${k}" aria-pressed="${!typeHidden(k)}" style="--c:${color(k)}"><span class="swatch" style="background:${color(k)}"></span>${label}</button>`).join('') +
    // "pasados" va en hiddenTypes como un tipo más; sin data-action para que la copia web lo muestre
    `<button class="chip" data-type="pasados" aria-pressed="${!hidden.has('pasados')}" style="--c:var(--muted)"><span class="swatch" style="background:var(--muted)"></span>Días pasados</button>`;
}
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const DAY_MS = 864e5;
const daysFromToday = (date) => Math.round((new Date(date + 'T12:00') - new Date(ymd(new Date()) + 'T12:00')) / DAY_MS);
const visible = () => { const t = ymd(new Date()); return events.filter((e) => !typeHidden(e.type) && !(hidden.has('pasados') && evDate(e) < t)); };
const byStart = (a, b) => a.start.localeCompare(b.start);

// ---------- recordatorios semanales: repeat.days (0 = domingo); start = "desde" y hora ----------
const isWeekly = (e) => Array.isArray(e.repeat?.days) && e.repeat.days.length > 0;
const addDays = (date, n) => { const d = new Date(date + 'T12:00'); d.setDate(d.getDate() + n); return ymd(d); };
// misma regla que expandWeekly de server.js: una aparición (id "<id>@<fecha>") por cada día que toca entre from y to
function expandWeekly(e, from, to) {
  const out = [], first = (e.start || '').slice(0, 10), time = (e.start || '').slice(10);
  for (let day = from > first ? from : first; day <= to; day = addDays(day, 1))
    if (e.repeat.days.includes(new Date(day + 'T12:00').getDay())) out.push({ ...e, id: `${e.id}@${day}`, repeatOf: e.id, start: day + time, allDay: !time, done: (e.doneDates || []).includes(day) });
  return out;
}
const WD = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
// "dom, mar, jue, vie · 18:00"
const repeatText = (e) => [...e.repeat.days].sort((a, b) => a - b).map((d) => WD[d]).join(', ') + ((e.start || '').includes('T') ? ' · ' + e.start.slice(11, 16) : '');
// la aparición que se muestra en la lista ARK: la de hoy si toca hoy, si no la siguiente sin hacer
const nextOccurrence = (e) => { const t = ymd(new Date()); return expandWeekly(e, t, addDays(t, 13)).find((o) => o.start.startsWith(t) || !o.done); };
// events = lo fechado + las apariciones semanales en lo que se ve (cuadrícula del mes y próximos 14 días)
function expandEvents() {
  const first = new Date(cursor); first.setDate(1 - ((first.getDay() + 6) % 7));
  const today = ymd(new Date()), a = ymd(first), b = addDays(a, 41), soon = addDays(today, 14);
  events = [...dated, ...weekly.flatMap((e) => expandWeekly(e, a < today ? a : today, b > soon ? b : soon))];
}

function renderMonth() {
  expandEvents();
  const m = cursor.toLocaleDateString('es-ES', { month: 'long' });
  $('#month-label').innerHTML = `${m[0].toUpperCase() + m.slice(1)}<span class="y">${cursor.getFullYear()}</span>`;
  const first = new Date(cursor);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const today = ymd(new Date());
  const byDay = {};
  for (const e of visible()) (byDay[evDate(e)] ||= []).push(e);
  let html = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const key = ymd(d);
    // estudio al final: con 3 huecos por celda, exámenes y entregas siempre se ven
    const list = (byDay[key] || []).sort((a, b) => (a.type === 'estudio') - (b.type === 'estudio') || a.start.localeCompare(b.start));
    const cls = ['day', d.getMonth() !== cursor.getMonth() && 'other', key === today && 'today', key < today && 'past'].filter(Boolean).join(' ');
    const label = d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }) + (list.length ? `, ${list.length} evento${list.length > 1 ? 's' : ''}` : '');
    html += `<div class="${cls}" data-date="${key}" role="button" tabindex="0" aria-label="${label}"><span class="num">${d.getDate()}</span>` +
      list.slice(0, 3).map((e) => `<span class="ev ${esc(e.type)} ${e.done ? 'done' : ''}" style="--c:${color(e.type)}" title="${esc(e.title)}">${evTime(e) ? `<span class="tm">${evTime(e)}</span>` : ''}<span class="tt">${esc(e.type === 'estudio' && e.subject || e.title)}</span>${commentMark(e)}</span>`).join('') +
      (list.length > 3 ? `<span class="more">+${list.length - 3} más</span>` : '') + '</div>';
  }
  $('#grid').innerHTML = html;
}

function renderUpcoming() {
  const from = ymd(new Date());
  const to = new Date(); to.setDate(to.getDate() + 14);
  const list = visible().filter((e) => e.type !== 'estudio' && !e.done && evDate(e) >= from && evDate(e) <= ymd(to))
    .sort((a, b) => a.start.localeCompare(b.start));
  $('#upcoming').innerHTML = list.length ? list.map((e) => {
    const d = new Date(evDate(e) + 'T12:00'), n = daysFromToday(evDate(e));
    const rel = n === 0 ? 'Hoy' : n === 1 ? 'Mañana' : `En ${n} días`;
    return `<li><button data-id="${e.id}" style="--c:${color(e.type)}">
      <span class="when"><b>${d.getDate()}</b><small>${d.toLocaleDateString('es-ES', { month: 'short' }).replace('.', '')}</small></span>
      <span><div class="t">${esc(e.title)}</div>
      <div class="s"><span class="rel${n <= 2 ? ' soon' : ''}">${rel}</span>${d.toLocaleDateString('es-ES', { weekday: 'short' })}${evTime(e) ? ' · ' + evTime(e) : ''}${e.subject ? ' · ' + esc(e.subject) : ''}</div></span>
    </button></li>`;
  }).join('') : '<li class="empty">Nada en las próximas dos semanas.</li>';
}

function renderPrompts() {
  if (!status) return;
  const asks = [];
  const dismissed = new Set(status.dismissed);
  if (!status.poliformat.configured && !dismissed.has('poliformat'))
    asks.push(['poliformat', '¿Quieres conectar <b>PoliformaT</b> para traer automáticamente entregas, tareas y exámenes?']);
  if (!status.outlook.connected && !dismissed.has('outlook'))
    asks.push(['outlook', '¿Quieres que Claude revise tu <b>correo UPV</b> para detectar convocatorias y avisos de examen? Es opcional.']);
  $('#prompts').innerHTML = asks.map(([k, text]) => `<div class="prompt"><p>${text}</p>
    <button class="primary" data-connect="${k}">${k === 'outlook' ? 'Cómo' : 'Conectar'}</button>
    <button class="ghost" data-dismiss="${k}">Ahora no</button></div>`).join('');
  const pending = asks.length; // lo que se descarta con «Ahora no» no cuenta
  $('#conn-badge').hidden = !pending; $('#conn-badge').textContent = pending;

  const fmt = (iso) => iso ? new Date(iso).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : '';
  const pf = $('#pf-state'), ol = $('#ol-state');
  pf.textContent = status.poliformat.configured ? `Conectado${status.poliformat.lastSync ? ' · ' + fmt(status.poliformat.lastSync) : ''}` : 'Sin conectar';
  pf.classList.toggle('ok', status.poliformat.configured);
  if (document.activeElement !== $('#group')) $('#group').value = status.myGroup || '';
  for (const [feed, [key]] of Object.entries(FEEDS)) {
    const st = status[key], box = document.querySelector(`.feed[data-src="${feed}"]`);
    if (!st || !box) continue;
    const pill = box.querySelector('.pill');
    pill.textContent = st.configured ? `Conectado${st.lastSync ? ' · ' + fmt(st.lastSync) : ''}` : 'Sin conectar';
    pill.classList.toggle('ok', st.configured);
    box.querySelector('.masked').textContent = st.configured ? st.masked : '—';
  }
  ol.textContent = status.outlook.connected ? `Revisado ${fmt(status.outlook.lastScan)}` : 'Sin conectar';
  ol.classList.toggle('ok', status.outlook.connected);
}

function render() { renderMonth(); renderUpcoming(); }

// en táctil, el foco va al panel y no a su primer campo: si no, el teclado sale nada más abrirlo
function showSheet(dlg) {
  dlg.showModal();
  if (matchMedia('(pointer: coarse)').matches) { dlg.tabIndex = -1; dlg.focus(); }
}

// ---------- detalle ----------
function openDetail(id) {
  const e = events.find((x) => x.id === id);
  if (!e) return;
  const official = safeUrl(e.url);
  const mail = safeUrl(e.emailLink);
  $('#detail-body').innerHTML = `
    <div><span class="type-tag" style="background:${color(e.type)}">${TYPES[e.type] || e.type}</span></div>
    <h2>${esc(e.title)}</h2>
    <dl class="meta">
      <dt>Fecha</dt><dd>${longDate(e)}${evTime(e) ? ' · ' + evTime(e) : ''}</dd>
      ${e.repeatOf ? `<dt>Se repite</dt><dd>${esc(repeatText(e))}</dd>` : ''}
      ${e.subject ? `<dt>Asignatura</dt><dd>${esc(e.subject)}</dd>` : ''}
      ${e.location ? `<dt>Lugar</dt><dd>${esc(e.location)}</dd>` : ''}
      <dt>Origen</dt><dd>${SOURCES[e.source] || esc(e.source)}</dd>
      <dt><label for="comments">Comentarios</label></dt>
      <dd class="comments"><textarea id="comments" rows="3" placeholder="Escribe aquí…">${esc(e.comments)}</textarea>
        <span class="comments-bar"><span class="msg" id="comments-msg" aria-live="polite"></span><button type="button" class="ghost small" id="comments-save">Guardar</button></span></dd>
    </dl>
    ${official ? `<a class="official" href="${esc(official)}" target="_blank" rel="noopener">Ver convocatoria oficial ↗</a>`
      : e.type === 'examen' && e.source !== 'upv-examenes' ? '<span class="official disabled">Sin convocatoria oficial enlazada todavía</span>' : ''}
    ${mail ? `<a href="${esc(mail)}" target="_blank" rel="noopener">Abrir el correo original ↗</a>` : ''}
    ${e.notes ? `<p class="notes">${esc(e.notes)}</p>` : ''}
    <footer>
      <button type="button" class="ghost" data-action="delete">Borrar</button>
      <button type="button" class="ghost" data-action="toggle">${e.done ? 'Marcar pendiente' : 'Marcar hecho'}</button>
      <button type="button" class="ghost" data-action="edit">Editar</button>
      <button class="primary">Cerrar</button>
    </footer>`;
  $('#detail-body').dataset.id = id;
  showSheet($('#detail'));
}

// ---------- comentarios: se escriben en el detalle y se guardan al salir del cuadro, con Guardar o al cerrar ----------
// La copia web estática reemplaza esta función para guardar en otro sitio: el fetch de comentarios va solo aquí.
async function saveComment(id, text) {
  return api(`/api/events/${id}`, { method: 'PUT', body: { comments: text } });
}
const COMMENT_ICON = 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z';
const commentMark = (e) => (e.comments?.trim() ? `<span class="cm" title="Tiene comentarios" aria-label="Tiene comentarios">${ICON(COMMENT_ICON)}</span>` : '');
// en cola: salir del cuadro pulsando Guardar dispara blur y clic, y no debe guardar dos veces
let commentQueue = Promise.resolve();
const commitComment = () => (commentQueue = commentQueue.then(doCommitComment));
async function doCommitComment() {
  const box = $('#comments'), e = events.find((x) => x.id === $('#detail-body').dataset.id);
  if (!box || !e) return;
  const msg = $('#comments-msg');
  if (box.value === (e.comments || '')) { if (msg.textContent !== 'Guardando…') msg.textContent = e.comments ? 'Guardado' : ''; return; }
  msg.textContent = 'Guardando…';
  try {
    const text = box.value, saved = await saveComment(e.repeatOf || e.id, text); // semanal: el comentario es del recordatorio entero
    for (const x of [...events, ...dated, ...weekly, ...arks]) if (x.id === e.id || x.id === e.repeatOf || x.repeatOf === (e.repeatOf || e.id)) Object.assign(x, { comments: text, commentsAt: saved?.commentsAt });
    msg.textContent = 'Guardado';
    renderMonth();
  } catch (err) {
    msg.textContent = 'No se pudo guardar: ' + err.message;
    if ($('#detail').open) return;
    toast(msg.textContent);
    if (msg.isConnected && !document.querySelector('dialog[open]')) showSheet($('#detail')); // se cerró sin guardar: vuelve con el texto
  }
}
$('#detail-body').addEventListener('focusout', (ev) => { if (ev.target.id === 'comments') commitComment(); });
$('#detail-body').addEventListener('click', (ev) => { if (ev.target.closest('#comments-save')) commitComment(); });
$('#detail').addEventListener('close', commitComment);

$('#detail-body').addEventListener('click', async (ev) => {
  const action = ev.target.dataset.action;
  if (!action) return;
  const id = $('#detail-body').dataset.id;
  const e = events.find((x) => x.id === id);
  const series = e.repeatOf && arks.find((x) => x.id === e.repeatOf); // aparición de un semanal: se borra/edita el recordatorio entero
  if (action === 'edit') { $('#detail').close(); return e.type === 'ark' ? openArk(series || e) : openEditor(e); }
  try {
    if (action === 'delete' && confirm(`¿Borrar "${e.title}"${series ? ' (todas las semanas)' : ''}?`)) { await api(`/api/events/${series ? series.id : id}`, { method: 'DELETE' }); toast('Borrado'); }
    if (action === 'toggle') await (series ? toggleOccurrence(series, evDate(e), !e.done) : api(`/api/events/${id}`, { method: 'PUT', body: { done: !e.done } }));
    $('#detail').close(); await load();
  } catch (err) { toast(err.message); }
});

// ---------- detalle de un día (incluye siempre las clases) ----------
function renderDay(date) {
  const list = events.filter((e) => evDate(e) === date).sort(byStart);
  const end = (e) => (e.end && e.end.includes('T') && !e.allDay ? '–' + evTime({ ...e, start: e.end }) : '');
  $('#day-title').textContent = longDate({ start: date });
  // todo el día primero, luego por hora
  list.sort((a, b) => (evTime(a) ? 1 : 0) - (evTime(b) ? 1 : 0) || byStart(a, b));
  const nClases = list.filter((e) => e.type === 'clase').length, nKey = list.length - nClases;
  $('#day-count').textContent = [nKey && `${nKey} importante${nKey > 1 ? 's' : ''}`, nClases && `${nClases} clase${nClases > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
  // "Clases y exámenes" = todo menos las tareas de estudio; "Todo" = el día entero
  const rows = (l) => l.length ? l.map((e, i) => {
    const clase = e.type === 'clase';
    const name = clase ? (e.notes ? e.notes.split('\n')[0] : '') : (TYPES[e.type] || '');
    return `<li class="${clase ? 'is-clase' : 'is-key'}${e.done ? ' done' : ''}" style="--c:${color(e.type)};--i:${Math.min(i, 8)}"><button type="button" data-open="${e.id}">
      <span class="time">${evTime(e) ? evTime(e) + end(e) : 'Todo el día'}</span>
      <span><div class="t">${esc(clase ? e.subject || e.title : e.title)}${name ? ` <span class="k">${esc(name)}</span>` : ''}</div>
      ${e.location ? `<div class="s">${esc(e.location)}</div>` : ''}</span>
    </button></li>`;
  }).join('') : '<li class="empty">Nada este día.</li>';
  $('#day-list').innerHTML = rows(list.filter((e) => e.type !== 'estudio'));
  $('#day-all').innerHTML = rows(list);
  renderPlan(date);
}
function openDay(date) {
  renderDay(date);
  const dlg = $('#day');
  dlg.dataset.date = date;
  selectTab($('#tab-plan'));
  aimDayPanel();
  dlg.showModal();
}
function renderPlan(date) {
  // si el día tiene tareas de estudio planificadas a mano, sustituyen al plan automático
  const own = events.filter((e) => e.type === 'estudio' && evDate(e) === date).sort(byStart);
  if (own.length) {
    $('#plan-summary').textContent = `${own.filter((e) => e.done).length}/${own.length} hechas`;
    $('#day-plan-list').innerHTML = own.map((e, i) =>
      `<li class="is-estudio${e.done ? ' done' : ''}" style="--c:${color(e.type)};--i:${Math.min(i, 8)}"><button type="button" data-open="${e.id}">
        <span><div class="subj">${esc(e.subject || TYPES.estudio)}${commentMark(e)}</div><div class="t">${esc(e.title)}</div>
        ${e.notes ? `<div class="nt">${esc(e.notes)}</div>` : ''}</span>
      </button></li>`).join('');
    return;
  }
  const cfg = status?.studyPlan;
  const plan = cfg ? studyPlan(date, cfg) : [];
  const rel = (n) => (n === 1 ? 'mañana' : `en ${n} días`);
  const h = plan.reduce((m, b) => m + b.to - b.from, 0) / 60;
  $('#plan-summary').textContent = plan.length ? `${String(+h.toFixed(1)).replace('.', ',')} h de estudio` : '';
  $('#day-plan-list').innerHTML = plan.length ? plan.map(({ from, to, e, days }, i) =>
    `<li style="--c:${color(e.type)};--i:${Math.min(i, 8)}"><button type="button" data-open="${e.id}">
      <span class="time">${hm(from)}–${hm(to)}</span>
      <span><div class="t">${esc(e.subject || TYPES[e.type])}</div>
      <div class="s">${esc(e.title)}, ${rel(days)}</div></span>
    </button></li>`).join('')
    : `<li class="empty">${!cfg ? 'Cargando ajustes…' : studyPlan.pending ? `Sin huecos libres entre las ${cfg.start} y las ${cfg.end}.` : `Nada pendiente en los próximos ${cfg.days} días.`}</li>`;
}
// ---------- plan de estudio del día: huecos libres repartidos entre exámenes/entregas próximos ----------
const hm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const mins = (iso) => { const d = new Date(iso); return d.getHours() * 60 + d.getMinutes(); };
const toMin = (s) => +s.slice(0, 2) * 60 + +s.slice(3, 5);
function studyPlan(date, cfg) {
  const pending = events.filter((e) => cfg.types[e.type]?.on && !e.done && !cfg.exclude.includes(e.subject || ''))
    .map((e) => ({ e, w: cfg.types[e.type].w, days: Math.round((new Date(evDate(e) + 'T12:00') - new Date(date + 'T12:00')) / DAY_MS) }))
    .filter((p) => p.days >= 1 && p.days <= cfg.days);
  studyPlan.pending = pending.length;
  if (!pending.length) return [];
  // ocupado: todo lo que tenga hora ese día (sin hora de fin se supone 1 h); más la comida
  const busy = events.filter((e) => evDate(e) === date && evTime(e) && e.type !== 'ark') // un recordatorio no ocupa hueco
    .map((e) => [mins(e.start), e.end && e.end.includes('T') ? mins(e.end) : mins(e.start) + 60]);
  if (cfg.lunch) busy.push([toMin(cfg.lunchStart), toMin(cfg.lunchEnd)]);
  busy.sort((a, b) => a[0] - b[0]);
  const blocks = [], dayEnd = toMin(cfg.end), min = Math.min(30, cfg.block);
  let t = toMin(cfg.start);
  for (const [a, b] of [...busy, [dayEnd, 24 * 60]]) {
    // trozos de `block` min; se descartan restos de menos de 30 min
    for (let end = Math.min(a, dayEnd); end - t >= min; t = Math.min(t + cfg.block, end)) blocks.push([t, Math.min(t + cfg.block, end)]);
    t = Math.max(t, b);
  }
  // reparto por cociente (D'Hondt): peso del tipo / días, así lo más cercano recibe más bloques e intercalados
  const n = pending.map(() => 0), score = (i) => pending[i].w / pending[i].days / (n[i] + 1);
  return blocks.map(([from, to]) => {
    let best = 0;
    pending.forEach((p, i) => { if (score(i) > score(best)) best = i; });
    n[best]++;
    return { from, to, ...pending[best] };
  });
}

// ajustes del plan: se guardan en el servidor (data/config.json) para que valgan en cualquier navegador
$('#open-plan-settings').addEventListener('click', () => {
  const cfg = status?.studyPlan;
  if (!cfg) return;
  const f = $('#plan-form');
  for (const k of ['start', 'end', 'lunchStart', 'lunchEnd', 'block', 'days']) f.elements[k].value = cfg[k];
  f.elements.lunch.checked = cfg.lunch;
  $('#plan-types').innerHTML = Object.entries(cfg.types).map(([t, { on, w }]) =>
    `<label class="check" style="--c:${color(t)}"><input type="checkbox" name="on-${t}"${on ? ' checked' : ''}><span class="swatch"></span>${TYPES[t]}</label>
     <label class="weight">Peso<input type="number" name="w-${t}" value="${w}" min="0.1" max="10" step="0.1" required aria-label="Peso de ${TYPES[t]}"></label>`).join('');
  const subjects = [...new Set([...events.map((e) => e.subject).filter(Boolean), ...cfg.exclude])].sort((a, b) => a.localeCompare(b, 'es'));
  $('#plan-subjects').innerHTML = subjects.length ? subjects.map((s) =>
    `<label class="check"><input type="checkbox" name="subject" value="${esc(s)}"${cfg.exclude.includes(s) ? '' : ' checked'}>${esc(s)}</label>`).join('')
    : '<span class="msg">Aún no hay asignaturas en el calendario.</span>';
  $('#plan-msg').textContent = '';
  syncLunch();
  $('#plan-settings').showModal();
});
const syncLunch = () => { const f = $('#plan-form'); f.elements.lunchStart.disabled = f.elements.lunchEnd.disabled = !f.elements.lunch.checked; };
$('#plan-form').elements.lunch.addEventListener('change', syncLunch);
$('#plan-form [data-close]').addEventListener('click', () => $('#plan-settings').close());
$('#plan-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = ev.target, cfg = status.studyPlan, el = f.elements;
  const plan = {
    start: el.start.value, end: el.end.value, lunch: el.lunch.checked,
    lunchStart: el.lunchStart.value || cfg.lunchStart, lunchEnd: el.lunchEnd.value || cfg.lunchEnd,
    block: +el.block.value, days: +el.days.value,
    types: Object.fromEntries(Object.keys(cfg.types).map((t) => [t, { on: el['on-' + t].checked, w: +el['w-' + t].value }])),
    exclude: [...f.querySelectorAll('[name="subject"]:not(:checked)')].map((i) => i.value),
  };
  try {
    await api('/api/config', { method: 'POST', body: { studyPlan: plan } });
  } catch (err) { $('#plan-msg').textContent = err.message; return; }
  await loadStatus();
  $('#plan-settings').close();
  if ($('#day').open) renderPlan($('#day').dataset.date);
  toast('Ajustes del plan guardados');
});

// pestañas del panel del día (patrón WAI-ARIA tabs: flechas, Inicio y Fin)
function selectTab(tab) {
  for (const t of document.querySelectorAll('#day [role="tab"]')) {
    const on = t === tab;
    t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1;
    $('#' + t.getAttribute('aria-controls')).hidden = !on;
  }
}
$('#day .tabs').addEventListener('click', (ev) => { const t = ev.target.closest('[role="tab"]'); if (t) selectTab(t); });
$('#day .tabs').addEventListener('keydown', (ev) => {
  const tabs = [...document.querySelectorAll('#day [role="tab"]')], i = tabs.indexOf(document.activeElement);
  const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[ev.key];
  if (i < 0 || j === undefined) return;
  ev.preventDefault();
  const t = tabs[(j + tabs.length) % tabs.length]; selectTab(t); t.focus();
});
// el panel nace de la celda pulsada (y vuelve hacia ella al cerrarse, aunque se haya hecho scroll)
function aimDayPanel() {
  const dlg = $('#day');
  const cell = document.querySelector(`.day[data-date="${dlg.dataset.date}"]`);
  if (cell && !reduceMotion.matches) {
    const r = cell.getBoundingClientRect();
    dlg.style.setProperty('--dx', `${r.left + r.width / 2 - innerWidth / 2}px`);
    dlg.style.setProperty('--dy', `${r.top + r.height / 2 - innerHeight / 2}px`);
    dlg.style.setProperty('--s0', '.35');
  } else for (const p of ['--dx', '--dy', '--s0']) dlg.style.removeProperty(p);
}
$('#day').addEventListener('click', (ev) => {
  const open = ev.target.closest('[data-open]');
  if (open) { $('#day').close(); return openDetail(open.dataset.open); }
  if (ev.target.closest('[data-add-day]')) { $('#day').close(); openEditor(null, $('#day').dataset.date); }
});

// ---------- editor ----------
function openEditor(e, date) {
  const f = $('#editor-form');
  f.reset();
  f.dataset.id = e?.id || '';
  $('#editor-title').textContent = e ? 'Editar evento' : 'Nuevo evento';
  if (e) {
    for (const k of ['title', 'type', 'subject', 'location', 'url', 'notes']) f.elements[k].value = e[k] || '';
    f.elements.date.value = evDate(e);
    f.elements.time.value = evTime(e);
  } else f.elements.date.value = date || ymd(new Date());
  showSheet($('#editor'));
}
$('#editor-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = ev.target;
  const v = Object.fromEntries(new FormData(f));
  const body = { title: v.title, type: v.type, subject: v.subject, location: v.location, url: v.url, notes: v.notes,
    start: v.time ? `${v.date}T${v.time}:00` : v.date, allDay: !v.time };
  try {
    if (f.dataset.id) await api(`/api/events/${f.dataset.id}`, { method: 'PUT', body });
    else await api('/api/events', { method: 'POST', body });
    $('#editor').close(); toast('Guardado'); await load();
  } catch (err) { toast(err.message); }
});
$('#editor-form [data-close]').addEventListener('click', () => $('#editor').close());

// ---------- ARK: recordatorios ----------
// pendientes por fecha, los sin fecha al final
// (los semanales, por su próxima aparición)
const arkWhen = (e) => (isWeekly(e) ? nextOccurrence(e)?.start : e.start) || '';
const arkOrder = (a, b) => !arkWhen(a) - !arkWhen(b) || arkWhen(a).localeCompare(arkWhen(b));
const ICON = (d) => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
// marca o desmarca solo la aparición de ese día de un recordatorio semanal
// (relee doneDates: con un panel abierto la web no se refresca y el servidor puede haber marcado otras)
const toggleOccurrence = async (e, day, done) => {
  const dates = (await api('/api/events')).find((x) => x.id === e.id)?.doneDates || [];
  return api(`/api/events/${e.id}`, { method: 'PUT', body: { doneDates: done ? [...new Set([...dates, day])] : dates.filter((d) => d !== day) } });
};
function arkItem(e) {
  let when = '';
  if (isWeekly(e)) {
    const o = nextOccurrence(e), n = o ? daysFromToday(evDate(o)) : null;
    const rel = n === 0 ? 'Hoy' : n === 1 ? 'Mañana' : '';
    when = `<div class="s"><span>↻ ${esc(repeatText(e))}</span>${o ? `<span>· ${rel ? `<span class="rel soon">${rel}</span>` : `próxima: ${new Date(evDate(o) + 'T12:00').toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })}`}</span>` : ''}</div>`;
    const done = !!o?.done;
    return `<li class="${done ? 'done' : ''}">
    <label class="ark-check"><input type="checkbox" data-action="ark-toggle" data-ark="${e.id}" data-day="${o ? evDate(o) : ''}"${done ? ' checked' : ''}${o ? '' : ' disabled'} aria-label="${done ? 'Marcar pendiente' : 'Marcar hecho'} (${o ? longDate(o) : ''}): ${esc(e.title)}"></label>
    <div><div class="t">${esc(e.title)}</div>${when}${e.notes ? `<div class="nt">${esc(e.notes)}</div>` : ''}</div>
    <button type="button" class="ghost" data-action="ark-edit" data-ark="${e.id}" aria-label="Editar: ${esc(e.title)}" title="Editar">${ICON('M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4')}</button>
    <button type="button" class="ghost" data-action="ark-delete" data-ark="${e.id}" aria-label="Borrar: ${esc(e.title)}" title="Borrar">${ICON('M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3')}</button>
  </li>`;
  }
  if (e.start) {
    const n = daysFromToday(evDate(e));
    const rel = e.done ? '' : n < 0 ? 'Atrasado' : n === 0 ? 'Hoy' : n === 1 ? 'Mañana' : '';
    when = `<div class="s">${rel ? `<span class="rel${n <= 1 ? ' soon' : ''}">${rel}</span>` : ''}${new Date(evDate(e) + 'T12:00').toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })}${evTime(e) ? ' · ' + evTime(e) : ''}</div>`;
  }
  return `<li class="${e.done ? 'done' : ''}">
    <label class="ark-check"><input type="checkbox" data-action="ark-toggle" data-ark="${e.id}"${e.done ? ' checked' : ''} aria-label="${e.done ? 'Marcar pendiente' : 'Marcar hecho'}: ${esc(e.title)}"></label>
    <div><div class="t">${esc(e.title)}</div>${when}${e.notes ? `<div class="nt">${esc(e.notes)}</div>` : ''}</div>
    <button type="button" class="ghost" data-action="ark-edit" data-ark="${e.id}" aria-label="Editar: ${esc(e.title)}" title="Editar">${ICON('M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4')}</button>
    <button type="button" class="ghost" data-action="ark-delete" data-ark="${e.id}" aria-label="Borrar: ${esc(e.title)}" title="Borrar">${ICON('M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3')}</button>
  </li>`;
}
function renderArk() {
  // los semanales nunca acaban: siempre en la lista de pendientes, pero solo cuentan si hoy toca y no está hecho
  const pending = arks.filter((e) => isWeekly(e) || !e.done).sort(arkOrder), done = arks.filter((e) => !isWeekly(e) && e.done).sort(arkOrder);
  const today = ymd(new Date());
  const count = pending.filter((e) => !isWeekly(e) || expandWeekly(e, today, today).some((o) => !o.done)).length;
  $('#ark-badge').hidden = !count; $('#ark-badge').textContent = count;
  $('#ark-count').textContent = `${count} pendiente${count === 1 ? '' : 's'}`;
  $('#ark-list').innerHTML = pending.length ? pending.map(arkItem).join('') : '<li class="empty">Nada pendiente.</li>';
  $('#ark-done').hidden = !done.length;
  $('#ark-done summary').textContent = `Hechos (${done.length})`;
  $('#ark-done-list').innerHTML = done.map(arkItem).join('');
}
// sin argumento: panel con el formulario vacío; con un recordatorio: lo carga en el formulario para editarlo
function openArk(e) {
  const f = $('#ark-form');
  f.reset();
  f.dataset.id = e?.id || '';
  if (e) {
    f.elements.title.value = e.title;
    f.elements.notes.value = e.notes || '';
    if (e.start) { f.elements.date.value = evDate(e); f.elements.time.value = evTime(e); }
    for (const c of f.elements.repeat) c.checked = isWeekly(e) && e.repeat.days.includes(+c.value);
  }
  f.querySelector('[data-action="ark-add"]').textContent = e ? 'Guardar' : 'Añadir';
  f.querySelector('.ark-editing').hidden = !e;
  renderArk();
  if (!$('#ark').open) showSheet($('#ark'));
  if (e) f.elements.title.focus();
}
$('#ark-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = ev.target, v = Object.fromEntries(new FormData(f));
  const days = new FormData(f).getAll('repeat').map(Number);
  if (days.length && !v.date) v.date = ymd(new Date()); // semanal sin fecha: desde hoy
  if (v.time && !v.date) return toast('Pon una fecha para poder ponerle hora');
  const body = { type: 'ark', title: v.title.trim(), notes: v.notes, start: v.date ? (v.time ? `${v.date}T${v.time}:00` : v.date) : '', allDay: !v.time,
    repeat: days.length ? { days } : null };
  if (!body.title) return;
  try {
    if (f.dataset.id) await api(`/api/events/${f.dataset.id}`, { method: 'PUT', body });
    else await api('/api/events', { method: 'POST', body: { ...body, done: false } });
    toast(f.dataset.id ? 'Guardado' : 'Recordatorio añadido');
    openArk(); await load(); f.elements.title.focus();
  } catch (err) { toast(err.message); }
});
$('#ark').addEventListener('click', async (ev) => {
  const t = ev.target.closest('[data-action], [data-close]');
  if (!t) return;
  if (t.matches('[data-close]')) return $('#ark').close();
  const e = arks.find((x) => x.id === t.dataset.ark);
  try {
    if (t.dataset.action === 'ark-cancel') return openArk();
    if (t.dataset.action === 'ark-edit') return openArk(e);
    if (t.dataset.action === 'ark-toggle') await (isWeekly(e) ? toggleOccurrence(e, t.dataset.day, t.checked) : api(`/api/events/${e.id}`, { method: 'PUT', body: { done: t.checked } }));
    else if (t.dataset.action === 'ark-delete' && confirm(`¿Borrar "${e.title}"?`)) {
      await api(`/api/events/${e.id}`, { method: 'DELETE' });
      if ($('#ark-form').dataset.id === e.id) openArk();
      toast('Borrado');
    } else return;
    await load();
  } catch (err) { toast(err.message); }
});
$('#open-ark').onclick = () => openArk();

// ---------- conexiones ----------
$('#pf-save').addEventListener('click', async () => {
  const msg = $('#pf-msg');
  try {
    await api('/api/config', { method: 'POST', body: { poliformatIcsUrl: $('#pf-url').value } });
    msg.textContent = 'Sincronizando…';
    const r = await api('/api/sync/poliformat', { method: 'POST' });
    msg.textContent = `Listo: ${r.added} nuevos, ${r.updated} actualizados.`;
    await load(); await loadStatus();
  } catch (err) { msg.textContent = err.message; }
});
$('#group-save').addEventListener('click', async () => {
  const msg = $('#group-msg');
  try {
    await api('/api/config', { method: 'POST', body: { myGroup: $('#group').value } });
    msg.textContent = 'Guardado. Sincronizando…';
    const r = await api('/api/sync/poliformat', { method: 'POST' }).catch(() => null);
    msg.textContent = r ? `Guardado: ${r.skipped} eventos de otros grupos ocultos.` : 'Guardado.';
    await load(); await loadStatus();
  } catch (err) { msg.textContent = err.message; }
});
$('#pf-sync').addEventListener('click', async () => {
  const msg = $('#pf-msg'); msg.textContent = 'Sincronizando…';
  try { const r = await api('/api/sync/poliformat', { method: 'POST' }); msg.textContent = `Listo: ${r.added} nuevos, ${r.updated} actualizados.`; await load(); }
  catch (err) { msg.textContent = err.message; }
});

// calendarios oficiales UPV (enlaces privados: solo se muestran enmascarados)
const FEEDS = { 'upv-examenes': ['upvExamenes', 'upvExamenesIcsUrl'], 'upv-clases': ['upvClases', 'upvClasesIcsUrl'] };
$('#upv-feeds').addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-feed]'); if (!b) return;
  const feed = b.dataset.feed, box = b.closest('.feed'), msg = box.querySelector('.msg'), input = box.querySelector('input');
  try {
    if (b.dataset.act === 'save') {
      if (!input.value.trim()) return (msg.textContent = 'Pega la URL iCal (https://www.upv.es/ical/…).');
      await api('/api/config', { method: 'POST', body: { [FEEDS[feed][1]]: input.value } });
      input.value = '';
    }
    msg.textContent = 'Sincronizando…';
    const r = await api(`/api/sync/${feed}`, { method: 'POST' });
    msg.textContent = `Listo: ${r.added} nuevos, ${r.updated} actualizados, ${r.removed} eliminados.`;
    await load(); await loadStatus();
  } catch (err) { msg.textContent = err.message; }
});

$('#prompts').addEventListener('click', async (ev) => {
  const { connect, dismiss } = ev.target.dataset;
  if (dismiss) try { await api('/api/config', { method: 'POST', body: { dismiss } }); await loadStatus(); } catch (err) { toast(err.message); }
  if (connect) $('#connections').showModal();
});

// ---------- navegación ----------
// cambio de mes: el mes nuevo entra desde el lado hacia el que avanzas
function goMonth(next) {
  const dir = Math.sign(next - cursor);
  if (!dir) { cursor = next; return renderMonth(); }
  const rm = reduceMotion.matches;
  const opts = { duration: rm ? 160 : 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' };
  const grid = $('#grid'), label = $('#month-label');
  for (const a of [...grid.getAnimations(), ...label.getAnimations()]) a.cancel();
  // el mes que se va: una copia encima que sale hacia el lado contrario (sin hueco en blanco)
  document.querySelectorAll('.grid-ghost').forEach((g) => g.remove());
  const ghost = grid.cloneNode(true);
  ghost.removeAttribute('id'); ghost.className = 'grid grid-ghost'; ghost.setAttribute('aria-hidden', 'true'); ghost.inert = true;
  ghost.style.height = grid.offsetHeight + 'px';
  cursor = next; renderMonth();
  grid.before(ghost);
  ghost.animate([{ opacity: 1 }, rm ? { opacity: 0 } : { opacity: 0, transform: `translateX(${-dir * 20}px)`, filter: 'blur(2px)' }],
    { duration: rm ? 120 : 150, easing: 'cubic-bezier(0.5, 0, 0.75, 0)', fill: 'forwards' }).finished.then(() => ghost.remove(), () => {});
  const from = rm ? { opacity: 0 } : { opacity: 0, transform: `translateX(${dir * 28}px)`, filter: 'blur(3px)' };
  grid.animate([from, { opacity: 1, transform: 'none', filter: 'blur(0)' }], { ...opts, delay: rm ? 0 : 40, fill: 'backwards' });
  label.animate([reduceMotion.matches ? { opacity: 0 } : { opacity: 0, transform: `translateY(${dir * 10}px)` }, { opacity: 1, transform: 'none' }], { ...opts, duration: opts.duration * .8 });
}
const monthOf = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
$('#prev').onclick = () => goMonth(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1));
$('#next').onclick = () => goMonth(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1));
$('#today').onclick = () => goMonth(monthOf(new Date()));
document.addEventListener('keydown', (ev) => {
  if (document.querySelector('dialog[open]') || ev.target.closest?.('input, textarea, select')) return;
  if (ev.key === 'ArrowLeft' && ev.altKey) $('#prev').click();
  if (ev.key === 'ArrowRight' && ev.altKey) $('#next').click();
});
// tema: setTheme() está en index.html, que lo aplica antes de pintar
const THEMES = { auto: 'Automático (sigue al sistema)', light: 'Claro', dark: 'Oscuro' };
const themeMode = () => document.documentElement.dataset.mode;
function labelTheme() { $('#theme').title = `Tema: ${THEMES[themeMode()]}`; $('#theme').ariaLabel = `Tema: ${THEMES[themeMode()]}. Pulsa para cambiar`; }
labelTheme();
$('#theme').onclick = () => {
  const mode = { auto: 'light', light: 'dark', dark: 'auto' }[themeMode()];
  setTheme(mode); labelTheme(); toast($('#theme').title);
  try { localStorage.setItem('theme', mode); } catch {} // almacenamiento lleno: vale para esta visita
};
$('#open-add').onclick = () => openEditor();
$('#open-connections').onclick = () => $('#connections').showModal();
$('#filters').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-type]'); if (!b) return;
  if (b.dataset.type === 'clase') { showClases = !showClases; localStorage.setItem('showClases', showClases ? '1' : '0'); }
  else hidden.has(b.dataset.type) ? hidden.delete(b.dataset.type) : hidden.add(b.dataset.type);
  localStorage.setItem('hiddenTypes', JSON.stringify([...hidden]));
  renderFilters(); render();
});
document.addEventListener('click', (ev) => {
  if (ev.target.closest('dialog')) return;
  const evBtn = ev.target.closest('[data-id]');
  if (evBtn) return openDetail(evBtn.dataset.id);
  // clic en cualquier parte de la celda del mes → panel del día
  const day = ev.target.closest('.day[data-date]');
  if (day) openDay(day.dataset.date);
});
$('#grid').addEventListener('keydown', (ev) => {
  const day = ev.target.closest?.('.day[data-date]');
  if (day && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); openDay(day.dataset.date); }
});

async function loadStatus() { status = await api('/api/status'); renderPrompts(); }
async function load() {
  const all = await api('/api/events');
  dated = all.filter((e) => e.start && !isWeekly(e));
  weekly = all.filter(isWeekly);
  arks = all.filter((e) => e.type === 'ark');
  render(); renderArk();
}

renderFilters();
const loadAll = () => Promise.all([load(), loadStatus()]);
loadAll().catch((err) => toast(err.message));
// Recarga sola cuando Claude u otra fuente cambie los datos
setInterval(() => { if (!document.querySelector('dialog[open]')) loadAll().catch(() => {}); }, 15000); // sin conexión ya avisa #offline
// Al volver la app a primer plano (en la pantalla de inicio no hay botón de recargar). Con una ficha o formulario
// abierto se espera a que se cierre, para no tocar lo que se está escribiendo; el panel del día solo se repinta.
let stale = false;
async function refresh() {
  stale = !!document.querySelector('dialog[open]:not(#day)');
  if (stale) return;
  try {
    await loadAll();
    if ($('#day').open) renderDay($('#day').dataset.date);
  } catch (err) { if ($('#day').open) toast(err.message); } // con el panel abierto no se ve #offline
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
for (const d of document.querySelectorAll('dialog')) d.addEventListener('close', async () => { await commentQueue; if (stale) refresh(); });
addEventListener('scroll', () => { if ($('#day').open) aimDayPanel(); }, { passive: true });
