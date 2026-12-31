# Una skill se instala desde el chat, sin código ni permisos

Estado: aceptado (2026-12-31)

Amplía los [ADR 0006](0006-encargos-y-propuestas-del-coordinador.md) y [0008](0008-cambios-de-archivos-por-chat.md). Pedido en [#212](https://github.com/squai-org/content-engine/issues/212).

## Contexto

Por chat se podía cambiar una skill que ya existía, pero no dar de alta una. Un paquete ajeno puede traer código, pedir herramientas o escribir fuera de su carpeta.

## Decisión

- **Una propuesta, `skill`.** El coordinador solo dice qué adjunto o enlace es. El servidor lo baja o lo abre, lo comprueba y arma la tarjeta: origen, contenido, archivos y para quién queda. Se instala al confirmar, una sola vez.
- **De dónde.** Un SKILL.md o un .zip adjunto, o un enlace que la persona envió, con las mismas defensas de red que leer una página. De GitHub se baja el repositorio y se toma la carpeta del enlace.
- **Solo texto.** Se rechaza lo que sale de su carpeta, el código, los binarios, los enlaces simbólicos, los archivos ocultos y los nombres reservados. El encabezado solo admite nombre, descripción, licencia, versión, metadatos y compatibilidad.
- **Para quién.** El perfil del chat o todos. Un nombre que ya usa otra skill visible junto a ella se rechaza.
- **Cómo llega a los agentes.** Con `INSTALADA.json` se ofrece a quien recibe contexto, con su nombre y descripción, y la abre si le sirve. No se escribe el manifiesto. El crítico no la recibe: a él le va el texto entero de cada skill.

## Alternativas

- **Instalar el código sin ejecutarlo.** Dejaría en el servidor algo que nadie usa y skills que fallan al seguir sus propias instrucciones.
- **Escribir cada skill en el manifiesto.** Habría que elegir agente y formato al instalar, y el manifiesto es General.

## Consecuencias

- Muchas skills públicas traen scripts y no se pueden instalar.
- Quien lee skills con `abrir`, como el que escribe texto, ve el SKILL.md y no sus referencias.
- Un especialista propio solo usa las skills que nombra su archivo: una recién instalada se le agrega cambiándolo.
- En un enlace de GitHub, la rama o etiqueta es un solo tramo: una rama con `/` no se encuentra.
- Lo que se hace después con una instalada está en el [ADR 0040](0040-versiones-de-una-skill-instalada.md).
