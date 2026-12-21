# Calendario UPV

Un calendario para estudiantes de la Universitat Politècnica de València que reúne las entregas de PoliformaT, los exámenes oficiales, el horario de clases y los recordatorios propios. Funciona en el PC de cada uno, sin cuentas ni dependencias.

![Vista del mes con exámenes, entregas, estudio y recordatorios, y al lado la lista de los próximos 14 días](docs/img/mes.png)

*Todas las capturas usan datos inventados.*

## Qué hace
- **Sincroniza por iCal** PoliformaT, los exámenes y el horario de la intranet, y oculta lo de otros grupos.
- **Plan de estudio**: reparte los huecos libres de cada día entre los exámenes y entregas más cercanos, o muestra el que escribas tú.
- **Recordatorios (ARK)**, sueltos o semanales, que se marcan hechos al pasar su hora.
- **Notas**: calcula qué necesitas en lo pendiente para sacar un 5, 6, 7, 8 o 9, con los pesos y mínimos de cada guía docente.
- **Se adapta al móvil**, con tema claro y oscuro, y exporta todo a `.ics`.
- **Opcional**: revisar el correo de la UPV con Claude, una copia web privada y un conector MCP para usarlo por WhatsApp.

| Notas | Móvil |
|---|---|
| ![Página Notas: tarjetas por asignatura con la nota asegurada, la máxima y lo que falta para cada objetivo](docs/img/notas.png) | <img src="docs/img/movil.png" width="240" alt="El calendario en un móvil, con tema oscuro"> |

## Cómo está hecho
Node.js y JavaScript en el navegador, sin paquetes externos ni paso de compilación. Los datos son archivos JSON en `data/`.

| Archivo | Qué contiene |
|---|---|
| `server.js` | API HTTP, lectura de iCal, sincronización y tareas de cada minuto |
| `public/` | La web: calendario (`app.js`) y notas (`notas.js`) |
| `public/criterios.js` | Criterios de evaluación y cálculo de notas |
| `mcp.js` | Conector MCP opcional |
| `test/` | Pruebas con `node:test` (`npm test`) |

Algunas decisiones:
- **Archivos en vez de base de datos.** Es para una sola persona: se pueden leer, copiar y editar a mano, y un asistente como Claude puede añadir eventos directamente (`CLAUDE.md` le explica cómo).
- **Sincronizar sin perder lo tuyo.** Cada sincronización solo reescribe los campos oficiales. Los comentarios y lo marcado como hecho se conservan, y lo que borras no vuelve.
- **Un solo cálculo de notas.** `criterios.js` son funciones puras que comparten la página, el servidor y las pruebas. Las notas necesarias se buscan por bisección, porque hay asignaturas con mínimos, topes y fórmulas que no son lineales.
- **El conector va aparte.** Escucha en otro puerto, pide una clave y solo ofrece unas pocas operaciones sobre eventos, avisos y notas. Es lo único pensado para poder publicarse.

## Instalar en Windows
1. **Programas.** Instala [Node.js](https://nodejs.org) (versión LTS; vale 18 o superior) y [Git](https://git-scm.com/download/win). Después abre una ventana nueva de PowerShell.
2. **Descargar y arrancar.**
   ```
   cd $HOME
   git clone https://github.com/NachoNuevalos/calendario.git
   cd calendario
   node server.js
   ```
   Abre <http://localhost:3210>. Para pararla, `Ctrl+C`. No hay que instalar ni copiar nada más: la carpeta `data/` se crea sola.
3. **Tu grupo.** En **Conexiones → Mi grupo**, pon el tuyo (p. ej. `2C1`) para ocultar lo de otros grupos. Vacío = se ve todo.
4. **Tus calendarios.** En **Conexiones**, pega los enlaces iCal que quieras:

   | Enlace | De dónde sale | Empieza por |
   |---|---|---|
   | PoliformaT | [poliformat.upv.es](https://poliformat.upv.es) → tu espacio personal → **Calendario** → **Suscribirse** o **Exportar** (iCal) → generar la URL privada | `https://poliformat.upv.es/access/calendar/` |
   | Exámenes | [Intranet UPV](https://intranet.upv.es) → **Calendarios UPV en formato iCal** → exámenes | `https://www.upv.es/ical/` |
   | Horario de clases | Intranet UPV → **Calendarios UPV en formato iCal** → horario de clases | `https://www.upv.es/ical/` |

   Se sincronizan al pegarlos, al arrancar y cada 6 horas. **Estos enlaces abren tu calendario sin contraseña: no los compartas.**

### Que arranque solo al iniciar sesión
Cierra la app si la tienes abierta y, en la carpeta del calendario:
```
powershell -ExecutionPolicy Bypass -File .\instalar-arranque.ps1
```
Crea la tarea programada «Calendario UPV», que funciona sin ventana y vuelve a arrancar la app si se cierra. Si ya hay una tarea con ese nombre, no la toca. Los errores salen en `data\server.log`.
Para quitarla: `Unregister-ScheduledTask "Calendario UPV"` y reinicia el PC.

### Actualizar
```
git pull
Stop-Process -Id (Get-NetTCPConnection -LocalPort 3210 -State Listen).OwningProcess
```
La segunda línea cierra la app, y la tarea programada la abre otra vez en unos 10 segundos. Si la arrancas a mano, ciérrala con `Ctrl+C` y vuelve a lanzar `node server.js`. Tus datos no cambian.

### Otras asignaturas
Los calendarios valen para cualquier titulación. La página Notas trae las 6 asignaturas de 3.º del Grado en Ingeniería Informática, curso 2026-27 (AIC, BDA, CPA, ISW, SIN y TSR). Para poner las tuyas:
- Cambia `ASIGNATURAS` en [`public/criterios.js`](public/criterios.js): nombre, código, pruebas (peso en % y escala), mínimos y criterios. En `guia`, `P_TIT` es la titulación y `P_CACA` el año en que empieza el curso. Después, reinicia la app.
- Guarda el cambio con `git commit -am "Mis asignaturas"` y, a partir de ahí, actualiza con `git pull --no-rebase`.
- Algunas pruebas usan estas 6 asignaturas y fallarán con otras; la app funciona igual.

## Datos y privacidad
- **Todo se queda en tu PC**, en la carpeta `data/`: eventos, notas, y enlaces y ajustes (`config.json`). Está en `.gitignore`, así que no se sube a GitHub. `data.example/` solo enseña una configuración vacía.
- **Copia de seguridad o cambio de PC**: copia `data/` con la app cerrada.
- **No abras la app a internet.** No tiene contraseña: por eso escucha solo en `127.0.0.1`, es decir, en tu propio PC. No redirijas el puerto 3210 en el router ni lo publiques con un túnel. Para usarla desde el móvil, mira [docs/opcional.md](docs/opcional.md#3-entrar-en-la-app-desde-el-móvil).
- **Otras webs no pueden usarla.** La app solo contesta a `localhost` y a las direcciones que pongas tú en `allowedHosts`, y rechaza los cambios que pida otra página abierta en el navegador.

## Partes opcionales
La app funciona sin nada de esto:
- [docs/opcional.md](docs/opcional.md): correo de la UPV, copia web privada y acceso desde el móvil.
- [docs/muse.md](docs/muse.md): usarla por WhatsApp con Muse.

## Si algo falla
- *No se abre*: mira si `node server.js` da un error. `EADDRINUSE` significa que ya está arrancada en otra ventana o por la tarea programada, o que otro programa usa el puerto. Se cambia con `$env:PORT=3300; node server.js`.
- *«Dirección no permitida»*: entras por una dirección que no es `localhost`. Si es la tuya de Tailscale, añádela a `allowedHosts` como explica [docs/opcional.md](docs/opcional.md#3-entrar-en-la-app-desde-el-móvil).
- *«La URL no devuelve un calendario iCal válido»*: el enlace está cortado o ha caducado; genera otro.
- *Salen eventos de otros grupos*: revisa **Conexiones → Mi grupo**.

## Licencia
[MIT](LICENSE). La fuente Bricolage Grotesque, en `public/fonts/`, tiene su propia licencia, la [SIL OFL 1.1](public/fonts/OFL.txt).
Es un proyecto personal, sin relación oficial con la UPV.
