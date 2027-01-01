// Corre dentro de Safari: abre cada pantalla, la desplaza y la deja quieta, y avisa al servidor cada fase.
(() => {
  const params = new URLSearchParams(location.search);
  const key = 'diag-variante';
  if (params.has('variante')) sessionStorage.setItem(key, params.get('variante'));
  const variant = sessionStorage.getItem(key);
  const CSS = {
    base: '',
    'sin-vidrio': '*, *::backdrop { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }',
    'sin-mascara': '* { mask-image: none !important; -webkit-mask-image: none !important; }',
    'fondo-liso': '.sq-fondo { display: none !important; }',
    'fondo-grande': '.sq-fondo { width: 100% !important; height: 100% !important; transform: none !important; } .sq-fondo > i { filter: blur(120px) !important; }',
    'sin-nada': '.sq-fondo { display: none !important; } *, *::backdrop { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; mask-image: none !important; -webkit-mask-image: none !important; }',
  };
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  const tell = (body) => fetch('/diag', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ variant, ...body }) }).then((r) => r.json()).catch(() => ({}));
  const until = async (test, limit = 6000) => { const end = performance.now() + limit; while (!test() && performance.now() < end) await frame(); return test(); };
  const seen = (selector) => [...document.querySelectorAll(selector)].find((node) => node.checkVisibility?.() ?? node.offsetParent);
  const stats = (gaps) => { const s = [...gaps].sort((a, b) => a - b); return { n: s.length, med: Math.round(s[s.length >> 1]), p95: Math.round(s[Math.floor(s.length * 0.95)]), max: Math.round(s.at(-1)), lentos: s.filter((g) => g > 25).length }; };
  async function frames(ms, each = () => {}) { const gaps = []; let prev = await frame(); const end = prev + ms; while (prev < end) { each(); const now = await frame(); gaps.push(now - prev); prev = now; } return stats(gaps); }
  async function open(name, press, ready) {
    await tell({ name: `abrir ${name}`, phase: 'ini' });
    const t0 = performance.now(); press();
    const ok = await until(ready);
    const dom = performance.now() - t0; await frame(); await frame(); const shown = performance.now() - t0;
    const after = await frames(500);
    await tell({ name: `abrir ${name}`, phase: 'fin', ok: !!ok, dom: Math.round(dom), visto: Math.round(shown), ...after });
  }
  async function scroll(name, pick) {
    const nodes = [...document.querySelectorAll('main *, .sq-panel *, dialog[open] *')].filter((n) => n.scrollHeight > n.clientHeight + 60 && /auto|scroll/.test(getComputedStyle(n).overflowY) && n.checkVisibility());
    const node = pick ? document.querySelector(pick) : nodes.sort((a, b) => b.clientHeight - a.clientHeight)[0];
    if (!node) return tell({ name: `desplazar ${name}`, phase: 'nada' });
    let way = node.scrollTop > 0 ? -1 : 1;
    await tell({ name: `desplazar ${name}`, phase: 'ini', alto: node.scrollHeight, clase: node.className });
    const out = await frames(2000, () => { const before = node.scrollTop; node.scrollTop += way * 14; if (node.scrollTop === before) way = -way; });
    await tell({ name: `desplazar ${name}`, phase: 'fin', ...out });
  }
  async function rest(name) { await wait(300); await tell({ name: `quieta ${name}`, phase: 'ini' }); await wait(3000); await tell({ name: `quieta ${name}`, phase: 'fin' }); }
  const tab = (n) => () => document.querySelectorAll('.sq-pestana')[n].click();
  const clicks = (selector) => () => seen(selector).click();

  const start = async () => {
    if (!variant) return;
    if (!params.has('vista')) {
      await fetch('/api/logout', { method: 'POST' });
      if (!params.has('fuera')) { location.replace(`/?fuera=1&variante=${variant}`); return; }
      const visto = await until(() => seen('.login input'), 15000); await frame(); await frame();
      await tell({ name: 'entrada a la vista', phase: 'info', hallada: !!visto, ms: Math.round(performance.now()), html: document.body.innerText.slice(0, 80) });
      await wait(1500);
      await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'clave' }) });
      location.replace(`/?vista=principal&perfil=squai&variante=${variant}`);
      return;
    }
    const style = document.createElement('style'); style.textContent = CSS[variant]; document.head.append(style);
    await until(() => seen('.sq-chat-caja'), 15000); await frame(); await frame();
    await tell({ name: 'app a la vista', phase: 'info', ms: Math.round(performance.now()) });
    await wait(1500);
    const info = { ua: navigator.userAgent, ancho: innerWidth, alto: innerHeight, dpr: devicePixelRatio, fondo: getComputedStyle(document.body).backgroundColor };
    await tell({ name: 'inicio', phase: 'info', ...info });
    try {
      await rest('Estudio'); await scroll('Estudio', '.sq-chat-hilo');
      await open('Producción', tab(1), () => seen('.sq-panel .sq-fila')); await rest('Producción'); await scroll('Producción');
      await open('trabajo del productor', clicks('.sq-fila-con-trabajo .sq-ver-mas'), () => seen('.sq-panel button[aria-label="Volver"]')); await scroll('trabajo del productor');
      await open('volver a Producción', clicks('.sq-panel button[aria-label="Volver"]'), () => seen('.sq-panel .sq-fila'));
      await open('pieza', clicks('.sq-panel .sq-fila'), () => seen('dialog.sq-central')); await scroll('pieza');
      await open('cerrar pieza', clicks('button[aria-label="Cerrar la pieza"]'), () => !seen('dialog.sq-central'));
      await open('Calendario', tab(2), () => seen('.sq-dia')); await scroll('Calendario');
      await open('Biblioteca', tab(3), () => seen('.sq-biblioteca')); await scroll('Biblioteca');
      await open('Estudio', tab(0), () => seen('.sq-chat-hilo'));
      await open('menú lateral', clicks('button[aria-label="Mostrar el menú"]'), () => seen('dialog.sq-cajon')); await rest('menú lateral');
      await open('Ajustes', clicks('dialog.sq-cajon button[aria-label="Ajustes"]'), () => document.querySelectorAll('dialog[open]:not(.sq-cajon)').length); await scroll('Ajustes');
    } catch (error) { await tell({ name: 'error', phase: 'info', error: String(error) }); }
    sessionStorage.removeItem(key);
    await tell({ name: 'final', phase: 'final' });
  };
  addEventListener('DOMContentLoaded', start);
})();
