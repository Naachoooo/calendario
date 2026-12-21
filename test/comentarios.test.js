// node --test : un comentario guardado con PUT sobrevive a resincronizar PoliformaT y el horario UPV
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-test-'));
process.env.DATA_DIR = dir;
const { server, syncPoliformat, syncUpvFeed } = require('../server.js');
const events = () => JSON.parse(fs.readFileSync(path.join(dir, 'events.json'), 'utf8'));

const ics = (uid, title) => `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:${uid}\nSUMMARY:${title}\nDTSTART:20261218T090000\nEND:VEVENT\nEND:VCALENDAR\n`;
const feeds = { 'https://poliformat.upv.es/ical/x': ics('pf-1', 'ALG - Entrega práctica 2'), 'https://www.upv.es/ical/clases': ics('cl-1', 'Álgebra') };
const realFetch = global.fetch; // las URLs iCal se simulan; el servidor local de la prueba va por la red de verdad
global.fetch = async (url, opts) => (url in feeds ? { ok: true, status: 200, text: async () => feeds[url] } : realFetch(url, opts));

test('los comentarios no se pierden al resincronizar', async (t) => {
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ poliformatIcsUrl: 'https://poliformat.upv.es/ical/x', upvClasesIcsUrl: 'https://www.upv.es/ical/clases', myGroup: '' }));
  await syncPoliformat(); await syncUpvFeed('upv-clases');

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const put = (id, body) => fetch(`${base}/api/events/${id}`, { method: 'PUT', body: JSON.stringify(body) }).then((r) => r.json());
  for (const e of events()) {
    const saved = await put(e.id, { comments: `nota ${e.uid}` });
    assert.strictEqual(saved.comments, `nota ${e.uid}`);
    assert.ok(Date.parse(saved.commentsAt), 'commentsAt lo pone el servidor');
  }
  assert.ok((await put(events()[0].id, { comments: 42 })).error, 'un comentario que no es texto se rechaza');

  feeds['https://poliformat.upv.es/ical/x'] = ics('pf-1', 'ALG - Entrega práctica 2 (cambiada)');
  await syncPoliformat(); await syncUpvFeed('upv-clases');
  const after = events();
  assert.strictEqual(after.length, 2);
  assert.strictEqual(after.find((e) => e.uid === 'pf-1').title, 'ALG - Entrega práctica 2 (cambiada)', 'la resincronización sí actualiza');
  for (const e of after) assert.strictEqual(e.comments, `nota ${e.uid}`);
});
