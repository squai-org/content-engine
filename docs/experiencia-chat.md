# Crear y gestionar contenido desde el chat

Acuerdos de diseño para el [prototipo interactivo](../src/web/chat.prototype.html). El alcance inicial cubre producción, revisión, programación y seguimiento de contenido para Instagram y LinkedIn.

## Interacción

- El chat es el lugar para pedir trabajo y cambiar instrucciones. Admite texto, referencias, archivos y dictado. El dictado genera texto que la persona puede corregir antes de enviar. El material de producción se adjunta por separado.
- La conversación conserva el perfil y la pieza en curso. Las vistas de apoyo permiten revisar la pieza, consultar la biblioteca y ver la agenda. Los controles aparecen cuando ayudan con la tarea actual. Tema claro y oscuro.
- El agente coordinador detecta oportunidades, propone trabajo en el chat y convoca especialistas cuando hace falta. Las rutinas llegan al coordinador. Los especialistas trabajan por encargo.
- Las propuestas de aprendizaje aparecen en la misma conversación para aceptarlas o descartarlas de inmediato. La persona revisa la pieza y confirma su publicación.

## Publicar un archivo terminado desde el chat

Al adjuntar una imagen o un video y pedir su publicación, el archivo original es la pieza final. La aplicación omite la preproducción y el render. Adjuntar por sí solo nunca autoriza una publicación.

El agente reúne los datos necesarios para cada cuenta y formato. Conserva el copy entregado por la persona. Si falta, pregunta «¿Me pasas el copy o lo preparo yo?». Si la persona delega, el agente usa el contexto de la pieza, la voz del perfil y las instrucciones de cada red. Puede recibir el texto de una red y redactar solo el de otra. El primer comentario es opcional cuando el destino lo admite. Una story de Instagram se muestra como solo archivo en el conector actual. Si la persona pide algo que ese formato no envía, el agente lo aclara.

Solo cuando todos los destinos están completos se puede confirmar. La tarjeta muestra el archivo original, el perfil, las cuentas, el formato y los textos exactos por destino junto al momento del envío y la zona horaria. Una sola confirmación permite publicar ahora o programar. Un cambio en el archivo o los datos invalida la propuesta anterior. Los reintentos conservan la salida aprobada y afectan únicamente al destino pendiente.

En el mockup, elegir «Ideas» y «Publicar un archivo terminado». Probar «Te lo paso» para la primera red y generar el texto de la segunda. La agenda simula la semana del 21 al 27 de diciembre de 2026 en Bogotá. La demo trabaja con un archivo por propuesta, usa copys de ejemplo sin analizar el archivo y no envía nada a las redes.

## Marca por perfil

1. La persona adjunta su guía en el chat. El agente conserva y usa el original. Pregunta únicamente por información básica que falte. Sin guía, construye lo mínimo desde las referencias disponibles.
2. Las skills de identidad visual y de voz y tono reúnen las instrucciones del perfil. La primera cubre paleta, tipografía, logo si existe, composición y movimiento cuando corresponda. La segunda define quién habla y cómo adapta su mensaje. Las instrucciones complementarias respetan la guía.
3. Marca y las fichas de esas skills son de solo lectura, incluso al abrirlas desde Todo o Skills. El original se puede consultar. Los cambios de logo, identidad, guía, voz y tono se solicitan en el chat.
4. Una corrección puntual se queda en la pieza. Para una modificación permanente, el chat muestra el perfil, el cambio y su alcance. Al confirmar, las próximas piezas usan la nueva versión. Las anteriores conservan la suya.

## Responsabilidades

El diseño sigue la dirección del [issue 175](https://github.com/squai-org/content-engine/issues/175). Los agentes deciden cómo producir cada pieza con sus skills, documentos y herramientas. Las plantillas siguen disponibles para formatos estáticos. La aplicación gestiona archivos, estados, versiones, límites técnicos de carga y publicación, y aprobaciones. Las decisiones creativas pertenecen a las skills.

Se priorizan las capacidades disponibles en la sesión del proveedor en el servidor. La instalación de skills se solicita desde el chat, con revisión de origen y alcance. YouTube queda para otro issue. Usuarios, permisos y facturación quedan para una etapa posterior.

## Comprobación del prototipo

- Abrir Biblioteca, Marca y ambas fichas. Solo debe haber información y navegación.
- En el chat, pedir «Cambia el tono de la marca a cercano y directo». Confirmar y consultar la skill. La pieza anterior conserva su tono.
- Pedir «Quiero usar mi guía de marca». Probar los dos ejemplos. La guía completa se acepta sin preguntas adicionales. La incompleta pide únicamente el tono.

El prototipo simula conversaciones y acciones en memoria. Reconoce apartados en Markdown y texto plano. La lectura inteligente de otros archivos, la instalación en el servidor y la publicación real quedan para la implementación. Los ejemplos de interpretación del prototipo no definen reglas para producción.
