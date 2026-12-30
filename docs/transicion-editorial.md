# Transición de la taxonomía a la estrategia

Al arrancar, el servidor recupera la taxonomía de cada perfil como contexto de su estrategia (#234, `src/server/editorial.ts`). Desde #235 las listas no llegan a ningún agente ni validan una pieza: solo sugieren en el formulario. Los datos, su editor y estas rutas siguen hasta #236.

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

El registro de cada perfil está en `settings`, clave `editorial:<perfil>`: la taxonomía original, el balance y el texto añadido. Las versiones de `taxonomia.json` y de `estrategia.md` siguen en `.versiones/`.

## Operación

Las rutas piden sesión.

- `GET /api/profiles/<perfil>/editorial`: el balance.
- `POST /api/profiles/<perfil>/editorial/migrate`: repite la migración, reanuda una interrumpida o rehace una revertida.
- `POST /api/profiles/<perfil>/editorial/discard` con `{"field", "value"}`: descarta un pendiente.
- `POST /api/profiles/<perfil>/editorial/revert`: retira de la estrategia solo lo añadido y conserva los cambios posteriores. Si la persona editó ese texto, no toca nada y responde `"kept": true`.

Desde el chat, el coordinador prepara con `proponer_resolver_pendientes` enlazar un servicio con una ficha existente o descartar un dato, y se aplica al confirmarlo. No cambia la estrategia ni las fichas. Un pendiente también se cierra al nombrarlo en la estrategia o al crear su ficha. Un perfil revertido no se migra solo en los siguientes arranques.

## Pasos para #236 y #230

1. Respaldar la base de datos y el workspace juntos: el registro y los archivos se corresponden.
2. Arrancar la versión candidata sobre una copia y revisar en los registros los errores `editorial.migracion`.
3. Consultar el balance de cada perfil. Con datos en `taxonomia.json`, seguir solo si `state` es `hecho`. `sin migrar` con datos indica un fallo: corregirlo y repetir.
4. Resolver o descartar cada pendiente con su responsable. No retirar la taxonomía de un perfil con pendientes.
5. Arrancar otra vez y comprobar que ni la estrategia ni su historial cambiaron.
6. Al retirar `taxonomia.json`, conservar su historial en `.versiones/` y la clave `editorial:<perfil>`: son el original recuperable.

Para volver atrás, revertir cada perfil **antes** de instalar la versión anterior, que no conoce estas rutas. Si `taxonomia.json` ya se retiró, recuperarlo de `original` en el balance. La versión anterior funciona también sin revertir: lee la estrategia como un documento más.

## Lo que queda para #236

- `taxonomia.json`, su editor en la pestaña Taxonomía y `GET`/`PUT /api/profiles/<perfil>/taxonomy`.
- Las sugerencias del formulario de piezas y los servicios que ofrecen Biblioteca y Aprendizajes.
- Las tablas de Analítica por pilar, CTA, gancho y situación.
- Las columnas `pillar`, `service`, `funnel`, `cta`, `hook` y `situation` de una pieza. Son notas opcionales: retirarlas o dejarlas es de #236.

## Volver a antes de #235

No cambia la base de datos. Revertir la actualización 235 del workspace e instalar la versión anterior. Una pieza creada sin notas, o con un gancho que no está en la lista, se sigue leyendo; esa versión no deja escribir otro que no esté en la lista.

## Volver a antes de #246

La palabra de CTA salió de la base de datos al arrancar la versión con #246. Los textos ya la traen escrita y no cambian; el dato aparte queda en la tabla `retired_cta_words`.

1. Respaldar la base de datos y el workspace juntos.
2. Con la app detenida, correr `npm run cta:revert`: revierte la actualización 246 del workspace y devuelve la palabra a cada pieza. Si otra actualización escribió después en los mismos archivos, se detiene sin tocar nada: entonces se vuelve con el respaldo que hizo el deploy.
3. Instalar la versión anterior antes de volver a arrancar. Si arranca otra vez la versión con #246, la columna se retira de nuevo.

Las marcas de qué llamadas pedían palabra (`ctasWithWord`) no vuelven solas en un perfil cuya taxonomía se guardó después: están en las versiones anteriores de su `taxonomia.json`.

Una actualización revertida no se aplica sola otra vez: para volver a la versión con #246, sus cambios del workspace tienen que publicarse con otro número.
