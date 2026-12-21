# Calendario UPV personal

Calendario local (Node, sin dependencias) para un estudiante de la UPV. `node server.js` → http://localhost:3210.
La fuente de verdad es `data/events.json` (el servidor lo lee en cada petición y la web se refresca cada 15 s,
así que editar el archivo directamente basta). `data/` está en .gitignore: son datos personales.

## Esquema de un evento
```json
{ "id": "uuid", "title": "Examen parcial Álgebra", "type": "examen|entrega|tarea|convocatoria|clase|personal|estudio|ark",
  "start": "2027-01-15T09:00:00" | "2027-01-15", "end": "opcional", "allDay": false,
  "subject": "ALG", "location": "Aula 1G 2.3", "notes": "", "done": false,
  "source": "manual|claude|poliformat|outlook",
  "url": "enlace a la convocatoria oficial (PDF/página upv.es)", "emailLink": "webLink del correo de Outlook" }
```
Horas en hora local de Valencia (Europe/Madrid), sin `Z`.
`comments` (texto) + `commentsAt` (ISO, lo pone el servidor): comentarios que se escriben en el detalle del evento; valen en
cualquier tipo, también los de PoliformaT/UPV, porque las resincronizaciones no tocan esos campos. En el front se guardan solo con `saveComment(id, text)`.
`estudio` = tarea del plan de estudio diario (todo el día, `title` breve, `notes` con el detalle): no sale en
"Próximos 14 días" ni en el plan automático, y si un día tiene alguna, la pestaña "Estudio" del panel del día muestra esas en su lugar.
`ark` = recordatorio (to-do) del panel ARK: `start` puede ir vacío (`""`, sin fecha); `done` lo marca hecho.
Recordatorio ARK semanal (un único evento, sin fecha de fin): `"repeat": { "days": [1, 3] }` (0 = domingo … 6 = sábado),
`start` = desde qué día y a qué hora (`"2027-01-11T08:30:00"`), y `"doneDates": ["2027-01-13"]` = apariciones ya hechas
(`done` no se usa). `GET /api/events?from=&to=` lo devuelve expandido: una entrada por día que toca, con
`id: "<id>@<fecha>"`, `repeatOf: "<id>"` y su `done`; sin `from`/`to` sale tal cual. El .ics lo exporta con `RRULE`.
Los ARK se marcan hechos solos (`autoDoneArks`, cada minuto): con hora, a los 15 min de su hora; de día completo, al acabar el día;
los semanales, cada aparición en `doneDates`; sin fecha, nunca. `autoDone` / `autoDates` son del servidor (fechas que ya marcó, para no
volver a marcar lo que el usuario desmarca): no los escribas. Si la fecha pasa a ser futura, vuelve a estar pendiente.

## Notas (`public/notas.html`)
`public/criterios.js`: criterios 2026-27 de cada asignatura (pesos, escalas, mínimos) y el cálculo; lo usan la página, `server.js` y las pruebas.
`data/notas.json`: `{ "aic": { "p1": { "v": 5.5, "supuesta": false } } }` (`v` en la escala de la prueba; sin entrada = pendiente;
`supuesta` = simulación). Son privadas: no las pongas en código, pruebas ni capturas. API: `GET /api/notas` y
`PUT /api/notas/:asignatura` con solo las pruebas que cambian (`v` vacío o null borra).

## Avisos para WhatsApp (los manda Muse)
`POST /api/avisos` `{clave, texto, asignatura?}` crea un aviso; con una `clave` ya usada no crea otro. Con `asignatura`, el servidor añade
`resumen()` de `public/criterios.js`. `GET /api/avisos` los lista. Se guardan en `data/avisos.json`: usa la API, no edites el archivo.
Muse los recoge por `POST /api/avisos/ofrecer`, que da cada uno 2 veces como mucho: con `enviado: null` y dos fechas en `ofrecido`, ya no sale más.
Al leer un correo con una nota: primero `PUT /api/notas/:asignatura` y después el aviso, con clave `nota:<asignatura>:<prueba>:<id del correo>`.

## Avisos al móvil (ntfy)
Los avisos llegan solo por WhatsApp (los manda Muse por el conector MCP). La web ya no avisa ni configura ntfy; el servidor lo conserva
por si se quiere volver atrás y, sin `topic`, no envía nada.
`data/config.json` → `"ntfy": { "topic": "…", "server": "https://ntfy.sh" }` (el topic es secreto: no lo muestres ni lo escribas en logs).
Cada minuto el servidor avisa de los ARK no hechos a su hora (sin hora: 9:00) y de exámenes/entregas el día antes a las 20:00
y 1 h antes. Lo ya enviado va en `data/ntfy-sent.json`; los avisos con más de 15 min de retraso se descartan.
Los fallos de envío van a `data/server.log`.

## Quién puede llamar a la API
Solo `localhost`/`127.0.0.1` con el puerto de la app y lo que haya en `allowedHosts` (`data/config.json`, `["nombre:puerto"]`, para Tailscale Serve); lo demás, 403.
Con `Origin`, para escribir tiene que ser la propia app; sin él (curl, scripts) se permite. `allowedHosts` no se cambia ni se ve por la API: que siga así.

## Partes opcionales
`opcional/correo-upv/SKILL.md` (qué hacer con un correo de la UPV) y `opcional/calendario-web/` (copia web privada); guía en `docs/opcional.md`.
`build.ps1` busca cadenas exactas de `public/`: si cambias `index.html`, `app.js`, `notas.html` o `notas.js`, compruébalo.
Nada personal en el repo (nombres, grupo, correos, rutas): va en `data/` o en la memoria del agente.

## Conector MCP para Muse (`mcp.js`, puerto 3211)
`data/config.json` → `mcpToken`: clave del conector (secreta: no la muestres ni la escribas en logs). Detalles en `docs/muse.md`.
Muse puede crear, editar, borrar y recuperar eventos; lo que borra se guarda en `data/mcp-deleted.json`.
También lee y confirma avisos y lee las notas, pero no las cambia.
Tailscale Funnel solo debe apuntar al 3211, nunca al 3210.

## Cuando el usuario diga "añade…", "apunta…", "tengo un examen…"
Añade el evento a `data/events.json` con `source: "claude"` y un `id` nuevo (`crypto.randomUUID()`).
Si la fecha es relativa ("el jueves que viene"), conviértela con la fecha actual y dila en la respuesta.
Si falta algo imprescindible (el día), pregunta; lo demás, déjalo vacío.

## Cuando diga "revisa mi correo de la UPV"
1. La UPV NO permite conectar apps externas a su Outlook (falta aprobación de administrador). En su lugar,
   los correos de la UPV se reenvían a un Gmail personal (ver `docs/opcional.md`). Si hay `orca gmail`, úsalo; si no, Composio, toolkit `gmail`.
   Busca `label:UPV` (o `from:upv.es` si la etiqueta no existe). Si llegan como reenvío, el remitente, la fecha
   y los enlaces originales van dentro del cuerpo: léelos de ahí.
2. Busca desde `outlookLastScan` en `data/config.json` (o 60 días atrás): `OUTLOOK_SEARCH_MESSAGES` /
   `OUTLOOK_QUERY_EMAILS` con términos como convocatoria, examen, parcial, revisión, cambio de aula, entrega, fecha límite,
   plazo, matrícula, y remitentes `@upv.es`.
3. Por cada correo con una fecha relevante: crea/actualiza un evento `source: "outlook"`, `emailLink` = enlace al correo
   (Gmail: `https://mail.google.com/mail/u/0/#all/<threadId>`; Outlook: `webLink`), `url` = enlace a la convocatoria oficial si el correo lo trae (PDF adjunto en PoliformaT, página
   de la escuela…). No dupliques: compara título+fecha con lo que ya existe y, si coincide, solo completa `url`/`emailLink`.
4. Actualiza `data/config.json`: `outlookConnected: true`, `outlookLastScan` (ISO), `outlookAccount`.
5. Resume al usuario qué añadiste. No envíes, borres ni muevas correos. No escribas en su calendario de Outlook
   sin preguntarle antes.
