// node --test : avisos para Muse, resumen de una asignatura y sus herramientas MCP (notas inventadas)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-avisos-'));
process.env.DATA_DIR = dir;
const { server } = require('../server.js');
const { createMcpServer } = require('../mcp.js');
const { resumen } = require('../public/criterios.js');
const TOKEN = 'x'.repeat(40);
const file = (f) => path.join(dir, f);
const reales = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { v, supuesta: false }]));

test('resumen: una sola prueba pendiente, en su escala', () => {
  assert.strictEqual(resumen('cpa', reales({ p1: 2, l1: 0.75, l2: 0.75 })), [
    'CPA · Computación Paralela',
    'Nota asegurada: 3,50. Máximo posible: 7,00.',
    'Solo queda: Examen bloque 2 MPI.',
    'Necesitas (sobre 10):',
    '- Para un 5: 4,29 (1,50 de 3,5 puntos)',
    '- Para un 6: 7,15 (2,50 de 3,5 puntos)',
    '- Para un 7: 10,00 (3,50 de 3,5 puntos)',
    'Imposible sin recuperar: 8 y 9.',
  ].join('\n'));
});

test('resumen: las supuestas cuentan como pendientes', () => {
  const notas = reales({ p1: 6 });
  assert.strictEqual(resumen('aic', { ...notas, p2: { v: 10, supuesta: true } }), resumen('aic', notas));
  assert.match(resumen('aic', notas), /asegurada: 2,40\. .*\nQuedan 3 pruebas: Parcial 2 teoría, Prácticas 1, Prácticas 2\.\nNecesitas en cada una de las pendientes/);
  assert.match(resumen('aic'), /asegurada: 0,00\. Máximo posible: 10,00/);
});

test('resumen: mínimos que obligan o ya incumplidos', () => {
  const obliga = resumen('aic', reales({ p1: 10, l1: 10, l2: 10 }));
  assert.match(obliga, /asegurada: 6,00 \(si no fallas los mínimos que quedan\)/);
  assert.match(obliga, /- Para un 5: 3,50 \(te obliga el mínimo: Parcial 2 teoría, 3,50 de 10\)/);
  assert.match(obliga, /- Para un 9: 7,50$/m);
  const mal = resumen('bda', reales({ p1: 1 }));
  assert.match(mal, /Máximo posible: 4,00/);
  assert.match(mal, /Mínimo incumplido: P1, tienes 1,00 de 4 y hacen falta 1,20 de 4\. Tendrías que recuperar\./);
  assert.match(mal, /Imposible sin recuperar: 5, 6, 7, 8 y 9\.$/);
});

test('resumen: nada pendiente', () => {
  const r = resumen('aic', reales({ p1: 6, p2: 5, l1: 8, l2: 9 }));
  assert.match(r, /Nota final: 6,10\. No queda nada pendiente\.\nYa tienes el 5 y 6\.\nImposible sin recuperar: 7, 8 y 9\.$/);
});

// hace `min` minutos que se ofrecieron: para no esperar
const envejece = (min) => fs.writeFileSync(file('avisos.json'), JSON.stringify(JSON.parse(fs.readFileSync(file('avisos.json'), 'utf8'))
  .map((a) => (a.ofrecido ? { ...a, ofrecido: a.ofrecido.map((f) => new Date(Date.parse(f) - min * 60000).toISOString()) } : a))));

test('avisos: API y herramientas MCP', async (t) => {
  fs.writeFileSync(file('config.json'), JSON.stringify({ mcpToken: TOKEN }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  let conector, url;
  const conecta = async () => { // cada conector empieza con el cupo a cero
    conector?.close();
    conector = createMcpServer({ appUrl: base, dataDir: dir });
    await new Promise((r) => conector.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${conector.address().port}/mcp`;
  };
  await conecta();
  t.after(() => { server.close(); conector.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const post = async (body, p = '/avisos') => { const r = await fetch(base + p, { method: 'POST', body: JSON.stringify(body) }); return [r.status, await r.json()]; };
  const lista = () => fetch(`${base}/avisos`).then((r) => r.json());
  const rpc = (name, args, token = TOKEN) => fetch(url, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  const call = async (name, args = {}) => { const { result } = await (await rpc(name, args)).json(); return result.isError ? result : JSON.parse(result.content[0].text); };
  const log = () => { try { return fs.readFileSync(file('mcp.log'), 'utf8'); } catch { return ''; } };

  const notas = JSON.stringify({ cpa: { ...reales({ p1: 2, l1: 0.75 }), l2: { v: 1.5, supuesta: true } } });
  fs.writeFileSync(file('notas.json'), notas);
  let a, b;

  await t.test('crear: con asignatura, sin ella y con la clave repetida', async () => {
    assert.deepStrictEqual(await lista(), []);
    let status;
    [status, a] = await post({ clave: 'n1', texto: ' Ha salido la nota. ', asignatura: 'cpa' });
    assert.strictEqual(status, 201);
    assert.strictEqual(a.texto, `Ha salido la nota.\n\n${resumen('cpa', JSON.parse(notas).cpa)}`);
    assert.strictEqual(a.enviado, null);
    [status, b] = await post({ clave: 'n2', texto: 'Sin asignatura' });
    assert.deepStrictEqual([status, b.texto], [201, 'Sin asignatura']);
    assert.deepStrictEqual(await post({ clave: 'n1', texto: 'Otro texto' }), [200, a]);
    const vez = await Promise.all([1, 2, 3].map(() => post({ clave: 'n3', texto: 'A la vez' })));
    assert.strictEqual(new Set(vez.map(([, x]) => x.id)).size, 1);
    await post({ ids: [vez[0][1].id] }, '/avisos/confirmar');
    for (const mal of [null, [], {}, { clave: 'x' }, { texto: 'x' }, { clave: ' ', texto: 'x' }, { clave: 5, texto: 'x' }, { clave: 'x', texto: 'x'.repeat(2001) }, { clave: 'x', texto: 'x', asignatura: 'xyz' }, { clave: 'x', texto: 'x', asignatura: 'constructor' }, { clave: 'x', texto: 'x', asignatura: ['cpa'] }]) {
      assert.strictEqual((await post(mal))[0], 400, JSON.stringify(mal));
    }
    assert.strictEqual((await lista()).length, 3);
  });

  await t.test('sin clave, 401 en las tres herramientas', async () => {
    for (const name of ['list_pending_notices', 'confirm_notices', 'get_grades']) for (const token of [null, 'malo']) {
      const r = await rpc(name, { ids: [a.id] }, token);
      assert.deepStrictEqual([r.status, await r.text()], [401, '']);
    }
    assert.strictEqual((await lista()).filter((x) => !x.enviado).length, 2);
  });

  await t.test('se ofrecen otra vez a los 5 minutos; confirmar los quita, y repetirlo no falla', async () => {
    const p = await call('list_pending_notices');
    assert.deepStrictEqual(p.map((x) => [x.id, x.texto]), [[a.id, a.texto], [b.id, b.texto]]);
    assert.deepStrictEqual(Object.keys(p[0]), ['id', 'texto', 'fecha']);
    assert.match(p[0].fecha, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
    assert.deepStrictEqual(await call('list_pending_notices'), [], 'no se repite antes de 5 minutos');
    envejece(4);
    assert.deepStrictEqual(await call('list_pending_notices'), []);
    envejece(2);
    assert.deepStrictEqual(await call('confirm_notices', { ids: [a.id, 'no-existe'] }), { confirmados: [a.id], desconocidos: ['no-existe'] });
    const enviado = (await lista())[0].enviado;
    assert.ok(enviado);
    assert.deepStrictEqual((await call('confirm_notices', { ids: [a.id] })).confirmados, [a.id]);
    assert.strictEqual((await lista())[0].enviado, enviado, 'conserva la primera fecha');
    assert.deepStrictEqual((await call('list_pending_notices')).map((x) => x.id), [b.id]);
    const [status, otra] = await post({ clave: 'n1', texto: 'Otra vez' });
    assert.deepStrictEqual([status, otra.id, otra.enviado], [200, a.id, enviado], 'ya enviado: no se crea otro');
    for (const ids of [undefined, [], 'x', [1]]) assert.ok((await call('confirm_notices', { ids })).isError);
  });

  await t.test('sin confirmar, sale dos veces y ya no más; los antiguos valen igual', async () => {
    const ba = (await lista()).find((x) => x.id === b.id);
    assert.deepStrictEqual([ba.enviado, ba.ofrecido.length], [null, 2]);
    envejece(600);
    assert.deepStrictEqual(await call('list_pending_notices'), []);
    assert.strictEqual((await post({ clave: 'n2', texto: 'Otra vez' }))[0], 200);
    const viejo = { id: 'viejo', clave: 'v', texto: 'Aviso antiguo', creado: '2026-12-01T10:00:00.000Z', enviado: null }; // sin `ofrecido`
    const antes = fs.readFileSync(file('avisos.json'), 'utf8');
    fs.writeFileSync(file('avisos.json'), JSON.stringify([...JSON.parse(antes), viejo, { ...viejo, id: 'viejo2', enviado: viejo.creado }]));
    const veces = await Promise.all([1, 2, 3].map(() => call('list_pending_notices')));
    assert.deepStrictEqual(veces.flat().map((x) => x.id), ['viejo'], 'tres consultas a la vez: una sola oferta');
    // deja b como recién creado para lo que sigue
    fs.writeFileSync(file('avisos.json'), JSON.stringify(JSON.parse(antes).map(({ ofrecido, ...x }) => x)));
  });

  await t.test('get_grades: solo lee y distingue las supuestas', async () => {
    const [cpa, ...resto] = await call('get_grades', { subject: 'cpa' });
    assert.strictEqual(resto.length, 0);
    assert.strictEqual(cpa.resumen, resumen('cpa', JSON.parse(notas).cpa));
    assert.deepStrictEqual(cpa.notas.map((n) => [n.prueba, n.nota, n.sobre, n.supuesta]), [['Examen bloque 1 OpenMP', 2, 3.5, false], ['Práctica 1', 0.75, 1.5, false], ['Práctica 2', 1.5, 1.5, true]]);
    assert.deepStrictEqual((await call('get_grades')).map((x) => x.subject), ['aic', 'bda', 'cpa', 'isw', 'sin', 'tsr']);
    for (const mal of [{ subject: 'xyz' }, { subject: '__proto__' }, { subject: ['cpa'] }, { subject: 'cpa', v: 10 }]) assert.ok((await call('get_grades', mal)).isError);
    assert.strictEqual(fs.readFileSync(file('notas.json'), 'utf8'), notas);
  });

  await t.test('consultar una y otra vez no llena mcp.log, que no lleva textos', async () => {
    await conecta();
    await call('list_pending_notices');
    const antes = log();
    for (let i = 0; i < 20; i++) await call('list_pending_notices'); // el mismo pendiente
    await call('confirm_notices', { ids: [b.id] });
    const luego = log();
    for (let i = 0; i < 5; i++) assert.deepStrictEqual(await call('list_pending_notices'), []);
    assert.strictEqual(log(), luego);
    assert.strictEqual(luego.slice(antes.length).trim().split('\n').length, 1); // solo la confirmación
    assert.match(luego, /list_pending_notices ok \(1 avisos\)\n.*confirm_notices ok 1 confirmados, 0 desconocidos\n$/);
    assert.ok(!/Sin asignatura|Ha salido|asegurada/.test(luego));
  });

  await t.test('sobreviven a un reinicio', async () => {
    // otro proceso, con la misma carpeta de datos
    const r = spawnSync(process.execPath, ['-e', `const { server } = require('./server.js');
      server.listen(0, '127.0.0.1', async () => { console.log(await (await fetch('http://127.0.0.1:' + server.address().port + '/api/avisos')).text()); process.exit(); });`],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' });
    assert.deepStrictEqual(JSON.parse(r.stdout), await lista());
    assert.ok(!fs.existsSync(file('avisos.json.tmp')));
  });

  await t.test('un archivo dañado da error y no se pisa', async () => {
    fs.writeFileSync(file('avisos.json'), '[{"id":');
    assert.strictEqual((await post({ clave: 'n9', texto: 'x' }))[0], 500);
    assert.ok((await call('list_pending_notices')).isError);
    assert.strictEqual(fs.readFileSync(file('avisos.json'), 'utf8'), '[{"id":');
  });
});
