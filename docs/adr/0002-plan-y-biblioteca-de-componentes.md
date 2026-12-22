# Reel grabado y motion sin plantilla: plan del agente y biblioteca de componentes como plantilla del workspace

**Reemplazado por el [ADR 0005](0005-video-con-composicion-nativa.md).** Ningún video se produce ya con un plan ni con `componentes.html`.

**Actualización 143 · [#173](https://github.com/squai-org/content-engine/issues/173).** Se conserva el plan por pieza. El motor aporta la biblioteca de reel grabado, story de video y motion. Las skills y capacidades del ADR 0004 deciden qué se dibuja. La aprobación guarda el código resuelto junto a los recursos y la marca de la pieza. Las versiones anteriores conservan su biblioteca y sus insumos. Una personalización de la biblioteca anterior se sigue utilizando. La actualización retira únicamente la copia idéntica a la de fábrica y permite restaurarla.

Las secciones siguientes documentan la decisión original.

## Contexto

Un diseño fijo obligaba a repetir título, momentos y cierre en cada video. Cambiar un componente exigía desplegar el servidor.

## Decisión

El agente decide qué aparece y cuándo en un plan por pieza. El reel grabado guarda los gráficos en orden y ancla sus tiempos a palabras de la transcripción. El servidor comprueba el plan contra la declaración de tipos y campos de la biblioteca del perfil, convierte los índices en segundos del corte y envía el plan a HyperFrames. La versión conserva el plan que originó el render.

La biblioteca es una plantilla editable en Templates. Cada tipo se declara en el bloque JSON de componentes y se dibuja en la misma plantilla. Los valores del perfil gobiernan acentos, stickers y selección de personajes. Los dibujos y las fuentes viven en el workspace. La composición incluye solo los recursos usados.

## Consecuencias

El reel se puede planificar sin elegir una plantilla de diseño. Si falta la biblioteca, hay que restaurarla para componer. Una anotación numérica identifica un gráfico de la versión. Los planes anteriores sin gráficos se vuelven a pedir al producir. La actualización 130 respalda los archivos reemplazados y retirados.

El motion adoptó la misma biblioteca con la actualización 136: el animador escribe la lista de gráficos en segundos del guion, sobre el fondo de marca, y el servidor la valida con las mismas reglas (zona segura, personajes, cierre con logo y CTA). El guion sigue por beats, que son también el número de una anotación. El marco ya no se ofrece para video: queda en los perfiles solo para leer y previsualizar las versiones anteriores.
