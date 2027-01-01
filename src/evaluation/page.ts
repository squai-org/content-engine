// La página de la revisión. Es un solo archivo sin dependencias: la sirve `review.ts` en esta máquina y no es parte de la
// app. Todo lo que muestra de una pieza entra como texto, nunca como HTML.

const STYLE = `
:root { color-scheme: light dark; --fondo: #f4f4f5; --tarjeta: #fff; --texto: #18181b; --suave: #5e5e68; --linea: #d9d9de; --activo: #18181b; --sobre: #fff; }
@media (prefers-color-scheme: dark) { :root { --fondo: #1c1c20; --tarjeta: #26262b; --texto: #f4f4f5; --suave: #a9a9b4; --linea: #3a3a41; --activo: #f4f4f5; --sobre: #18181b; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--fondo); color: var(--texto); font: 16px/1.5 system-ui, sans-serif; }
main { max-width: 1240px; margin: 0 auto; padding: 24px 16px 64px; }
nav { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 24px; }
h1 { font-size: 22px; line-height: 1.3; margin: 0 0 4px; }
h2 { font-size: 17px; margin: 0 0 12px; }
p { margin: 0 0 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.suave { color: var(--suave); }
.lados { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 16px; margin: 20px 0; }
.tarjeta { background: var(--tarjeta); border-radius: 16px; padding: 16px; min-width: 0; }
.medios { display: flex; gap: 8px; overflow-x: auto; margin-bottom: 16px; }
.medios img, .medios video { height: 460px; max-width: 100%; border-radius: 8px; background: var(--fondo); }
.criterio { border-top: 1px solid var(--linea); padding: 16px 0; }
.botones { display: flex; gap: 8px; flex-wrap: wrap; margin: 12px 0; }
button { font: inherit; color: inherit; background: var(--tarjeta); border: 1px solid var(--linea); border-radius: 999px; padding: 10px 18px; min-height: 44px; cursor: pointer; }
button[aria-pressed="true"], button[aria-current="page"] { background: var(--activo); color: var(--sobre); border-color: var(--activo); }
button:disabled { opacity: .45; cursor: default; }
textarea { width: 100%; min-height: 72px; font: inherit; color: inherit; background: var(--tarjeta); border: 1px solid var(--linea); border-radius: 12px; padding: 10px 12px; }
label { display: block; margin-bottom: 6px; }
[role="alert"] { color: #c0262d; }
`;

const SCRIPT = `
const LABELS = { izquierda: 'Izquierda', derecha: 'Derecha', igual: 'Iguales', ninguna: 'Ninguna' };
const VERDICTS = { cumple: 'Cumple', 'no cumple': 'No cumple', 'no se puede saber': 'No se puede saber' };
const main = document.querySelector('main');
let data, view = 'pairs', at = { pairs: 0, singles: 0, pieces: 0 };

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const [key, value] of Object.entries(props)) if (key.startsWith('aria-')) node.setAttribute(key, value);
  node.append(...children.filter((child) => child !== null));
  return node;
}
const done = { pairs: (pair) => pair.choice !== null && pair.sides.every((side) => side.accepted !== null), singles: ({ piece }) => piece.accepted !== null, pieces: (piece) => piece.grades.every((grade) => grade.verdict !== null) };

async function save(path, body) {
  const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error((await response.json()).error);
}
async function attempt(work) {
  try { await work(); draw(); } catch (error) { document.querySelector('#aviso').textContent = 'No se guardó: ' + error.message; }
}
function brief({ title, message, profile, format }) {
  return el('header', {}, el('h1', { textContent: title }), el('p', { className: 'suave', textContent: profile + ' · ' + format }), message ? el('p', { textContent: message }) : null);
}
function acceptance(piece, id, side, label) {
  return el('div', { className: 'botones', role: 'group', 'aria-label': label }, ...[[true, 'Sirve'], [false, 'No sirve']].map(([accepted, text]) => el('button', {
    type: 'button', textContent: text, 'aria-pressed': String(piece.accepted === accepted),
    onclick: () => attempt(async () => { await save('/api/aceptacion', { id, side, accepted }); piece.accepted = accepted; }),
  })));
}
function card(piece, title, decide = null) {
  return el('section', { className: 'tarjeta' },
    title ? el('h2', { textContent: title }) : null,
    piece.files.length ? el('div', { className: 'medios' }, ...piece.files.map((file, index) => file.video
      ? el('video', { src: file.url, controls: true, preload: 'metadata' })
      : el('img', { src: file.url, alt: 'Lámina ' + (index + 1) }))) : null,
    ...piece.copies.flatMap((copy) => [el('h2', { textContent: 'Texto en ' + copy.channel }), el('p', { textContent: copy.copy })]), decide);
}
// Un motivo escrito después de elegir se guarda al salir del campo. No se redibuja: el botón que se está pulsando desaparecería.
function reason(entry, id, saveAgain) {
  const field = el('textarea', { id, value: entry.reason });
  field.addEventListener('input', () => { entry.reason = field.value; });
  field.addEventListener('change', () => saveAgain().catch((error) => { document.querySelector('#aviso').textContent = 'No se guardó el motivo: ' + error.message; }));
  return el('div', {}, el('label', { htmlFor: id, textContent: 'Motivo (opcional)' }), field);
}
function pairView(pair) {
  const keep = (choice) => save('/api/eleccion', { id: pair.id, choice, reason: pair.reason });
  return [brief(pair.brief),
    el('div', { className: 'lados' }, ...['Izquierda', 'Derecha'].map((label, side) => card(pair.sides[side], label, acceptance(pair.sides[side], pair.id, side, label)))),
    reason(pair, 'motivo', async () => { if (pair.choice) await keep(pair.choice); }),
    el('div', { className: 'botones' }, ...Object.keys(LABELS).map((choice) => el('button', {
      type: 'button', textContent: LABELS[choice], 'aria-pressed': String(pair.choice === choice),
      onclick: () => attempt(async () => { await keep(choice); pair.choice = choice; }),
    })))];
}
function singleView(entry) {
  return [brief(entry.brief), el('div', { className: 'lados' }, card(entry.piece, '', acceptance(entry.piece, entry.id, 0, 'Pieza')))];
}
function pieceView(entry) {
  return [brief(entry.brief), el('div', { className: 'lados' }, card(entry.piece, '')),
    ...data.criteria.map((criterion, index) => {
      const grade = entry.grades[index];
      const keep = (verdict) => save('/api/nota', { id: entry.id, criterion: criterion.name, verdict, reason: grade.reason });
      return el('section', { className: 'criterio' }, el('h2', { textContent: criterion.name }), el('p', { className: 'suave', textContent: criterion.text }),
        reason(grade, 'motivo-' + index, async () => { if (grade.verdict) await keep(grade.verdict); }),
        el('div', { className: 'botones' }, ...Object.keys(VERDICTS).map((verdict) => el('button', {
          type: 'button', textContent: VERDICTS[verdict], 'aria-pressed': String(grade.verdict === verdict),
          onclick: () => attempt(async () => { await keep(verdict); grade.verdict = verdict; }),
        }))));
    })];
}
const tabs = () => [['pairs', 'Comparar'], ['singles', 'Sin pareja'], ['pieces', 'Calificar']].filter(([name]) => data[name].length);
function draw() {
  const list = data[view], index = at[view];
  const tab = (name, label) => el('button', { type: 'button', textContent: label + ' ' + data[name].filter(done[name]).length + ' de ' + data[name].length, ...(view === name ? { 'aria-current': 'page' } : {}), onclick: () => { view = name; draw(); scrollTo(0, 0); } });
  const move = (label, step) => el('button', { type: 'button', textContent: label, disabled: !list[index + step], onclick: () => { at[view] += step; draw(); scrollTo(0, 0); } });
  main.replaceChildren(el('nav', { 'aria-label': 'Revisión' }, ...tabs().map(([name, label]) => tab(name, label))),
    ...({ pairs: pairView, singles: singleView, pieces: pieceView })[view](list[index]),
    el('p', { id: 'aviso', role: 'alert' }),
    el('div', { className: 'botones' }, move('Anterior', -1), move('Siguiente', 1), el('span', { className: 'suave', textContent: (index + 1) + ' de ' + list.length })));
}
fetch('/api/revision').then((response) => response.json()).then((value) => {
  data = value;
  view = tabs()[0][0];
  for (const [name] of tabs()) at[name] = Math.max(0, data[name].findIndex((entry) => !done[name](entry)));
  draw();
}).catch((error) => { main.textContent = 'No se pudo abrir la revisión: ' + error.message; });
`;

export function reviewPage(): string {
  return `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Revisión a ciegas</title><style>${STYLE}</style></head>
<body><main></main><script>${SCRIPT}</script></body>
</html>`;
}
