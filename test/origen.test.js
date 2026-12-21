// node --test : la app solo contesta a sus direcciones (Host) y no deja escribir a otras webs (Origin)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-origen-'));
process.env.DATA_DIR = dir;
const { server } = require('../server.js');
const { createMcpServer } = require('../mcp.js');
const TOKEN = 'x'.repeat(40), MOVIL = 'mi-pc.ejemplo.ts.net:8443';
const config = () => JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
let port;
// http.request y no fetch: fetch no deja cambiar Host
const pide = (method, p, headers = {}, body) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => { let t = ''; res.on('data', (c) => { t += c; }).on('end', () => resolve({ status: res.statusCode, text: t })); });
  req.on('error', reject).end(body);
});
const crea = async (headers) => (await pide('POST', '/api/events', headers, '{"title":"x","type":"ark"}')).status;

test.before(async () => {
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ mcpToken: TOKEN, allowedHosts: [MOVIL] }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
test.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('Host: solo local con su puerto y la lista, en todas las rutas', async () => {
  for (const Host of ['evil.example', `evil.example:${port}`, 'localhost', 'localhost:1', `localhost.evil.example:${port}`, 'mi-pc.ejemplo.ts.net', 'mi-pc.ejemplo.ts.net:443', 'a b', '[']) {
    for (const p of ['/', '/app.js', '/api/events', '/api/notas', '/api/status', '/calendario.ics', '/no-existe']) assert.strictEqual((await pide('GET', p, { Host })).status, 403, `${Host} ${p}`);
    assert.strictEqual(await crea({ Host }), 403);
  }
  for (const Host of [`localhost:${port}`, `127.0.0.1:${port}`, `LOCALHOST:${port}`, MOVIL]) for (const p of ['/', '/api/events', '/calendario.ics']) assert.strictEqual((await pide('GET', p, { Host })).status, 200, `${Host} ${p}`);
  const { text } = await pide('GET', '/', { Host: 'evil.example' });
  assert.match(JSON.parse(text).error, /evil\.example.*allowedHosts.*data\/config\.json/);
});

test('Origin: para escribir, el mismo sitio o ninguno', async () => {
  const local = `localhost:${port}`;
  for (const [Host, Origin] of [[local, 'https://evil.example'], [local, 'null'], [local, ''], [local, `https://${local}`], [local, `http://127.0.0.1:${port}`], [local, `https://${MOVIL}`], [local, 'http://localhost:1'],
    [MOVIL, `http://${MOVIL}`], [MOVIL, `http://${local}`], [MOVIL, 'https://mi-pc.ejemplo.ts.net'], [MOVIL, 'null']]) {
    assert.strictEqual(await crea({ Host, Origin }), 403, `${Host} ${Origin}`);
    for (const [m, p] of [['PUT', '/api/notas/aic'], ['DELETE', '/api/events/x'], ['POST', '/api/config'], ['POST', '/api/avisos'], ['POST', '/api/sync/poliformat']]) assert.strictEqual((await pide(m, p, { Host, Origin }, m === 'DELETE' ? undefined : '{}')).status, 403, `${m} ${p}`);
  }
  assert.ok(!fs.existsSync(path.join(dir, 'events.json')), 'lo rechazado no escribe nada');
  assert.strictEqual(await crea({ Host: local, Origin: `http://${local}` }), 201);
  assert.strictEqual(await crea({ Host: MOVIL, Origin: `https://${MOVIL}` }), 201);
  assert.strictEqual(await crea({ 'Content-Type': 'application/x-www-form-urlencoded' }), 201, 'curl --data-binary, sin Origin');
});

test('allowedHosts no se cambia ni se ve por la API', async () => {
  assert.strictEqual((await pide('POST', '/api/config', {}, JSON.stringify({ allowedHosts: ['evil.example'], myGroup: '' }))).status, 200);
  assert.deepStrictEqual(config().allowedHosts, [MOVIL]);
  assert.ok(!/allowedHosts|ts\.net/.test((await pide('GET', '/api/status')).text));
  const buena = config();
  for (const allowedHosts of ['evil.example', null, {}, [null, '']]) { // mal escrita: solo local, sin caerse
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ ...buena, allowedHosts }));
    assert.strictEqual((await pide('GET', '/', { Host: 'evil.example' })).status, 403);
    assert.strictEqual((await pide('GET', '/')).status, 200);
  }
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(buena));
});

test('una petición mal formada no tumba la app', async () => {
  const sinHost = await new Promise((r) => { let t = ''; const s = net.connect(port, '127.0.0.1', () => s.write('GET / HTTP/1.0\r\n\r\n')); s.on('data', (c) => { t += c; }).on('close', () => r(t)); });
  assert.match(sinHost, /^HTTP\/1\.1 403/);
  assert.strictEqual((await pide('GET', '//')).status, 500);
  assert.strictEqual((await pide('GET', '/')).status, 200);
});

test('el conector MCP lee y escribe', async (t) => {
  const mcp = createMcpServer({ appUrl: `http://127.0.0.1:${port}/api`, dataDir: dir });
  t.after(() => mcp.close());
  await new Promise((r) => mcp.listen(0, '127.0.0.1', r));
  const call = async (name, args) => (await (await fetch(`http://127.0.0.1:${mcp.address().port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  const ev = JSON.parse((await call('add_event', { type: 'tarea', title: 'Leer', start: '2027-01-20' })).content[0].text);
  for (const [name, args] of [['list_events', { from: '2027-01-20', to: '2027-01-20' }], ['update_event', { id: ev.id, notes: 'p. 4' }], ['delete_event', { id: ev.id }], ['restore_event', { id: ev.id }], ['list_pending_notices', {}], ['get_grades', {}]]) assert.ok(!(await call(name, args)).isError, name);
});
