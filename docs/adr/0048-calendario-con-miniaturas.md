# El Calendario muestra las piezas en miniatura y reemplaza a Revisión

Estado: aceptado (2026-12-31)

Sigue la composición del ADR [0031](0031-composicion-en-tres-paneles.md) y el detalle único del ADR [0036](0036-la-pieza-entera-en-el-centro.md). Pedido al decidir qué pantallas se quedan en la app.

## Contexto

El Calendario tenía dos cabeceras, siete controles y etiquetas de texto: para saber qué salía había que abrir cada pieza. Usaba los estilos anteriores al UI Kit. Revisión listaba las mismas piezas por estado, y Producción ya las agrupa así.

## Decisión

- **Se ve la pieza.** Cada día muestra la imagen de lo que sale, su estado en un ícono y su hora. El título completo y el estado están en su nombre accesible y al pasar por ella.
- **En un día caben dos.** Las demás se abren con «N más», en texto, y salen como en Producción.
- **Una sola cabecera**, la de la vista: el mes, el filtro, Producción y Crear. El filtro junta perfiles y redes; elegir un perfil lo deja activo, para que Producción muestre el mismo.
- **La semana muestra las piezas en grande** y, con un perfil elegido, sus huecos libres a su hora. La lista de pendientes se quitó: es la de Producción.
- **La forma depende del ancho que le queda al Calendario**, no del dispositivo. Por debajo de 980 px la cabecera va en dos líneas; por debajo de 720 el mes sirve para elegir un día, que se lee debajo, y la semana es una lista.
- **Revisión no existe.** Un enlace a ella abre Producción. Lo que está saliendo ahora se ve en Programadas hasta que termina.

El UI Kit no define un calendario de piezas: la celda, la tarjeta de la semana y el hueco se arman con sus tokens, íconos y componentes.

## Alternativas

- **Renglones con miniatura pequeña en cada día.** Caben tres, pero lo creado no se reconoce.
- **Dejar Revisión para ver todos los perfiles juntos.** El Calendario ya los junta, por fecha.

## Consecuencias

- El estado de una pieza en un ícono es `EstadoDePieza`, y sus palabras, `stateOf`, en `Ficha.tsx`: sirven a cualquier lista.
- Lo que cabe en cada ancho lo comprueba `tests/agenda-navegador.test.ts`, con el menú abierto y recogido.
