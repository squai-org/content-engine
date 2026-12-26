---
name: composicion-de-laminas
description: Componer las láminas de un post, un carrusel o una story de foto como páginas HTML en la carpeta de la pieza, y mirarlas antes de entregar.
---

# Componer láminas

La persona verá una imagen en un teléfono, casi siempre de paso. La composición tiene que hacer una parte del trabajo que el texto no hace: mostrar la relación entre las ideas, dar ritmo, sostener la mirada. Si la quitas y no se pierde nada, todavía no está.

## Buscar la forma

Empieza por la forma de lo que se dice, no por la plantilla. Algunas maneras en que una misma idea cambia según cómo se ve:

- Un costo escondido: el recibo con la línea que nadie mira, o una sola cifra que ocupa todo el cuadro.
- Un antes y un después: dos mitades que se contradicen, o la misma escena repetida con un detalle distinto.
- Un proceso: un camino dibujado que cruza de una lámina a la siguiente, o una lista tachada a mano.
- Una opinión: la frase sola, grande, con el silencio alrededor.

Son ejemplos de cómo pensar, no un catálogo: lo que sirve para esta pieza probablemente no está aquí. Si el perfil acaba de usar un recurso, busca otro. En un carrusel las láminas son una sola pieza: puede haber un elemento que avance entre ellas, un cambio de escala que marque el giro o una lámina casi vacía.

Las plantillas del perfil son una referencia de cómo se ve la marca. Puedes partir de una, tomar una parte o no usarla.

## Mirar

`ver` te muestra las láminas como van a salir. Míralas primero sin leerlas: qué se lleva el ojo, y si es lo que debía llevarse. Después al tamaño de un teléfono: si algo hay que acercarlo para leerlo, está perdido. Cuando algo no funcione, cambia la causa; achicar la letra para que quepa casi nunca lo es.

Si dudas entre dos direcciones, dibuja la portada de cada una en `borradores/` y compáralas.

## Lo que pide el render

- Un archivo por lámina, `lamina-1.html`, `lamina-2.html`…, con el cuerpo a la medida del encargo. Lo que comparten puede ir en un CSS de la carpeta.
- Sin red ni scripts: es una imagen quieta. Lo que necesites está en la carpeta o lo dibujas con HTML, CSS o SVG.
- Los textos que la persona aprobó se escriben como texto de la página, para que la app compruebe que están.
- Las fuentes que no estén en `recursos/fuentes.css` ni en `marca/` no se cargarán: el navegador pondrá otra.
- Una foto pide decidir dónde respira el texto. Si no hay, `buscar_foto` consigue una de archivo; compón sin foto cuando no aporte.
