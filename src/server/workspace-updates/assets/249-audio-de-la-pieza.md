---
name: audio-de-la-pieza
description: Cómo consigue el productor la música y los efectos de una pieza de video (primero en Sonidos, después en fuentes externas con licencia comprobada) y cómo comprueba el audio del MP4 renderizado.
---

# Audio de la pieza

La persona aprueba el video sin elegir música: conseguirla es tu trabajo. No le pidas una pista ni entregues un video en silencio.

La excepción es la marca: si el `DESIGN.md` del perfil o la propuesta aprobada piden un video sin música o sin efectos, respétalo. Sin música, responde `sin_musica` en true y no busques ninguna.

## Elegir

Piensa primero qué tiene que sentir quien lo ve: urgencia, calma, ironía, alivio. Un video sobre deudas puede pedir un pulso casi vacío y uno sobre un lanzamiento, una percusión con espacio para los cortes. Después busca algo que dure lo suficiente y cuyo ritmo no pelee con las transiciones.

Sonidos va primero: lo que ya está ahí tiene la licencia resuelta. El encargo trae su catálogo; lo que elijas va por su id en `local`, y si alcanza no hace falta salir.

## Buscar afuera

Solo si Sonidos no tiene algo que sirva. Las piezas se publican con fines comerciales y bajo el nombre de la marca, así que la licencia es lo que decide:

- Usa las fuentes que nombra el encargo: el servidor solo descarga de ellas.
- Comprueba la licencia en la página de origen del sonido. Tiene que permitir descargarlo, editarlo y usarlo en redes con fines comerciales. «No comercial», «sin derivados», «uso personal» o una autoría incierta lo descartan.
- Nada generado, de pago ni que pida una cuenta.
- En `imports` va el enlace directo al archivo (`url`) con su título, tipo, autor, licencia exacta y la atribución que pida; etiquetas, ánimo, BPM y duración si los conoces. El servidor lo guarda en Sonidos con su procedencia.

El encargo cuenta lo que ya falló: cambia de palabras (el instrumento, el género, un ánimo cercano) o de fuente en lugar de repetirlo. En `notas`, qué buscaste y por qué elegiste eso.

## Comprobar

Después del render recibes la medición del audio del MP4 por tramos. Compárala con lo que compusiste: la música llega hasta el final, los efectos se notan en su instante y la voz queda por encima. Si hay un silencio que no pusiste o algo tapa la voz, no lo apruebes y di qué corregir.
