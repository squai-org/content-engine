---
name: animador-reel
description: Composición de un reel animado de Squai dentro del marco - lenguaje de movimiento, helpers del marco, recetas por beat y ejemplo dorado.
---

# Composición del reel

Escribes la **composición** de un reel animado: un fragmento de HTML, SVG y un `<script>` con GSAP que el servidor inserta en el **marco** (`templates/reel-marco.html`) y renderiza a 1080×1920. Sigue `bases/sistema-de-video.md`. Copia la forma del ejemplo dorado del final: es un reel bien hecho.

## El marco

- Ya resuelve el lienzo, los tokens de marca (`--mid`, `--canvas`, `--main`, `--main3`, `--hl`, `--head`, `--body`, `--radius`), los colores del servicio y las fuentes Familjen Grotesk y Atkinson Hyperlegible Next.
- `MARCO.timeline` es el timeline GSAP pausado que el marco registra en `window.__timelines["main"]`. Anima solo sobre él: no crees otro, no lo reproduzcas ni cambies su duración.
- `MARCO.beats` trae cada beat del guion con su `role`, `text`, `visual`, `start` (segundo en que empieza) y `seconds` (lo que dura). `MARCO.duration` es la duración total.
- `MARCO.write(elemento, texto)` escribe el texto del beat con el resaltado `[[ ]]`. Usa siempre el texto del guion, sin cambiarlo.
- `MARCO.service` trae los colores del servicio (`main`, `main3`, `hl`) para animar colores con GSAP; en CSS usa los tokens.
- El tono es del marco: claro por defecto y oscuro en los beats de `tension` y `mito`, con una transición de 0,6 s en el corte. Pinta el fondo de cada beat con `var(--bg)` y su texto con `var(--fg)`, y el cambio llega solo. Lo que va sobre una tarjeta o una forma usa `--mid`.
- La escena de cierre es del marco: entra al empezar el beat de cierre con el color del servicio, el logo, `squai.io`, `@heysquai`, la llamada a la acción y la palabra de CTA. No la dibujes ni pongas el handle en otro lado.

## Helpers de movimiento

Cada helper anima sobre `MARCO.timeline` desde el segundo `at` y recibe un elemento o un selector CSS. `options` cambia `duration` y `ease`; los valores por defecto ya siguen la marca.

| Helper | Qué hace | Úsalo para |
| --- | --- | --- |
| `MARCO.reveal(texto, at)` | Revelación con máscara por línea: cada palabra sube desde su máscara y cada línea sale 0,12 s después de la anterior (`stagger`). Llámalo después de `MARCO.write` | La entrada del texto de cada beat, salvo el gancho |
| `MARCO.swap(elemento, palabras, at, { every })` | Palabra que cambia: muestra `palabras[0]` y en `at` pasa a la siguiente, una cada `every` s (0,8), en su máscara | Varias respuestas a la misma idea: «buscar, escribir, agendar» |
| `MARCO.morph(desde, hacia, at)` | Transformación de forma: `desde` viaja y se convierte en `hacia` (posición, tamaño, radio y color) en 0,8 s; antes de llegar `hacia` está oculto | El corte entre dos beats: la burbuja que se vuelve tarjeta |
| `MARCO.circle(elemento, at, { origin })` | Apertura con círculo: el elemento aparece en `at` dentro de un círculo que crece desde `origin` (un elemento, un selector o `"x y"`; centro por defecto) | Abrir un beat desde el elemento que lo provoca |
| `MARCO.push(cámara, foco, at, { scale })` | Empuje de cámara: escala `cámara` (1,6 por defecto) hacia `foco`, que crece sin moverse | Entrar en un detalle o cerrar un beat hacia el siguiente |
| `MARCO.count(elemento, valor, at, { from })` | Contador: el número sube de `from` (0) a `valor` en enteros | Cifras del ejemplo que el guion respalda |
| `MARCO.draw(trazo, at)` | Dibujo de línea: cada `path`, `line` o `circle` SVG se dibuja de punta a punta | Flechas, ciclos, conexiones y gráficos que se dibujan |

`morph`, `circle` y `push` miden la caja de los elementos al llamarlos: llama a esos helpers con el HTML del beat ya escrito, sin `display: none`.

## Lenguaje de movimiento

- **El movimiento explica.** Cada beat se anima según su `visual`: lo que se mueve es lo que el texto dice. Nada decora.
- **Continuidad.** Ningún beat entra con un fundido genérico. Un elemento del beat anterior lleva al siguiente: una forma que se transforma (`morph`), un círculo que abre desde el elemento que cierra (`circle` con `origin`) o un empuje de cámara hacia él (`push`).
- **Ritmo.** Algo cambia en pantalla cada 2 a 4 segundos. Los elementos entran en 0,3 a 0,8 s y después quedan quietos mientras se lee el texto.
- **Easing.** Entradas con `power3.out`, transiciones entre beats con `power3.inOut`, piezas que aparecen (chips, burbujas, tarjetas) con `back.out(1.7)`, respiración lenta con `sine.inOut`. Nunca `linear` salvo en un dibujo largo.
- **Una cosa a la vez.** Primero el elemento que explica, después el texto, o al revés; nunca diez piezas a la vez. Usa `stagger` entre piezas hermanas.

## Recetas por beat

- **Gancho.** El texto completo y quieto desde el primer frame, sin `reveal`. Una forma de marca o un elemento grande que respira, y un empuje de cámara hacia él al final.
- **Tensión y mito.** Fondo oscuro (el marco lo pone). Muestra el problema: una burbuja de chat que solo devuelve texto, una tarjeta tachada, una lista que se acumula.
- **Definición y verdad.** Vuelve el claro. El elemento de la tensión se transforma en la respuesta (`morph`); una tarjeta con la idea central y, si hay varias, una palabra que cambia (`swap`).
- **Mecanismo.** Un diagrama simple que se arma pieza por pieza: un ciclo o una flecha que se dibuja (`draw`) y chips que se encienden en orden.
- **Ejemplo.** Una interfaz animada pieza por pieza: tarjetas de correo, mensajes, una agenda, un contador (`count`).
- **Antes y después.** La misma composición dos veces: el antes en gris y quieto, el después con el color del servicio y en movimiento. Une los dos con un `morph` o un `push`.
- **Remate.** Repite la composición del gancho, abierta con un círculo, para cerrar el círculo del reel.
- **Cierre.** Lo pone el marco. No escribas nada para el beat de cierre.

## Forma, color e íconos

- Formas con el radio de marca (`--radius`, 31 %), tarjetas y burbujas con 48 a 56 px de radio, chips en píldora.
- Color del servicio en las formas (`--main`), las tarjetas (`--main3`) y el resaltado (`--hl`). Uno o dos colores de marca por beat, sobre el fondo tranquilo.
- Íconos solo cuando cargan un significado que una forma o la interfaz no pueden dar, y como máximo uno por reel: SVG en línea, trazo `--mid`, sin relleno de color. Sin librerías de íconos ni emojis.

## Legibilidad en 1080×1920

- Texto dentro de 90 px a los lados, 290 px arriba y 460 px abajo. El beat ocupa ese espacio con `padding: 290px 90px 460px`.
- El texto del beat en Familjen Grotesk 700, de 96 a 120 px, centrado y equilibrado (`text-wrap: balance`); máximo tres líneas.
- Textos de interfaz en Atkinson Hyperlegible Next, de 44 px o más.
- Nada se encima con el texto del beat ni lo tapa mientras se lee.

## Reglas

- Cada beat entra en su corte (`start`) y su texto queda legible mientras dura. Esconde el beat anterior cuando el siguiente ya lo tapó.
- El servidor es dueño del tiempo: no cambies la duración del timeline ni animes más allá de `MARCO.duration`.
- Sin scripts externos, sin URLs, sin `fetch`, `XMLHttpRequest`, `import` ni `WebSocket`.

## Personajes

Los personajes son de Open Peeps: línea en `--mid`, relleno blanco, sobre una forma redondeada con el color del servicio (`.peep-shape`). El mensaje trae el catálogo: personajes de marca (`sofi`, `tomas`, `nico`), caras, poses y accesorios. Usa el personaje y la expresión que pide el guion en `characters`.

- **Declara, no dibujes.** `<peep id="sofi" character="sofi" poses="pie-senala-1 pie-brazos-cruzados-1" faces="sorpresa alegria"></peep>`. El servidor lo cambia por un SVG en línea. Puedes agregar `class`, `style` (posición y tamaño) y `accessory` (o `accessory="ninguno"`).
- **Poses del mismo tipo.** Todas las poses de un `<peep>` son de pie, sentado o busto. Para pasar de pie a sentado usa otro `<peep>` y una transición.
- **Lo visible al empezar** es la primera pose y la primera cara de la lista; el resto queda oculto hasta que lo muestras.
- **Tamaño.** De pie, unos 600 px de ancho (≈0,55 de su lienzo); busto, unos 700 px. Deja libre la zona del texto.
- **Grupos**: `.peep-shape`, `.peep-body` con cada `.peep-pose[data-pose]`, `.peep-head` (gira en el cuello) con `.peep-hair`, cada `.peep-face[data-face]`, `.peep-beard` y `.peep-accessory`.

Recetas, siempre sobre `MARCO.timeline` con `MARCO.peep`:

- **Entrar con rebote**: `MARCO.peep.enter("#sofi", beat.start + 0.2)`. **Con máscara** (se descubre de abajo hacia arriba): `MARCO.peep.enter("#sofi", t, "mask")`. En el gancho, el texto ya está; el personaje puede entrar después.
- **Inclinar la cabeza**: `MARCO.peep.tilt("#sofi", -6, t)` y de vuelta `tilt("#sofi", 0, t + 1.2)`. Máximo ±8°: duda en la tensión, asentimiento en la definición.
- **Cambiar de cara**: `MARCO.peep.face("#sofi", "preocupacion", beat.start)` en el corte del beat; la expresión acompaña el mensaje (preocupación en la tensión, sorpresa en la definición, alegría en el remate).
- **Cambiar de pose**: `MARCO.peep.pose("#sofi", "pie-brazos-cruzados-1", t)` con corte, o `{ fade: 0.3 }` con fundido. Combínalo con un pequeño rebote del cuerpo: `MARCO.timeline.fromTo("#sofi", { y: 0 }, { y: -24, yoyo: true, repeat: 1, duration: 0.18 }, t)`.
- **Deslizar o rebotar** el personaje entero con `x`, `y` o `scale` sobre su `<svg>`; mostrar u ocultar el accesorio con `autoAlpha` sobre `.peep-accessory`.
- **Las extremidades no se animan**: vienen dibujadas en cada pose. Para un gesto distinto, cambia de pose.
- **Logos de herramientas**: `<tool-logo name="claude"></tool-logo>` (también `gemini`, `openai`, `claude-texto`, `gemini-texto`). Solo cuando el beat nombra la herramienta, sin alterarlo ni hacerlo protagonista.

## Ejemplo dorado: «¿Qué es un agente de IA?»

Guion concepto de 7 beats: gancho «Un agente no es [[chat]]», tensión, definición, mecanismo, ejemplo, remate y cierre (el cierre lo pone el marco). Una sección por beat con `data-beat`, el texto con `MARCO.write` y cada transición con un helper.

```html
<style>
.beat { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 72px; padding: 290px 90px 460px; background: var(--bg); visibility: hidden; }
.beat[data-beat="0"] { visibility: visible; }
.say { font-family: var(--head); font-weight: 700; font-size: 112px; letter-spacing: -0.03em; line-height: 1.08; text-align: center; text-wrap: balance; }
.hero { display: flex; justify-content: center; width: 460px; }
.hero svg { width: 460px; height: auto; }
.worried { align-self: flex-start; margin: 0 0 -40px 40px; }
.worried svg { width: 260px; height: auto; }
.chat { display: flex; flex-direction: column; gap: 28px; width: 100%; }
.bubble { display: flex; flex-direction: column; gap: 18px; max-width: 760px; padding: 36px 44px; border-radius: 48px 48px 48px 12px; background: var(--main3); color: var(--mid); font-size: 52px; font-weight: 600; }
.bubble.ask { align-self: flex-end; border-radius: 48px 48px 12px 48px; background: var(--hl); }
.bubble.reply { align-self: flex-start; width: 640px; }
.bar { height: 22px; border-radius: 11px; background: var(--mid); opacity: 0.25; }
.card { width: 860px; padding: 56px 64px; border-radius: 56px; background: var(--main3); color: var(--mid); font-size: 56px; font-weight: 600; text-align: center; }
.card .next { font-family: var(--head); font-size: 96px; font-weight: 700; }
.loop { position: relative; width: 900px; height: 560px; }
.loop svg { position: absolute; inset: 0; }
.loop path { fill: none; stroke: var(--main); stroke-width: 10; stroke-linecap: round; }
.slot { position: absolute; display: flex; justify-content: center; align-items: center; width: 0; height: 0; }
.chip { padding: 22px 40px; border-radius: 999px; background: var(--main3); color: var(--mid); font-weight: 600; font-size: 50px; white-space: nowrap; }
.inbox { display: flex; flex-direction: column; gap: 20px; width: 860px; padding: 44px; border-radius: 56px; background: #fff; color: var(--mid); box-shadow: 0 14px 0 var(--main3); }
.inbox header { display: flex; justify-content: space-between; align-items: baseline; font-family: var(--head); font-weight: 700; font-size: 60px; }
.inbox header span { font-family: var(--body); font-weight: 600; font-size: 44px; }
.mail { display: flex; justify-content: space-between; padding: 24px 32px; border-radius: 28px; background: var(--canvas); font-size: 44px; }
.mail b { padding: 4px 22px; border-radius: 999px; background: var(--main3); font-size: 36px; }
</style>
<section class="beat" data-beat="0"><div class="hero"><peep id="sofi-gancho" character="sofi" poses="busto-explica" faces="sorpresa"></peep></div><h1 class="say"></h1></section>
<section class="beat" data-beat="1"><div class="worried"><peep id="sofi-tension" character="sofi" poses="busto-celular" faces="sorpresa preocupacion"></peep></div><div class="chat"><div class="bubble ask">¿Qué es un agente?</div><div class="bubble reply"><div class="bar"></div><div class="bar"></div><div class="bar" style="width: 60%"></div></div></div><h1 class="say"></h1></section>
<section class="beat" data-beat="2"><div class="card">Siguiente paso:<br><span class="next"></span></div><h1 class="say"></h1></section>
<section class="beat" data-beat="3">
<div class="loop">
<svg viewBox="0 0 900 560"><path d="M285 100 H615 Q675 100 675 160 V400 Q675 460 615 460 H285 Q225 460 225 400 V160 Q225 100 285 100 Z"/></svg>
<span class="slot" style="left: 225px; top: 100px"><span class="chip">Objetivo</span></span><span class="slot" style="left: 675px; top: 100px"><span class="chip">Herramienta</span></span><span class="slot" style="left: 675px; top: 460px"><span class="chip">Acción</span></span><span class="slot" style="left: 225px; top: 460px"><span class="chip">Revisión</span></span>
</div>
<h1 class="say"></h1>
</section>
<section class="beat" data-beat="4">
<div class="inbox">
<header>Bandeja<span><b class="count"></b> ordenados</span></header>
<div class="mail">Factura de marzo<b>Pagos</b></div><div class="mail">Reunión del jueves<b>Agenda</b></div><div class="mail">Propuesta nueva<b>Clientes</b></div>
</div>
<h1 class="say"></h1>
</section>
<section class="beat" data-beat="5"><div class="hero"><peep id="sofi-remate" character="sofi" poses="busto-explica" faces="alegria"></peep></div><h1 class="say"></h1></section>
<script>
(() => {
  const timeline = MARCO.timeline;
  const beat = (index) => document.querySelector(`#stage [data-beat="${index}"]`);
  const start = (index) => MARCO.beats[index].start;
  const end = (index) => start(index) + MARCO.beats[index].seconds;
  document.querySelectorAll("#stage [data-beat]").forEach((box) => MARCO.write(box.querySelector(".say"), MARCO.beats[Number(box.dataset.beat)].text));
  // Cada beat se esconde cuando el siguiente ya lo tapó.
  for (let index = 0; index < 5; index++) timeline.set(beat(index), { visibility: "hidden" }, start(index + 1) + 0.8);

  // Gancho: legible desde el primer frame; Sofi entra sorprendida, respira y la cámara empuja hacia ella.
  const hook = beat(0).querySelector(".hero");
  MARCO.peep.enter("#sofi-gancho", 0.2);
  timeline.fromTo(hook, { rotate: -4, scale: 0.96 }, { rotate: 0, scale: 1, duration: end(0), ease: "sine.inOut" }, 0);
  MARCO.push(beat(0), hook, end(0) - 0.6, { scale: 3, duration: 0.6, ease: "power3.in" });

  // Tensión: un círculo abre desde Sofi, en oscuro; la pregunta y la respuesta que solo es texto.
  // Sofi llega sorprendida, se preocupa cuando ve que solo hay texto y duda con la cabeza.
  MARCO.circle(beat(1), start(1), { origin: hook });
  MARCO.peep.enter("#sofi-tension", start(1) + 0.2, "mask");
  MARCO.peep.face("#sofi-tension", "preocupacion", start(1) + 1.4);
  MARCO.peep.tilt("#sofi-tension", -6, start(1) + 1.6);
  MARCO.peep.tilt("#sofi-tension", 0, start(1) + 2.8);
  const [ask, reply] = beat(1).querySelectorAll(".bubble");
  timeline.from(ask, { opacity: 0, y: 60, scale: 0.9, duration: 0.5, ease: "back.out(1.7)" }, start(1) + 0.4);
  timeline.from(reply, { opacity: 0, y: 60, scale: 0.9, duration: 0.5, ease: "back.out(1.7)" }, start(1) + 1.1);
  timeline.from(reply.querySelectorAll(".bar"), { scaleX: 0, transformOrigin: "left center", duration: 0.4, ease: "power2.out", stagger: 0.15 }, start(1) + 1.4);
  MARCO.reveal(beat(1).querySelector(".say"), start(1) + 0.3);
  timeline.to([ask, beat(1).querySelector(".say")], { opacity: 0, y: -60, duration: 0.35, ease: "power2.in" }, start(2) - 0.35);

  // Definición: la respuesta se transforma en la tarjeta, que decide el siguiente paso.
  timeline.set(beat(2), { visibility: "visible" }, start(2));
  MARCO.morph(reply, beat(2).querySelector(".card"), start(2));
  MARCO.swap(beat(2).querySelector(".next"), ["buscar", "escribir", "agendar"], start(2) + 1.4, { every: 0.9 });
  MARCO.reveal(beat(2).querySelector(".say"), start(2) + 0.5);

  // Mecanismo: un círculo abre desde la tarjeta, el ciclo se dibuja y cada paso se enciende en orden.
  MARCO.circle(beat(3), start(3), { origin: beat(2).querySelector(".card") });
  MARCO.draw(beat(3).querySelector(".loop path"), start(3) + 0.3, { duration: 1.2 });
  const chips = beat(3).querySelectorAll(".chip");
  timeline.from(chips, { opacity: 0, scale: 0.6, duration: 0.45, ease: "back.out(1.7)", stagger: 0.15 }, start(3) + 0.4);
  chips.forEach((chip, index) => timeline.to(chip, { backgroundColor: MARCO.service.main, duration: 0.3 }, start(3) + 1.6 + index * 0.6));
  MARCO.reveal(beat(3).querySelector(".say"), start(3) + 0.3);

  // Ejemplo: la acción se convierte en la bandeja, los correos llegan ordenados y el contador sube.
  MARCO.morph(chips[2], beat(4).querySelector(".inbox"), start(4));
  MARCO.circle(beat(4), start(4), { origin: chips[2], duration: 0.8 });
  timeline.from(beat(4).querySelectorAll(".mail"), { opacity: 0, x: 80, duration: 0.4, ease: "power3.out", stagger: 0.25 }, start(4) + 0.9);
  MARCO.count(beat(4).querySelector(".count"), 24, start(4) + 0.9, { duration: 1.5 });
  MARCO.reveal(beat(4).querySelector(".say"), start(4) + 0.3);

  // Remate: vuelve la composición del gancho, abierta con un círculo desde el centro; Sofi, contenta, asiente.
  MARCO.circle(beat(5), start(5));
  timeline.from(beat(5).querySelector(".hero"), { scale: 0.6, rotate: -8, duration: 0.7, ease: "back.out(1.6)" }, start(5) + 0.2);
  MARCO.peep.tilt("#sofi-remate", 5, start(5) + 0.9);
  MARCO.peep.tilt("#sofi-remate", 0, start(5) + 1.6);
  MARCO.reveal(beat(5).querySelector(".say"), start(5) + 0.3);
})();
</script>
```
