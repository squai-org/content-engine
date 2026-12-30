# Cómo se corrige un video y sus márgenes viven en documentos editables

Estado: aceptado (2026-12-30)

Completa el [ADR 0029](0029-el-guion-de-cada-version.md).

## Contexto

El ADR 0029 dejó en el código frases que le decían al productor y al coordinador cómo trabajar. La persona no las podía leer ni cambiar. Además, un reel salió con ilustraciones bajo el texto y los botones de Instagram: los documentos daban a un reel los márgenes de una story.

## Decisión

- **El código gestiona los datos de la pieza.** Guarda el guion de cada versión, dice cuál vale, pide si cambia, compara los textos y avisa.
- **Los documentos dicen cómo se produce.** Ningún criterio de diseño ni de corrección va en el encargo.
- **Cómo se corrige un video** está en la skill `composicion-hyperframes`. **Cómo se pide un ajuste** está en `coordinador.md`.
- **Los márgenes de un reel y de una story** están en `DESIGN.md`, en «Zonas seguras». Cómo se comprueban, en la skill.
- Todos se abren y se cambian desde la app. La actualización 286 los escribe una vez y no toca lo que la persona cambió.

## Consecuencias

- Si la persona quita esas secciones, el agente deja de recibirlas y el código no las repone.
- El servidor no comprueba los márgenes: depende de que quien compone siga la skill.
- Meta solo publica márgenes para anuncios. Para un reel sin pauta pueden sobrar, y se cambian en `DESIGN.md`.
