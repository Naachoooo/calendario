// node --test : qué avisos de ntfy tocan en un minuto dado (hora local del PC, Europe/Madrid)
const test = require('node:test');
const assert = require('node:assert');
const { dueAlerts } = require('../server.js');

const evs = [
  { id: 'hof', title: 'Regar plantas', type: 'ark', start: '2026-12-13T18:00:00', repeat: { days: [0, 2] }, doneDates: ['2026-12-15'] },
  { id: 'agua', title: 'Comprar agua', type: 'ark', start: '2026-12-14' },
  { id: 'sinfecha', title: 'Algún día', type: 'ark', start: '' },
  { id: 'isw', title: 'ISW Caso 2', type: 'examen', start: '2026-12-15T11:30:00', location: '1G 0.1', notes: 'Temas 1-4' },
  { id: 'mem', title: 'Memoria ALG', type: 'entrega', start: '2026-12-15', allDay: true },
];
const at = (s) => dueAlerts(evs, new Date(s)).map((a) => [a.key, a.title]);

test('ARK semanal a su hora, y nada si la aparición está hecha', () => {
  assert.deepStrictEqual(at('2026-12-13T18:00:00'), [['hof@2026-12-13|ark', 'Regar plantas · 18:00']]);
  assert.deepStrictEqual(at('2026-12-15T18:01:00').filter(([k]) => k.startsWith('hof')), []);
});

test('ARK sin hora a las 9:00; hasta 15 min tarde sí, después no', () => {
  assert.deepStrictEqual(at('2026-12-14T09:15:00'), [['agua|ark', 'Comprar agua']]);
  assert.deepStrictEqual(at('2026-12-14T09:16:00'), []);
  assert.deepStrictEqual(at('2026-12-14T08:59:00'), []);
});

test('examen y entrega: el día antes a las 20:00 y 1 h antes solo si tienen hora', () => {
  assert.deepStrictEqual(at('2026-12-14T20:05:00'), [
    ['isw|dia-antes', 'Mañana: examen ISW Caso 2 · 11:30, 1G 0.1'],
    ['mem|dia-antes', 'Mañana: entrega Memoria ALG'],
  ]);
  assert.deepStrictEqual(at('2026-12-15T10:30:00'), [['isw|1h', 'En 1 h: examen ISW Caso 2 · 1G 0.1']]);
  assert.deepStrictEqual(at('2026-12-15T08:00:00'), []);
});
