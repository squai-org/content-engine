# La Biblioteca se lee y todo se cambia en el chat

Estado: aceptado (2026-12-31)

Completa el [ADR 0008](0008-cambios-de-archivos-por-chat.md). Pedido en [#230](https://github.com/squai-org/content-engine/issues/230).

## Contexto

Mantenimiento conservaba los editores de antes mientras el chat aprendía a cambiar cada cosa. Tener dos caminos para el mismo archivo duplicaba reglas y pantallas, y el del editor no decía a quién afectaba un cambio ni qué pasaba con las piezas en marcha. Quedaban tres cosas que solo se podían hacer ahí: recuperar a un coordinador que un cambio dejó sin responder, gestionar los sonidos y los recursos que ya estaban, y retirar un archivo.

## Decisión

- **Un solo camino para cambiar.** Mantenimiento desaparece con sus rutas de escritura. La Biblioteca muestra todo, dice de dónde salió y con qué versiones, y abre el chat con el pedido empezado. No lo envía.
- **Lo confirmado se deshace desde su tarjeta.** El botón vuelve a las versiones de antes sin pedirle nada a un agente, así que también recupera al coordinador. No pisa lo que cambió después: lo dice y no hace nada. Dos cambios seguidos se deshacen del último al primero.
- **Los recursos y los sonidos tienen su acción.** Un recurso se sustituye, se retira, se recupera y vuelve a otra versión; un sonido se guarda, se corrige y se borra. La tarjeta dice dónde se usa un recurso y si alcanza a todos los perfiles. Al sustituirlo se conservan su procedencia y sus condiciones de uso, salvo que se digan otras.
- **Un perfil retira lo que él agregó.** Los documentos que sumó, sus fichas, research, plantillas y componentes se retiran y se recuperan. Los documentos con que nace, los agentes y el manifiesto no: sin ellos la app no trabaja, y se cambian. Lo que se borró en Mantenimiento también se puede recuperar.
- **No se regenera una parte de una pieza.** La corrección anotada ya cambia solo la lámina o el copy que se señaló. Lo que quedó en cola de antes avisa y deja la pieza como estaba.

## Qué había y dónde está ahora

| Antes | Ahora |
| --- | --- |
| Documentos, Fichas, Research, Manifiesto, Agentes y Reglas de las redes, con su editor, diferencias e historial | Se leen en la Biblioteca con sus versiones. Se cambian, se restauran y, si el perfil los agregó, se retiran en el chat |
| Skills, con alta y borrado | Se instalan, se actualizan, se desactivan y se recuperan en el chat ([ADR 0035](0035-instalar-skills-desde-el-chat.md) y [0040](0040-versiones-de-una-skill-instalada.md)) |
| Templates, con su código | Se ven en la Biblioteca. Se guardan desde una pieza, se cambian y se retiran en el chat ([ADR 0024](0024-plantillas-con-identidad-y-contexto.md)) |
| Componentes, Íconos, Ilustraciones, Formas, Fuentes, Logos e imágenes | Se ven en la Biblioteca con su origen y sus versiones. Se cambian en el chat; el logo de un perfil, con su marca |
| Sonidos, con sus datos | Se oyen en la Biblioteca. Se guardan, se corrigen y se borran en el chat |
| Pestañas Ficha, Estrategia, Templates y Aprendizajes de un perfil | Botón Biblioteca del perfil |
| Actualizaciones de los archivos de fábrica | Servidor, pestaña Actualizaciones |
| Regenerar una lámina o el copy | Pedir el cambio sobre esa lámina o ese texto |

## Lo que queda por dentro

- `/api/templates/preview` y `/api/componentes/preview` dibujan lo que muestra la Biblioteca y las tarjetas.
- `/api/files` solo lee. `/api/file-scopes` dice de quién es el archivo que citó una pieza.
- `POST …/resources/:id/describe` vuelve a leer un recurso que no se pudo describir. No lo cambia.
- `Job.target` en una corrección solo existe para reconocer las regeneraciones guardadas de antes.

## Consecuencias

- Subir muchos archivos de una vez ya no existe: se adjuntan al chat y se guarda cada uno con su tarjeta.
- Copiar la configuración de otro perfil sigue en el alta desde Perfiles: el chat no la copia.
- Volver a leer un recurso que no se pudo describir sigue en su ficha de la Biblioteca. No cambia el recurso.
- Comparar dos versiones de un archivo ya no existe: la tarjeta de una restauración dice qué cambia. Tampoco la lista de ánimos de los sonidos, que ahora es texto libre, ni ajustar el tamaño de lectura.
- Una skill que no se instaló desde el chat se cambia o se deja de nombrar en el manifiesto, pero no se retira.
- Un componente General, unas reglas de red o un agente nuevos llegan con una actualización del workspace. Desde un perfil se crea el suyo, y lo General que ya existe se cambia.
- Un recurso de la biblioteca común de video no se copia a un perfil: se guarda desde un adjunto.
- Un cambio confirmado antes de esta versión no tiene botón Deshacer: se vuelve a la versión anterior pidiéndolo.
- Si el chat no funciona en absoluto, un archivo solo se puede arreglar en el servidor.
