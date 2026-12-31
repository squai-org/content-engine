# La Biblioteca se abre en una galería y los aprendizajes pendientes están en su Memoria

Estado: aceptado (2026-12-31)

Amplía los [ADR 0011](0011-memoria-por-perfil.md) y [0042](0042-todo-se-cambia-en-el-chat.md).

## Contexto

La Biblioteca solo enseñaba documentos: lo que la app produce no se veía junto en ninguna parte. Y los aprendizajes tenían pantalla propia, aunque desde el ADR 0011 se deciden en una tarjeta del hilo. Esa pantalla era además el único sitio donde se veían algunos: una corrección que no salió de un hilo, o el texto para la cuenta de otro perfil, deja un pendiente sin tarjeta.

## Decisión

- **Se abre en Piezas.** Salen las que ya tienen una versión, enteras y en grande, con el mínimo de texto: primero lo que está por salir y luego lo publicado. Se abren en el centro, como en el resto de la app.
- **Un solo selector.** El ámbito de la Biblioteca es el perfil de la cabecera, que ahí también ofrece General. General no cambia el perfil activo.
- **Un solo buscador**, que mira en todo a la vez. Por eso ya no hay una vista «Todo».
- **De a diez.** La galería y las listas enseñan diez cosas; un enlace «Ver más» al final trae las diez siguientes.
- **Lista y detalle al lado**, y el detalle encima cuando no caben los dos. Se decide por el ancho del centro, no por el de la ventana.
- **No hay pantalla de Aprendizajes.** Todos los pendientes del perfil salen en Memoria, en «Por aprobar», con su alcance, su motivo y la pieza de donde salen. «Decidir en el chat» abre el chat con el pedido escrito: la tarjeta que prepara el coordinador reconoce el pendiente por su texto y conserva su origen.
- **El coordinador sigue sin leer los pendientes.** Van en la respuesta de `/api/library` y no en la lista que comparte con `buscar`: mientras esperan, él solo sabe que hay una tarjeta.

## Consecuencias

- Un enlace a la vista Aprendizajes abre la Memoria del perfil.
- Se pierde la lista de los aprendizajes cerrados (descartados, archivados, fusionados) y aprobar aparte uno que se parece a otro con el mismo alcance: en el chat se juntan. Tampoco se ve cuántos hay de los que admite el perfil: al llegar al tope lo dice la tarjeta. Las cifras de la pieza de origen se ven al abrirla.
- Las rutas `/api/aprendizajes` ya no tienen pantalla que las use; quedan mientras las usen las pruebas.
