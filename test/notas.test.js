// node --test : /api/notas valida lo que llega y lo guarda en data/notas.json (notas inventadas)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-test-'));
process.env.DATA_DIR = dir;
const { server } = require('../server.js');
const archivo = () => JSON.parse(fs.readFileSync(path.join(dir, 'notas.json'), 'utf8'));

test('API de notas', async (t) => {
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = () => fetch(`${base}/api/notas`).then((r) => r.json());
  const put = async (asig, body) => { const r = await fetch(`${base}/api/notas/${asig}`, { method: 'PUT', body: JSON.stringify(body) }); return [r.status, await r.json()]; };

  assert.deepStrictEqual(await get(), {});
  assert.deepStrictEqual(await put('aic', { p1: { v: 5.5, supuesta: false } }), [200, { p1: { v: 5.5, supuesta: false } }]);
  await put('aic', { p2: { v: 10, supuesta: true } });
  await put('cpa', { p1: { v: 0 }, p2: { v: 3.5 } });
  const bien = { aic: { p1: { v: 5.5, supuesta: false }, p2: { v: 10, supuesta: true } }, cpa: { p1: { v: 0, supuesta: false }, p2: { v: 3.5, supuesta: false } } };
  assert.deepStrictEqual(archivo(), bien);
  assert.deepStrictEqual(await get(), bien);

  for (const [asig, body, code] of [
    ['xyz', { p1: { v: 5 } }, 404], ['constructor', { p1: { v: 5 } }, 404], ['aic', { zz: { v: 5 } }, 400], ['aic', JSON.parse('{"__proto__":{"v":5}}'), 400],
    ['aic', { p1: { v: 10.01 } }, 400], ['cpa', { p1: { v: 3.6 } }, 400], ['aic', { p1: { v: -1 } }, 400], ['aic', { p1: { v: '5' } }, 400],
    ['aic', { p1: { supuesta: true } }, 400], ['aic', { p1: 5 }, 400], ['aic', { p1: null }, 400], ['aic', { p1: { v: 5, supuesta: 'no' } }, 400], ['aic', [], 400], ['aic', null, 400],
    ['aic', { p1: { v: 9 }, p2: { v: 99 } }, 400], // una mala: no se guarda ninguna
  ]) {
    const [status, { error }] = await put(asig, body);
    assert.strictEqual(status, code, JSON.stringify(body)); assert.ok(error);
  }
  assert.deepStrictEqual(archivo(), bien, 'lo rechazado no toca el archivo');

  await Promise.all([put('aic', { p1: { v: null } }), put('aic', { p2: { v: '' } }), put('cpa', { l1: { v: 1.5 } })]);
  assert.deepStrictEqual(archivo(), { aic: {}, cpa: { ...bien.cpa, l1: { v: 1.5, supuesta: false } } });
});
