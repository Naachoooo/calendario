// node --test : los ARK se marcan hechos solos al pasar su hora (hora local del PC, Europe/Madrid)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-ark-'));
process.env.DATA_DIR = dir;
const { server, autoDoneArks, checkArks, checkNtfy } = require('../server.js');
const write = (f, v) => fs.writeFileSync(path.join(dir, f), JSON.stringify(v));
const events = () => JSON.parse(fs.readFileSync(path.join(dir, 'events.json'), 'utf8'));
const sent = [];
const ntfy = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; sent.push(JSON.parse(b).title); res.end('{}'); });
let base;
test.before(async () => {
  for (const s of [server, ntfy]) await new Promise((r) => s.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/api/events`;
  write('config.json', { myGroup: '', ntfy: { topic: 'prueba', server: `http://127.0.0.1:${ntfy.address().port}` } });
});
test.after(() => { server.close(); ntfy.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const put = async (id, body) => (await fetch(`${base}/${id}`, { method: 'PUT', body: JSON.stringify(body) })).json();
const tick = async (s) => { await checkNtfy(new Date(s)); checkArks(new Date(s)); };
const ark = (o) => ({ id: 'a', title: 'A', type: 'ark', done: false, ...o });
const run = (e, s) => { autoDoneArks([e], new Date(s)); return e; };

test('con hora: sale el aviso y, pasados 15 min, queda hecho; al moverlo avisa otra vez', async () => {
  write('events.json', [ark({ start: '2026-12-14T18:00:00' })]);
  await tick('2026-12-14T17:59:30');
  assert.deepStrictEqual([sent.length, events()[0].done], [0, false]);
  await tick('2026-12-14T18:00:30');
  await tick('2026-12-14T18:15:00');
  assert.deepStrictEqual([sent, events()[0].done], [['A · 18:00'], false]);
  await tick('2026-12-14T18:15:30');
  assert.strictEqual(events()[0].done, true);
  write('events.json', [{ ...events()[0], start: '2026-12-14T20:00:00' }]); // editado a mano en el fichero
  await tick('2026-12-14T18:20:00');
  assert.strictEqual(events()[0].done, false);
  await tick('2026-12-14T20:00:30');
  assert.deepStrictEqual(sent, ['A · 18:00', 'A · 20:00']);
});

test('día completo: al acabar el día; sin fecha y otros tipos: nunca', () => {
  assert.strictEqual(run(ark({ start: '2026-12-14', allDay: true }), '2026-12-14T23:59:59').done, false);
  assert.strictEqual(run(ark({ start: '2026-12-14', allDay: true }), '2026-12-15T00:00:00').done, true);
  const others = [ark({ start: '' }), ...['examen', 'entrega', 'tarea', 'estudio'].map((type) => ark({ type, start: '2026-12-01T10:00:00' }))];
  const before = structuredClone(others);
  assert.strictEqual(autoDoneArks(others, new Date('2027-12-15T00:00:00')), false);
  assert.deepStrictEqual(others, before);
});

test('semanal: todas las pasadas (PC apagado incluido), las futuras no, y lo desmarcado se respeta', () => {
  const e = run(ark({ start: '2026-12-13T18:00:00', repeat: { days: [0, 2, 4, 5] } }), '2026-12-18T18:10:00');
  assert.deepStrictEqual(e.doneDates, ['2026-12-13', '2026-12-15', '2026-12-17']);
  e.doneDates = ['2026-12-13', '2026-12-17'];
  run(e, '2026-12-18T18:16:00');
  assert.deepStrictEqual(e.doneDates, ['2026-12-13', '2026-12-17', '2026-12-18']);
  e.start = '2026-12-13T21:00:00'; // la de hoy pasa a ser más tarde: pendiente otra vez
  assert.deepStrictEqual(run(e, '2026-12-18T18:17:00').doneDates, ['2026-12-13', '2026-12-17']);
  assert.deepStrictEqual(run(e, '2026-12-18T21:16:00').doneDates, ['2026-12-13', '2026-12-17', '2026-12-18']);
});

test('semanal sin fecha: cuenta desde el primer día que se ve', () => {
  const e = run(ark({ start: '', repeat: { days: [2] } }), '2026-12-15T10:00:00');
  assert.strictEqual(e.doneDates, undefined);
  assert.deepStrictEqual(run(e, '2026-12-23T10:00:00').doneDates, ['2026-12-15', '2026-12-22']);
});

test('desmarcado a mano no se vuelve a marcar; con fecha futura queda pendiente y se marca al pasar', async () => {
  write('events.json', [ark({ start: '2020-01-10T18:00' })]);
  checkArks();
  for (const q of ['', '?from=2020-01-10&to=2020-01-10']) assert.strictEqual((await (await fetch(base + q)).json())[0].done, true);
  await put('a', { done: false });
  await put('a', { title: 'B', start: '2020-01-10T18:00:00' }); // editar el título desde la web
  checkArks();
  assert.strictEqual(events()[0].done, false);
  await put('a', { done: true });
  assert.strictEqual((await put('a', { start: '2099-01-10T18:00:00' })).done, false);
  checkArks();
  assert.strictEqual(events()[0].done, false);
  checkArks(new Date('2099-01-10T18:16:00'));
  assert.strictEqual(events()[0].done, true);
});

test('marcado a mano antes de su hora sigue hecho', async () => {
  write('events.json', [ark({ start: '2099-01-10T18:00:00' })]);
  await put('a', { done: true });
  checkArks();
  assert.strictEqual(events()[0].done, true);
});
