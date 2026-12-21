// node --test : conector MCP para Muse (auth, cupos y herramientas)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-mcp-'));
process.env.DATA_DIR = dir;
const { server, syncUpvFeed, syncPoliformat } = require('../server.js');
const { createMcpServer } = require('../mcp.js');
const TOKEN = 'x'.repeat(40);
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const events = () => read('events.json');
const byId = (id) => events().find((e) => e.id === id);

// Las dos fuentes iCal, simuladas: siempre publican los valores oficiales de ex1 y pf1
const ics = (uid, title, start) => `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:${uid}\nSUMMARY:${title}\nDTSTART:${start}\nLOCATION:Aula oficial\nDESCRIPTION:ALG\nEND:VEVENT\nEND:VCALENDAR\n`;
const FEEDS = { 'https://www.upv.es/ical/ex': ics('u1', 'Examen ALG', '20270115T090000'), 'https://poliformat.upv.es/ical/pf': ics('u2', 'ALG - Entrega 1', '20270112T230000Z') };
const realFetch = global.fetch;
global.fetch = async (u, o) => (FEEDS[u] ? { ok: true, status: 200, text: async () => FEEDS[u] } : realFetch(u, o));

fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ mcpToken: TOKEN, myGroup: '', ntfy: { topic: 'secreto-ntfy' }, upvExamenesIcsUrl: 'https://www.upv.es/ical/ex', poliformatIcsUrl: 'https://poliformat.upv.es/ical/pf' }));
fs.writeFileSync(path.join(dir, 'events.json'), JSON.stringify([
  { id: 'ex1', title: 'Examen ALG', type: 'examen', start: '2027-01-15T09:00:00', source: 'upv-examenes', uid: 'u1', url: 'https://www.upv.es/privado', subject: 'ALG', done: false },
  { id: 'pf1', title: 'ALG - Entrega 1', type: 'entrega', start: '2027-01-12T23:00:00.000Z', source: 'poliformat', uid: 'u2', subject: 'ALG', done: false },
  { id: 'ark1', title: 'Regar', type: 'ark', start: '2027-01-14', source: 'manual', done: false },
  { id: 'ark2', title: 'Gimnasio', type: 'ark', start: '2027-01-11T18:00:00', repeat: { days: [1, 3] }, source: 'manual' },
]));

let mcp, url;
test.before(() => new Promise((r) => server.listen(0, '127.0.0.1', r)));
test.beforeEach(async () => { // uno por test: cada uno empieza con los cupos a cero
  mcp?.close();
  mcp = createMcpServer({ appUrl: `http://127.0.0.1:${server.address().port}/api`, dataDir: dir });
  await new Promise((r) => mcp.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${mcp.address().port}/mcp`;
});
test.after(() => { server.close(); mcp.close(); fs.rmSync(dir, { recursive: true, force: true }); });

let n = 0;
const post = (body, token = TOKEN) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const call = async (name, args) => (await (await post({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } })).json()).result;

test('sin token o con token malo: 401 sin cuerpo', async () => {
  for (const tok of [null, 'malo', TOKEN + 'x']) {
    const r = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, tok);
    assert.strictEqual(r.status, 401);
    assert.strictEqual(await r.text(), '');
  }
  assert.strictEqual((await fetch(url.replace('/mcp', '/api/events'))).status, 401); // ni la API ni nada más
});

test('con token configurado demasiado corto, nadie entra', async () => {
  const cfg = path.join(dir, 'config.json'), orig = fs.readFileSync(cfg);
  fs.writeFileSync(cfg, JSON.stringify({ mcpToken: 'corto' }));
  try { assert.strictEqual((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, 'corto')).status, 401); }
  finally { fs.writeFileSync(cfg, orig); }
});

test('initialize y tools/list', async () => {
  const init = await (await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })).json();
  assert.strictEqual(init.result.protocolVersion, '2025-06-18');
  assert.strictEqual((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const list = await (await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  assert.strictEqual(list.result.tools.find((t) => t.name === 'delete_event').annotations.destructiveHint, true);
  assert.deepStrictEqual(list.result.tools.map((t) => t.name), ['list_events', 'add_event', 'update_event', 'delete_event', 'restore_event', 'set_ark_done', 'list_pending_notices', 'confirm_notices', 'get_grades']);
});

test('list_events devuelve solo campos públicos', async () => {
  const r = await call('list_events', { from: '2027-01-11', to: '2027-01-15' });
  assert.ok(!r.isError);
  const text = r.content[0].text, list = JSON.parse(text);
  assert.deepStrictEqual(list.map((e) => e.id), ['ark2@2027-01-11', 'pf1', 'ark2@2027-01-13', 'ark1', 'ex1']);
  assert.deepStrictEqual(Object.keys(list[4]), ['id', 'title', 'type', 'subject', 'start', 'end', 'location', 'notes', 'comments', 'done']);
  assert.deepStrictEqual(list[0].repeat, { days: [1, 3] });
  assert.strictEqual(list[1].start, '2027-01-13T00:00:00'); // PoliformaT lo guarda en UTC
  assert.ok(!/upv\.es|secreto|source|uid/.test(text));
  assert.ok((await call('list_events', { from: '2027-02-30', to: '2027-03-01' })).isError);
});

test('add_event: todos los tipos, con subject, end y repeat; rechaza lo que no cuadra', async () => {
  const before = events().length;
  for (const bad of [
    { type: 'fiesta', title: 'x', start: '2027-01-20' },
    { type: 'tarea', title: 'x'.repeat(201), start: '2027-01-20' },
    { type: 'tarea', title: 'Sin fecha' },
    { type: 'tarea', title: 'Hora mala', start: '2027-01-20T25:00' },
    { type: 'clase', title: 'Al revés', start: '2027-01-20T10:00', end: '2027-01-20T09:00' },
    { type: 'examen', title: 'x', start: '2027-01-20', repeat: { days: [1] } },
    { type: 'ark', title: 'x', repeat: { days: [7] } },
    { type: 'tarea', title: 'x', start: '2027-01-20', source: 'upv-examenes' },
  ]) assert.ok((await call('add_event', bad)).isError, JSON.stringify(bad));
  assert.strictEqual(events().length, before);

  const types = ['examen', 'entrega', 'tarea', 'convocatoria', 'clase', 'personal', 'estudio', 'ark'];
  for (const type of types) assert.ok(!(await call('add_event', { type, title: type, start: '2027-03-20' })).isError, type);
  const ok = JSON.parse((await call('add_event', { type: 'examen', title: ' Parcial ', subject: 'ALG', start: '2027-03-20T10:30', end: '2027-03-20T12:00' })).content[0].text);
  const saved = byId(ok.id);
  assert.deepStrictEqual([saved.title, saved.subject, saved.start, saved.end, saved.allDay], ['Parcial', 'ALG', '2027-03-20T10:30:00', '2027-03-20T12:00:00', false]);
  const ark = JSON.parse((await call('add_event', { type: 'ark', title: 'Correr', repeat: { days: [4, 2, 2] } })).content[0].text);
  assert.deepStrictEqual(byId(ark.id).repeat, { days: [2, 4] });
});

const sync = () => syncUpvFeed('upv-examenes').then(syncPoliformat);

test('update_event en sincronizados: avisa justo de los campos que la sincronización pisa', async () => {
  const changes = { title: 'Otro', start: '2027-01-16T11:00', end: '2027-01-16T12:00', type: 'personal', subject: 'MIA', location: 'Casa', notes: 'mías', comments: 'repasar', done: true };
  const want = { ...changes, start: '2027-01-16T11:00:00', end: '2027-01-16T12:00:00' };
  for (const id of ['ex1', 'pf1']) {
    const before = byId(id);
    const out = JSON.parse((await call('update_event', { id, ...changes })).content[0].text);
    for (const k of Object.keys(want)) assert.strictEqual(byId(id)[k], want[k], k);
    assert.strictEqual(byId(id).uid, before.uid);
    await sync();
    const kept = Object.keys(want).filter((k) => byId(id)[k] === want[k]);
    assert.deepStrictEqual(kept, id === 'ex1' ? ['comments', 'done'] : ['subject', 'comments', 'done']);
    for (const k of Object.keys(want)) if (!kept.includes(k)) assert.match(out.aviso, new RegExp(`\\b${k}\\b`));
    assert.doesNotMatch(out.aviso.split('en comments')[0], /\bdone\b/);
  }
  assert.strictEqual(JSON.parse((await call('update_event', { id: 'ex1', comments: 'solo esto' })).content[0].text).aviso, undefined);
});

test('update_event solo cambia lo enviado y valida el resultado', async () => {
  const before = byId('ark1');
  assert.ok(!(await call('update_event', { id: 'ark1', notes: 'con agua' })).isError);
  assert.deepStrictEqual(byId('ark1'), { ...before, notes: 'con agua' });
  for (const bad of [{}, { title: '' }, { start: '2027-02-30' }, { end: '2027-01-01' }, { repeat: { days: [] } }, { url: 'https://x' }, { type: 'examen', repeat: { days: [1] } }, { allDay: false }]) assert.ok((await call('update_event', { id: 'ark1', ...bad })).isError, JSON.stringify(bad));
  assert.ok((await call('update_event', { id: 'ex1', type: 'ark', repeat: { days: [1] } })).isError);
  assert.ok((await call('update_event', { id: 'ark2@2027-01-13', title: 'x' })).isError);
  assert.ok((await call('update_event', { id: 'no-existe', title: 'x' })).isError);
  assert.deepStrictEqual(byId('ark1'), { ...before, notes: 'con agua' });
  await call('update_event', { id: 'ark1', repeat: { days: [5] } });
  assert.deepStrictEqual(byId('ark1').repeat, { days: [5] });
  await call('update_event', { id: 'ark1', repeat: null });
  assert.strictEqual(byId('ark1').repeat, null);
});

test('dos cambios a la vez sobre eventos distintos no se pisan', async () => {
  await Promise.all(['ark1', 'ark2', 'ex1', 'pf1'].map((id) => call('update_event', { id, comments: 'a la vez' })));
  for (const id of ['ark1', 'ark2', 'ex1', 'pf1']) assert.strictEqual(byId(id).comments, 'a la vez');
});

test('delete_event y restore_event en sincronizados: no vuelve solo, y al recuperarlo se queda', async () => {
  for (const [id, key] of [['ex1', 'upv-examenes:u1'], ['pf1', 'poliformat:u2']]) {
    const before = byId(id), total = events().length;
    assert.ok(!(await call('delete_event', { id })).isError);
    assert.deepStrictEqual(read('mcp-deleted.json'), [before]);
    await sync();
    assert.strictEqual(events().length, total - 1);
    assert.ok(read('config.json').deletedSyncUids.includes(key));

    assert.ok(!(await call('restore_event', { id })).isError);
    assert.deepStrictEqual(byId(id), before);
    assert.ok(!read('config.json').deletedSyncUids.includes(key));
    assert.deepStrictEqual(read('mcp-deleted.json'), []);
    await sync(); await sync();
    assert.strictEqual(events().length, total);
    assert.strictEqual(byId(id).comments, before.comments);
    assert.ok((await call('restore_event', { id })).isError); // ya no está en la papelera
  }
});

test('recuperar un examen mientras se está sincronizando no lo pierde', async () => {
  await call('delete_event', { id: 'ex1' });
  const url = 'https://www.upv.es/ical/ex', mock = global.fetch;
  global.fetch = async (u, o) => { if (u === url) await call('restore_event', { id: 'ex1' }); return mock(u, o); };
  try { await syncUpvFeed('upv-examenes'); } finally { global.fetch = mock; }
  assert.ok(byId('ex1'));
});

test('delete_event: una aparición semanal se rechaza; el id base quita la serie', async () => {
  const r = await call('delete_event', { id: 'ark2@2027-01-13' });
  assert.ok(r.isError);
  assert.match(r.content[0].text, /toda la serie/);
  const before = byId('ark2');
  assert.ok(before);
  assert.ok(!(await call('delete_event', { id: 'ark2' })).isError);
  assert.strictEqual(byId('ark2'), undefined);
  await call('restore_event', { id: 'ark2' });
  assert.deepStrictEqual(byId('ark2'), before);
});

test('ninguna herramienta llega a la configuración', async () => {
  const cfg = () => fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), before = cfg();
  for (const name of ['update_event', 'delete_event', 'restore_event', 'set_ark_done']) {
    for (const id of ['../config', '../../api/config', 'ex1/../../config', 'ex1?x=1', '..%2fconfig', 'config.json', '__proto__']) {
      const r = await call(name, { id, title: 'x', done: true });
      assert.ok(r.isError, name + id);
    }
  }
  assert.strictEqual(cfg(), before);
});

test('ni los argumentos ni las respuestas tocan claves de configuración', async () => {
  const cfg = () => fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), before = cfg();
  let out = '';
  for (const name of ['list_events', 'add_event', 'update_event', 'delete_event', 'restore_event', 'set_ark_done']) {
    const r = await call(name, { id: 'ex1', type: 'tarea', title: 'x', start: '2027-01-20', from: '2027-01-01', to: '2027-01-31', done: true, mcpToken: 'y'.repeat(40), ntfy: { topic: 'z' }, upvExamenesIcsUrl: '' });
    assert.ok(r.isError); out += JSON.stringify(r);
  }
  for (const name of ['get_config', 'set_config', 'constructor', '__proto__']) out += JSON.stringify(await (await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } })).json());
  out += JSON.stringify(await call('list_events', { from: '2027-01-01', to: '2027-12-31' }));
  assert.ok(!/secreto-ntfy|upv\.es|xxxxxxxxxxxx/.test(out));
  assert.strictEqual(cfg(), before);
});

test('set_ark_done: solo ARK; los semanales por aparición', async () => {
  assert.ok(!(await call('set_ark_done', { id: 'ark1', done: true })).isError);
  assert.strictEqual(events().find((e) => e.id === 'ark1').done, true);
  assert.ok(!(await call('set_ark_done', { id: 'ark2@2027-01-13', done: true })).isError);
  assert.deepStrictEqual(events().find((e) => e.id === 'ark2').doneDates, ['2027-01-13']);
  assert.ok((await call('set_ark_done', { id: 'ark2', done: true })).isError);
  assert.ok((await call('set_ark_done', { id: 'ex1', done: false })).isError);
  assert.strictEqual(events().find((e) => e.id === 'ex1').done, true); // como lo dejó update_event
});

test('registra cada llamada en mcp.log sin el token', () => {
  const logText = fs.readFileSync(path.join(dir, 'mcp.log'), 'utf8');
  assert.match(logText, /list_events ok/);
  assert.match(logText, /add_event error: type debe ser/);
  assert.match(logText, /update_event ok ark1 campos: notes\n/);
  assert.match(logText, /delete_event ok ex1 «Examen ALG»/);
  assert.match(logText, /401/);
  assert.ok(!logText.includes(TOKEN));
});

test('las peticiones sin clave no gastan el cupo de las válidas', async () => {
  const ping = async (token, extra) => (await fetch(url, { method: 'POST', headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) })).status;
  const anon = [];
  for (let i = 0; i < 40; i++) anon.push(await ping(i % 2 ? 'malo' : null, { 'CF-Connecting-IP': `10.0.0.${i}`, 'X-Forwarded-For': `10.0.0.${i}` })); // cambiar de IP no da cupo nuevo
  assert.strictEqual(anon.filter((c) => c === 401).length, 30);
  assert.strictEqual(anon.filter((c) => c === 429).length, 10);
  const valid = [];
  for (let i = 0; i < 31; i++) valid.push(await ping(TOKEN));
  assert.ok(valid.slice(0, 30).every((c) => c === 200));
  assert.strictEqual(valid[30], 429);
});
