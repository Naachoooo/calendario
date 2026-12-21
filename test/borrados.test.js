// node --test : un evento de PoliformaT borrado con DELETE no vuelve al resincronizar
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-test-'));
process.env.DATA_DIR = dir;
const { server, syncPoliformat } = require('../server.js');
const events = () => JSON.parse(fs.readFileSync(path.join(dir, 'events.json'), 'utf8'));

const vevent = (uid, title) => `BEGIN:VEVENT\nUID:${uid}\nSUMMARY:${title}\nDTSTART:20261218T090000\nEND:VEVENT\n`;
const ICS_URL = 'https://poliformat.upv.es/ical/x';
const ics = `BEGIN:VCALENDAR\n${vevent('pf-1', 'ALG - Entrega 1')}${vevent('pf-2', 'ALG - Entrega 2')}END:VCALENDAR\n`;
const realFetch = global.fetch;
global.fetch = async (url, opts) => (url === ICS_URL ? { ok: true, status: 200, text: async () => ics } : realFetch(url, opts));

test('lo borrado de PoliformaT se queda borrado', async (t) => {
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ poliformatIcsUrl: ICS_URL, myGroup: '' }));
  await syncPoliformat();
  assert.strictEqual(events().length, 2);

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const id = events().find((e) => e.uid === 'pf-1').id;
  const r = await fetch(`http://127.0.0.1:${server.address().port}/api/events/${id}`, { method: 'DELETE' });
  assert.strictEqual(r.status, 200);

  await syncPoliformat();
  assert.deepStrictEqual(events().map((e) => e.uid), ['pf-2'], 'pf-1 no vuelve; pf-2 sigue');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).deletedSyncUids, ['poliformat:pf-1']);
});
