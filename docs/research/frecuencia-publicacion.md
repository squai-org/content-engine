# Frecuencia de publicación: ¿cómo publica Squai más veces por semana sin traicionar la estrategia?

Fecha del análisis: 2026-12-06. Estamos en fase BOFU: la venta de "Fundamentos de IA Generativa" abrió la última semana de noviembre y el cierre está previsto para el 18-ene-2027 (por confirmar; la web decía inicio 26 de enero e inscripciones hasta el 22, ver `marketing.md` [M9]). Insumos: la estrategia vigente (resumen del dueño), `repo:seed/bases/estrategia.md`, el código de `main` y fuentes oficiales de Instagram/Meta, LinkedIn y YouTube. Convenciones de cita: `repo:` = este repositorio; `prod:` = workspace real; `[F#]` = fuente de la tabla final, todas consultadas el 2026-12-06. `marketing.md` [M#] es el documento previo.

**Alcance.** Cuánto publicar por red, con qué formatos baratos y cómo derivar más piezas de una misma idea. **No se re-proponen** lo ya decidido en `marketing.md` y en `seed/bases/estrategia.md`: prueba de 4 piezas por semana en Instagram del 14-dic al 10-ene, 1 reel grabado por semana, reels animados solo con voz en off, 1 pieza Grow/Learn cada 2–3 semanas en IG, palabra de CTA por mensaje directo, rendimiento reciente en el planner.

**Cómo leer la evidencia.** Solo cuento como hecho lo que dice la plataforma dueña. Varias páginas oficiales no cargaron (DNS o contenido por JavaScript); en esos casos uso el resumen del buscador y lo marco **"no leída"**. Los estudios de herramientas (Buffer, vidIQ) son **secundarios y no decisivos**: miden cuentas con seguidores y son correlacionales. Lo que es recomendación mía va marcado como **inferencia** o **propuesta**.

## Resumen ejecutivo

1. **Ninguna plataforma da un número de publicaciones para cuentas nuevas ni penaliza publicar mucho.** Instagram dice que la consistencia es de las formas más efectivas de crecer y que quienes más crecen publican 10 o más reels al mes, pero que la frecuencia es solo uno de muchos factores [F1, F2]. LinkedIn pide a las páginas publicar "al menos una vez por día hábil" [F14, no leída]. YouTube solo pide un ritmo "sostenible" [F22].
2. **El límite real no es el algoritmo: es la originalidad y la capacidad de revisión.** Instagram deja de recomendar cuentas que publican sobre todo contenido no original, ahora también en fotos y carruseles (30-abr-2026) [F6]. LinkedIn baja el alcance del contenido repetitivo, genérico o de "cebo de interacción" [F17, F18, F19].
3. **Recomendación para dic–ene: no subir el feed de Instagram a mitad de la prueba de 4.** Sí sumar volumen donde cuesta poco y no contamina la medición: Stories de cierre (solo llegan a seguidores [F9]), LinkedIn en días hábiles con adaptaciones y fundadores escribiendo con voz propia, y Shorts sacados de los videos largos con "Edit into a Short" [F24].
4. **De 4 a unas 14–18 publicaciones por semana entre todas las redes, con solo 4–5 piezas nuevas que pasan por el motor.** El resto son derivadas de la misma píldora central, cada una con gancho y formato propios.
5. **La decisión de subir el feed a 5 (lun–vie) se toma en la revisión de enero** con el rendimiento reciente, la regla de abajo (sección 5.4) y la capacidad de revisión. Para eso hay que arreglar antes un límite del motor: la analítica solo lee los últimos 12 medios (`repo:src/server/instagram.ts:47`), menos que las 16 piezas de una ventana de 28 días a 4 por semana.

## 1. Hallazgos por plataforma

### 1.1 Instagram

**Frecuencia (hechos de fuente).**
- "Los creadores con las mayores tasas de crecimiento neto de seguidores son los que publican diez reels o más por mes", y la frecuencia "es apenas uno" de los factores [F1]. Es el único número oficial que encontré: unos **2–3 reels por semana**.
- "Una de las formas más efectivas de crecer es publicar de manera consistente" [F2].
- Mosseri: no encontré una cifra suya en un canal oficial. Lo que circula ("2 stories al día", "postear más ayuda pero sin quemarse") llega por blogs como Routenote, HubSpot o Shopify; **no lo cito como hecho**.
- **No hay penalización por publicar mucho** en lo leído: el FAQ lista lo que no se recomienda (cebo de interacción, marcas de agua, contenido no original, reels de más de 3 minutos), no un tope de publicaciones [F1]. El mismo FAQ desmiente que las reacciones de los primeros 30 minutos suban el ranking [F1].

**Cómo llega a no seguidores (lo que importa a una cuenta sin seguidores consolidados).**
- Los reels se muestran primero a "un público pequeño" de no seguidores y, si rinden, a uno más amplio; la distribución es "en base a las interacciones y no solo según la cantidad de seguidores". Las señales son tiempo de reproducción, retención, compartidos, me gusta y comentarios [F2].
- Explorar ordena por probabilidad de "me gusta" y "guardar"; también pesa cuántas veces se compartió el post y cuántos vieron más del 95 % del video [F10].
- Las recomendaciones en el feed usan una señal de "qué tan informativo es un post", "generada por LLM", y cuántos lo pasaron de largo [F11]. **Inferencia:** el contenido educativo y denso de Squai juega a favor; el relleno, en contra.
- Fotos y carruseles con audio pueden aparecer en la pestaña Reels [F3]. Los reels de hasta 3 minutos pueden recomendarse a no seguidores [F3, F1].
- Las **Stories** solo se ordenan entre "cuentas que sigues" [F9]. No son para descubrir: son para convertir a quien ya sigue (coincide con `marketing.md`, brecha 3).

**Formatos de bajo costo (qué dice Instagram).**

| Formato | Qué dice la fuente | Para Squai |
| --- | --- | --- |
| Stories | Solo seguidores; el orden depende de la relación con el autor [F9] | Recordatorios de cierre, objeciones, compartir la pieza del día. Bajo costo, bajo alcance |
| Compartir en Stories y Repost | Instagram recomienda compartir en Stories o "repostear" para curar contenido en vez de volver a subirlo [F6]. Un repost puede recomendarse a los seguidores de quien repostea, aunque no te sigan [F13, no leída] | Que los fundadores reposteen o compartan la pieza de Squai: alcance prestado sin pieza nueva |
| Trial Reels | Se muestran primero a no seguidores, no aparecen en tu grilla y dan métricas a las ~24 h; se pueden compartir solos con los seguidores si rinden en 72 h [F4]. Requisitos de acceso en el Centro de ayuda [F5]: según el buscador, cuenta profesional con 200 seguidores o más (**no leída**) | Probar un segundo gancho del mismo reel sin ocupar el feed, cuando Squai pase el mínimo |
| Collab (colaboración) | La guía de alcance lo lista como herramienta [F8]; el artículo de ayuda no se pudo leer | Publicar en colaboración con el perfil de un fundador o un aliado real. Requisitos sin verificar |
| Canales de difusión | Conexión "rápida e informal" con seguidores, con texto, video, audio, encuestas y preguntas [F12]; no dice quién puede crearlos | Útil cuando haya seguidores; hoy no es prioridad (inferencia) |
| Remix | Se sugiere para dar tu enfoque a un reel popular [F8] | Solo si aporta criterio anti-humo; no para llenar volumen |

**Originalidad y reutilización (el riesgo de publicar más).**
- Desde el **30-abr-2026**, las cuentas que publican sobre todo contenido no original en fotos, carruseles y reels "ya no se mostrarán" donde Instagram recomienda contenido. Recuperan la elegibilidad si "un porcentaje significativo" de lo publicado en 30 días es original [F6].
- No cuenta como aporte "agregar un borde, una marca de agua, subtítulos o créditos" a lo ajeno. Sí cuentan las ediciones sustanciales, como texto que da contexto o gráficos creativos [F6].
- Cuando hay contenido idéntico, solo se recomienda el original [F7]. También es "menos probable" recomendar "un reel que ya está en Instagram y se volvió a publicar" o con "marcas de agua obvias" [F8].
- **Lo que las fuentes no dicen:** si subir a Instagram **tu propio** video publicado antes en YouTube cuenta como no original. Las reglas hablan de contenido ajeno y de reels "ya en Instagram" [F6, F7, F8]. **Inferencia prudente:** un Short de "IA sin cuentos" pasado a reel es contenido propio, pero debe subirse sin marca de agua [F1, F8] y con gancho y pie propios, y nunca republicar en Instagram un reel que ya estuvo ahí.

### 1.2 LinkedIn (página de empresa y perfiles de fundadores)

**Frecuencia (hechos de fuente).**
- La página de buenas prácticas para páginas recomienda publicar "al menos una vez por día hábil" y dice que la constancia favorece la interacción [F14, **no leída**: resumen del buscador].
- El blog de marketing de LinkedIn (5-jul-2024) dice que "lo mejor que puedes hacer para aumentar alcance e interacción es publicar con regularidad". Agrega que las empresas que publican al menos una vez por semana ven el doble de interacción [F15]. Son cifras de LinkedIn sobre su propia plataforma, sin método publicado.
- Otras cifras que circulan ("20–30 actualizaciones al mes", "no más de 3–4 al día", "6× más interacción") vienen de páginas de `business.linkedin.com` que no cargaron o de resúmenes. **No las uso como hechos.**
- No encontré una penalización oficial por frecuencia. Sí hay penalización por **tipo** de contenido, en el punto siguiente.

**Qué baja el alcance (hechos de fuente).**
- No se promueven los posts que piden expresamente "me gusta" o reacciones (cebo de interacción). Había "demasiadas encuestas" en el feed y se muestran menos de gente que no conoces [F17, 2022].
- 2026: LinkedIn dice que reduce los posts "repetitivos y de poca sustancia" y el cebo tipo "comenta para estar de acuerdo" [F18, **no leída**]. También actúa contra comentarios automatizados a escala y contenido genérico [F19, **no leída**].
- **Implicación para Squai:** en LinkedIn no se adapta el CTA como "comenta la palabra X". El CTA de diagnóstico va por mensaje directo o enlace. Los fundadores comentan y comparten con texto propio, nunca con plantillas.

**Formatos de bajo costo.**

| Formato | Qué dice la fuente | Para Squai |
| --- | --- | --- |
| Documento (PDF) | Existe "Agregar un documento" en el editor (Centro de ayuda vía buscador); no encontré cifras oficiales de alcance. El "2,2–3,4× más alcance" es secundario | Exportar el carrusel de Instagram (1080×1350) como PDF: misma píldora, cero diseño nuevo |
| Encuesta | 2–4 opciones; dura una semana por defecto [F16]; LinkedIn reconoce exceso de encuestas [F17] | Máximo 1 cada 2 semanas, con pregunta de diagnóstico real (p. ej. qué frena la adopción) |
| Video | Las audiencias son "20× más propensas" a compartir videos; para reconocimiento, menos de 30 s [F15] | El reel grabado de la semana, recortado |
| Enlaces | Los posts con enlace tienen "hasta 45 % más" interacción [F15] (dato de LinkedIn, 2024) | LinkedIn sí admite el enlace al diagnóstico, a diferencia del pie de Instagram |
| Repost y regla 4-1-1 | Por cada pieza propia, compartir 1 de otra fuente y 4 de otros [F15] | Repost de la página desde los perfiles de fundadores, con sus propias palabras |
| Newsletter | Para páginas con más de 150 seguidores, con contenido original reciente [F20]. Al publicar la primera edición se invita a los seguidores, y cada edición avisa por notificación y correo [F21] | **No disponible** hasta pasar 150 seguidores (y solo da derecho a ser evaluado). Plantilla futura: 1 edición cada 2 semanas |
| Líderes visibles | "La gente compra a personas, no a empresas"; destacar a los líderes [F15] | Respalda el rol de los fundadores como canal B2B de Grow y Learn |

### 1.3 YouTube ("IA sin cuentos" y Shorts)

- La guía oficial de calendario no da número: pregunta si la frecuencia es "sostenible a largo plazo" y dice que "un calendario de lanzamientos constante y sostenible es fundamental". Plantea elegir entre "baja frecuencia y alto valor de producción" o "alta frecuencia y fácil de producir". Sugiere grabar en tandas, programar subidas y mantener la interacción entre videos con Shorts, directos y encuestas de la pestaña Publicaciones [F22].
- **No encontré una fuente de YouTube que diga que la frecuencia afecta las recomendaciones.** El estudio de vidIQ (jul-2026, 10,2 M de canales) es correlacional y de un vendedor de herramientas: secundario.
- Los Shorts pueden durar hasta 3 minutos [F23]. Con "Remix → Edit into a Short" se toma hasta 60 s de un video largo público propio, y el Short "queda enlazado al video original" [F24]. Se puede agregar un video relacionado clicable en el reproductor de Shorts, pero exige funciones avanzadas [F25].
- La política de contenido reutilizado es de **monetización** (YPP): se permite si hay "diferencia significativa" o comentario propio. Se aplica a todo el canal [F26]. Para Squai, que reutiliza **su propio** material, el riesgo es bajo. No hay que compilar videos de terceros.

## 2. Píldora central + adaptación: cuántas derivadas y cómo no duplicar

**Hecho:** ninguna plataforma fija un número de derivadas por idea. Instagram valora el aporte nuevo, como texto de contexto o gráficos [F6]. LinkedIn baja lo repetitivo [F18]. YouTube enlaza los Shorts a su video de origen [F24].

**Propuesta (inferencia): de 6 a 8 derivadas por idea matriz**, siempre que cada una cumpla 3 reglas:
1. **Gancho propio.** Cada derivada abre con un arquetipo distinto de los 6 (`repo:seed/bases/estrategia.md:34-55`): la versión One con "situación vivida" y la de Grow con "pregunta con respuesta inmediata".
2. **Formato propio de la red.** Nunca el mismo archivo dos veces en la misma red. Un reel nunca se republica en Instagram [F8]. Todo video se exporta sin marca de agua [F1].
3. **Aporte propio.** Algo que la pieza madre no tenía: un ejemplo para el público, el contexto del fundador o una pregunta de encuesta. Copiar y pegar el texto no cuenta [F6].

| Derivada | Red | Costo | ¿Pasa por el motor? |
| --- | --- | --- | --- |
| Carrusel (pieza madre o derivada) | IG | Medio | Sí |
| Reel grabado o su corte con otro gancho | IG | Medio–alto | Sí |
| Story de objeción o cierre sobre la misma idea | IG | Bajo | Sí, con la plantilla `story.html` (`repo:seed/templates/story.html`) |
| Compartir la pieza del día en Stories | IG | Casi nulo | No: se hace a mano en la app |
| Documento PDF del carrusel con pie para Grow/Learn | LinkedIn página | Bajo | No: exportar láminas |
| Post de texto del fundador con su experiencia | LinkedIn perfil | Bajo | No |
| Repost del fundador con su comentario | LinkedIn perfil | Casi nulo | No |
| Short "Edit into a Short" del video largo | YouTube | Bajo | No |

## 3. Ritmo propuesto para diciembre y enero (BOFU)

**Restricciones que respeto:** la prueba de 4 piezas de feed (lun, mar, jue y vie a las 12:00, del 14-dic al 10-ene; `repo:seed/bases/estrategia.md:9-14`) no se toca. Cambiar la frecuencia a mitad de prueba mezcla variables (`marketing.md` §4: una variable a la vez). Festivos de Colombia que caen en esos días, según la regla del día hábil más cercano: **mar 8-dic, vie 25-dic, vie 1-ene y lun 11-ene** (Reyes trasladado; la revisión está agendada ese día). Hay que verificarlos con el calendario oficial y mover la revisión.

**Semana tipo (14-dic a 10-ene).** Etapa: B = BOFU, M = MOFU, T = TOFU.

| Día | Instagram feed (motor) | Instagram Stories | LinkedIn página | Fundadores (LinkedIn) | YouTube |
| --- | --- | --- | --- | --- | --- |
| Lun | Reel grabado One (T/M: llega a no seguidores [F2]) → CTA Inscripción | Compartir el reel | Video corto (<30 s [F15]) del mismo reel → enlace de inscripción | — | — |
| Mar | Carrusel One de prueba de valor o de objeción (B) → CTA Inscripción | 1 story de objeción (motor) | Documento PDF del carrusel → inscripción | Fundador A: post propio sobre la idea | Short del video largo |
| Mié | — | Recordatorio de fecha de la ficha (motor, solo si hay fecha vigente) | Pieza 3 Grow (3 de 4 semanas) o Learn (1 de 4): documento o post analítico → CTA Diagnóstico | Repost de la pieza 3 con comentario propio | — |
| Jue | Reel o post One (M): corte del video largo con otro gancho, o reel animado con voz en off → CTA Inscripción | Compartir la pieza | Encuesta de diagnóstico (cada 2 semanas; la otra semana, post de texto) | Fundador B: post propio | Short |
| Vie | Cada 2–3 semanas, pieza Grow/Learn en IG → CTA Diagnóstico por mensaje directo; el resto, carrusel One de cierre (B) → CTA Inscripción | Cierre de semana: compartir la pieza | Repost de un fundador o de una fuente externa (regla 4-1-1 [F15]) | — | Video largo cada 2 semanas (programado) |

**Totales por semana:** 4 de feed + 3–5 stories (1–2 producidas, el resto compartidas) + 5 en la página de LinkedIn + 2 posts y 1–2 reposts de fundadores + 2 Shorts y 0,5 video largo, es decir **unas 17–20 publicaciones**. **Piezas nuevas que revisa una persona en el motor: 5–6** (las 4 de feed + 1–2 stories).

**Mezcla de embudo en dic–ene (feed de IG):** 2 BOFU, 1 MOFU y 1 TOFU o MOFU (el reel grabado). **Razón (inferencia):** sin base de seguidores, una parrilla 100 % BOFU solo le habla a quien ya sigue; el reel es lo que puede traer no seguidores [F2, F10]. En Stories y en la página de LinkedIn, casi todo es BOFU.

**CTA por pieza:** uno solo (`seed/bases/estrategia.md:57-59`). Inscripción para One, Diagnóstico para Grow/Learn y lista de espera solo si la cohorte se llena o se cierra. En Instagram va la palabra de CTA por mensaje directo; en LinkedIn, mensaje directo o enlace. **Nunca** "comenta X" en LinkedIn [F17, F18].

**Semanas especiales.** 21–27 dic y 28 dic–3 ene: mantener las 4 piezas de feed (la prueba lo exige) y bajar LinkedIn a 3 días, porque la audiencia B2B está fuera. Esto es inferencia y se puede validar con las métricas. Escasez solo con datos de la ficha: descuento hasta el 31-dic y fecha de cierre de inscripciones.

## 4. Plantilla de ritmo para futuras cohortes

| Fase (semanas antes del inicio) | IG feed | IG Stories | LinkedIn página | Fundadores | YouTube | Mezcla del feed IG |
| --- | --- | --- | --- | --- | --- | --- |
| TOFU (−12 a −8) | 4 (o 5 si la prueba de enero lo respalda), ≥2 reels | 1–2/sem., para quien ya sigue | 3/sem. | 1–2 cada uno | 1 largo cada 2 sem. + 2 Shorts | 2 T, 2 M; CTA Lista |
| MOFU (−8 a −4) | 4–5, ≥2 reels | 2–3/sem. | 4–5/sem. | 2 cada uno | igual | 1 T, 2 M, 1 B; CTA Lista o Inscripción |
| BOFU (−4 a cierre) | 4–5, ≥2 reels | 3–5/sem. | 5/sem. (días hábiles [F14]) | 2–3 cada uno | igual + Shorts de dudas | 1 T/M, 1 M, 2 B; CTA Inscripción o Diagnóstico |
| Entre cohortes | 3 | 0–1 | 2–3 | 1 | 1 largo cada 2 sem. | Contenido de pilar; CTA Lista |

"≥2 reels" sale de los 10 o más reels al mes que asocia Instagram al mayor crecimiento [F1]. Con 1 reel grabado por semana, el segundo es un corte del grabado o del video largo, con otro gancho.

## 5. Cambios concretos de redacción

### 5.1 Sección 3 "Redes y ritmo semanal" (estrategia de producción) — texto propuesto

> **Redes y ritmo semanal.** Cada semana sale de 2 o 3 ideas matriz. Cada idea se adapta a cada red con gancho, formato y aporte propios; nunca se sube el mismo archivo dos veces a la misma red.
> - **Instagram feed:** 4 piezas (lun, mar, jue y vie a las 12:00), al menos 2 reels. Es la única red que produce y publica el motor.
> - **Instagram Stories:** 1–2 stories producidas por semana (objeción o cierre) más compartir cada pieza del feed el día que sale. Solo llegan a seguidores: sirven para convertir, no para descubrir.
> - **LinkedIn página:** una publicación por día hábil en fase BOFU y 3 en TOFU, hechas con adaptaciones (documento PDF del carrusel, video corto, encuesta como máximo cada 2 semanas, repost con texto propio). La pieza Grow o Learn de la semana vive aquí, con CTA Diagnóstico por mensaje o enlace.
> - **Fundadores:** 2 posts propios por semana entre los dos y repost de la pieza Grow/Learn con comentario escrito por ellos. Nunca "comenta la palabra" ni comentarios con plantilla.
> - **YouTube "IA sin cuentos":** 1 video largo cada 2 semanas, programado y grabado en tandas, y 2 Shorts por semana hechos con "Edit into a Short".
> - Los videos se exportan sin marca de agua. Un reel no se vuelve a publicar en Instagram.

### 5.2 Recurrencia TOFU/MOFU/BOFU — texto propuesto

> **Recurrencia.** La curva del embudo manda sobre la mezcla del feed de Instagram, no sobre la cantidad: en BOFU, 2 piezas BOFU, 1 MOFU y 1 reel TOFU o MOFU por semana, porque el reel es la pieza que llega a no seguidores. Stories y LinkedIn página se cargan hacia BOFU en las 4 semanas previas al cierre. Entre cohortes, el feed baja a 3 piezas y la CTA pasa a lista de espera.

### 5.3 `seed/bases/estrategia.md` (decisiones de Instagram)

- En "Cadencia" (`:11`): "Nunca dos piezas **de feed** el mismo día; las stories no cuentan para este límite." Hoy la regla impediría una story el mismo día que una pieza de feed.
- En "Story" (`:32`): la plantilla `story.html` ya existe en la semilla (`repo:seed/templates/story.html`, `repo:seed/bases/sistema-de-diseno.md:12`). Hay que confirmar si producción ya la tiene; si la tiene, reemplazar "sin plantilla no se planifica" por "1–2 por semana en BOFU".
- En "Cadencia" (`:12`): mover la revisión del lunes 11-ene, que parece festivo, al martes 12-ene.

### 5.4 Regla para subir o bajar (propuesta, heurística propia)

Revisar cada 4 semanas con el rendimiento reciente (`repo:GLOSSARY.md`, "Rendimiento reciente"):
- **Subir** el feed de 4 a 5 si se cumplen las 3 condiciones: (a) la tasa mediana (guardados + compartidos) / alcance no cae más de ~20 % frente al periodo anterior; (b) las conversiones registradas (palabra de CTA) no bajan; (c) en 4 semanas, ninguna pieza llegó tarde a su horario por falta de revisión.
- **Bajar** a 3 si (a) cae más de ~20 % en dos revisiones seguidas o si falla (c).
- **Vigilar aparte:** el alcance a no seguidores de los reels (en los insights de la app; el motor no lo lee) y las vistas de los Trial Reels cuando estén disponibles [F4]. Una caída de seguidores justo después de un reel es esperable según Instagram [F1].
- Con 16 piezas la muestra sirve para ver extremos, no promedios (`seed/bases/estrategia.md:13`).

## 6. Qué implica para el motor (sin cambiar código ahora)

- **La capacidad la fija la persona que revisa, no el planner.** El motor planea `planning.pieces` piezas en `slots` (`repo:src/server/domain.ts:523-531`, por defecto 4). Si las stories entran como piezas, suben la carga de revisión. **Propuesta:** contarlas aparte y no subir `pieces` hasta la revisión de enero.
- **La analítica se queda corta para 4 o más piezas por semana.** `MEDIA_LIMIT = 12` (`repo:src/server/instagram.ts:47`) lee solo los últimos 12 medios. El rendimiento reciente mira 28 días: a 4 por semana son 16 piezas y a 5, 20. Las más viejas quedarían como "publicadas sin métricas" y la muestra se encoge justo en la prueba.
- **Las stories probablemente no tendrán métricas en el motor.** La analítica lee `/{user}/media` con `reach,saved,shares,views` (`repo:src/server/instagram.ts:48,181`). Según mi conocimiento de la Graph API, las stories no salen en ese listado y caducan a las 24 h (**inferencia, verificar**). Además, su tasa de guardados sería casi cero y distorsionaría los agregados por formato. **Propuesta:** excluir `story` del cálculo de tasa.
- **LinkedIn y YouTube están fuera del motor.** Las adaptaciones son manuales y reutilizan sus salidas: láminas de 1080×1350 para el PDF de LinkedIn y video de 1080×1920 para Shorts (`repo:seed/templates/*.html`, meta `size`). No hace falta una plantilla nueva para empezar.
- **No hay concepto de "derivada"** de una idea matriz. Si se quiere medir qué idea rinde en todas las redes, falta un identificador de idea. Es propuesta futura, no para BOFU.
- **El calendario ya admite festivos y horarios** (`slots`), pero el planner no sabe de festivos. Hoy la regla la aplica una persona.

## 7. Riesgos

| Riesgo | Señal | Mitigación |
| --- | --- | --- |
| Calidad vs. volumen: piezas de relleno o "genéricas" | Tasa por pieza a la baja; Instagram usa una señal de "qué tan informativo es" el post [F11] y LinkedIn baja lo genérico [F19] | Volumen en derivadas baratas, no en ideas nuevas; cada derivada con aporte propio (sección 2) |
| Contenido no original en Instagram | Aviso en Estado de la cuenta [F6] | Sin marcas de agua, sin republicar reels, sin piezas de terceros |
| Capacidad del equipo (revisión y grabación) | Piezas que llegan tarde a su horario o con 2 o más rondas de ajustes | Subir solo lo que no pasa por el motor; la regla 5.4(c) corta la subida |
| Fatiga de la audiencia en BOFU (mucho "inscríbete") | Más dejar de seguir o menos respuestas a stories | 1 pieza de valor (M) por semana con CTA suave; objeciones reales, no repetición |
| Cebo de interacción en LinkedIn | Alcance de la página a la baja | CTA por mensaje directo o enlace; fundadores con texto propio [F17, F18] |
| Datos de campaña desfasados (fecha de inicio 18 vs. 26 de enero) | Contradicción entre piezas y web | Todo dato sale de la ficha de servicio (ya decidido) |
| Medición rota por el límite de 12 medios | "Publicadas sin métricas" en el rendimiento reciente | P2 |

## 8. Propuestas priorizadas

Impacto: A alto, M medio, B bajo. Esfuerzo: S (≤ 1 día), M (2–4 días), L (> 1 semana).

| # | Propuesta | Impacto | Esfuerzo | Razón (una línea) | Área / archivo |
| --- | --- | --- | --- | --- | --- |
| P1 | Mantener 4 piezas de feed hasta la revisión y sumar volumen fuera del feed: compartir en Stories, LinkedIn en días hábiles y Shorts con "Edit into a Short" | A | S | Más publicaciones sin romper la prueba ni aumentar la revisión [F14, F24, F9] | `prod:estrategia.md` sección 3 (texto 5.1) |
| P2 | Leer en la analítica al menos los medios de los últimos 28 días (subir o paginar `MEDIA_LIMIT`) antes de la revisión de enero | A | S | Con 12 medios, el rendimiento reciente no ve toda la prueba de 4/semana | `repo:src/server/instagram.ts:47` |
| P3 | Al menos 2 reels de las 4 piezas de feed (1 grabado + 1 corte con otro gancho) | A | S | Único número oficial: 10+ reels al mes en quienes más crecen [F1]; los reels llegan a no seguidores [F2] | `seed/bases/estrategia.md:16-20` |
| P4 | Regla de LinkedIn: CTA por mensaje directo o enlace, nunca "comenta"; fundadores con texto propio; encuesta como máximo cada 2 semanas | A | S | LinkedIn no promueve el cebo de interacción y baja lo genérico [F17, F18, F19] | `prod:voz-y-tono.md`, sección 3 |
| P5 | Activar stories de cierre y objeción (1–2/sem.) y aclarar "nunca dos piezas de feed el mismo día" | M | S | Convierten a quien ya sigue en BOFU [F9]; la plantilla ya existe | `seed/bases/estrategia.md:11,29-32` |
| P6 | Excluir `story` de la tasa del rendimiento reciente (o mostrarla aparte) | M | S | Sin guardados ni métricas vía `/media`, distorsiona los agregados por formato | `repo:src/server/domain.ts` (cálculo), `agents.ts:438-468` |
| P7 | Regla de subir o bajar (5.4) escrita en la estrategia y aplicada en la revisión de enero (moverla al 12-ene) | M | S | Decide con datos propios en vez de con benchmarks de cuentas con seguidores | `seed/bases/estrategia.md:12-13` |
| P8 | Reglas de derivadas (gancho, formato y aporte propios; sin marcas de agua; sin republicar reels) | M | S | Protege la elegibilidad de recomendación de la cuenta [F6, F8] | `prod:estrategia.md`, skill de adaptación si existe |
| P9 | Trial Reels para probar un segundo gancho cuando la cuenta cumpla los requisitos | M | S | Prueba con no seguidores sin ocupar el feed [F4]; requisitos sin verificar [F5] | Proceso manual en la app |
| P10 | Newsletter de la página de LinkedIn cada 2 semanas al pasar 150 seguidores | B | S | Notifica a seguidores y suscriptores por correo [F21]; hoy no es elegible [F20] | Plantilla de próxima cohorte |
| P11 | Identificador de "idea matriz" para medir derivadas entre redes | B | M | Sin él no se sabe qué idea rinde en total; solo cuando LinkedIn y YouTube se midan | `agents.ts` (esquema de idea), `db.ts` |

## 9. Fuentes (todas consultadas el 2026-12-06)

| ID | Fuente | Para qué | Estado |
| --- | --- | --- | --- |
| F1 | https://creators.instagram.com/faq | 10+ reels al mes en quienes más crecen; la frecuencia es un factor entre muchos; no recomendables (marcas de agua, no original, >3 min); mito de los 30 min; caída de seguidores tras un reel | Leída (sin fecha) |
| F2 | https://creators.instagram.com/blog/helping-creators-of-all-sizes-break-through | Publicar de manera consistente; público pequeño de no seguidores primero; señales | Leída (26-feb-2025) |
| F3 | https://creators.instagram.com/blog/the-latest-with-instagram | Reels de 3 min recomendables; audio en fotos y carruseles → pestaña Reels | Leída (21-ene-2025) |
| F4 | https://creators.instagram.com/blog/instagram-trial-reels | Trial Reels: no seguidores primero, métricas a las 24 h, autocompartir a las 72 h | Leída (10-dic-2024) |
| F5 | https://help.instagram.com/1013292530224018 | Requisitos de Trial Reels (200 seguidores, cuenta profesional) | **No leída** (página vacía); dato del buscador |
| F6 | https://creators.instagram.com/blog/rewarding-original-creators-on-instagram | Originalidad extendida a fotos y carruseles; regla de 30 días; qué no cuenta como aporte | Leída (30-abr-2026) |
| F7 | https://creators.instagram.com/recommendations-and-originality | Solo se recomienda el original; agregadores; marcas de agua | Leída (30-abr-2024) |
| F8 | https://creators.instagram.com/blog/tips-for-improving-your-reach/ | Reel republicado y marcas de agua, menos recomendables; Collab y remix | Leída (31-may-2023) |
| F9 | https://transparency.meta.com/features/explaining-ranking/ig-stories/ | Stories: solo cuentas que sigues | Leída (actualizada 18-sep-2025) |
| F10 | https://transparency.meta.com/features/explaining-ranking/ig-explore/ | Explorar: me gusta, guardar, compartidos, >95 % visto | Leída (actualizada 22-jun-2026) |
| F11 | https://transparency.meta.com/features/explaining-ranking/ig-feed-recommendations/ | Señal de "qué tan informativo" (LLM); pasar de largo | Leída (actualizada 29-jun-2026) |
| F12 | https://creators.instagram.com/create/broadcast-channels | Canales de difusión: formatos y moderadores | Leída (sin fecha) |
| F13 | https://about.fb.com/news/2025/08/new-instagram-features-help-you-connect/ | Repost: recomendado a seguidores de quien repostea | **No leída** (DNS); dato del buscador |
| F14 | https://business.linkedin.com/marketing-solutions/linkedin-pages/best-practices1 | Páginas: al menos una vez por día hábil | **No leída** (DNS); dato del buscador |
| F15 | https://www.linkedin.com/business/marketing/blog/linkedin-pages/10-content-ideas-for-your-linkedin-page | Publicar con regularidad; 2× con publicación semanal; video 20× y <30 s; enlaces +45 %; newsletter >150; regla 4-1-1; líderes | Leída (5-jul-2024) |
| F16 | https://www.linkedin.com/help/linkedin/answer/a522948 | Encuestas: 2–4 opciones; una semana por defecto | Leída ("hace 3 años") |
| F17 | https://www.linkedin.com/blog/member/product/keeping-your-feed-relevant-and-productive | No se promueve el cebo de interacción; demasiadas encuestas | Leída (5-may-2022) |
| F18 | https://news.linkedin.com/2026/ImprovingTheFeed | Menos posts repetitivos y de poca sustancia; cebo "comenta para estar de acuerdo" | **No leída** (DNS); dato del buscador |
| F19 | https://news.linkedin.com/2026/keeping-conversations-real-on-linkedin | Contra comentarios automatizados y contenido genérico | **No leída** (DNS); dato del buscador |
| F20 | https://www.linkedin.com/help/linkedin/answer/a591266 | Newsletter: páginas con >150 seguidores, contenido original reciente | Leída ("hace 3 años") |
| F21 | https://www.linkedin.com/help/linkedin/answer/a596833 | Newsletter de página: invitación a seguidores; notificación y correo por edición | Leída ("hace 2 años") |
| F22 | https://support.google.com/youtube/answer/13616979 | Calendario sostenible; baja frecuencia y alto valor o alta frecuencia y fácil; tandas; Shorts y encuestas entre videos | Leída (sin fecha; ©2026) |
| F23 | https://support.google.com/youtube/answer/10059070 | Shorts de hasta 3 min | Leída |
| F24 | https://support.google.com/youtube/answer/12836917 | "Edit into a Short": hasta 60 s, enlazado al video original | Leída |
| F25 | https://support.google.com/youtube/answer/14075157 | Video relacionado en Shorts (funciones avanzadas) | Leída |
| F26 | https://support.google.com/youtube/answer/1311392 | Contenido reutilizado (YPP): diferencia significativa; afecta a todo el canal | Leída (cambios hasta 15-jul-2025) |
| S1 | https://buffer.com/resources/how-often-to-post-on-instagram/ y https://vidiq.com/research/youtube-upload-frequency-study/ | Estudios de frecuencia de herramientas | **Secundarias, no decisivas** (ya en `marketing.md` [M2]) |
