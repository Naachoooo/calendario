// Página Notas. Los criterios y el cálculo están en criterios.js.
// $, toast, api y el botón de tema repiten lo de app.js: la copia web incrusta solo index.html, style.css y app.js,
// así que no pueden salir de ahí a un archivo común.
const $ = (s) => document.querySelector(s);
function toast(msg) {
  const t = $('#toast'); t.textContent = msg;
  if (t.showPopover) { t.hidePopover(); t.showPopover(); t.offsetWidth; }
  t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), Math.max(2600, msg.length * 60));
}
async function api(path, opts = {}) {
  let res, data;
  try {
    // keepalive: lo último que se escribe llega aunque se cambie de página
    res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000), keepalive: true, ...opts });
    data = await res.json();
  } catch { if (!res || res.ok || res.status >= 502) throw new Error('No llego a la app: comprueba que el PC está encendido y, si entras desde fuera, que Tailscale está activo.'); }
  if (!res.ok) throw new Error(data?.error || res.statusText);
  return data;
}
const THEMES = { auto: 'Automático (sigue al sistema)', light: 'Claro', dark: 'Oscuro' };
const themeMode = () => document.documentElement.dataset.mode;
function labelTheme() { $('#theme').title = `Tema: ${THEMES[themeMode()]}`; $('#theme').ariaLabel = `Tema: ${THEMES[themeMode()]}. Pulsa para cambiar`; }
labelTheme();
$('#theme').onclick = () => {
  const mode = { auto: 'light', light: 'dark', dark: 'auto' }[themeMode()];
  setTheme(mode); labelTheme(); toast($('#theme').title);
  try { localStorage.setItem('theme', mode); } catch {}
};

// ---------- números (es y nota, en criterios.js) ----------
// null = vacío, NaN = no vale
function lee(input) {
  const t = input.value.trim().replace(',', '.');
  if (!t) return null;
  const v = /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
  return v <= Number(input.dataset.escala) ? v : NaN;
}

// ---------- tarjetas ----------
const tarjeta = (asig) => $(`#a-${asig}`);
const campos = (asig) => [...tarjeta(asig).querySelectorAll('input[data-prueba]')];
const casilla = (input) => input.closest('li').querySelector('[type="checkbox"]');
$('#notas').innerHTML = Object.entries(ASIGNATURAS).map(([asig, a]) => `
  <section class="asig" id="a-${asig}" data-asig="${asig}" aria-labelledby="t-${asig}" hidden>
    <h2 id="t-${asig}"><span class="pill">${asig.toUpperCase()}</span> ${a.nombre}</h2>
    <div data-resumen></div>
    <ul class="pruebas">${a.pruebas.map((p) => `
      <li>
        <label for="${asig}-${p.id}">${p.nombre}<small>${p.pesoTexto || `${es(p.peso)} %`}</small></label>
        <span class="campo"><input id="${asig}-${p.id}" data-prueba="${p.id}" data-escala="${p.escala}" inputmode="decimal" autocomplete="off" enterkeyhint="done" placeholder="–" aria-describedby="${asig}-${p.id}-e"><span id="${asig}-${p.id}-e">sobre ${es(p.escala)}</span></span>
        <label class="supuesta"><input type="checkbox" aria-label="${p.nombre}: supuesta"><span>Supuesta</span></label>
        <p class="error" role="alert" hidden>Entre 0 y ${es(p.escala)}. No se guarda.</p>
      </li>`).join('')}
    </ul>
    <div data-objetivos></div>
    <details><summary>Criterios y mínimos</summary>
      <ul>${a.criterios.map((c) => `<li>${c}</li>`).join('')}</ul>
      <a href="${guia(a.codigo)}" target="_blank" rel="noopener">Guía docente oficial</a>
    </details>
  </section>`).join('');

function pinta(asig) {
  const notas = {}, reales = {};
  let hay = false;
  for (const input of campos(asig)) {
    const v = lee(input), mal = Number.isNaN(v), supuesta = casilla(input).checked, li = input.closest('li');
    li.classList.toggle('es-supuesta', supuesta);
    li.querySelector('.error').hidden = !mal;
    input.setAttribute('aria-invalid', mal);
    if (v === null || mal) continue;
    notas[input.dataset.prueba] = v;
    if (supuesta) hay = true; else reales[input.dataset.prueba] = v;
  }
  const { pruebas } = ASIGNATURAS[asig];
  const enSuEscala = (m, v) => nota(m.de.length > 1 ? v : v * pruebas.find((p) => p.id === m.de[0]).escala / 10);
  const avisos = incumplidos(asig, notas).map((m) =>
    `<p class="aviso-min">Mínimo incumplido${m.de.some((id) => !(id in reales)) ? ' con notas supuestas' : ''}: ${m.nombre}, tienes ${enSuEscala(m, notaMinimo(asig, m, notas))} y hace falta ${enSuEscala(m, m.min)}. Tendrías que recuperar.</p>`);
  tarjeta(asig).querySelector('[data-resumen]').innerHTML = `
    <dl class="cifras"><div><dt>${hay ? 'Con las supuestas' : 'Asegurada'}</dt><dd>${nota(final(asig, notas))}</dd></div><div><dt>Máximo</dt><dd>${nota(maximo(asig, notas))}</dd></div></dl>
    ${hay ? `<p class="solo-reales">Solo con las reales: asegurada ${nota(final(asig, reales))}, máximo ${nota(maximo(asig, reales))}.</p>` : ''}${avisos.join('')}`;

  const faltan = pendientes(asig, notas);
  const unica = faltan.length === 1 && faltan[0];
  const filas = OBJETIVOS.map((meta) => {
    const o = objetivo(asig, notas, meta);
    const txt = o.estado === 'tienes' ? 'Ya lo tienes' : o.estado === 'imposible' ? 'Imposible'
      : `Necesitas <b>${nota(o.x)}</b>${unica && unica.escala !== 10 ? ` (${nota(o.puntos)} de ${es(unica.escala)} puntos)` : ''}`
        + (o.minimos.length ? `<small>Te obliga el mínimo: ${o.minimos.map((m) => `${m.nombre} (${enSuEscala(m, m.min)})`).join(', ')}</small>` : '');
    return `<tr class="${o.estado}"><th scope="row">${meta}</th><td>${txt}</td></tr>`;
  });
  tarjeta(asig).querySelector('[data-objetivos]').innerHTML = `<table class="objetivos"><caption>${
    unica ? `Solo queda <b>${unica.nombre}</b>. Nota sobre 10 para llegar a:` : faltan.length ? `Nota sobre 10 en cada una de las ${faltan.length} pendientes para llegar a:` : 'No queda nada pendiente.'}</caption><tbody>${filas.join('')}</tbody></table>`;
}

// ---------- cargar y guardar ----------
let cargado = false, enviando = false;
const sucias = {}; // { aic: { p1: { v, supuesta } } }: escrito aquí y aún sin guardar en el servidor
function aviso(msg) { $('#aviso').hidden = !msg; $('#aviso p').textContent = msg || ''; }
const huella = (n) => (n && n.v !== null ? `${n.v}|${n.supuesta}` : ''); // para no reenviar lo que no cambia

function anota(input) {
  const n = { v: lee(input), supuesta: casilla(input).checked };
  if (Number.isNaN(n.v) || input.dataset.guardado === huella(n)) return;
  input.dataset.guardado = huella(n);
  (sucias[input.closest('[data-asig]').dataset.asig] ||= {})[input.dataset.prueba] = n;
}
async function guardar() {
  if (enviando || !Object.keys(sucias).length) return;
  enviando = true;
  try {
    for (let asig; (asig = Object.keys(sucias)[0]);) {
      const lote = sucias[asig]; delete sucias[asig];
      try { await api(`/api/notas/${asig}`, { method: 'PUT', body: JSON.stringify(lote) }); }
      catch (err) { sucias[asig] = { ...lote, ...sucias[asig] }; throw err; }
    }
    aviso(''); toast('Guardado');
  } catch (err) { aviso(`Sin guardar. ${err.message}`); }
  finally { enviando = false; }
}
async function cargar() {
  let todas;
  try { todas = await api('/api/notas'); } catch (err) { return aviso(err.message); }
  aviso('');
  for (const asig of Object.keys(ASIGNATURAS)) {
    for (const input of campos(asig)) {
      const n = todas[asig]?.[input.dataset.prueba];
      // no pisa lo que se está escribiendo ni lo que falta por guardar
      if (cargado && (enviando || input === document.activeElement || input.getAttribute('aria-invalid') === 'true' || sucias[asig]?.[input.dataset.prueba])) continue;
      input.value = n ? es(n.v) : '';
      if (n || input.dataset.guardado) casilla(input).checked = !!n?.supuesta; // vacía: se queda lo marcado, que aún no se guarda
      input.dataset.guardado = huella(n);
    }
    pinta(asig);
    tarjeta(asig).hidden = false;
  }
  cargado = true;
}
const campoDe = (el) => el.closest('.pruebas li')?.querySelector('[data-prueba]');
$('#notas').addEventListener('input', (ev) => { const i = campoDe(ev.target); if (i) pinta(i.closest('[data-asig]').dataset.asig); });
$('#notas').addEventListener('change', (ev) => { const i = campoDe(ev.target); if (i) { anota(i); guardar(); } });
$('#notas').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.dataset.prueba) ev.target.blur(); });
$('#reintentar').onclick = () => (cargado ? guardar() : cargar());
document.addEventListener('visibilitychange', () => {
  // al salir con el cursor en un campo no llega «change»
  if (document.hidden) { if (document.activeElement?.dataset?.prueba) anota(document.activeElement); guardar(); }
  else if (Object.keys(sucias).length) guardar();
  else if (!enviando) cargar();
});
cargar();
