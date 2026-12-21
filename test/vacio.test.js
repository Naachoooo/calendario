// node --test : recién clonado, sin carpeta data/ ni configuración, la app funciona y no filtra por ningún grupo
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-test-'));
const dir = process.env.DATA_DIR = path.join(base, 'data'); // no existe todavía
const { server } = require('../server.js');

test('sin data/', async (t) => {
  t.after(() => { server.close(); fs.rmSync(base, { recursive: true, force: true }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const get = (p) => fetch(url + p).then((r) => r.json());

  assert.deepStrictEqual([await get('/api/events'), await get('/api/notas'), await get('/api/avisos')], [[], {}, []]);
  const st = await get('/api/status');
  assert.strictEqual(st.myGroup, '');
  assert.strictEqual(st.poliformat.configured, false);

  const r = await fetch(url + '/api/events', { method: 'POST', body: JSON.stringify({ title: 'Regar', type: 'ark' }) });
  assert.strictEqual(r.status, 201);
  const events = JSON.parse(fs.readFileSync(path.join(dir, 'events.json'), 'utf8'));
  events.push({ id: 'g', uid: 'g', source: 'poliformat', title: 'Entrega Grupo 1A2', type: 'entrega', start: '2027-01-15' });
  fs.writeFileSync(path.join(dir, 'events.json'), JSON.stringify(events));
  assert.strictEqual((await get('/api/events')).length, 2, 'sin grupo no se oculta el de ninguno');
});
