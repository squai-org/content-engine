# Pendientes de seguridad

| Pendiente | Riesgo | Acción |
| --- | --- | --- |
| Límite de intentos en el login | `POST /api/login` solo espera 300 ms por intento. Permite fuerza bruta contra `ADMIN_PASSWORD`. | Bloquear por IP tras 5 fallos en 15 minutos. |
| `/media/` público | Instagram necesita descargar las piezas. Quien tenga el enlace ve piezas aún no publicadas. Los nombres llevan UUID. | URLs con firma y expiración, o borrar los archivos tras publicar. |
| SSH abierto a `0.0.0.0/0` | Intentos de acceso constantes. La autenticación por contraseña está desactivada, verificado con `sshd -T`. | Opcional: limitar el origen a una IP fija o usar el servicio Bastion de Oracle. |
| Token de Instagram en claro | Se guarda en SQLite y entra en los respaldos, que quedan con permisos 600. | Cifrarlo con una clave derivada de `SESSION_SECRET`. |

## Regla que debe mantenerse

Los agentes solo tienen herramientas de lectura y búsqueda web (`Read`, `Glob`, `Grep`, `WebSearch`, `WebFetch`, `Skill`). El contenido de la web no es confiable y puede traer instrucciones ocultas. Mientras los agentes no puedan escribir archivos ni ejecutar comandos, el impacto queda acotado. No agregar `Bash`, `Write` ni `Edit` a `SAFE_TOOLS` en `src/server/domain.ts`.

El frontmatter de cada agente (`tools`) se edita desde Archivos, pero no puede ampliar ese conjunto: guardar un agente con una herramienta fuera de `SAFE_TOOLS` devuelve 400, y `claudeArgs` (`src/server/claude.ts`) pasa en `--tools` y `--allowedTools` solo las del frontmatter que están en `SAFE_TOOLS`.

El productor y el revisor tienen `WebSearch` y `WebFetch` para buscar la foto de fondo en Pexels: lo que leen de la web no es confiable y puede traer instrucciones ocultas. La foto que proponen es solo una URL, y el servidor solo la descarga de `https://images.pexels.com`, sin redirecciones, `image/*`, hasta 15 MB y 25 s (`downloadPhoto` en `src/server/engines.ts`).

Para mirar una foto subida o el render del pase visual, `claudeArgs` agrega con `--add-dir` la carpeta de la pieza en `<DATA_DIR>/media/<id>`. Es solo lectura porque las herramientas siguen siendo las de `SAFE_TOOLS`. Ojo: `--add-dir` no aísla; `Read` sin restricción de ruta ya puede leer fuera del workspace, salvo lo que bloquea `UNTRUSTED_READS`.

Ningún agente lee por su cuenta el research semanal (`research/` ni su historial en `.versiones/research/`): `claudeArgs` lo bloquea con `--disallowedTools` (`UNTRUSTED_READS`). El planner lo recibe en el prompt, marcado como no confiable.
