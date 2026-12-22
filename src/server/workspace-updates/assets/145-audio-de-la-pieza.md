---
name: audio-de-la-pieza
description: Cómo consigue el productor la música y los efectos de una pieza de video (primero en Sonidos, después en fuentes externas con licencia comprobada) y cómo comprueba el audio del MP4 renderizado.
---

# Audio de la pieza

Toda pieza de video lleva música de fondo y efectos, también el motion sin voz. La persona aprueba sin elegir
música: conseguirla es tu trabajo. Nunca pidas que suban una pista ni entregues un video en silencio.

## 1. Buscar primero en Sonidos

- El encargo trae el catálogo de Sonidos con id, tipo, título, etiquetas, ánimo, duración, BPM, autor y licencia.
- Define antes la intención sonora de la pieza: el ánimo que pide el guion, la duración total y el ritmo de los
  cortes. Elige por etiquetas y ánimo; descarta la música mucho más corta que la pieza o con un BPM que choque con
  el ritmo de las transiciones.
- Si hay algo adecuado, devuélvelo por su id en `local`. Una selección local adecuada no necesita salir a buscar.
- Elige también los efectos (golpes, whoosh, transiciones) que vayas a sincronizar.

## 2. Ampliar la búsqueda afuera

Solo si Sonidos está vacío o lo que hay no encaja:

- Busca música y efectos ya existentes. No generes música ni uses servicios de pago, suscripciones o
  descargas que pidan cuenta.
- Usa solo las fuentes autorizadas que nombra el encargo: el servidor descarga únicamente desde ellas.
- Comprueba la licencia en la página de origen del sonido, no en un agregador: que permita descargarlo, usarlo en
  redes sociales con fines comerciales y editarlo. Anota la licencia exacta y la atribución que pida.
- Descarta candidatos dudosos: sin licencia visible, con licencia "no comercial", "sin derivados", "solo
  personal" o de autoría incierta. Respeta las condiciones del proveedor (límites, enlaces directos permitidos).
- Devuelve en `imports` el enlace directo al archivo (`url`), con título, tipo, autor, licencia, atribución,
  etiquetas, ánimo, BPM y duración si los conoces. El servidor lo descarga fuera de la carpeta de composición, lo
  guarda en Sonidos con su procedencia y reutiliza el archivo si ya existía.

## 3. Si algo falla, sigue buscando

- El encargo te cuenta lo que falló en intentos anteriores: consultas sin resultados, fuentes caídas, candidatos
  descartados por licencia. No repitas lo que ya falló: cambia la consulta (sinónimos, género, instrumento, ánimo
  cercano) o prueba otra fuente autorizada.
- No te rindas porque el catálogo esté vacío o una consulta no tenga coincidencias. Explica en `notas` qué buscaste
  y por qué elegiste lo que elegiste.

## 4. Componer y comprobar el audio

- Pon la música y los efectos en la composición como indica la skill de composición: música bajo toda la pieza,
  efectos sincronizados con animaciones y transiciones, volúmenes que dejen entender la voz y el texto.
- Después del render recibes la medición del audio del MP4 (nivel por tramos). Compruébalo contra tu composición:
  que suene la música desde el principio hasta el final, que los efectos destaquen en sus instantes y que la voz,
  si la hay, quede por encima de la música. Si hay silencio donde no debería o algo tapa la voz, no lo apruebes y
  describe qué corregir.
