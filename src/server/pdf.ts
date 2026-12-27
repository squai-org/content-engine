/** Las marcas SOF de un jpg (baseline, progresivo y demás): traen el alto, el ancho y los canales. */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const COLOR_SPACE: Record<number, string> = { 1: '/DeviceGray', 3: '/DeviceRGB', 4: '/DeviceCMYK' };

type Jpeg = { bytes: Buffer; width: number; height: number; colorSpace: string };

/** Lee el tamaño y los canales de un jpg recorriendo sus segmentos hasta el SOF. */
function jpeg(bytes: Buffer, name: string): Jpeg {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error(`${name} no es una imagen jpg.`);
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) break;
    const marker = bytes[at + 1];
    const length = bytes.readUInt16BE(at + 2);
    if (SOF.has(marker) && at + 10 <= bytes.length) {
      const colorSpace = COLOR_SPACE[bytes[at + 9]];
      if (!colorSpace) break;
      return { bytes, height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7), colorSpace };
    }
    at += 2 + length;
  }
  throw new Error(`${name} es un jpg sin tamaño legible.`);
}

/** Lo que mide un jpg; null si no se puede leer. */
export function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  try {
    const { width, height } = jpeg(bytes, 'La imagen');
    return { width, height };
  } catch {
    return null;
  }
}

/**
 * Un PDF con una página por imagen jpg, en el mismo orden y del mismo tamaño (un punto por píxel), con cada
 * jpg incrustado tal cual. Sin fechas ni identificadores: las mismas imágenes dan siempre los mismos bytes.
 */
export function imagesPdf(images: { name: string; bytes: Buffer }[]): Buffer {
  const pages = images.map((image) => jpeg(image.bytes, image.name));
  // 1 catálogo, 2 árbol de páginas y, por página, su objeto, su contenido y su imagen.
  const pageId = (index: number) => 3 + index * 3;
  const objects: Buffer[] = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from(`<< /Type /Pages /Kids [${pages.map((_, index) => `${pageId(index)} 0 R`).join(' ')}] /Count ${pages.length} >>`),
  ];
  pages.forEach((page, index) => {
    const id = pageId(index);
    const draw = Buffer.from(`q ${page.width} 0 0 ${page.height} 0 0 cm /Im0 Do Q`);
    objects.push(
      Buffer.from(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] ` +
          `/Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`,
      ),
      stream('', draw),
      stream(
        `/Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
          `/ColorSpace ${page.colorSpace} /BitsPerComponent 8 /Filter /DCTDecode `,
        page.bytes,
      ),
    );
  });

  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let size = parts[0].length;
  const offsets = objects.map((body, index) => {
    const offset = size;
    const object = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
    parts.push(object);
    size += object.length;
    return offset;
  });
  const entries = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  parts.push(
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}` +
        `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${size}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(parts);
}

function stream(dictionary: string, data: Buffer): Buffer {
  return Buffer.concat([Buffer.from(`<< ${dictionary}/Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream')]);
}
