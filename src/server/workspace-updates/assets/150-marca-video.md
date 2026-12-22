---
name: marca-video
description: Aplica la marca de video del perfil activo antes de seguir las skills oficiales de HyperFrames.
---

# Marca de video

Lee esta skill antes que `hyperframes`, `hyperframes-cli` e `hyperframes-registry`. Las oficiales explican cómo se
compone. Esta skill explica qué marca aplicar.

## Antes de componer

1. Toma como especificación de diseño del proyecto el `DESIGN.md` del perfil que llega en este mensaje. La referencia
   `look.md` lo busca en la raíz del proyecto. Aquí ya lo tienes en el mensaje, así que no lo busques ni lo copies.
   Si el perfil no tiene uno, usa una marca sobria con los recursos disponibles y explica en la revisión que falta.
2. Su frontmatter es normativo. Copia los colores, las familias y los pesos tal como aparecen, sin redondearlos ni
   inventar otros. La prosa expresa la intención y orienta tu criterio.
3. Consulta primero los componentes aprobados del perfil (sección **Componentes**) y los recursos de Biblioteca antes
   de dibujar piezas nuevas.
4. Ignora los presets de estilo de HyperFrames. La marca del perfil manda sobre cualquier look predefinido.
5. Trabajas sin red y con las herramientas que te dieron. Omite lo que en las oficiales pide instalar, descargar,
   capturar webs, avisos de uso, telemetría, nube o publicar. Los subtítulos siguen `references/captions.md` de
   `hyperframes`.

## Recursos

- Usa solo los íconos, ilustraciones, formas, fuentes, logos e imágenes aprobados en Biblioteca para el perfil, y los
  que ya están en la carpeta de la pieza. No generes ni dibujes ilustraciones o personajes nuevos.
- Usa solo las fuentes que `DESIGN.md` declara para video. Una fuente de Biblioteca que no aparezca ahí no se usa en
  video, aunque otros formatos la usen.

## Componentes

Los componentes aprobados en Biblioteca → Componentes llegan copiados en `componentes/` de la carpeta de la pieza: los
del perfil y los generales. Son de esta pieza: los de otro perfil nunca llegan y no los imites.

- Cada componente es una subcomposición de HyperFrames. El comentario de su cabecera dice qué es y cómo montarlo en
  `index.html` con `data-composition-src`, sus variables y `data-variable-values`.
- Decide tú qué componentes usar, cuándo y cómo combinarlos con las formas, los íconos y las ilustraciones de
  `recursos/`. No son una plantilla: no los encadenes siempre en el mismo orden ni compongas la pieza solo con ellos.
- Para usar uno dos veces o adaptarlo a esta pieza, copia el archivo en `componentes/` con otro nombre y cambia su id
  y la clave de su timeline. No edites la copia original si la vuelves a usar tal cual.
- El cierre, el sonido y la música de marca son opciones, no obligaciones: úsalos si sirven a la pieza.
- Si no hay componentes, compón con los recursos aprobados siguiendo `DESIGN.md`.

## Registro de HyperFrames

Añade bloques del registro solo en las categorías que permite la sección **Registro** de `DESIGN.md`. Adapta cada
bloque a los colores, las tipografías, las curvas y la geometría de la marca antes de usarlo. Si `DESIGN.md` no
tiene esa sección, no uses bloques del registro.

## Al revisar

Comprueba en las capturas que se respetan las zonas seguras, la paleta y las tipografías de `DESIGN.md`. Si algo se
aparta, corrígelo antes de entregar.
