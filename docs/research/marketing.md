# Marketing: ¿el proceso de Squai está alineado con las mejores prácticas de Instagram en 2026?

Fecha del análisis: 2026-12-04. Insumos: bases reales de producción leídas en solo lectura (`prod:bases/*.md`, `prod:.claude/skills`), el código de `main` (`8bd7330`), la web pública de Squai y fuentes externas de 2025–2026. Convenciones de cita: `prod:` = archivo del workspace real; `repo:` = este repositorio; `[M#]` = fuente externa de la tabla final, todas consultadas el 2026-12-04.

**Alcance.** B2B/B2C de formación en IA en Instagram. Meta Ads: solo se propone cómo encajaría (sección 8); nada que construir. **No se re-proponen** las fichas por servicio con chequeo de cifras, los hilos por pieza, los logs estructurados ni el despliegue con Actions.

**Cómo leer la evidencia.** Los benchmarks de herramientas (Socialinsider, Buffer) son datos reales de muchas cuentas pero **de marcas con seguidores**, no de una cuenta que arranca en cero como Squai (`prod:estrategia.md:88`). La guía de "mejores prácticas" de blogs de proveedores es opinión interesada; la marco cuando pesa. Donde no encontré fuente primaria lo digo.

## Resumen

1. **El diseño estratégico es sólido** y mejor que el promedio: un solo CTA por pieza, calendario con filtro de viabilidad, regla de escasez real, honestidad sobre prueba social, ICP por situación de entrada y no por profesión. No hay que rehacerlo.
2. **El lazo de medición está abierto.** El planner no recibe ningún dato de rendimiento (`repo:agents.ts:293-319`); la web muestra alcance, guardados y compartidos por pieza (`repo:instagram.ts:47`) pero ninguna decisión semanal los usa. Es el mayor hueco entre "estrategia" y "mejores prácticas".
3. **Instagram hoy solo cubre One.** La estrategia reparte 4 piezas entre IG y LinkedIn; la pieza de Grow/Learn es solo LinkedIn (`prod:estrategia.md:25`), así que la parrilla de IG de la semana del 7–13 de dic. tiene 0 piezas para empresas e instituciones (`prod:research-semanal.md:9`), aunque el objetivo pide solicitudes de diagnóstico de Grow y Learn (`prod:estrategia.md:6`).
4. **Riesgo de formato:** Instagram dice que reduce la distribución de reels "mayoritariamente texto" [M4]; el reel animado desde guion de Squai (`motion.html`) es justo eso. Los reels con persona hablando (`video.html`) sí encajan.
5. **Hechos de campaña desfasados** respecto de la web (fechas, duración): ya cubierto por las fichas por servicio; aquí solo importa que hay un gancho legítimo sin usar: el descuento vigente hasta el 31 de diciembre que publica la propia web [M9].

## 1. Embudo y pilares

**Lo que hay.** Curva TOFU→MOFU→BOFU por fechas (`prod:estrategia.md:8,86-121`), 5 pilares (`:49-56`), 3 CTA (`:60-65`) y reglas de fecha del calendario (`:30-41`). Tamaño del contenido ya decidido: píldora central adaptada por red (`:21`).

**Qué está bien (práctica vigente).**
- Una situación de entrada por pieza (`prod:icp.md:54-58`): equivale a escribir para un problema concreto y no para un perfil; es la forma más defendible de no sonar a "IA genérica".
- No amplificar el miedo (`prod:icp.md:15-19`) y no prometer horas ni dinero (`:88`): reduce riesgo reputacional y es coherente con la voz.
- Escasez real y con datos (`prod:estrategia.md:17`), sin urgencia falsa (`:41`).

**Brechas.**

| # | Brecha | Evidencia | Por qué importa |
| --- | --- | --- | --- |
| 1 | El embudo está definido para 3 redes, el sistema produce 1 | `prod:estrategia.md:21-27,69`; `repo:agents.ts:311` ("Cantidad: N piezas") | Grow y Learn (los servicios de mayor ticket) no tienen ninguna pieza en IG; el "Pieza 3" se pierde. Hay que decidir el rol de IG para B2B (ver P3) en vez de dejar que el planner lo resuelva con un supuesto cada semana |
| 2 | El BOFU de One no usa lo verificable que ya existe | La web publica 20 % de descuento hasta el 31 de dic., inicio 26 ene, inscripciones hasta 22 ene, 8 sesiones [M9]; `prod:icp.md:45` dice "precio por confirmar si se publica" | Es la única urgencia con fecha real que cumple la regla de `:17`; queda fuera de las bases. Decisión del dueño: publicar o no precio y descuento |
| 3 | Sin cobertura de formato `story` en la estrategia | `repo:domain.ts:13` admite `story`; `prod:estrategia.md` no define su rol | Stories son para la audiencia que ya sigue, no para descubrimiento (Buffer excluye Stories de su estudio por esa razón [M2]); hoy el formato existe sin propósito |
| 4 | Pilar 5 "Detrás de Squai" carga con toda la prueba social | `prod:icp.md:86,125`; `prod:estrategia.md:74` | Sin casos ni testimonios es la decisión honesta correcta, pero el sistema no genera aún la prueba que sí es verificable: el instructor hablando (reels con grabación) y el método paso a paso |
| 5 | La curva de embudo no se mide | `prod:estrategia.md:8` vs. ausencia de campo de etapa en analítica | `funnel` ya viaja en cada idea (`repo:agents.ts:149`), pero nada lo cruza con resultados |

## 2. Cadencia y formatos en 2026

**Evidencia externa.**
- Frecuencia: el estudio de Buffer sobre más de 2 millones de publicaciones de más de 100.000 cuentas concluye que 3–5 por semana es el punto óptimo de alcance y crecimiento, y que más de 5 da rendimientos decrecientes [M2]. La cadencia actual de Squai (3 por semana en IG, `prod:estrategia.md:21`, confirmada en `prod:research-semanal.md:9`) está en el borde bajo de ese rango; subir a 4 es una prueba razonable **si** hay capacidad de revisión humana, que es el cuello de botella.
- Formato: Socialinsider (67,5 millones de publicaciones de 579.000 cuentas de marcas) mide mayor engagement rate en carruseles (0,55 % en 2025; 0,50 % en el 3.er trimestre de 2026) que en reels (0,52 %; 0,48 %) y en imágenes (caída interanual del 17 % en 2025; 0,35 % en 3T-2026) [M1]. La misma página recoge la opinión de una persona colaboradora de que la mezcla ideal en 2026 es 60–70 % reels y 20–30 % carruseles para guardados [M1]; es una opinión, no una medición.
- Alcance: Socialinsider publica también tasas de alcance por formato (según un resumen de búsqueda, reels ≈ 30,8 %, más del doble que carruseles); no lo verifiqué en la página. El cruce por tamaño de cuenta (Metricool/HypeAuditor: los reels dan más alcance a cuentas de menos de 50.000 seguidores) también viene de un resumen que no pude contrastar con la fuente original [M6, no verificado].
- Instagram no tiene un algoritmo, tiene uno por superficie; las señales que Mosseri nombra son tiempo de visualización, "me gusta" por alcance y envíos por alcance, con los envíos pesando más para llegar a no seguidores [M3]. No encontré una fuente oficial de Meta con pesos numéricos; cualquier "los envíos valen 3–5 × un like" circula solo en blogs.

**Qué significa para Squai.**
- Cuenta nueva sin seguidores: el descubrimiento depende de reels y de envíos/guardados, no del feed de seguidores. El mix actual de la semana (1 carrusel, 1 reel, 1 post estático; `prod:research-semanal.md:33-35`) pone un tercio del esfuerzo en el formato con peor tendencia (imágenes) [M1].
- El reel animado desde guion es el formato más barato de producir y el más expuesto: la guía oficial dice que Instagram intenta hacer menos visibles los reels de baja resolución, con marca de agua, mudos, con bordes, "mayoritariamente texto" o ya publicados [M4]. `prod:sistema-de-video.md:16` define `motion.html` como "reels animados desde el guion, sin grabación", y `video-reel/SKILL.md:12-15` pide que cada escena sea "lo que se lee en pantalla". La página no tiene fecha visible; lo trato como política vigente pero vale verlo en las métricas propias (alcance por plantilla).
- `video.html` (video grabado, voz original, subtítulos) está alineado con la práctica y con la regla de ICP "una persona compra a personas" (`prod:icp.md:86`). La estrategia lo trata como complemento (`prod:estrategia.md:24,26` "Video corto", "Short de IA"); la evidencia sugiere invertir el peso.
- Los carruseles de educación encajan con "guardados y compartidos" como indicador (`prod:estrategia.md:83`) y con la evidencia de engagement [M1].

**Recomendación de formatos (hipótesis a medir, no verdad):** mantener 3 por semana 4 semanas más; mover la tercera pieza de "post" a segundo reel con grabación; reservar `motion.html` para cuando haya voz en off o audio; usar el carrusel como formato de guardados. Medir con el lazo de la sección 4.

## 3. Ganchos y CTAs

**Ganchos.**
- Las reglas existen pero son de **forma**, no de **estrategia de gancho**: primera línea con tesis o situación vivida, sin saludo ni pregunta retórica (`copy-instagram/SKILL.md:9`); reel: gancho en menos de 8 palabras (`video-reel/SKILL.md:13`), hook de video ≤ 9 palabras con una frase resaltada (`edicion-video/SKILL.md:15`, `repo:domain.ts:382`).
- La voz prohíbe justo varios recursos de gancho que la industria usa (contraste "no es A, es B", pregunta sin respuesta, cierre dramático: `prod:voz-y-tono.md:77-83`). Es una decisión de marca legítima, pero deja un repertorio estrecho: básicamente "nombrar la creencia y corregirla" (`:52-54`).
- Propuesta: documentar 5–6 arquetipos de gancho compatibles con la voz (situación vivida, creencia corregida, error común con su corrección, antes/después de una instrucción —ya citado en `prod:icp.md:28`—, pregunta con respuesta inmediata, dato verificable) y **etiquetar cada pieza** con el arquetipo para poder compararlos (P2). Sin etiqueta no hay aprendizaje.

**CTAs.**
- Un CTA por pieza es mejor práctica y está bien aplicado (`prod:estrategia.md:60`).
- El mecanismo del CTA es el eslabón débil: "Comenta la palabra FUNDAMENTOS y te envío… la lista de espera" (`prod:voz-y-tono.md:125`) y el aprendizaje "la respuesta al comentario es el enlace de inscripción" (`prod:aprendizajes.md:15`) describen un flujo comentario→mensaje directo que **la app no implementa ni mide**: alguien responde a mano o no responde. La guía de proveedores recomienda palabra clave por lote y respuesta automática [M7], pero es contenido de un proveedor (WATI) y la cifra de aperturas que cita no tiene fuente. Para Squai importa más el principio: **una palabra distinta por pieza** (o por formato) convierte la respuesta en una medida de atribución sin tocar Meta Ads.
- Contradicciones de CTA que el productor ve hoy: `voz-y-tono.md:112` ("Reservar mi cupo") y `:126-127` (prohíbe "enlace de la biografía") frente a `estrategia.md:98,120` ("Enlace en perfil", "Inscríbete aquí") y `aprendizajes.md:13` ("no reservar cupo"). El pie de una publicación de IG no tiene enlaces clicables, así que "aquí" es un CTA muerto. (Ver también `agentes.md`, 2.4.)

## 4. Lazo de medición: ¿la analítica vuelve a la planeación?

**Hoy.**
- Se capturan, por publicación, alcance, guardados, compartidos y vistas (`repo:instagram.ts:47`, `repo:domain.ts:114-134`); la documentación de Meta lista además `total_interactions` y otros por medio [M5]. Se muestran en `src/web/views/Analytics.tsx` y se refrescan cada 15 minutos (`repo:instagram.ts:43`).
- El planner no los lee: `planPrompt` (`repo:agents.ts:293-319`) recibe taxonomía, horarios, lo ya programado y títulos recientes, nada de rendimiento. La estrategia delega esa decisión a una revisión humana a las 4 y 6 semanas (`prod:estrategia.md:40`).
- Los datos de la estrategia que sí importan para el negocio no están en la app: lista de espera y diagnósticos por fuente (`prod:estrategia.md:81-82`) y conversaciones iniciadas (`:84`) viven fuera.

**Qué sí se puede hacer sin construir infraestructura nueva.**
- Cada pieza guarda su `permalink` (`repo:db.ts:44`, `lifecycle.ts:198`) y cada medio de analítica también (`repo:domain.ts:118`): el cruce pieza ↔ rendimiento es un `JOIN` por permalink. Cada idea ya lleva `pilar`, `formato`, `servicio`, `etapa` y `cta` (`repo:agents.ts:144-151`), así que se pueden agrupar resultados por esas dimensiones.
- Un bloque "Rendimiento reciente" en el prompt del planner: top y bottom 5 de los últimos 28 días por guardados+compartidos sobre alcance, desglosados por pilar, formato y CTA, con una advertencia de muestra pequeña ("con 12 piezas, no es concluyente"). Con 3 piezas por semana, 28 días son 12 piezas: **la muestra es pequeña; el objetivo es detectar valores extremos, no optimizar el promedio**. Hacer pruebas A/B con ese volumen no es honesto.
- Dos campos nuevos en la idea del planner —arquetipo de gancho y situación de entrada del ICP— darían las dimensiones que hoy faltan (`repo:agents.ts:135-170`).
- Mejor señal que "me gusta": envíos y guardados por alcance (alineado con lo que Instagram declara importante [M3]); las bases ya la eligen como indicador (`prod:estrategia.md:83`).
- Qué no da la API de medios: clics a la web, inscripciones, listas de espera. Para eso hace falta atribución propia (palabra clave de CTA distinta por pieza; parámetros UTM en el enlace de bio por pieza). Es un tema de proceso humano antes que de código.

## 5. Claridad del ICP por servicio

| Servicio | Lo que está claro | Lo que falta |
| --- | --- | --- |
| **One** | Lector por situación (3), disparadores (5), objeciones con respuesta, "no decimos" (`prod:icp.md:50-90`) | Qué situación rinde mejor no se mide (no hay campo en la idea). Mensajes de la web distinguen tres perfiles —empresa, independiente, curioso [M9]— que el ICP deliberadamente no segmenta; verificar si eso es decisión consciente |
| **Grow** | Lector (dueño de pyme), 3 situaciones, miedo central (datos), qué no se promete (`:94-129`) | Su canal real es LinkedIn (`prod:estrategia.md:25,64`); en IG no hay pieza. Si el dueño no es el que usa IG para decidir compra B2B, hay que decirlo explícito |
| **Learn** | Dos roles (directivo, docente), situaciones y disparadores por rol (`:133-185`), prioridad a colegios privados | Dos mensajes centrales para dos públicos en un servicio que en redes tiene "presencia ligera" (`prod:estrategia.md:7`): riesgo de diluir. La cadencia es 1 de cada 4 semanas solo en LinkedIn |
| **Común** | Regla sobre el miedo, qué podemos afirmar y cuándo (`:15-37`) | Los datos fijos de la tabla (`:39-46`) ya están desactualizados (5 semanas, precio, fechas): cubierto por las fichas por servicio |

La estructura "situación de entrada → disparador → objeción → respuesta → prueba disponible → lo que no decimos" es la parte más reutilizable del proyecto: es un buen insumo para el planner y para etiquetar piezas.

## 6. Estrategia semanal en la práctica

La semana del 7 al 13 de diciembre (`prod:research-semanal.md`) muestra el sistema funcionando bien en lo que controla: 3 piezas, una por pilar distinto, mezcla de formatos, supuestos declarados (`:39-44`), noticias descartadas por el filtro de la estrategia (`:24-29`) y fechas con fuente (`:20-21`). Debilidades visibles:
- Fija CTA Inscripción para las tres piezas (`:14`); sin variar la acción no hay comparación posible.
- Usa "20 horas en 5 semanas" (`:33`), un dato que la web contradice (8 sesiones en 4 semanas calendario [M9]).
- El `research` se reemplaza cada semana (`repo:agents.ts:557-562`): no queda histórico para ver qué ángulos funcionaron.

## 7. Cómo se vería "alineado" (sin construir ahora)

1. El planner recibe un resumen de rendimiento y ajusta mezcla de formatos/pilares/CTA con muestra pequeña y reglas explícitas ("no cambies más de una variable por semana").
2. Cada idea sale etiquetada con arquetipo de gancho y situación de entrada.
3. Cada CTA usa una palabra distinta, con una persona (o automatización futura) respondiendo y anotando conversiones.
4. IG tiene un rol B2B definido (no cero piezas).
5. Los reels animados sin voz bajan a minoría; los reels con instructor suben.

## 8. Meta Ads: cómo podría encajar (solo propuesta)

Nada de lo siguiente requiere código hoy. Fuentes de Meta Ads de proveedores y blogs son orientativas: no verifiqué menús vigentes en Ads Manager [M8].

- **Dónde entra en el flujo:** después de `publicada` y de dos semanas de datos orgánicos. La selección de **qué impulsar** sale de la misma tabla de la sección 4 (mayor guardados+compartidos por alcance), no de gusto.
- **Qué impulsar:** carruseles y reels educativos ya probados para One con CTA de inscripción; para Grow/Learn, una pieza con CTA Diagnóstico hacia mensaje o formulario. Evitar impulsar piezas con "escasez" que ya venció.
- **Objetivo y destino:** formulario o mensaje (el flujo de palabra clave de la sección 3 es el equivalente orgánico). Los blogs distinguen "impulsar" (2–3 minutos, sin personalización) de campaña completa en Ads Manager (15–30 minutos) y sugieren pasar a Ads Manager a partir de ~500 USD/mes [M8]; ese umbral es de un blog.
- **Aprobación humana:** un gasto es una decisión de negocio; encaja como un paso más del ciclo (aprobar presupuesto) con monto máximo en configuración, nunca automático.
- **Medición:** la API de medios de Meta devuelve totales que incluyen interacciones de medios promocionados [M5]; si se impulsa, las métricas orgánicas quedarán mezcladas y habrá que separarlas antes de usarlas como señal para el planner.
- **Riesgos:** una pieza impulsada se juzga fuera del contexto de la cuenta; las reglas de honestidad de `prod:estrategia.md:73` aplican igual (cero urgencia falsa).

## 9. Propuestas priorizadas

Impacto: A alto, M medio, B bajo. Esfuerzo: S (≤ 1 día), M (2–4 días), L (> 1 semana).

| # | Propuesta | Impacto | Esfuerzo | Razón (una línea) | Área / archivo |
| --- | --- | --- | --- | --- | --- |
| P1 | Bloque "Rendimiento reciente" (28 días, top/bottom 5 por guardados+compartidos/alcance, por pilar/formato/CTA, con aviso de muestra) en el prompt del planner | A | M | Cierra el lazo medir → planear que hoy no existe | `agents.ts:293-319`; join por `permalink` (`db.ts:44`, `domain.ts:118`), `instagram.ts` |
| P2 | Añadir `hook_type` y `situacion` (entrada del ICP) al esquema de cada idea y mostrarlos en Analítica | A | S | Sin esas dimensiones no se puede aprender qué gancho ni qué situación funcionan | `agents.ts:135-170`, `normalizeNewItem`, `Analytics.tsx` |
| P3 | Decidir y escribir el rol de IG para Grow/Learn (p. ej. 1 pieza cada 2–3 semanas con CTA Diagnóstico por DM) o declarar que IG es solo One | A | S | Hoy 2 de 3 servicios no tienen pieza en IG aunque el objetivo pide diagnósticos | `prod:estrategia.md:21-27`, `planPrompt` |
| P4 | Reequilibrar formatos: mover la pieza "post" a reel con grabación; restringir `motion.html` a reels con voz en off | A | S | Imágenes pierden engagement [M1] y los reels mayoritariamente texto se distribuyen menos [M4]; requiere que alguien grabe | `prod:estrategia.md:24-26`, `sistema-de-video.md:16`, skill `video-reel` |
| P5 | Una palabra de CTA distinta por pieza + registro manual (hoja o campo en la pieza) de conversaciones/inscripciones | A | S | Atribución sin Meta Ads ni código: lo que pide `prod:estrategia.md:81-84` | `prod:voz-y-tono.md:125`; campo opcional en pieza (`db.ts`) |
| P6 | Documentar 5–6 arquetipos de gancho compatibles con la voz, con ejemplos | M | S | Repertorio estrecho por las prohibiciones de voz; base para P2 | nueva base o sección de `voz-y-tono.md` |
| P7 | Corregir CTAs contradictorios ("aquí", "enlace en perfil", "reservar cupo") y decidir si publicar precio y descuento al 31 dic. | M | S | CTA muerto y gancho legítimo sin usar | `prod:estrategia.md:98,120`, `voz-y-tono.md:112,126`, `icp.md:45` |
| P8 | Subir la cadencia de 3 a 4 por semana por 4 semanas si el revisor humano lo permite | M | S | 3–5 es el rango de mayor retorno según Buffer [M2]; medir con P1 | `prod:estrategia.md:21`, `Settings: planning.pieces` |
| P9 | Dar rol a `story` (p. ej. recordatorios de cierre y respuesta a objeciones) o quitarlo de la parrilla | B | S | Formato sin propósito definido en la estrategia | `prod:estrategia.md`, `domain.ts:13` |
| P10 | Guardar el research semanal histórico (no reemplazar) | B | S | Permite ver qué ángulos se repitieron y cuáles rindieron | `agents.ts:557-562`, `workspace.ts` |
| P11 | Meta Ads: paso opcional "impulsar" con tope de presupuesto y aprobación humana, solo tras dos semanas de datos orgánicos | B | L | Útil cuando el lazo de P1 ya exista; no construir ahora | ver sección 8 |

## 10. Fuentes (todas consultadas el 2026-12-04)

| ID | Fuente | Para qué |
| --- | --- | --- |
| M1 | https://www.socialinsider.io/blog/instagram-carousel-research | Engagement rate por formato 2025 y 3T-2026 (67,5 M de posts, 579 k cuentas); mezcla sugerida 60–70/20–30 (opinión de una persona colaboradora) |
| M2 | https://buffer.com/resources/how-often-to-post-on-instagram/ | Frecuencia: 3–5 por semana; estudio de 2 M posts / 100 k cuentas; excluye Stories del análisis |
| M3 | https://buffer.com/resources/instagram-algorithms/ | Señales que nombra Mosseri (tiempo de visualización, likes por alcance, envíos por alcance); fuente secundaria |
| M4 | https://about.instagram.com/blog/announcements/instagram-ranking-explained | Fuente oficial de Instagram: reels que se hacen menos visibles (incluye "mayoritariamente texto"); sin fecha visible |
| M5 | https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights/ | Métricas por medio (`reach`, `saved`, `shares`, `views`, `total_interactions`) y totales que incluyen medios promocionados (este último dato lo tomé de un resumen de búsqueda del mismo documento, no del texto extraído) |
| M6 | Resumen de búsqueda sobre estudio Metricool/HypeAuditor (reels y alcance bajo 50 k seguidores) | No verificado en la fuente original |
| M7 | https://www.wati.io/en/blog/instagram-marketing-for-education/ | Guía de un proveedor sobre palabra clave por lote en comentarios; la cifra de aperturas que cita no tiene fuente |
| M8 | Resultados de búsqueda sobre impulsar vs Ads Manager (Buffer, Shopify, adcreate) | Orientativo; no verifiqué documentación de Meta Ads |
| M9 | https://squai.io/servicios/squai-one | Fechas, 8 sesiones, cupo, inscripciones hasta 22 de enero, descuento hasta 31 de diciembre |
