# El coordinador mira los videos adjuntos, y de YouTube lee solo la ficha oficial

Estado: aceptado (2026-12-29)

Amplía el [ADR 0006](0006-encargos-y-propuestas-del-coordinador.md).

**Reemplazado en parte por el [ADR 0368](0368-consola-en-el-chat.md):** el coordinador sí navega.

## Contexto

Un video adjunto al chat, en MOV o en cualquier otro formato, se guardaba bien, pero al coordinador solo le llegaba su nombre con el aviso de que no lo podía leer. La app ya sabía sacar fotogramas y transcribir, pero solo de una pieza preparada para publicar.

De un enlace de YouTube, la app bajaba la página. Esa página se arma con scripts: leída sin navegador no trae lo que se ve ni lo que se dice.

Lo que hay que respetar:

- Claude recibe imágenes JPEG, PNG, GIF y WebP, texto y PDF ([formatos admitidos](https://platform.claude.com/docs/en/build-with-claude/vision#supported-formats)). No recibe video.
- La lectura de páginas de Anthropic no admite páginas armadas con JavaScript ([web fetch](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool)).
- `captions.download` de YouTube pide permiso para editar el video: sirve para los propios ([referencia](https://developers.google.com/youtube/v3/docs/captions/download)). Sus políticas para desarrolladores prohíben extraer datos de sus páginas y bajar videos ([políticas](https://developers.google.com/youtube/terms/developer-policies)).
- Con una cuenta de claude.ai, Claude Code puede quitar `WebFetch` y leer páginas con un ayudante propio que solo se alcanza con `Agent` ([herramientas](https://code.claude.com/docs/en/tools-reference#the-web-fetch-subagent)). Nuestros agentes no lo tienen.

## Decisión

- **`mirar_video` sirve también para un adjunto del hilo.** El coordinador elige los segundos que quiere ver o pide lo que se dice. Es lo mismo que ya hacía con un video terminado. Solo abre videos enviados en ese hilo.
- **De un video de YouTube se lee su ficha pública** por [oEmbed](https://oembed.com), sin clave ni cuenta: título y canal. La respuesta dice que no incluye el contenido, para que nadie lo suponga.
- **Para trabajar con el contenido, la persona lo aporta:** el archivo si el video es suyo, que [YouTube Studio deja descargar](https://support.google.com/youtube/answer/56100), o la [transcripción](https://support.google.com/youtube/answer/15930243) que YouTube muestra en la descripción.
- **Se niega el ayudante `web-fetch`**, como indica Claude Code para quien depende de `WebFetch`. Si aun así un agente arranca sin una herramienta de la web que pidió, queda escrito en su ejecución.
- **El coordinador sigue sin navegar.** Tiene los datos del perfil y herramientas que preparan acciones. Anthropic recomienda darle a cada agente el mínimo acceso y tratar lo que llega de fuera como datos ([inyección indirecta](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks#indirect-prompt-injection)). La web la leen los especialistas que solo devuelven una respuesta.
- **Un video de teléfono conserva sus cuadros por segundo y sus colores.** Al normalizar una grabación HDR se convierten los colores, como ya se hacía al convertir un video terminado.

## Alternativas

- **Bajar el video o los subtítulos de YouTube con una herramienta externa:** va contra las políticas citadas, y se rompe cuando YouTube cambia.
- **Que Gemini vea el enlace:** es la vía oficial de Google para videos públicos, [en versión preliminar](https://ai.google.dev/gemini-api/docs/video-understanding). Pide otra cuenta, otra clave y enviarle el enlace a otro proveedor. Lo decide la persona.
- **Darle `WebSearch` y `WebFetch` al coordinador:** junta contenido ajeno, datos del perfil y herramientas en un mismo agente.
- **Enviar siempre fotogramas de cada video adjunto:** gasta tokens aunque el video solo sea para publicar.

## Consecuencias

- Mirar un video gasta tokens por cada imagen, y transcribirlo ocupa el procesador del servidor. Uno muy largo no alcanza a transcribirse en una respuesta: el agente lo dice y mira los fotogramas.
- Un especialista no ve los adjuntos: el coordinador le cuenta en el encargo lo que vio.
- No se probó con Claude real ni contra YouTube desde el servidor: las pruebas usan un proveedor y una ficha simulados.
