import { api, inProfile, SCAN_STYLES, type ScanElement, type TemplatePreview, type TemplateScan } from './api.ts';

/**
 * La lectura de una plantilla HTML que necesita la importación (ADR 0003): el navegador la pinta como la vista
 * previa, con contenido de muestra y sin scripts, y anota de cada elemento su caja, sus estilos calculados y,
 * del archivo, sus atributos y el campo que muestra. Decidir qué pasa a capa nativa lo hace el servidor.
 */

const MARK = 'data-importar';
const FIELD = /^\s*\{\{(\w+)\}\}\s*$/;

/** Cuánto espera a que carguen las fuentes de la página antes de medir. */
const FONTS_MS = 3000;

function load(frame: HTMLIFrameElement): Promise<Document> {
  return new Promise((resolve, reject) => {
    frame.addEventListener('load', () => (frame.contentDocument ? resolve(frame.contentDocument) : reject(new Error('No se pudo leer el original.'))), { once: true });
  });
}

/** El valor calculado de cada variable de la marca, como color o como familia, para reconocerlas en el original. */
function brandTokens(page: Document, names: string[]): TemplateScan['tokens'] {
  const probe = page.createElement('span');
  page.body.append(probe);
  const view = page.defaultView as Window;
  const tokens = names.map((name) => {
    const value = view.getComputedStyle(page.documentElement).getPropertyValue(`--${name}`).trim();
    probe.style.color = '';
    probe.style.color = value;
    if (value && probe.style.color) return { name, color: view.getComputedStyle(probe).color };
    probe.style.fontFamily = '';
    probe.style.fontFamily = value;
    return value && probe.style.fontFamily ? { name, font: view.getComputedStyle(probe).fontFamily } : { name };
  });
  probe.remove();
  return tokens;
}

export async function scanTemplate(raw: string, service: string, profile?: string): Promise<TemplateScan> {
  const source = new DOMParser().parseFromString(raw, 'text/html');
  const attributes: Record<string, string>[] = [];
  const fields: (string | undefined)[] = [];
  for (const element of [source.body, ...source.body.querySelectorAll('*')]) {
    const index = attributes.length;
    attributes.push(Object.fromEntries([...element.attributes].map((attribute) => [attribute.name, attribute.value])));
    const only = element.children.length === 0 ? FIELD.exec(element.textContent ?? '') : null;
    fields.push(only && only[1] !== 'tokens' ? only[1] : undefined);
    element.setAttribute(MARK, String(index));
  }
  const marked = `<!doctype html>\n${source.documentElement.outerHTML}`;
  const preview = await api<TemplatePreview>('/templates/preview', 'POST', { content: marked, service, profile });
  const tokens = await api<{ content: string }>(inProfile('/files/templates/tokens.css', profile))
    .then((file) => [...file.content.matchAll(/--([a-z0-9-]+)\s*:/g)].map((match) => match[1]))
    .catch(() => []);

  // Sin `allow-scripts`: el original se mide como lo verá la copia, sin lo que dibujan sus scripts.
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', left: '-20000px', top: '0', width: `${preview.width}px`, height: `${preview.height}px`, border: '0' });
  frame.srcdoc = preview.slides[0];
  document.body.append(frame);
  try {
    const page = await load(frame);
    await Promise.race([page.fonts.ready, new Promise((resolve) => setTimeout(resolve, FONTS_MS))]);
    const view = page.defaultView as Window;
    const walk = (element: Element): ScanElement => {
      const index = element.getAttribute(MARK);
      const style = view.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const field = index === null ? undefined : fields[Number(index)];
      const painted = style.display !== 'none' && (rect.width > 0 || rect.height > 0);
      return {
        tag: element.localName,
        attributes: index === null ? Object.fromEntries([...element.attributes].map((attribute) => [attribute.name, attribute.value])) : attributes[Number(index)],
        box: painted ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
        style: Object.fromEntries(SCAN_STYLES.map((key) => [key, style.getPropertyValue(key)])),
        ...(field && { field }),
        children: field
          ? []
          : [...element.childNodes].flatMap((node): ScanElement['children'] => {
              if (node.nodeType === Node.TEXT_NODE) return [node.textContent ?? ''];
              return node.nodeType === Node.ELEMENT_NODE ? [walk(node as Element)] : [];
            }),
      };
    };
    return { body: walk(page.body), tokens: brandTokens(page, tokens) };
  } finally {
    frame.remove();
  }
}
