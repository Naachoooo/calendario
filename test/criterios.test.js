// node --test : fórmulas, mínimos y objetivos de la página Notas (todas las notas son inventadas)
const test = require('node:test');
const assert = require('node:assert');
const { ASIGNATURAS, OBJETIVOS, final, maximo, objetivo, incumplidos, pendientes } = require('../public/criterios.js');
const eq = assert.strictEqual;
const todas = (asig, x) => Object.fromEntries(ASIGNATURAS[asig].pruebas.map((p) => [p.id, x * p.escala / 10]));
const quedan = (asig, notas, meta) => { const { estado, x, puntos, minimos } = objetivo(asig, notas, meta); return [estado, x, puntos, minimos?.map((m) => m.nombre)]; };

test('con un 10 en todo sale un 10 y sin notas, 0 asegurado y 10 de máximo', () => {
  for (const asig of Object.keys(ASIGNATURAS)) {
    eq(final(asig, todas(asig, 10)), 10, asig);
    eq(final(asig, {}), 0); eq(maximo(asig, {}), 10);
    eq(ASIGNATURAS[asig].pruebas.reduce((s, p) => s + p.peso, 0), 100);
  }
});

test('fórmulas', () => {
  eq(final('aic', { p1: 6, p2: 5, l1: 8, l2: 9 }), 6.1);
  eq(final('bda', { c1: 0.5, p1: 2, p2: 1.5, pl1: 0.8, plc1: 0.1, plc2: 0.2, plc3: 0.1, plc4: 0.2, plc5: 0.1, plc6: 0.05 }), 5.55);
  eq(final('cpa', { p1: 2, p2: 1.5, l1: 1, l2: 1.2 }), 5.7);
  eq(final('isw', { ex: 5, e1: 6, e2: 7, c1: 8, c2: 4, co: 9 }), 6.2);
});

test('SIN no es lineal: la práctica resta peso al examen', () => {
  eq(final('sin', { a1: 1, a2: 3 }), 4.2); // 1 + 0,8 · 4
  eq(final('sin', { a2: 3.75, a4: 3.75 }), 10); // sin prácticas aún se llega al 10
  eq(final('sin', { a1: 1.25, a2: 1.5, a3: 0.5, a4: 2.25 }), 1.25 + 0.75 * 2 + 0.5 + 0.9 * 3);
});

test('TSR: la mejor de las dos fórmulas', () => {
  eq(final('tsr', { p1: 8, p2: 6, oa: 2, ol: 3 }), 7); // solo parciales
  eq(final('tsr', { p1: 5, p2: 5, oa: 10, ol: 9 }), 5.9); // con observación
});

test('mínimos incumplidos', () => {
  eq(final('aic', { p1: 3.4, p2: 9, l1: 10, l2: 10 }), 4.5);
  eq(final('aic', { p1: 3.5, p2: 4.4, l1: 10, l2: 10 }), 4.5, 'media de 3,95');
  eq(final('aic', { p1: 3.5, p2: 4.5, l1: 10, l2: 10 }), 5.2, 'mínimos justos');
  eq(final('aic', { p1: 1, p2: 2, l1: 5, l2: 5 }), 2.2, 'por debajo del tope no cambia');
  const bda = { ...todas('bda', 10), p1: 1.19 };
  eq(final('bda', bda), 4); eq(final('bda', { ...bda, p1: 0.39 }), 3); eq(final('bda', { ...bda, p1: 1.2 }), 7.2);
  eq(final('bda', { ...todas('bda', 0), p1: 1, p2: 2.5 }), 3.5, 'suma < 4: se queda la suma');
  eq(final('cpa', { p1: 3.5, p2: 1.39, l1: 1, l2: 1 }), 4); eq(final('cpa', { p1: 3.5, p2: 0.3, l1: 1, l2: 1 }), 3);
  eq(final('tsr', { p1: 10, p2: 2.9, oa: 9, ol: 9 }), 4); eq(final('tsr', { p1: 10, p2: 0.9, oa: 9, ol: 9 }), 3);
  const isw = { ex: 8, e1: 8, e2: 8, c1: 8, c2: 8, co: 8 };
  eq(final('isw', { ...isw, ex: 3.5 }), 4); eq(final('isw', { ...isw, ex: 2.9 }), 3);
  eq(final('isw', { ...isw, e1: 1, e2: 4.5 }), 4, 'entrega final bien, proyecto 3,625');
  eq(final('isw', { ...isw, e1: 4, e2: 4 }), 6.4);
});

test('lo pendiente no incumple mínimos', () => {
  eq(final('tsr', { p1: 10, oa: 10 }), 5);
  assert.deepStrictEqual(incumplidos('aic', { p1: 3.6 }), []); // la media se mira con los dos parciales
  eq(incumplidos('aic', { p1: 3 })[0].nombre, 'Parcial 1 teoría');
});

test('objetivos: conseguido, imposible y límite exacto', () => {
  assert.deepStrictEqual(quedan('aic', {}, 5), ['necesitas', 5, undefined, []]);
  for (const asig of ['bda', 'cpa', 'isw', 'tsr']) for (const meta of OBJETIVOS) eq(objetivo(asig, {}, meta).x, meta, `${asig} ${meta}`);
  eq(objetivo('aic', { p1: 7, p2: 7 }, 5).estado, 'tienes');
  eq(objetivo('aic', { p1: 5, p2: 5, l1: 5, l2: 5 }, 5).estado, 'tienes');
  eq(objetivo('aic', { p1: 5, p2: 4.99, l1: 5, l2: 5 }, 5).estado, 'imposible');
  eq(objetivo('aic', { p1: 4, l1: 5, l2: 5 }, 9).estado, 'imposible');
  eq(objetivo('bda', { p1: 1 }, 5).estado, 'imposible', 'mínimo ya incumplido');
  eq(maximo('bda', { p1: 1 }), 4);
  eq(objetivo('aic', { p1: 5, l1: 5, l2: 5 }, 5).x, 5);
});

test('última prueba: puntos en su escala', () => {
  // faltan 1,5 puntos de 3,5: 4,2857… sobre 10
  assert.deepStrictEqual(quedan('cpa', { p1: 2, l1: 0.75, l2: 0.75 }, 5), ['necesitas', 4.29, 1.5, []]);
  eq(objetivo('cpa', { p1: 2, l1: 0.75 }, 5).puntos, undefined);
});

test('obligado por un mínimo', () => {
  assert.deepStrictEqual(quedan('aic', { p1: 8, l1: 10, l2: 10 }, 5), ['necesitas', 3.5, 3.5, ['Parcial 2 teoría']]);
  assert.deepStrictEqual(quedan('tsr', { p1: 10, oa: 10, ol: 10 }, 6), ['necesitas', 3, 3, ['Parcial 2']]); // sin mínimo ya lo tendría
  assert.deepStrictEqual(quedan('tsr', { p1: 10, oa: 10, ol: 10 }, 8), ['necesitas', 5, 5, []]);
});

test('la nota pedida llega al objetivo y una centésima menos no', () => {
  let semilla = 7;
  const azar = () => (semilla = semilla * 16807 % 2147483647) / 2147483647;
  for (const asig of Object.keys(ASIGNATURAS)) for (let i = 0; i < 400; i++) {
    const notas = {};
    for (const p of ASIGNATURAS[asig].pruebas) if (azar() < 0.6) notas[p.id] = Math.round((0.3 + 0.7 * azar()) * p.escala * 100) / 100;
    const faltan = pendientes(asig, notas);
    const con = (x) => final(asig, { ...notas, ...Object.fromEntries(faltan.map((p) => [p.id, x * p.escala / 10])) });
    for (const meta of OBJETIVOS) {
      const o = objetivo(asig, notas, meta), donde = `${asig} ${meta} ${JSON.stringify(notas)}`;
      if (o.estado === 'imposible') assert.ok(con(10) < meta, donde);
      else if (o.estado === 'tienes') assert.ok(con(0) >= meta, donde);
      else {
        assert.ok(con(o.x) >= meta && con(o.x - 0.01) < meta, donde);
        if (faltan.length === 1) assert.ok(final(asig, { ...notas, [faltan[0].id]: o.puntos }) >= meta, donde);
      }
    }
  }
});
