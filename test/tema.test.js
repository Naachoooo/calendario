// node --test : el script de index.html (y el mismo en notas.html) elige claro/oscuro según el modo guardado y el sistema, también sin localStorage
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../public', f), 'utf8');
const script = read('index.html').match(/<script>([\s\S]*?)<\/script>/)[1];

function open(saved, systemDark) {
  const meta = {}, dataset = {}, system = { matches: systemDark, addEventListener: (_, fn) => { system.change = fn; } };
  let dark;
  const ctx = {
    matchMedia: () => system,
    document: { documentElement: { dataset, classList: { toggle: (_, on) => { dark = on; } } }, querySelector: () => meta },
  };
  ctx.window = ctx;
  Object.defineProperty(ctx, 'localStorage', { configurable: true, get() { if (saved instanceof Error) throw saved; return { getItem: () => saved }; } });
  vm.runInNewContext(script, ctx);
  return { system, state: () => [dataset.mode, dark, meta.content] };
}
const LIGHT = [false, '#ffffff'], DARK = [true, '#1d1c1a'];

test('modo guardado × sistema', () => {
  for (const [saved, mode, onLight, onDark] of [
    [null, 'auto', LIGHT, DARK], ['auto', 'auto', LIGHT, DARK], ['otra cosa', 'auto', LIGHT, DARK],
    ['light', 'light', LIGHT, LIGHT], ['dark', 'dark', DARK, DARK], [new Error('bloqueado'), 'auto', LIGHT, DARK],
  ]) {
    const page = open(saved, false);
    assert.deepStrictEqual(page.state(), [mode, ...onLight]);
    page.system.matches = true; page.system.change(); // el sistema cambia con la app abierta
    assert.deepStrictEqual(page.state(), [mode, ...onDark]);
    assert.deepStrictEqual(open(saved, true).state(), [mode, ...onDark]);
  }
});

test('notas.html lleva el mismo script de tema', () => assert.strictEqual(read('notas.html').match(/<script>([\s\S]*?)<\/script>/)[1], script));

test('el oscuro de style.css va por .dark, no por el sistema', () => assert.doesNotMatch(read('style.css'), /prefers-color-scheme/));
