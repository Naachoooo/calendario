// node --test : el manifest y los iconos de la pantalla de inicio se sirven con su content-type y su tamaño real
const test = require('node:test');
const assert = require('node:assert');
const { server } = require('../server.js');

test('manifest e iconos', async (t) => {
  t.after(() => server.close());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const get = (p) => fetch(`http://127.0.0.1:${server.address().port}${p}`);
  const res = await get('/manifest.webmanifest');
  assert.strictEqual(res.headers.get('content-type'), 'application/manifest+json');
  const icons = [...(await res.json()).icons, { src: '/apple-touch-icon.png', sizes: '180x180' }];
  for (const { src, sizes } of icons) {
    const r = await get(src), png = Buffer.from(await r.arrayBuffer());
    assert.strictEqual(r.headers.get('content-type'), 'image/png');
    assert.strictEqual(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes);
    assert.strictEqual(png[25], 2, 'RGB sin transparencia'); // tipo de color en la cabecera IHDR
  }
});
