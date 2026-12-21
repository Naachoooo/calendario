---
name: calendario-web
description: Regenerar y republicar la copia web privada (artifact de Claude) del Calendario UPV con los datos de la app local.
---

`<app>` es la carpeta del repositorio (dos niveles por encima de este archivo). La app tiene que estar en marcha en http://localhost:3210.

1. `powershell -ExecutionPolicy Bypass -File <app>\opcional\calendario-web\build.ps1` → escribe `%TEMP%\calendario-web\index.html` con todos los eventos y las notas. Si la app usa otro puerto: `-Url http://localhost:<puerto>`.
2. Publica con `publish_files` (servidor claude-artifacts) `index.html` y `fonts/*.woff2` de esa carpeta, cada uno con su ruta relativa en `as`.
   - **Primera vez:** sin slug, con título «Calendario UPV». Después declara la base de datos con `declare_capabilities` (`{"db": {}}`), que guarda los comentarios escritos en la web, y apunta el slug en tu MEMORY.md. El slug no va en el repositorio.
   - **Las demás:** lee antes `get_artifact` y manda el slug y `base_version`.
3. **Es privado:** contiene eventos y notas. Si `get_artifact` da un `read` distinto de `owner`, no publiques y avisa.

La página es la de la app (`public/`) en un solo archivo y en solo lectura: oculta Añadir, Conexiones y editar, y tapa los enlaces iCal. En Notas se puede probar, pero no se guarda.
Si el script falla porque la app cambió, ajusta los `Replace` de `build.ps1`.
