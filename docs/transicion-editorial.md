# Transición de la taxonomía a la estrategia

Antes, cada perfil tenía seis listas editoriales en `taxonomia.json`. Al arrancar, el servidor recupera las que encuentre como contexto de su estrategia (#234, `src/server/editorial.ts`) y las retira (#236, [ADR 0038](adr/0038-retiro-de-las-listas-editoriales.md)). Ningún agente, pantalla ni validación las usa.

## Qué hace con cada dato

| Dato | Resultado |
|---|---|
| Pilares, etapas, ganchos, situaciones y llamadas a la acción propios | Se añaden al final de `estrategia.md`, en «Referencias editoriales», como ejemplos opcionales. Un perfil sin estrategia la recibe solo si tiene datos propios |
| Llamadas con palabra por mensaje directo | Ya no se migran (#246). La línea que se escribió antes en una estrategia sigue ahí, y es de la persona |
| Tema que la estrategia ya trata | Se omite lo que ya nombra. Lo que no nombra queda pendiente y la estrategia no cambia |
| Servicio con ficha | Se reutiliza `servicios/<nombre>.md`. No se copia ni se edita |
| Servicio sin ficha, o varios nombres para una misma ficha | Pendiente |
| Valor de fábrica en Squai que nadie guardó a mano | Se omite |
| Valor de la configuración de ejemplo en otra marca | Pendiente |
| Frecuencia propia | Se anota y sigue en la planificación. No crea rutinas ni mueve publicaciones |

El registro de cada perfil está en `settings`, clave `editorial:<perfil>`: las listas originales, el balance y el texto añadido. Las versiones de `taxonomia.json` y de `estrategia.md` siguen en `.versiones/`.

## Operación

Las rutas piden sesión.

- `GET /api/profiles/<perfil>/editorial`: el balance.
- `POST /api/profiles/<perfil>/editorial/migrate`: repite la migración, reanuda una interrumpida o rehace una revertida.
- `POST /api/profiles/<perfil>/editorial/discard` con `{"field", "value"}`: descarta un pendiente.
- `POST /api/profiles/<perfil>/editorial/revert`: retira de la estrategia solo lo añadido, devuelve las listas a `taxonomia.json` y conserva los cambios posteriores. Si la persona editó ese texto, no toca la estrategia y responde `"kept": true`.

Desde el chat, el coordinador prepara con `proponer_resolver_pendientes` enlazar un servicio con una ficha existente o descartar un dato, y se aplica al confirmarlo. No cambia la estrategia ni las fichas. Un pendiente también se cierra al nombrarlo en la estrategia o al crear su ficha. Un perfil revertido no se migra solo en los siguientes arranques.

## Cuándo se retiran las listas

Al arrancar, al repetir la migración y al resolver el último pendiente, un perfil sin nada por confirmar pierde su `taxonomia.json`. Antes, el registro guarda todo lo que tenía, así que un corte se termina en el siguiente arranque. Con un pendiente el archivo se queda, sin que nada lo use. Un perfil revertido lo conserva. Si un respaldo trae el archivo otra vez, el siguiente arranque anota lo nuevo y lo vuelve a retirar.

Nada crea las listas: ni una instalación nueva, ni una actualización, ni reiniciar.

## Pasos para actualizar una instalación

1. Respaldar la base de datos y el workspace juntos: el registro y los archivos se corresponden.
2. Arrancar la versión candidata sobre una copia y revisar en los registros los errores `editorial.migracion`.
3. Consultar el balance de cada perfil. `sin migrar` con un `taxonomia.json` en su carpeta indica un fallo: el archivo sigue ahí, se corrige y se repite.
4. Resolver o descartar cada pendiente con su responsable, en el chat del perfil. El archivo se retira con el último; si ese se cerró creando su ficha o nombrándolo en la estrategia, en el siguiente arranque.
5. Arrancar otra vez y comprobar que ni la estrategia ni su historial cambiaron.
6. Conservar `.versiones/` y la clave `editorial:<perfil>`: son el original recuperable.

La evidencia automática está en `tests/retiro-de-listas.test.ts` (API, dos marcas, dos arranques, resultados y reversión), `tests/retiro-de-listas-navegador.test.ts` (pantallas) y `tests/migracion-editorial.test.ts` (cortes y casos de cada dato). Cada una se ejecuta sola con `node --test <archivo>`.

## Volver a antes de #236

No cambia el esquema de la base de datos.

1. Respaldar la base de datos y el workspace juntos.
2. Con esta versión todavía corriendo, revertir **cada perfil que tenga registro** (`state` distinto de `sin migrar`) con la ruta `revert`: devuelve `taxonomia.json` a su carpeta. La versión anterior también tiene esa ruta, pero no devuelve el archivo.
3. Instalar la versión anterior. Lo que la persona escribió después en la estrategia, las piezas nuevas y lo publicado siguen igual.
4. Al volver a esta versión, pedir `migrate` en cada perfil: los revertidos no se migran solos.

Sin revertir, la versión anterior también funciona: lee la estrategia como un documento más y muestra las listas vacías en su editor.

## Volver a antes de #235

No cambia la base de datos. Revertir la actualización 235 del workspace e instalar la versión anterior. Una pieza creada sin notas, o con un gancho que no está en la lista, se sigue leyendo; esa versión no deja escribir otro que no esté en la lista.

## Volver a antes de #246

La palabra de CTA salió de la base de datos al arrancar la versión con #246. Los textos ya la traen escrita y no cambian; el dato aparte queda en la tabla `retired_cta_words`.

1. Respaldar la base de datos y el workspace juntos.
2. Con la app detenida, correr `npm run cta:revert`: revierte la actualización 246 del workspace y devuelve la palabra a cada pieza. Si otra actualización escribió después en los mismos archivos, se detiene sin tocar nada: entonces se vuelve con el respaldo que hizo el deploy.
3. Instalar la versión anterior antes de volver a arrancar. Si arranca otra vez la versión con #246, la columna se retira de nuevo.

Las marcas de qué llamadas pedían palabra (`ctasWithWord`) no vuelven solas en un perfil cuya taxonomía se guardó después: están en las versiones anteriores de su `taxonomia.json`.

Una actualización revertida no se aplica sola otra vez: para volver a la versión con #246, sus cambios del workspace tienen que publicarse con otro número.
