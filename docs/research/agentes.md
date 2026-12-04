# Agentes, skills, bases y templates: ¿están montados como recomienda Anthropic?

Fecha del análisis: 2026-12-04. Código revisado en `main` (commit `8bd7330`). Producción leída en solo lectura por SSH el mismo día (`/var/lib/content-engine/workspace`).

**Convenciones.** `repo:` = archivo de este repositorio. `seed:` = `seed/…`. `prod:` = copia leída del workspace real (`bases/`, `.claude/`, `templates/`). Los números de línea de `prod:` son los del archivo en el servidor el 2026-12-04. Los tokens son estimaciones (bytes ÷ 3,5–4 para texto en español), no mediciones: el repo hoy no guarda el uso real de tokens (ver P1). Toda URL externa se consultó el 2026-12-04; cada fuente `[S#]` está en la tabla final con su fecha.

**Fuera de alcance (ya decidido):** fichas por servicio en `bases/servicios/` con chequeo de cifras en código, hilos de ejecución por pieza, logs estructurados con visor web y despliegue con GitHub Actions. Aquí solo aparecen cuando una evidencia las refuerza.

## Resumen

1. La arquitectura base es la que Anthropic documenta: `claude -p --agent <nombre> --json-schema … --output-format stream-json` con los agentes como subagentes en `.claude/agents/` y procedimientos en `.claude/skills/` ([S1], [S2], [S3]). Los archivos son pequeños y el frontmatter es válido.
2. El costo y la calidad se pierden en tres sitios: (a) cada agente recibe la orden "Lee todo `bases/`" (≈ 45,7 KB, ≈ 11–13 k tokens en prod); (b) las reglas están repetidas en prompt, skill, base y código, y ya se contradicen; (c) `aprendizajes.md` crece sin control y ya contradice una skill.
3. Faltan palancas baratas que la documentación ofrece: `maxTurns`, `effort`, modelo fijado por ID, `--resume` para reintentos y el costo (`total_cost_usd`) por ejecución.
4. `--bare` (lo que los docs recomiendan para scripts) **no** sirve tal cual aquí: en bare Claude no recibe la lista de skills ([S3]). No se recomienda adoptarlo.

## 1. Qué coincide con lo recomendado

| Aspecto | Evidencia en el repo | Documentación |
| --- | --- | --- |
| Agente como sesión principal con `--agent` | `repo:src/server/claude.ts:141-142` | [S2] "Invocar subagentes explícitamente" / sesión principal con `--agent` |
| Salida estructurada con `--json-schema` y lectura de `structured_output` | `repo:claude.ts:146-147`, `:77-93` | [S3] "Get structured output" |
| Frontmatter válido (`name`, `description`, `tools`, `model`, `skills`) | `seed:.claude/agents/*.md:1-7` | [S2] tabla de campos: solo `name` y `description` son obligatorios |
| Mínimo privilegio: sin `Bash`, `Write` ni `Edit` | `repo:claude.ts:8`; `prod:.claude/agents/productor.md:4` | [S2] `tools` limita lo que puede usar el subagente |
| Skills cortas (< 2,3 KB cada una; el tope documentado es 500 líneas) | `prod:.claude/skills/*/SKILL.md` | [S4] "Keep SKILL.md under 500 lines" |
| Validación en código tras la respuesta + reintento con retroalimentación | `repo:agents.ts:377-391`, `repo:domain.ts:338-360` | [S3]: el esquema valida forma; las reglas de negocio quedan a cargo del llamador |
| Reglas duras (emoji, hashtags, 2200 caracteres) también como código, no solo como prosa | `repo:domain.ts:340-345` | [S5]: CLAUDE.md y similares "no son configuración que se haga cumplir" |

## 2. Hallazgos

Severidad: **A** = cuesta dinero o calidad hoy · **M** = riesgo o deuda · **B** = pulido.

### 2.1 "Lee todo `bases/`" en cada ejecución (A)

- `repo:agents.ts:213` (produce), `:224` (revise), `:256` y `:268` (edición de video), `:305` (plan) y `seed:.claude/agents/revisor.md:13` ordenan leer **todo** `bases/`. En prod son 8 archivos: `voz-y-tono.md` 14.573 B, `estrategia.md` 10.256 B, `icp.md` 10.242 B, `research-semanal.md` 5.682 B, `sistema-de-video.md` 3.226 B, `aprendizajes.md` 1.041 B, `sistema-de-diseno.md` 633 B, `research.md` 71 B = **45.724 B (≈ 11–13 k tokens)**, cada uno por una llamada `Read` distinta (8 lecturas).
- La mayoría no hace falta en cada acción:

| Agente / acción | Necesita de verdad | Lee hoy | Sobra |
| --- | --- | --- | --- |
| Productor, carrusel o post | `voz-y-tono`, bloque ICP del servicio, `sistema-de-diseno`, `aprendizajes` ≈ 26,5 KB (con ICP completo) | 45,7 KB | ≈ 42 % |
| Revisor, copy o lámina | `voz-y-tono`, `sistema-de-diseno`, `aprendizajes` ≈ 16,2 KB | 45,7 KB | ≈ 65 % |
| Planner | `estrategia`, `icp`, `research` ≈ 20,6 KB (+ `aprendizajes` si se decide) | 45,7 KB | ≈ 55 % |

  (Cálculo propio sobre los tamaños de prod; "necesita" es un juicio mío, no una medición. Con las fichas por servicio ya decididas, el bloque ICP baja de 10 KB a ≈ 3 KB.)
- `research-semanal.md` (`prod:bases/research-semanal.md`, 5,7 KB) es el razonamiento del planner (p. ej. `:9` "Propongo 3 piezas y no 7"); el productor no lo necesita.
- La documentación pide lo contrario: contexto siempre presente corto y específico ([S5] "target under 200 lines", más largo "reduce adherence"); lo que solo sirve a una tarea va en skills o en archivos de apoyo que se leen cuando hacen falta ([S4] "supporting files", [S5] reglas y skills). Cada línea de una skill cargada es costo recurrente ([S4] "every line is a recurring token cost").
- Dónde corregirlo: un **manifiesto por agente y formato** en el servidor, que ponga en el prompt solo los archivos necesarios (el mismo mecanismo de inyección de las fichas ya decididas), en lugar de la frase "lee todo". Un `CLAUDE.md` global no ayuda: se cargaría igual en los tres agentes ([S5]).

### 2.2 Skills precargadas que casi nunca se usan (M)

- `skills:` en el frontmatter **inyecta el contenido completo** de cada skill al arrancar ([S2], "Preload skills into subagents"). `prod:.claude/agents/productor.md:6` precarga 5 skills (copy-instagram 638 B, diseno-pieza 897 B, carrusel-squai 1.152 B, video-reel 1.126 B, edicion-video 2.261 B = **6,1 KB**) y `revisor.md:6` 6 (**6,7 KB**). Un carrusel paga también `video-reel` y `edicion-video` (3,4 KB ≈ 0,9 k tokens) sin usarlas.
- Los docs indican que el subagente igualmente puede invocar skills no listadas con la herramienta `Skill` ([S2]). Los prompts ya nombran la skill según el formato (`repo:agents.ts:199`, `:213`, `:237`). Precargar solo `copy-instagram` + `diseno-pieza` (y `revision-ajustes` en el revisor) y dejar el resto a la herramienta `Skill` ahorra ≈ 3,4–4,5 KB por ejecución no-reel. Costo: un turno extra cuando se necesita. Alternativa sin turno extra: elegir el conjunto de skills por formato en el servidor (ver P2).
- Las `description` de las skills no hacen trabajo si están precargadas (sirven para el descubrimiento); no son un problema.

### 2.3 Reglas repetidas en cuatro sitios (A)

Misma regla en prompt, skill, base y código; cuando cambia en un sitio, los otros quedan viejos.

| Regla | Dónde está |
| --- | --- |
| Campos de lámina, `[[ ]]`, `source` | `repo:agents.ts:196-198`; `prod:diseno-pieza/SKILL.md:10`; `prod:carrusel-squai/SKILL.md:11,17`; `prod:sistema-de-diseno.md:7`; schema `agents.ts:46-60` |
| `trim`, `fixes`, `emphasis`, `hook`, `moments`, `cta`, `script` | `repo:agents.ts:238-245` (`EDIT_RULES`, ≈ 1,6 KB) **casi literal** en `seed:edicion-video/SKILL.md:12-22` y `sistema-de-video.md:59-71`, más `repo:domain.ts:419-425` (`MAX_HOOK_WORDS`, `MAX_MOMENTS`) |
| Emoji máx. 1 / 0 en lo visual | `repo:domain.ts:342,349`; `copy-instagram/SKILL.md:12`; `prod:estrategia.md:77`; `prod:voz-y-tono.md:102`; `diseno-pieza/SKILL.md:14` |
| Reel 3–9 escenas | `repo:domain.ts:357`; `video-reel/SKILL.md:12`; `sistema-de-video.md:33`; `agents.ts:199` |

- Regla práctica de reparto (derivada de [S4], [S5]): **prompt** = datos de esta ejecución (pieza, transcripción, propuesta actual, anotaciones, plantillas disponibles); **skill** = cómo se hace una tarea (procedimiento por formato); **base** = conocimiento de marca que cambia con el negocio (voz, ICP, estrategia, hechos); **código** = límites que se pueden contar (emoji, hashtags, nº de láminas, palabras del hook). La prosa de un límite que el código ya comprueba debe ser una línea, no un párrafo.
- Propuesta: borrar `FORMAT_RULES` y `EDIT_RULES` del prompt (`agents.ts:194-201`, `:235-246`) y dejar la skill como única fuente. Requiere un set de piezas de prueba (P8) para no regresar.

### 2.4 Contradicciones entre archivos de prod y entre prod y código (A)

| # | Contradicción | Evidencia |
| --- | --- | --- |
| 1 | Resaltado: "una frase" vs "una sola palabra" | `prod:carrusel-squai/SKILL.md:11` dice frase; `prod:aprendizajes.md:11` (aprendido del revisor humano) dice palabra. El aprendizaje nunca se promovió a la skill |
| 2 | Párrafos: "párrafos cortos" vs "tres párrafos cortos seguidos = alerta; máx. dos párrafos de 1–2 líneas" | `copy-instagram/SKILL.md:10` vs `prod:voz-y-tono.md:107-110`; además `aprendizajes.md:5,7` pide copy breve con un solo párrafo de gancho |
| 3 | CTA: "Reservar mi cupo" como ejemplo bueno vs "no reservar cupo" | `prod:voz-y-tono.md:112` vs `prod:aprendizajes.md:13` |
| 4 | CTA en bio: ejemplo prohibido "Inscríbete en el enlace de la biografía" vs copy modelo con "Enlace en perfil" / "Inscríbete aquí" | `prod:voz-y-tono.md:126-127` vs `prod:estrategia.md:98,120` |
| 5 | Orden del cierre del carrusel: "penúltima = acción, última = CTA" vs "última = qué hace Squai + CTA" vs "última lleva la CTA" | `voz-y-tono.md:44` vs `carrusel-squai/SKILL.md:15` vs `diseno-pieza/SKILL.md:12` |
| 6 | `kicker`: el prompt dice que cada lámina lo lleva; las skills dicen que nunca se usa; el schema lo exige | `repo:agents.ts:196,57` vs `prod:diseno-pieza/SKILL.md:17`, `carrusel-squai/SKILL.md:17`, `sistema-de-diseno.md:7` |
| 7 | Nº de láminas del carrusel: skills 4–8; código acepta 2–10 | `diseno-pieza/SKILL.md:12`, `carrusel-squai/SKILL.md:18` vs `repo:domain.ts:351-352`. El chequeo es más laxo que la regla escrita |
| 8 | Duración del programa: "20 horas en 5 semanas" vs "4 semanas" vs web | `prod:icp.md:44` y `prod:research-semanal.md:33` (5 semanas) vs `prod:aprendizajes.md:13` (4 semanas) vs la web: 8 sesiones, 26 ene–18 feb 2027, inscripciones hasta el 22 ene ([S6]) |
| 9 | Fecha de cierre: "18 de enero de 2027 (por confirmar)" | `prod:estrategia.md:16,114,120`; la web publica 26 de enero (inicio) y 22 de enero (cierre de inscripciones) ([S6]) |
| 10 | Skill inexistente: "solo si existe la skill de `icons`" | `prod:sistema-de-video.md:68` |
| 11 | Descripción de skill desfasada del cuerpo | `prod:carrusel-squai/SKILL.md:3` dice `carrusel-squai.html`; `:8` dice `carousel.html` |
| 12 | Duración del reel: 15–40 s vs 15–90 s tras recorte | `video-reel/SKILL.md:18`, `sistema-de-video.md:9` vs `:61` (la segunda es para video grabado; falta decirlo en la skill) |

- Los puntos 8 y 9 ya produjeron un error real: el planner escribió "20 horas en 5 semanas" en `prod:research-semanal.md:33`, y el carrusel de esa semana lo repite. Es la evidencia más fuerte a favor del chequeo de cifras ya decidido (no se re-propone).
- Los puntos 1–5 se resuelven con una pasada editorial única (decidir la regla vigente, corregir la base y la skill, vaciar `aprendizajes.md` de lo ya promovido). Es una decisión del dueño del contenido, no de código.

### 2.5 Salida estructurada duplicada (B)

- `repo:agents.ts:337-344` (`withContract`) pega el JSON Schema en el prompt **y** `claude.ts:146-147` lo pasa con `--json-schema`; `claude.ts:69-93` además tiene un parser de rescate (`extractJson`). Con `--json-schema` Claude Code valida y devuelve `structured_output`; si no hay salida válida la respuesta no trae el campo ([S3]) y el SDK documenta `error_max_structured_output_retries` ([S7]).
- Los schemas (≈ 0,5–1,5 KB según la acción; estimación mía) se repiten en cada intento. Ahorro pequeño (≈ 0,2–0,4 k tokens por llamada) pero es ruido y dos fuentes de verdad. El motivo de existir es que el executor falso de los tests ve el mismo prompt (comentario en `agents.ts:26-30`): el schema ya viaja en `ExecutorInput.schema`, así que el contrato textual puede quedar solo en el executor falso.

### 2.6 Reintentos: cada intento es una sesión nueva (M)

- `repo:agents.ts:377-391` reintenta hasta `MAX_ATTEMPTS = 2` (`:42`) lanzando otro `claude -p` desde cero: vuelve a leer las 8 bases y a repetir la investigación web. Para el planner el código lo compensa pegando el `research` anterior en el prompt (`agents.ts:540-550`, "No repitas la búsqueda").
- `claude -p` permite continuar una conversación con `--resume`/`--continue` ([S3]; el costo reportado en la reanudación es el acumulado, [S3]). Capturar `session_id` de la línea `result` y reintentar con `--resume` evita releer bases y elimina el parche del planner. Efecto sobre el caché de prompt: la documentación dice que el prefijo exacto se reutiliza mientras no expire el TTL ([S8]); no medí el efecto real aquí.

### 2.7 Modelo y esfuerzo por agente (M)

| Agente | Modelo (prod) | Evidencia | Comentario |
| --- | --- | --- | --- |
| planner | `opus` | `prod:.claude/agents/planner.md:5` (seed: `sonnet`, `seed:planner.md:5`) | Una ejecución semanal con búsqueda web: razonable. Hay divergencia seed ↔ prod |
| productor | `sonnet` | `prod:productor.md:5` | Razonable |
| revisor | `sonnet` | `prod:revisor.md:5` | Aplica cambios acotados con reglas comprobables en código: candidato a probar un modelo menor o un `effort` bajo |

- Los alias `opus`/`sonnet` se resuelven al modelo más nuevo de cada familia y **cambian con el tiempo**; hoy son Opus 5.5 y Sonnet 5.5 en la API de Anthropic ([S9]). Para fijar versión hay que usar el ID completo (por ejemplo `claude-sonnet-5-5`, [S9]). Un salto silencioso de modelo cambia la voz de marca sin que nadie lo decida.
- Ninguno de los tres agentes fija `effort` ni `maxTurns` (campos documentados, [S2]). Con Opus 5.5 y Sonnet 5.5 no se puede apagar el razonamiento extendido; la palanca de costo es bajar el `effort` ([S10]). El único límite hoy es el reloj de 20 minutos (`repo:claude.ts:9`, `:157-160`); el CLI ofrece además un tope de gasto `--max-budget-usd` ([S3]).
- Recomendación: fijar ID de modelo (o alertar si cambia), `effort` bajo/medio en el revisor y el plan de edición, `maxTurns` razonable (el planner con web necesita más que el revisor) y medir antes de cambiar de modelo (P1, P8).

### 2.8 Permisos de herramientas (M)

- `repo:claude.ts:8` pasa la **misma** lista `Read, Glob, Grep, WebSearch, WebFetch, Skill` a los tres agentes con `--allowedTools`. Ese flag solo **aprueba sin preguntar** ([S3]); lo que limita de verdad es `tools:` del frontmatter ([S2]). Hoy coincide (el productor no tiene `WebSearch` en su `tools`), pero la lista de claude.ts da una falsa idea de qué puede hacer cada agente.
- Sin `Bash`/`Write`/`Edit`, bien. Pero el planner tiene `WebFetch`/`WebSearch` y su salida se **escribe en `bases/research-semanal.md`** (`repo:agents.ts:557-563`), que después todos los agentes leen como instrucción de confianza: una página web con texto malicioso puede terminar influyendo en los copys (inyección de prompt indirecta y persistente hasta el lunes siguiente). Mitigación barata: no mandar `research-semanal.md` al productor/revisor (2.1) y marcarlo como fuente no confiable al planner siguiente.
- Sin `--bare`, `-p` ejecuta hooks de `.claude/settings.json` y servidores de `.mcp.json` del directorio de trabajo, sin diálogo de confianza ([S3]). El workspace de prod no tiene esos archivos hoy; vale una línea en el runbook.
- **No adoptar `--bare` aquí:** los docs lo recomiendan para scripts, pero en bare Claude no recibe la lista de skills y los agentes personalizados hay que pasarlos con `--agents` ([S3]). Habría que rediseñar la carga de skills para ganar segundos de arranque.

### 2.9 Cómo se acumulan los aprendizajes (A)

- `repo:agents.ts:524` añade cada `learning` del revisor con `workspace.appendLearning` (`repo:workspace.ts:205-209`: `appendFileSync`, una viñeta por llamada). No hay deduplicación, límite, agrupación por tema, caducidad ni aprobación humana. En prod son 6 viñetas / 1 KB en un mes (`prod:aprendizajes.md`), así que **hoy no explota**: ≈ 12 KB/año ≈ 3 k tokens más en cada ejecución al ritmo actual, con crecimiento lineal.
- El problema es de calidad, no de tamaño:
  1. **Mezcla reglas y hechos.** `aprendizajes.md:13` guarda "el programa dura 4 semanas" y "con la venta abierta el CTA es inscribirse", hechos con fecha de caducidad que contradicen `icp.md:44` (5 semanas) y la web (8 sesiones). El prompt pide "la regla general" (`agents.ts:230`) pero no prohíbe hechos.
  2. **Contradice las skills sin que nadie lo vea** (hallazgo 1 de 2.4): la regla aprendida y la skill coexisten.
  3. **Entra sin revisión.** Una anotación mal interpretada por el modelo cambia el comportamiento de todas las piezas futuras.
  4. **Sin alcance**: una regla de reels se lee al hacer un carrusel.
- Diseño propuesto (sin construir ahora): el revisor propone `learning` + `scope` (`copy`, `carrusel`, `reel`, `cta`…); el servidor lo guarda en una cola de pendientes que la persona aprueba, edita o descarta en la pestaña de archivos; las aprobadas se deduplican, se limitan (p. ej. 25 viñetas) y se **promueven** a la skill o base que corresponda (una pasada mensual asistida por un agente "curador", con diff para aprobar). Los hechos con cifras no entran: ya los cubre la ficha por servicio.

### 2.10 Seed y producción divergen (B)

- `prod:` trae templates `carousel.html`, `motion.html`, `post.html`, `video.html`; `seed/templates/` trae `afirmacion`, `carrusel-squai`, `editorial`, `reel-hyperframes`, `story`, `video-hyperframes`. `prod:.seed.json` aún lista los de seed aunque ya no existen en disco. `repo:workspace.ts:80-118` trata un archivo borrado como decisión intencional (no lo recrea si el hash coincide), así que **no hay riesgo de resurrección**, pero un workspace nuevo nacería con una versión muy distinta a la real.
- `seed:bases/estrategia.md`, `icp.md` y `voz-y-tono.md` son stubs de 80–100 B; los reales pesan 10–14 KB. El repo no versiona el contenido que realmente maneja el producto (solo existe el respaldo de `deploy/backup.sh`). Cualquier cambio de bases se hace sin historial revisable ni diff.

## 3. Tokens y costo: lo que se sabe y lo que no

- Hay un estimado, no un dato: por ejecución de producción ≈ 45,7 KB de bases (2.1) + 6,1–6,7 KB de skills precargadas (2.2) + 1,0 KB de aprendizajes (incluido) + prompt (≈ 1,5–3 KB) + schema (0,2–0,4 k tokens, 2.5) ⇒ del orden de **15–18 k tokens de entrada por intento antes de pensar**, ×2 si hay reintento (2.6).
- El repo **no registra costo ni uso**: `claude.ts` solo conserva `structured_output`, `result` e `is_error` de la línea `result` (`repo:claude.ts:21-27,77-93`). El JSON del CLI incluye `total_cost_usd` y desglose por modelo ([S3]) y Claude Code reporta el porcentaje servido desde el caché ([S11]). Sin esos números cualquier optimización es a ciegas: es la primera propuesta (P1) y alimenta los logs estructurados ya decididos.
- Caché de prompt: el API reutiliza el prefijo exacto de la petición mientras no venza el TTL (5 min o 1 h) y cualquier cambio en el prefijo (sistema, herramientas) lo invalida ([S8]). En una cola que ejecuta de a una por vez, producir 3 piezas seguidas comparte prefijo (sistema + agente + skills precargadas); el planner semanal casi nunca. Por eso conviene que **lo estable vaya primero y lo variable al final** del prompt. No pude verificar cómo entra `--json-schema` al prefijo; medir con el dato de caché de P1.

## 4. Propuestas priorizadas

Impacto: A alto, M medio, B bajo. Esfuerzo: S (≤ 1 día), M (2–4 días), L (> 1 semana).

| # | Propuesta | Impacto | Esfuerzo | Razón (una línea) | Área / archivo |
| --- | --- | --- | --- | --- | --- |
| P1 | Guardar por ejecución `total_cost_usd`, `usage` (incl. caché), `num_turns` y `session_id` de la línea `result` | A | S | Sin medición no se puede decidir nada sobre modelo, bases o skills; alimenta los logs estructurados ya decididos | `src/server/claude.ts:21-27,77-93`; tabla de jobs en `db.ts` |
| P2 | Reemplazar "Lee todo `bases/`" por un manifiesto de archivos y skills por agente y formato, inyectado por el servidor | A | M | Recorta ≈ 40–65 % del contexto de entrada y evita que el productor lea el research del planner | `agents.ts:213,224,256,268,305`; `.claude/agents/*.md` (`skills:`) |
| P3 | Pasada editorial única para resolver las 12 contradicciones (2.4) y vaciar `aprendizajes.md` de lo ya promovido | A | S | La calidad de cada pieza depende de reglas que hoy se pisan; incluye corregir 5 semanas → 8 sesiones | prod `bases/`, `.claude/skills/`; luego `seed/` |
| P4 | Pipeline de aprendizajes: `scope` + aprobación humana + dedupe/tope + promoción a skill; sin hechos con cifras | A | M | Evita que una mala lectura del revisor cambie todas las piezas y mantiene `aprendizajes.md` acotado | `workspace.ts:205-209`, `agents.ts:76-81,230,524`, vista Files |
| P5 | Quitar `FORMAT_RULES` y `EDIT_RULES` del prompt; skills como única fuente | M | S | Una sola fuente de verdad (≈ 2 KB menos y sin deriva); necesita P8 como red | `agents.ts:194-201,235-246` |
| P6 | Reintento con `--resume` usando el `session_id` en vez de sesión nueva | M | M | No relee bases ni repite búsquedas; elimina el parche del research del planner | `claude.ts` (args y `answerOf`), `agents.ts:377-391,540-550` |
| P7 | Frontmatter: `maxTurns` y `effort` por agente; fijar modelo por ID (o avisar si el alias cambia); probar `effort` bajo en el revisor | M | S | Topes de costo y de deriva de voz que la documentación ofrece y hoy no se usan | `.claude/agents/*.md` (prod y seed); `claude.ts` args (`--max-budget-usd`) |
| P8 | Set de 8–10 piezas históricas como prueba de regresión de prompts (reglas en código + revisión humana rápida) | M | M | Hace seguros P2, P5 y P7; hoy cualquier cambio de prompt se prueba en producción | `tests/`, fixtures de `tests/fixtures/claude` |
| P9 | Precargar solo skills comunes; el resto por `Skill` o elegido por formato | M | S | ≈ 3,4–4,5 KB menos por ejecución no-reel | `productor.md:6`, `revisor.md:6` |
| P10 | Tratar `research-semanal.md` como no confiable: fuera del contexto del productor/revisor y señalado como tal al planner | M | S | Corta la ruta web → bases → copys (inyección persistente) | `agents.ts:305,557-563` |
| P11 | Contrato JSON solo en el executor falso; el real confía en `--json-schema` | B | S | Una fuente de verdad y menos tokens | `agents.ts:337-344`, `claude.ts:69-93` |
| P12 | `--allowedTools` por agente igual al `tools:` del frontmatter | B | S | Evita la falsa impresión de que el productor navega la web | `claude.ts:8,148-149` |
| P13 | Versionar el contenido del workspace (git local o historial en la vista Files) y refrescar `seed/` desde prod | B | M | Diff y vuelta atrás de bases/skills; un workspace nuevo nace como el real | `workspace.ts`, `seed/` |

## 5. Fuentes (todas consultadas el 2026-12-04)

| ID | Fuente | Para qué |
| --- | --- | --- |
| S1 | https://code.claude.com/docs/en/sub-agents | Frontmatter de subagentes, `skills:` precarga, límites de descripciones |
| S2 | https://code.claude.com/docs/en/sub-agents (secciones "Supported frontmatter fields", "Preload skills into subagents", "Choose a model") | Campos `model`, `effort`, `maxTurns`, `tools`, `permissionMode` |
| S3 | https://code.claude.com/docs/en/headless | `claude -p`, `--json-schema`, `--bare`, `--allowedTools`, costo en JSON, `--resume` |
| S4 | https://code.claude.com/docs/en/skills | Skills: < 500 líneas, archivos de apoyo, costo recurrente por línea |
| S5 | https://code.claude.com/docs/en/memory | CLAUDE.md: < 200 líneas, "no es configuración obligatoria", reglas vs skills |
| S6 | https://squai.io/servicios/squai-one | Fechas, 8 sesiones, cupo y cierre de inscripciones de Squai One |
| S7 | https://code.claude.com/docs/en/agent-sdk/structured-outputs | `error_max_structured_output_retries` |
| S8 | https://code.claude.com/docs/en/prompt-caching | Coincidencia de prefijo, TTL, qué invalida el caché |
| S9 | https://code.claude.com/docs/en/model-config | Alias (`opus`, `sonnet`, `haiku`) y cómo fijar un ID completo |
| S10 | https://code.claude.com/docs/en/costs | Sonnet vs Opus, razonamiento no desactivable, bajar `effort` |
| S11 | https://code.claude.com/docs/en/costs (sección "Prompt cache statistics") | Estadísticas de caché |

> Nota sobre [S1]/[S2]: son la misma página; se separan solo para indicar la sección. Los números de línea de los docs no se citan porque cambian; las secciones sí.
