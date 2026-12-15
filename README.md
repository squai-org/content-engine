# Content Engine

Planea, produce, revisa y publica contenido de Instagram con agentes de Claude Code.

## Flujo

1. El planner crea las ideas de la semana.
2. El productor escribe el copy y genera las láminas, o el guion del reel (beats con rol narrativo) que el servidor valida, cronometra, anima y exporta en video.
3. Una persona revisa, anota ajustes y aprueba.
4. El sistema publica en la fecha programada, solo las piezas aprobadas. Ninguna pieza se publica sin aprobación humana.

Cada ejecución de un agente se ve como una conversación, y se puede cancelar o reejecutar: las de una pieza, en el hilo de la pieza; las que esperan o corren y las del planner, en la Cola.

## Requisitos

- Node 22.18 o superior
- Claude Code con sesión iniciada
- Chromium
- ffmpeg y ffprobe, para exportar los reels
- Cuenta profesional de Instagram y una app de Meta

## Desarrollo local

```bash
cp .env.example .env
npm install
npm run build
npm start
```

## Servidor

Oracle Linux, Ubuntu o Debian, con acceso SSH y `sudo`.

1. En el servidor:
   ```bash
   curl -fsSL https://raw.githubusercontent.com/squai-org/content-engine/main/deploy/install.sh -o install.sh
   sudo bash install.sh contenido.ejemplo.com
   ```
2. Anota la contraseña que imprime. Define `IG_APP_ID` e `IG_APP_SECRET` en `/etc/content-engine.env` y reinicia con `sudo systemctl restart content-engine`.
3. Inicia sesión de Claude una vez:
   ```bash
   sudo runuser -u contenido -- env HOME=/var/lib/content-engine/home claude
   ```
4. Abre los puertos 80 y 443 en la lista de seguridad de la red de Oracle (VCN). El instalador ya los abre en el firewall de la instancia.

Para un repo privado, usa `REPO=git@github.com:squai-org/content-engine.git`: el instalador genera una llave que debes agregar como Deploy key de solo lectura.

## Actualizar

```bash
ssh usuario@servidor sudo content-engine-deploy
```

Para una versión concreta: `content-engine-deploy <sha>`. Si el servicio no responde tras el despliegue, vuelve solo a la versión anterior.

El despliegue instala ffmpeg si falta y actualiza la unidad de systemd. Al arrancar, el servidor crea en `data/workspace` los archivos mínimos que falten y aplica en orden las actualizaciones numeradas de `src/server/workspace-updates/index.ts`. Cada número se registra una vez en SQLite. Si una actualización falla, el arranque se detiene y el error queda en los logs.

En Archivos, «Actualizaciones del workspace» indica qué cambios manuales se reemplazaron. «Revertir actualización N» o `npm run workspace:revert -- N` con el entorno del servidor restaura todos los archivos afectados en todos los perfiles, incluidos los binarios, incluso si hubo cambios posteriores. Las copias previas en SQLite son independientes de la retención del historial. El siguiente arranque respeta la reversión.

## Operación

| Tarea | Comando |
| --- | --- |
| Logs | `journalctl -u content-engine -f` |
| Respaldo | Diario a las 03:00 en `/var/backups/content-engine`, 14 días |
| Descargar respaldos | `scp usuario@servidor:/var/backups/content-engine/* .` |

## Conectar Instagram

La cuenta debe ser Empresa o Creador. Usa Unified Login de Meta; no requiere página de Facebook.

1. En developers.facebook.com crea una app con el caso de uso Instagram API.
2. En Instagram API, API setup with Unified login, crea una configuración y registra como Redirect URL la que muestra la pestaña Canales de cualquier perfil.
3. En App roles, Roles, agrega la cuenta como Instagram Tester y acepta la invitación desde Instagram.
4. En el servidor define `IG_APP_ID` y `IG_APP_SECRET` (App settings, Basic) e `IG_CONFIG_ID` (Configuration ID). Reinicia.
5. En Perfiles, abre el perfil, ve a la pestaña Canales y pulsa Conectar. Cada perfil conecta su propia cuenta.

Si Meta no asigna ninguna cuenta, edita la misma configuración en Facebook Login for Business, Configurations, agrega `business_management` y vuelve a conectar.

## Templates

Un template es un HTML con dos etiquetas `meta`: `size` (por ejemplo `1080x1350`) y `formats` (`post`, `carrusel`, `story`, `reel`). La sección Templates lo muestra con contenido de muestra y permite editarlo con vista previa en vivo.

| Marcador | Contenido |
| --- | --- |
| `{{kicker}}`, `{{title}}`, `{{body}}`, `{{note}}`, `{{source}}` | Texto de la lámina. `[[palabra]]` en `title` o `body` sale como `<mark>`. Los agentes no usan `kicker`: llega vacío salvo en láminas escritas a mano. |
| `{{index}}`, `{{total}}`, `{{position}}` | Número de lámina, total y `first`, `middle`, `last` o `single`. |
| `{{service}}` | Servicio de la pieza. |
| `{{tokens}}` | Contenido de `tokens.css`. |
| `{{image}}` | Foto de fondo incrustada como data URI. Un template que lo usa es una plantilla con foto: solo se ofrece al post. |
| `{{image_position}}` | Qué parte de la foto se ve: `center` o `N% center`. |
| `{{align}}` | De qué lado va el texto: `left`, `right` o `center`. |
| `{{lang}}` | Idioma del HTML, siempre `es`. |
| `{{data}}`, `{{duration}}` | Solo reels: los datos del reel en JSON y su duración en segundos (ver Reels). |
| `{{composition}}` | Solo el marco del reel animado: la composición que escribe el animador. |

### Foto de fondo

En una plantilla con foto el agente busca la foto en Pexels (skill `post-foto-squai`) y el servidor la descarga al renderizar: solo `https://images.pexels.com`, sin redirecciones, `content-type` `image/*`, hasta 15 MB y 25 s. Si la descarga falla, la pieza queda en error; no hay enlace remoto de respaldo.

La persona puede subir su propia foto desde la ventana del post (`POST /api/items/:id/photo?name=foto.jpg`, con el archivo como cuerpo): jpg, png o webp, hasta 15 MB, y el contenido debe ser la imagen que dice la extensión. Se rechaza con 409 si la pieza se está produciendo o ya se publicó. Con foto subida el agente no busca otra, solo se ofrecen plantillas con foto y el render la lee del disco con los mismos límites. Si la pieza ya estaba producida (revisión, ajustes o aprobada), cambiar la foto la manda a ajustes con la anotación «Cambió la foto de fondo: recomponer»: el revisor recalcula solo la alineación y la posición, y el copy y el texto de las láminas quedan igual. Al cambiar el formato de la pieza, la foto o el video grabado quedan guardados, pero solo cuentan en el formato al que pertenecen.

Tras el primer render de una plantilla con foto, el agente mira la imagen (pase visual) con el checklist de la skill y, si corrige la alineación o la posición, se renderiza una sola vez más. Si no pudo verla, la pieza queda con el primer render y un aviso de revisión visual pendiente.

### Reels

Los reels se exportan con [HyperFrames](https://github.com/heygen-com/hyperframes). El template es un HTML con una línea de tiempo de GSAP registrada en `window.__timelines` y lleva `<meta name="engine" content="hyperframes">`. HyperFrames codifica la imagen una sola vez. FFmpeg copia esa pista al MP4 final con audio AAC y `faststart`. Se comprueba la [salida estándar](GLOSSARY.md) al renderizar y antes de publicar en Instagram o LinkedIn. Instala `ffprobe` junto a `ffmpeg`.

El reel animado se hace con un marco: la plantilla que lleva `{{composition}}`, donde va la composición que el animador escribe para el guion. El marco recibe en `{{data}}` el objeto `service`, `duration`, `beats` (cada beat del guion con `role`, `text`, `visual`, `characters`, `cta`, `start` y `seconds`) y `cta_word`, y la duración total en `{{duration}}`. Los segundos de cada beat los calcula el servidor: 2,5 palabras por segundo, mínimo 1,5 s, +1 s si es un mecanismo o lleva personaje y al menos 3 s el cierre. El reel con video grabado usa una plantilla sin `{{composition}}`: recibe `beats` vacío y además `footage` y `edit`.

Antes del video, el servidor abre el marco con la composición en Chromium y verifica que no haya errores de JavaScript, que el timeline `main` exista y que dure lo que el guion; si falla, el animador corrige con el error exacto, hasta dos veces. Si sigue fallando en la primera producción, la pieza queda en error sin video pero con su guion y la última composición: se pasa a revisión y se pide un ajuste concreto del movimiento, o se vuelve a producir.

#### Workspace que ya existía

El marco (`templates/reel-marco.html`) y la skill del animador (`.claude/skills/animador-reel`) son archivos iniciales: un workspace que no los tiene los recibe al arrancar, sin tocar lo demás. Si el manifiesto no tiene sección `## animador`, el animador recibe la del manifiesto inicial (su skill, `sistema-de-video.md` y los aprendizajes aprobados del reel). La plantilla vieja `reel-hyperframes.html` queda en el workspace pero ya no se ofrece para el reel animado; se puede borrar desde Archivos.

Estos archivos de un workspace existente traen reglas del reel anterior al marco y se actualizan a mano desde Archivos (los del workspace de pruebas, en `tests/fixtures/workspace`, sirven de referencia):

- `bases/sistema-de-video.md`: colores del marco por servicio, tono oscuro en tensión y mito, sin «palabra por palabra», sin el tope de 40 s, sin «texto siempre Midnight».
- `bases/estrategia.md`: el reel animado va sin voz en off y la oferta en la escena de cierre.
- La skill `video-reel`: el guion en beats (variante, roles, personajes) en lugar de escenas.
- La skill `estrategia-parrilla`: el reel animado sin voz y la oferta en el cierre.

En Templates, la vista previa de un reel tiene controles de reproducción, y «Exportar muestra» genera un MP4 de prueba. El aviso del render aparece en toda la app.

HyperFrames usa licencia Apache 2.0 y GSAP su licencia estándar sin costo.

### Video grabado

Un reel admite una grabación subida desde la pieza. Al subirla, el productor corre de nuevo y la ejecución hace cuatro pasos, visibles en el hilo de la pieza:

1. Prepara el material a 1080×1920 en H.264 y conserva sus fps entre 23 y 60. Para otras tasas y para el reel animado usa 30 fps. El original se borra.
2. Transcribe el audio palabra por palabra con Whisper local, a través de `hyperframes transcribe`.
3. El agente recibe la transcripción y devuelve el plan de edición: recorte, correcciones, palabras resaltadas, título, animaciones y cierre.
4. HyperFrames compone el video sobre la grabación.

El reel grabado usa la biblioteca editable `componentes.html`. Declara tipos y campos en `#componentes` y los dibuja en `KINDS`. Recibe `footage` (fuente y corte), `edit` (palabras y subtítulos) y `plan` (gráficos en segundos, zona segura, paleta y recursos). En Skills se editan los SVG como `icono-nombre.svg` o `personaje-nombre.svg`. La actualización 130 instala la biblioteca, las fuentes y el catálogo.

La primera transcripción compila whisper.cpp y descarga el modelo (unos 500 MB con `small`) en la carpeta del usuario del servicio. Necesita `cmake`, un compilador de C++ y salida a `huggingface.co`.

## Límites de Oracle

La sección Servidor muestra procesador, memoria, disco y tráfico de salida frente a la capa gratuita: 4 OCPU, 24 GB de memoria, 200 GB de almacenamiento y 10 TB de salida al mes. Los agentes corren de uno en uno, el servicio queda limitado a 3,5 núcleos y 20 GB, cada pieza conserva solo los archivos de su última versión y los agentes se pausan si quedan menos de 2 GB libres.

## Permisos de Meta

| Función | Permiso |
| --- | --- |
| Publicar | `instagram_basic`, `instagram_content_publish` |
| Analítica | `instagram_manage_insights` |
| Primer comentario | `instagram_manage_comments` |

## Variables

| Variable | Uso |
| --- | --- |
| `HOST` | Interfaz donde escucha. Por defecto `127.0.0.1`. |
| `PUBLIC_URL` | URL pública del servidor. Instagram descarga las piezas desde aquí. |
| `ADMIN_PASSWORD` | Contraseña de la interfaz. |
| `SESSION_SECRET` | Secreto de la sesión. |
| `TIMEZONE` | Zona horaria de los hooks semanales. |
| `CLAUDE_BIN` | Ruta de Claude Code. |
| `AGENT_MAX_BUDGET_USD` | Tope de gasto en dólares de cada llamada a un agente. Por defecto `3`. Al superarlo, la ejecución falla sin reintentos y conserva su costo. |
| `CHROMIUM_PATH` | Ruta de Chromium. |
| `FFMPEG_PATH` | Ruta de ffmpeg. Por defecto `ffmpeg`. |
| `TRANSCRIBE_MODEL` | Modelo de Whisper. Por defecto `small`. `medium` acierta más y tarda más. |
| `TRANSCRIBE_LANGUAGE` | Idioma del audio. Por defecto `es`. |
| `HEADLESS_SHELL_PATH` | Ruta de Chrome Headless Shell para HyperFrames. Por defecto usa el que instala Playwright. |
| `IG_APP_ID` | App ID de Meta. |
| `IG_APP_SECRET` | App secret de Meta. |
| `IG_CONFIG_ID` | Configuration ID de Unified Login. |

## Estructura

| Ubicación | Contenido |
| --- | --- |
| `src/server` | API, cola, agentes, render de láminas y video, monitor y publicador |
| `src/web` | Interfaz |
| `deploy` | Instalador, despliegue, respaldo y servicios |
| `regression` | Piezas históricas (`fixtures`) del set de regresión y sus corridas (`runs`, fuera de git) |
| `data` | Base de datos, piezas y workspace editable (bases, skills, templates, agentes) |

## Set de regresión

Prueba un cambio de prompt, de bases, de manifiesto o de topes **antes** de llevarlo a producción. Corre el executor real (`claude`) sobre las piezas de `regression/fixtures`, con el workspace local (`$DATA_DIR/workspace`, por defecto `data/workspace`), y por cada pieza reporta las reglas en código que incumple la respuesta, el costo y la duración. Llama a Claude Code de verdad y gasta: es manual y no corre en CI (con `CI` definida se niega).

```bash
npm run regresion -- correr antes            # corrida "antes" (etiqueta libre)
# ...cambia prompts, bases o manifiesto...
npm run regresion -- correr despues
npm run regresion -- comparar antes despues  # por pieza: incumplimientos y costo, antes → después
npm run regresion -- correr prueba --solo post-learn-docentes,reel-detras-de-squai
```

Cada corrida deja `regression/runs/<etiqueta>.md` (para la revisión humana rápida: incumplimientos, costo, duración y la respuesta completa) y `<etiqueta>.json` (lo que lee `comparar`). Úsalo también tras cambiar el modelo de un agente. Las fixtures marcadas `reconstruida` se armaron a mano a partir de piezas reales; reemplázalas por `produccion` al exportar piezas reales (mismo formato JSON, `transcript` opcional para reels con video grabado).

Cada fixture mide al productor, salvo las que dicen `"agent": "revisor"`: esas traen la propuesta actual (`proposal`) y las anotaciones (`annotations`) y miden al revisor con sus topes y su esfuerzo (solo piezas con láminas, sin video grabado). Si existe `$DATA_DIR/content.db`, los prompts llevan los aprendizajes aprobados que aplican a cada pieza, como en producción; sin esa base van sin aprendizajes. Abrir la base aplica sus migraciones: usa una copia local, no la de producción.

## Pruebas

```bash
npm test
npm run typecheck
```
