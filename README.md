# Content Engine

Planea, produce, revisa y publica contenido de Instagram con agentes de Claude Code.

## Flujo

1. El planner crea las ideas de la semana.
2. El productor escribe primero los textos de las láminas, o el guion y una propuesta en un video. Aprobados, compone la pieza en su propia carpeta, mira cómo queda, la corrige y la entrega.
3. Una persona revisa, anota ajustes y aprueba.
4. El sistema publica en la fecha programada, solo las piezas aprobadas. Ninguna pieza se publica sin aprobación humana.

Cada ejecución de un agente se ve como una conversación, y se puede cancelar o reejecutar: las de una pieza, en el hilo de la pieza; las que esperan o corren y las del planner, en Servidor. Lo que corre para un perfil se sigue junto al chat, en el panel Producción.

## Requisitos

- Node 22.18 o superior
- Claude Code con sesión iniciada
- Chromium
- ffmpeg y ffprobe, para exportar los videos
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
5. En Perfiles, abre el perfil, ve a la pestaña Canales y pulsa Conectar. También puedes pedirlo en el chat del perfil: al volver de Instagram confirmas la cuenta en el hilo. Cada perfil conecta su propia cuenta.

Si Meta no asigna ninguna cuenta, edita la misma configuración en Facebook Login for Business, Configurations, agrega `business_management` y vuelve a conectar.

## Templates

Un template es un HTML con dos etiquetas `meta`: `size` (por ejemplo `1080x1350`) y `formats` (`post`, `carrusel`). La sección Templates lo muestra con contenido de muestra y permite editarlo con vista previa en vivo.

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

### Láminas

El productor compone cada post, carrusel y story de foto como un HTML por lámina en la carpeta de la pieza. Ahí tiene los `tokens.css`, los logos y los recursos del perfil, y sus plantillas como punto de partida: puede usar una, cambiarla o hacer otra composición. Un perfil sin plantillas produce igual. Mira el resultado con el mismo render que se publica y lo corrige antes de entregar. El servidor comprueba que las láminas estén, que se dibujen y que no pidan nada de fuera. La primera puede decir otra medida con `<meta name="size" content="1080x1080">`; si la pieza sale en Instagram, de 4:5 a 1.91:1. Las decisiones están en el [ADR 0009](docs/adr/0009-laminas-compuestas-en-carpeta.md) y el [ADR 0010](docs/adr/0010-la-plantilla-es-un-punto-de-partida.md).

Cómo se componen se cambia en Biblioteca → General → Skills, en `composicion-de-laminas`. Los topes de cada agente (modelo, esfuerzo, turnos, minutos y dólares) están en su archivo, y todos los límites del servidor, con su motivo, en [Los límites de los agentes](docs/limites-de-los-agentes.md).

### Foto de fondo

El agente pide fotos de archivo con `buscar_foto`. Configura `FUENTES_DE_FOTOS` con hosts HTTPS exactos y sus licencias, por ejemplo `images.pexels.com=Pexels License;fotos.example.org=CC0`. Sin configurar se usa Pexels. Vacío desactiva la búsqueda. Elige solo fuentes cuya licencia permita publicar el material. El servidor conserva URL y licencia en `foto/fuentes.txt` junto a la composición. La descarga admite `image/*`, sin redirecciones, hasta 15 MB y 25 s.

La persona puede subir su propia foto desde el detalle del post (`POST /api/items/:id/photo?name=foto.jpg`, con el archivo como cuerpo): jpg, png o webp, hasta 15 MB, y el contenido debe ser la imagen que dice la extensión. Se rechaza con 409 si la pieza se está produciendo o ya se publicó. Con foto subida el agente no busca otra y el render la lee del disco con los mismos límites. Si la pieza ya estaba producida (revisión, ajustes o aprobada), cambiar la foto la manda a ajustes con la anotación «Cambió la foto de fondo: recomponer»: el productor vuelve a componer sobre la foto nueva, y el copy y el texto de las láminas quedan igual. Al cambiar el formato de la pieza, la foto o el video grabado quedan guardados, pero solo cuentan en el formato al que pertenecen.

### Videos

Motion, reel y story de video no usan plantilla. El productor escribe una carpeta de [HyperFrames](https://github.com/heygen-com/hyperframes) para cada pieza y el servidor la renderiza sin red, comprueba la [salida estándar](GLOSSARY.md) y guarda el MP4. Instala `ffprobe` junto a `ffmpeg`. La decisión está en el [ADR 0005](docs/adr/0005-video-con-composicion-nativa.md).

Cómo se ve y suena un video se cambia en Biblioteca, sin desplegar:

| Qué | Dónde |
| --- | --- |
| Qué agente atiende cada encargo del chat | `contexto/encargos.md` |
| Qué skill usa cada paso | Líneas `preproduccion`, `composicion`, `sonido` y `grabacion` del productor en `contexto/manifiesto.md` |
| Guion, tomas y propuesta que se aprueban, y qué partes tiene | Skill `propuesta-de-composicion` |
| Escenas, ritmo, textos, personajes y autorrevisión | Skill `composicion-hyperframes` |
| Cortes, encuadre y subtítulos sobre una grabación | Skill `edicion-hyperframes` |
| Búsqueda, licencia y mezcla de música y efectos | Skill `audio-de-la-pieza` |
| Marca del perfil, cierre, efectos de sonido y música | `DESIGN.md` del perfil |
| Duración por formato, zona segura y nivel de la voz | Bloque de valores de `sistema-de-video.md` |

Los nombres de skill de la tabla son los que trae la app: puedes cambiarlos si también cambias la línea del manifiesto. Si solo cambias el nombre de la carpeta, la app encuentra la skill por el `name` de su encabezado. Si una skill se borró, la pieza se detiene y dice cuál recuperar: en Biblioteca → General → Skills, créala con ese nombre, abre su historial y restaura la versión anterior.

El guion y la propuesta se aprueban una sola vez, en el hilo donde se pidió el video o en el detalle de la pieza ([ADR 0014](docs/adr/0014-preproduccion-aprobada-en-el-hilo.md)).

La actualización 151 del workspace retira lo que solo usaba el motor de video anterior y conserva lo que cada perfil había cambiado. Los MP4 anteriores se siguen publicando y descargando.

HyperFrames usa licencia Apache 2.0 y GSAP su licencia estándar sin costo.

### Grabación y voz

La persona sube desde la pieza la grabación de un reel o una story de video, o la voz en off de un motion. El servidor prepara el video a 1080×1920 en H.264, conserva sus fps entre 23 y 60 (para otras tasas usa 30) y nivela la voz. Después transcribe el audio palabra por palabra con Whisper local, a través de `hyperframes transcribe`, y el productor compone siguiendo esos tiempos.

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
| `AGENT_MAX_BUDGET_USD` | Tope de gasto en dólares de una llamada a un agente que no lleva `maxBudgetUsd` en su archivo. Por defecto `3`. Al llegar, la ejecución se detiene, el trabajo queda guardado y «Reintentar» continúa desde ahí. |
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

Prueba un cambio de prompt, de bases, de manifiesto o de topes **antes** de llevarlo a producción. Corre el executor real (`claude`) sobre las piezas de `regression/fixtures`, con el workspace local (`$DATA_DIR/workspace`, por defecto `data/workspace`), y por cada pieza (posts y carruseles) reporta las reglas en código que incumple la respuesta, el costo y la duración. Llama a Claude Code de verdad y gasta: es manual y no corre en CI (con `CI` definida se niega).

```bash
npm run regresion -- correr antes            # corrida "antes" (etiqueta libre)
# ...cambia prompts, bases o manifiesto...
npm run regresion -- correr despues
npm run regresion -- comparar antes despues  # por pieza: incumplimientos y costo, antes → después
npm run regresion -- correr prueba --solo post-learn-docentes
```

Cada corrida deja `regression/runs/<etiqueta>.md` (para la revisión humana rápida: incumplimientos, costo, duración y la respuesta completa) y `<etiqueta>.json` (lo que lee `comparar`). Úsalo también tras cambiar el modelo de un agente. Las fixtures marcadas `reconstruida` se armaron a mano a partir de piezas reales; reemplázalas por `produccion` al exportar piezas reales (mismo formato JSON).

Cada fixture mide al productor, salvo las que dicen `"agent": "revisor"`: esas traen la propuesta actual (`proposal`) y las anotaciones (`annotations`) y miden al revisor con sus topes y su esfuerzo. Si existe `$DATA_DIR/content.db`, los prompts llevan los aprendizajes aprobados que aplican a cada pieza, como en producción; sin esa base van sin aprendizajes. Abrir la base aplica sus migraciones: usa una copia local, no la de producción.

## Evaluación creativa

Compara dos versiones de la app con los mismos encargos reales: cuánto se repiten las piezas, cuál prefiere una persona sin saber de dónde sale cada una y qué criterios cumplen. Se lanza a mano, estima el costo antes de gastar y nunca publica. Ver [docs/evaluacion-creativa.md](docs/evaluacion-creativa.md).

## Pruebas

```bash
npm test
npm run typecheck
```
