# La app se reparte en menú, centro y Tareas

Estado: aceptado (2026-12-30)

Reemplaza de los ADR [0026](0026-el-trabajo-junto-al-chat.md) y [0027](0027-principal-es-una-conversacion-fija.md) dónde se ve cada cosa, y del [0028](0028-subagentes-en-el-trabajo.md) que a quien trabaja solo se le mira. Lo demás de los tres sigue igual.

## Contexto

El chat, los pendientes, el trabajo en marcha y el detalle de una pieza compartían el mismo lado de la pantalla: abrir uno cerraba otro. Los pendientes no se veían sin abrir el panel, una indicación larga dejaba una tarjeta con su propio desplazamiento y a quien producía no se le podía decir nada sin detenerlo. El menú tenía nueve entradas de igual peso.

## Decisión

- **Tres paneles.** A la izquierda, dónde ir: Estudio, Calendario, Biblioteca, los chats en una carpeta por perfil y Ajustes. En el centro, lo que se mira. A la derecha, Tareas. El menú se recoge en íconos. Tareas se ensancha desde su borde y se cierra. El navegador recuerda las tres cosas.
- **La conversación fija se llama Estudio.** En el menú lleva cuántas tareas esperan a la persona, de lo mismo que lista el panel. En la URL sigue siendo `principal`: los enlaces guardados abren igual.
- **Una pieza se abre en el centro**, sobre la misma superficie y en el lugar del chat, que queda debajo sin desmontarse. Al cerrarla el chat está donde estaba. Editarla por completo sigue siendo su ventana.
- **Una tarea por dentro es un chat.** Quien trabaja recibe lo que se le escribe sin detenerse, por la entrada de Claude Code, y se sabe cuándo lo leyó. Lo que se escribe desde un subagente le llega a quien lo dirige, con el nombre de aquel. Si nadie trabaja en ella, el mensaje va a Estudio con la pieza citada.
- **Una tarjeta del hilo no se desplaza por dentro.** De una indicación larga se ve la primera línea, y el resto se abre en su sitio.
- **Lo que no se usa a diario se abre desde Ajustes**, también el tema. Sus vistas no cambian.
- **En una ventana mediana** el menú va en íconos y Tareas encima. **En el teléfono** hay una columna con pestañas abajo, y lo demás se abre en un cajón.

El UI Kit no define el aro de estado de una tarea, las carpetas de chats ni el borde que se arrastra: se aprobaron con el mockup de esta composición. Tampoco define un color para lo programado: es el morado del calendario, con el ícono de reloj del kit. El resto son sus componentes, tokens e íconos.

## Alternativas

- **Detener y volver a encargar para decirle algo a quien trabaja.** Pierde lo hecho y cuesta otra producción.
- **Escribirle directo al subagente.** Claude Code solo recibe mensajes para la ejecución entera: quien la dirige decide qué hacer con ellos.
- **Abrir la pieza a la derecha.** Tapaba la tarea de la que venía.

## Consecuencias

- Escribir a quien trabaja exige la versión de Claude Code que fija el repositorio (`deploy/claude-code.version`). Con otra, la tarea se mira y se detiene, como antes.
- Un mensaje que llega cuando el agente ya está cerrando puede quedar sin leer: la tarea lo dice.
- Una vista nueva se abre desde el menú (`Menu.tsx`) o desde Ajustes (`Ajustes.tsx`), no desde los dos.
