// Criterios de evaluación 2026-27 (guías docentes de la UPV) y cálculo de notas. Funciones puras:
// lo cargan la página (script normal), server.js (para validar) y las pruebas.
// `peso` en % de la nota final; los mínimos, sobre 10. `notas` = { idPrueba: puntos en su escala }; si falta, está pendiente.
const prueba = (id, nombre, peso, escala = 10, pesoTexto) => ({ id, nombre, peso, escala, pesoTexto });
const ASIGNATURAS = {
  aic: {
    nombre: 'Arquitectura e Ingeniería de Computadores', codigo: 11553,
    pruebas: [prueba('p1', 'Parcial 1 teoría', 40), prueba('p2', 'Parcial 2 teoría', 40), prueba('l1', 'Prácticas 1', 10), prueba('l2', 'Prácticas 2', 10)],
    minimos: [{ nombre: 'Parcial 1 teoría', de: ['p1'], min: 3.5 }, { nombre: 'Parcial 2 teoría', de: ['p2'], min: 3.5 }, { nombre: 'Media de los parciales', de: ['p1', 'p2'], min: 4 }],
    tope: 4.5,
    criterios: ['Mínimos: 3,5 en cada parcial y 4 de media entre los dos.', 'Si no los cumples, la nota final es como mucho 4,5.', 'Recuperables: solo los parciales. Cuenta la mejor nota.'],
  },
  bda: {
    nombre: 'Bases de Datos y Sistemas de Información', codigo: 11548,
    pruebas: [prueba('c1', 'C1', 10, 1), prueba('p1', 'P1', 40, 4), prueba('p2', 'P2', 30, 3), prueba('pl1', 'PL1', 10, 1),
      prueba('plc1', 'PLC1', 2, 0.2), prueba('plc2', 'PLC2', 2, 0.2), prueba('plc3', 'PLC3', 2, 0.2), prueba('plc4', 'PLC4', 2, 0.2), prueba('plc5', 'PLC5', 1, 0.1), prueba('plc6', 'PLC6', 1, 0.1)],
    minimos: [{ nombre: 'P1', de: ['p1'], min: 3 }, { nombre: 'P2', de: ['p2'], min: 3 }],
    suelo: 1,
    criterios: ['Se suman los puntos de todas las pruebas.', 'Mínimos: 1,2 puntos en P1 y 0,9 en P2 (el 30 %).',
      'Si fallas un mínimo y la suma llega a 4, la nota final es 4; o 3 si en P1 o P2 no llegas al 10 %.', 'Recuperables: C1, P1, P2 y PL1. La nota nueva sustituye a la anterior, aunque baje.'],
  },
  cpa: {
    nombre: 'Computación Paralela', codigo: 11549,
    pruebas: [prueba('p1', 'Examen bloque 1 OpenMP', 35, 3.5), prueba('p2', 'Examen bloque 2 MPI', 35, 3.5), prueba('l1', 'Práctica 1', 15, 1.5), prueba('l2', 'Práctica 2', 15, 1.5)],
    minimos: [{ nombre: 'Examen bloque 1 OpenMP', de: ['p1'], min: 4 }, { nombre: 'Examen bloque 2 MPI', de: ['p2'], min: 4 }],
    suelo: 1,
    criterios: ['Se suman los puntos de todas las pruebas.', 'Mínimo: 1,4 puntos en cada examen.',
      'Si fallas un mínimo y la suma llega a 4, la nota final es 4; o 3 si en algún examen no llegas al 10 %.', 'Recuperables: solo los exámenes. La nota nueva sustituye a la anterior.'],
  },
  isw: {
    nombre: 'Ingeniería del Software', codigo: 11555,
    pruebas: [prueba('ex', 'Examen', 40), prueba('e1', 'Entrega 1 del proyecto', 10), prueba('e2', 'Entrega final del proyecto', 30),
      prueba('c1', 'Caso 1', 5), prueba('c2', 'Caso 2', 5), prueba('co', 'Vídeo y coevaluación', 10)],
    minimos: [{ nombre: 'Examen', de: ['ex'], min: 4 }, { nombre: 'Entrega final del proyecto', de: ['e2'], min: 4 }, { nombre: 'Proyecto (las dos entregas)', de: ['e1', 'e2'], min: 4 }],
    suelo: 3,
    criterios: ['Mínimos: 4 en el examen, en la entrega final y en el proyecto (entrega 1 un 25 %, entrega final un 75 %).',
      'Si fallas un mínimo y la suma llega a 4, la nota final es 4; o 3 si en alguno no llegas a 3 sobre 10.', 'Recuperables: el examen y el proyecto. La nota nueva sustituye a la anterior.'],
  },
  sin: {
    nombre: 'Sistemas Inteligentes', codigo: 11560,
    pruebas: [prueba('a1', 'Práctica B1', 12.5, 1.25, '0–12,5 %'), prueba('a2', 'Examen B1', 37.5, 3.75, '37,5–50 %'), prueba('a3', 'Práctica B2', 12.5, 1.25, '0–12,5 %'), prueba('a4', 'Examen B2', 37.5, 3.75, '37,5–50 %')],
    minimos: [],
    suma: (n) => n.a1 + (1 - n.a1 / 5) * n.a2 * 5 / 3.75 + n.a3 + (1 - n.a3 / 5) * n.a4 * 5 / 3.75,
    criterios: ['Cada bloque vale 5 puntos: práctica + (1 − práctica / 5) × examen × 5 / 3,75.', 'Lo que no sumas en la práctica lo puedes sacar en el examen.', 'Sin notas mínimas.', 'Recuperables: los dos exámenes. La nota nueva sustituye a la anterior.'],
  },
  tsr: {
    nombre: 'Tecnología de Sistemas de Información en la Red', codigo: 11563,
    pruebas: [prueba('p1', 'Parcial 1', 40, 10, '40–50 %'), prueba('p2', 'Parcial 2', 40, 10, '40–50 %'), prueba('oa', 'Observación en aula', 10, 10, '0–10 %'), prueba('ol', 'Observación en laboratorio', 10, 10, '0–10 %')],
    minimos: [{ nombre: 'Parcial 1', de: ['p1'], min: 3 }, { nombre: 'Parcial 2', de: ['p2'], min: 3 }],
    suelo: 1,
    suma: (n) => Math.max(0.4 * n.p1 + 0.4 * n.p2 + 0.1 * n.oa + 0.1 * n.ol, 0.5 * n.p1 + 0.5 * n.p2),
    criterios: ['Cuenta lo mejor de dos fórmulas: parciales al 40 % y observaciones al 10 %, o solo los parciales al 50 %.', 'Mínimo: 3 en cada parcial.',
      'Si fallas un mínimo y la nota llega a 4, la nota final es 4; o 3 si en algún parcial no llegas a 1.', 'Recuperables: solo los parciales. La nota nueva sustituye a la anterior.'],
  },
};
const OBJETIVOS = [5, 6, 7, 8, 9];
const guia = (codigo) => `https://www.upv.es/pls/oalu/sic_gdoc.get_content?P_ASI=${codigo}&P_IDIOMA=c&P_VISTA=MSE&P_TIT=156&P_CACA=2026&P_CONTENT=evaluacion`;

const limpia = (x) => Math.round(x * 1e9) / 1e9; // quita el ruido de coma flotante: 4,999999999999 es 5
const pendientes = (asig, notas) => ASIGNATURAS[asig].pruebas.filter((p) => notas[p.id] == null);

// Nota sobre 10 de lo que exige un mínimo (media ponderada si son varias pruebas); null si algo está pendiente.
function notaMinimo(asig, minimo, notas) {
  const ps = ASIGNATURAS[asig].pruebas.filter((p) => minimo.de.includes(p.id));
  if (ps.some((p) => notas[p.id] == null)) return null;
  return limpia(ps.reduce((s, p) => s + notas[p.id] / p.escala * 10 * p.peso, 0) / ps.reduce((s, p) => s + p.peso, 0));
}
const incumplidos = (asig, notas) => ASIGNATURAS[asig].minimos.filter((m) => { const v = notaMinimo(asig, m, notas); return v !== null && v < m.min; });

// Nota final: lo pendiente cuenta 0 y no incumple mínimos.
function final(asig, notas, conMinimos = true) {
  const a = ASIGNATURAS[asig];
  const n = Object.fromEntries(a.pruebas.map((p) => [p.id, notas[p.id] ?? 0]));
  const suma = limpia(a.suma ? a.suma(n) : a.pruebas.reduce((s, p) => s + n[p.id] / p.escala * p.peso / 10, 0));
  if (!conMinimos || !incumplidos(asig, notas).length) return suma;
  if (a.tope) return Math.min(suma, a.tope);
  if (suma < 4) return suma;
  return a.minimos.every((m) => (notaMinimo(asig, m, notas) ?? 10) >= a.suelo) ? 4 : 3;
}
// Las mismas notas con x sobre 10 en todo lo pendiente.
const rellena = (asig, notas, x) => ({ ...notas, ...Object.fromEntries(pendientes(asig, notas).map((p) => [p.id, x * p.escala / 10])) });
// Con un mínimo ya incumplido, sumar más puede bajar la nota a 4 o 3: el máximo nunca es menos que lo que ya hay.
const maximo = (asig, notas) => Math.max(final(asig, notas), final(asig, rellena(asig, notas, 10)));

// Menor k entero de 0 a n que cumple, por bisección; null si ni n cumple.
// Con k en centésimas, el resultado ya sale redondeado hacia arriba y comprobado.
function menor(n, cumple) {
  if (!cumple(n)) return null;
  let lo = 0, hi = n;
  while (lo < hi) { const k = (lo + hi) >> 1; if (cumple(k)) hi = k; else lo = k + 1; }
  return lo;
}
// Qué hace falta en lo pendiente para llegar a `meta` (>= 5: por debajo, las penalizaciones hacen que final() no sea creciente).
// { estado: 'tienes' | 'imposible' } o { estado: 'necesitas', x (sobre 10), minimos (los que obligan), puntos (si solo queda una prueba) }
function objetivo(asig, notas, meta) {
  const llega = (k, conMinimos) => final(asig, rellena(asig, notas, k / 100), conMinimos) >= meta;
  const k = menor(1000, (i) => llega(i));
  if (k === null) return { estado: 'imposible' };
  if (k === 0) return { estado: 'tienes' };
  const r = { estado: 'necesitas', x: k / 100, minimos: llega(k - 1, false) ? incumplidos(asig, rellena(asig, notas, (k - 1) / 100)) : [] };
  const [p, otra] = pendientes(asig, notas);
  // los puntos se buscan en su propia escala: pasar x ya redondeada pediría alguna centésima de más
  if (!otra) r.puntos = menor(Math.round(p.escala * 100), (i) => final(asig, { ...notas, [p.id]: i / 100 }) >= meta) / 100;
  return r;
}

const es = (n) => String(n).replace('.', ',');
// hacia abajo: un 4,996 no puede verse como 5,00
const nota = (n) => es((Math.floor(n * 100 + 1e-6) / 100).toFixed(2));

// Resumen en texto plano para WhatsApp. `guardadas` = las de notas.json: { prueba: { v, supuesta } }; las supuestas cuentan como pendientes.
function resumen(asig, guardadas = {}) {
  const { nombre, pruebas } = ASIGNATURAS[asig];
  const notas = Object.fromEntries(Object.entries(guardadas).filter(([, n]) => !n.supuesta).map(([id, n]) => [id, n.v]));
  const faltan = pendientes(asig, notas), unica = faltan.length === 1 && faltan[0];
  const lista = (xs) => xs.join(', ').replace(/, ([^,]*)$/, ' y $1');
  const enSuEscala = (m, v) => { const e = m.de.length > 1 ? 10 : pruebas.find((p) => p.id === m.de[0]).escala; return `${nota(v * e / 10)} de ${es(e)}`; };
  const metas = OBJETIVOS.map((meta) => ({ meta, ...objetivo(asig, notas, meta) }));
  const con = (estado) => metas.filter((o) => o.estado === estado);
  const lineas = [`${asig.toUpperCase()} · ${nombre}`];

  if (!faltan.length) lineas.push(`Nota final: ${nota(final(asig, notas))}. No queda nada pendiente.`);
  else {
    // con ceros en lo pendiente se fallaría un mínimo y bajaría: no está asegurada del todo
    const condicion = final(asig, rellena(asig, notas, 0)) < final(asig, notas) ? ' (si no fallas los mínimos que quedan)' : '';
    lineas.push(`Nota asegurada: ${nota(final(asig, notas))}${condicion}. Máximo posible: ${nota(maximo(asig, notas))}.`,
      `${unica ? 'Solo queda' : `Quedan ${faltan.length} pruebas`}: ${faltan.map((p) => p.nombre).join(', ')}.`);
  }
  for (const m of incumplidos(asig, notas)) lineas.push(`Mínimo incumplido: ${m.nombre}, tienes ${enSuEscala(m, notaMinimo(asig, m, notas))} y hacen falta ${enSuEscala(m, m.min)}. Tendrías que recuperar.`);
  if (con('tienes').length) lineas.push(`Ya tienes el ${lista(con('tienes').map((o) => o.meta))}.`);
  if (con('necesitas').length) lineas.push(unica ? 'Necesitas (sobre 10):' : 'Necesitas en cada una de las pendientes (sobre 10):');
  for (const o of con('necesitas')) {
    const extra = [];
    if (unica && unica.escala !== 10) extra.push(`${nota(o.puntos)} de ${es(unica.escala)} puntos`);
    if (o.minimos.length) extra.push(`te obliga el mínimo: ${o.minimos.map((m) => `${m.nombre}, ${enSuEscala(m, m.min)}`).join('; ')}`);
    lineas.push(`- Para un ${o.meta}: ${nota(o.x)}${extra.length ? ` (${extra.join('; ')})` : ''}`);
  }
  if (con('imposible').length) lineas.push(`Imposible sin recuperar: ${lista(con('imposible').map((o) => o.meta))}.`);
  return lineas.join('\n');
}

if (typeof module !== 'undefined') module.exports = { ASIGNATURAS, OBJETIVOS, guia, pendientes, notaMinimo, incumplidos, final, maximo, objetivo, resumen };
