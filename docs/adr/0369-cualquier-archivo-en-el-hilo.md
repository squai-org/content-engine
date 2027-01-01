# Cualquier archivo entra al hilo, y lo que hace Claude vuelve ahí

Estado: aceptado (2027-01-01)

Completa el [0368](0368-consola-en-el-chat.md). Con consola, reemplaza del [0022](0022-videos-y-youtube-en-el-chat.md) que un especialista no vea los adjuntos, y del [0041](0041-registro-del-hilo.md) que un PDF anterior no se pueda volver a abrir.

## Contexto

El chat solo admitía una lista de formatos, y de un Word, un Excel, un .zip o un audio Claude sabía el nombre y nada más. Con consola ya puede abrirlos, pero los adjuntos no estaban en su sala. Tampoco tenía cómo devolver un archivo: lo que hacía en su carpeta se quedaba ahí.

## Decisión

- **Se adjunta cualquier formato.** La app no lo interpreta ni lo ejecuta: lo guarda y lo sirve para descargar. Los que conoce se siguen comprobando por su contenido.
- **Cada hilo tiene una carpeta con sus adjuntos, de solo lectura.** Claude recibe la ruta de cada uno junto al mensaje, también de los anteriores. Lo que cabe en el mensaje le sigue llegando como antes. Lo que la persona retiró no está.
- **Quien recibe un encargo de ese hilo ve la misma carpeta.**
- **Claude entrega un archivo con una herramienta de la app**, `entregar_archivo`. Queda como adjunto de su respuesta: se descarga, y las demás herramientas lo reciben como uno que envió la persona. Guardarlo en la Biblioteca o publicarlo sigue pidiendo confirmación.
- **La app saca el archivo con desconfianza.** Ella sí ve la base y las claves, y la carpeta la escribe Claude: comprueba el archivo ya abierto, que esté dentro, que no sea un enlace y que no comparta contenido con otro.

## Alternativas descartadas

- **Convertir cada formato a texto en el servidor.** Habría que escribir y mantener un lector por formato, con archivos ajenos y fuera de la sala.
- **Copiar los adjuntos a la carpeta de trabajo.** Un video de 1 GB ocuparía el doble. Son enlaces al mismo archivo, y la sala no deja cambiarlos.
- **Mostrar todo lo que quede en la carpeta.** El hilo se llenaría de archivos intermedios.

## Consecuencias

- Sin consola, un formato que la app no conoce llega con su nombre y el aviso de siempre.
- Si la respuesta falla después de entregar, el archivo no se ve y se borra como los que nunca se enviaron.
