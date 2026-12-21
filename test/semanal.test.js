// node --test : recordatorios ARK semanales
const test = require('node:test');
const assert = require('node:assert');
const { expandWeekly, buildIcs } = require('../server.js');

const hof = { id: 'x', title: 'Regar plantas', type: 'ark', start: '2026-12-13T18:00:00', repeat: { days: [0, 2, 4, 5] }, doneDates: ['2026-12-15'] };

test('una aparición por cada día que toca, desde su fecha, con su hecho', () => {
  const o = expandWeekly(hof, '2026-12-01', '2026-12-20');
  assert.deepStrictEqual(o.map((x) => x.start), ['2026-12-13T18:00:00', '2026-12-15T18:00:00', '2026-12-17T18:00:00', '2026-12-18T18:00:00', '2026-12-20T18:00:00']);
  assert.deepStrictEqual(o.map((x) => x.done), [false, true, false, false, false]);
  assert.strictEqual(o[0].id, 'x@2026-12-13');
  assert.strictEqual(o[0].repeatOf, 'x');
});

test('sin fecha: todo el día, desde el rango pedido', () => {
  assert.deepStrictEqual(expandWeekly({ ...hof, start: '' }, '2026-12-14', '2026-12-15').map((x) => [x.start, x.allDay]), [['2026-12-15', true]]);
});

test('el .ics lleva una sola entrada con la regla semanal', () => {
  const ics = buildIcs([hof]);
  assert.match(ics, /DTSTART:20261213T180000\r\nRRULE:FREQ=WEEKLY;BYDAY=SU,TU,TH,FR/);
  assert.strictEqual(ics.match(/BEGIN:VEVENT/g).length, 1);
});
