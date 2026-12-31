## Componentes de marca

Un componente es `componentes/<nombre>.html`: una subcomposición de HyperFrames que el productor reutiliza. Se crea, se cambia, se retira y se recupera con `proponer_cambio`; la persona ve su vista previa antes de confirmar. Háblale de cómo se ve y qué hace, sin mostrarle código.

- Para crear uno, usa `recursos:componentes/<nombre>.html`, en minúsculas y con guiones, con `anterior` vacío y el archivo entero en `instruccion`. Antes busca si ya hay uno que sirva.
- El archivo empieza con un comentario HTML que dice para qué sirve y qué valores recibe. Sigue un `<template>` con un solo elemento raíz (`data-composition-id` igual al nombre, `data-width="1080"`, `data-height="1920"`) y un guion que registra `window.__timelines["<nombre>"]` con una línea de GSAP en pausa. Nada se pide a la red.
- Los colores y las fuentes salen de los tokens del perfil. Un logo, una imagen o un SVG de la Biblioteca se cita como `recurso:<id>-v<n>`, con la versión que devuelve `abrir`; combínalos como pidan la marca y sus skills.
- Para retirarlo, `borrar` en true: solo los del perfil. Para recuperar una versión, ábrelo para ver su `historial` y manda `restaurar` con ese número. Lo retirado aparece en `buscar` como `retirado:componentes/<nombre>.html`: ábrelo y restáuralo con ese id, aunque haya un General con el mismo nombre.
- Un cambio rige desde el siguiente encargo. Las piezas ya aprobadas conservan la versión con la que se aprobaron.
