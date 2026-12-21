# Builds $env:TEMP\calendario-web\index.html: the app's own page (public/), read-only, with its events and status inlined.
param([string]$Url = 'http://localhost:3210')
$ErrorActionPreference = 'Stop'
$app = [IO.Path]::GetFullPath("$PSScriptRoot\..\..\public")
function Get-Utf8($url) { $r = Invoke-WebRequest -UseBasicParsing $url -TimeoutSec 30; [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()) }
$events = Get-Utf8 "$Url/api/events"
if ($events.Length -lt 100) { throw 'La app no devolvió eventos: el calendario está vacío' }
$st = ConvertFrom-Json (Get-Utf8 "$Url/api/status")
foreach ($k in 'upvExamenes','upvClases') { if ($st.$k) { $st.$k.masked = '(oculto)' } }   # never ship the private iCal links
$st.outlook.account = $null   # la página no lo usa
$st.dismissed = @('poliformat','outlook','notifications')
$status = ConvertTo-Json $st -Compress -Depth 5
$read = { param($f) [IO.File]::ReadAllText("$app\$f", [Text.Encoding]::UTF8) }
$html = & $read 'index.html'
$html = $html -replace '<link rel="(manifest|icon|apple-touch-icon)"[^>]*>', ''   # solo existen en la app del PC
$css = & $read 'style.css'
$js = (& $read 'app.js').Replace('async function api(path, opts = {}) {', 'async function api(path, opts = {}) { return localApi(path, opts);')
if ($js -notmatch 'localApi') { throw 'app.js cambió: no encuentro function api' }
$js = $js.Replace('async function saveComment(id, text) {', 'async function saveComment(id, text) { return webSaveComment(id, text);')
if ($js -notmatch 'webSaveComment') { throw 'app.js cambió: no encuentro function saveComment' }
# Página Notas: notas.html + criterios.js + notas.js dentro del mismo archivo. Van en una función porque repiten nombres de app.js.
$notas = Get-Utf8 "$Url/api/notas"
if (-not $notas.StartsWith('{')) { throw 'La app no devolvió notas' }
$nhtml = & $read 'notas.html'
$nmain = [regex]::Match($nhtml, '(?s)<main class="notas-page">.*?</main>').Value
$naviso = [regex]::Match($nhtml, '<div id="aviso".*?</div>').Value
$hint = 'Marca «Supuesta» para probar una nota que aún no tienes.'
$njs = & $read 'notas.js'
$napi = 'async function api(path, opts = {}) {'
if (-not $nmain.Contains($hint) -or -not $naviso -or -not $njs.Contains($napi) -or -not $njs.Contains("toast('Guardado')")) { throw 'notas.html o notas.js cambió: no se pudo incrustar' }
$nmain = $nmain.Replace($hint, "$hint <b>Aquí solo son pruebas: no se guardan.</b> Para guardar una nota, usa la app.")
$njs = $njs.Replace($napi, "$napi return notasApi(path, opts);").Replace("toast('Guardado')", "toast('Solo de prueba: aquí no se guarda')")
$stamp = (Get-Date).ToString('dd/MM HH:mm')
$pre = @"
<script>
const SNAP_EVENTS = $($events.Replace('</','<\/'));
const SNAP_STATUS = $($status.Replace('</','<\/'));
async function localApi(path, opts) {
  if ((opts.method || 'GET') !== 'GET') throw new Error('Solo lectura: cambia esto en la app del PC');
  return path.startsWith('/api/status') ? SNAP_STATUS : SNAP_EVENTS;
}
// Notas: lo que se escribe aquí vive hasta recargar la página; no llega a la app.
const SNAP_NOTAS = $($notas.Replace('</','<\/'));
async function notasApi(path, opts) {
  if ((opts.method || 'GET') === 'GET') return SNAP_NOTAS;
  const a = (SNAP_NOTAS[path.split('/').pop()] ||= {});
  for (const [id, n] of Object.entries(JSON.parse(opts.body))) { if (n.v === null) delete a[id]; else a[id] = n; }
}
// Comentarios escritos en la web: van al db del artifact (colección comments); la automatización de cada hora los pasa a la app del PC.
const commentDoc = (id) => 'comments/' + String(id).replace(/[^A-Za-z0-9_-]/g, (c) => '_' + c.charCodeAt(0).toString(16));
let webDbP = null;
const webDb = () => (webDbP ||= (window.claude ? window.claude.use('db') : Promise.resolve(null)));
async function webSaveComment(id, text) {
  const db = await webDb();
  if (!db) throw new Error('sin conexión con la web');
  const at = new Date().toISOString();
  await db.doc(commentDoc(id)).set({ id: String(id), text, at });
  return { commentsAt: at };
}
addEventListener('load', () => webDb().then(async (db) => {
  if (!db) return;
  const snap = await db.collection('comments').get();
  let changed = false;
  for (const d of snap.docs) {
    const c = d.data(), e = SNAP_EVENTS.find((x) => x.id === c.id);
    if (e && (!e.commentsAt || c.at > e.commentsAt)) { e.comments = c.text; e.commentsAt = c.at; changed = true; }
  }
  if (changed && typeof load === 'function') load();
}).catch(() => {}));
</script>
"@
$html = $html.Replace('<title>Calendario UPV</title>', '<title>Calendario UPV</title>' + "`n" + '<meta name="claude:search" content="Calendario mensual de un estudiante universitario con exámenes, entregas y clases. Cada día se abre para ver el horario y cada evento muestra aula, asignatura y notas. Vista de solo lectura, tipo agenda o Google Calendar.">')
$html = $html.Replace('<link rel="stylesheet" href="/style.css">', "<style>`n$css`n#open-add,#open-connections,[data-action],[data-add-day]{display:none!important}.snap{font-size:12px;opacity:.7;font-weight:400;margin-left:8px}`nbody:not(.en-notas) .notas-page,body:not(.en-notas) #aviso,.en-notas .layout,.en-notas #prompts,.en-notas .month-nav,.en-notas .actions{display:none!important}`n</style>")
$html = $html.Replace('</span>Calendario UPV</div>', "</span>Calendario UPV<span class=`"snap`">copia de $stamp</span></div>")
$html = $html.Replace('<div id="offline"', "$naviso`n  <div id=`"offline`"").Replace('</main>', "</main>`n$nmain")
$nav = @'
for (const a of document.querySelectorAll('#nav-pages a')) a.onclick = (ev) => {
  ev.preventDefault();
  document.body.classList.toggle('en-notas', a.getAttribute('href') === '/notas.html');
  for (const b of document.querySelectorAll('#nav-pages a')) b === a ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  scrollTo(0, 0);
};
'@
$html = $html.Replace('<script src="/app.js"></script>', "$pre<script>`n$js`n</script>`n<script>`n(() => {`n$(& $read 'criterios.js')`n$njs`n})();`n$nav`n</script>")
if (-not $html.Contains('id="nav-pages"') -or -not $html.Contains('id="notas"') -or -not $html.Contains('id="aviso"')) { throw 'index.html cambió: falta la página Notas' }
if ($html -match 'src="/app.js"|href="/style.css"') { throw 'index.html cambió: no se pudo incrustar' }
$out = Join-Path $env:TEMP 'calendario-web'; New-Item -ItemType Directory -Force $out | Out-Null
Copy-Item -Recurse -Force "$app\fonts" $out   # style.css loads fonts/ by relative path; publish them beside index.html
[IO.File]::WriteAllText("$out\index.html", $html, (New-Object Text.UTF8Encoding $false))
"$out\index.html ($([math]::Round($html.Length/1KB)) KB)"
