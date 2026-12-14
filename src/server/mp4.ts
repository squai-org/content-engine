import { open } from 'node:fs/promises';

/** Tamaño de 32 bits, 1 seguido de 64 bits o 0 hasta el final del contenedor. */
function header(bytes: Buffer, offset: number, remaining: number) {
  if (remaining < 8) return;
  let size = bytes.readUInt32BE(offset);
  const length = size === 1 ? 16 : 8;
  if (remaining < length) return;
  if (size === 1) size = Number(bytes.readBigUInt64BE(offset + 8));
  else if (size === 0) size = remaining;
  if (size < length || size > remaining) return;
  return { type: bytes.toString('latin1', offset + 4, offset + 8), length, size };
}

function* boxes(bytes: Buffer, type: string, offset = 0): Generator<Buffer, undefined> {
  while (offset < bytes.length) {
    const box = header(bytes, offset, bytes.length - offset);
    if (!box) return;
    if (box.type === type) yield bytes.subarray(offset + box.length, offset + box.size);
    offset += box.size;
  }
}

function child(bytes: Buffer | undefined, type: string, offset = 0): Buffer | undefined {
  if (bytes) return boxes(bytes, type, offset).next().value;
}

/** Duración que necesita LinkedIn. Versión 1 usa fechas y duración de 64 bits. */
export function mp4Seconds(bytes: Buffer): number | null {
  const mvhd = child(child(bytes, 'moov'), 'mvhd');
  if (!mvhd) return null;
  const long = mvhd[0] === 1;
  if (mvhd.length < (long ? 32 : 20)) return null;
  const scale = mvhd.readUInt32BE(long ? 20 : 12);
  const duration = long ? Number(mvhd.readBigUInt64BE(24)) : mvhd.readUInt32BE(16);
  return scale ? duration / scale : null;
}

/** En silencio el promedio AAC baja a unos pocos kbps. btrt conserva la tasa configurada. */
function audioRate(moov: Buffer): number | undefined {
  for (const track of boxes(moov, 'trak')) {
    const table = child(child(child(track, 'mdia'), 'minf'), 'stbl');
    // stsd tiene 8 bytes de versión, banderas y contador. El encabezado de mp4a ocupa 28.
    const audio = child(child(table, 'stsd'), 'mp4a', 8);
    const bitrate = child(audio, 'btrt', 28);
    if (bitrate && bitrate.length >= 12) return bitrate.readUInt32BE(4);
  }
}

/** Solo lee las cabeceras y el índice. faststart exige moov antes del primer mdat. */
export async function mp4Index(path: string, bytes: number) {
  const file = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(16);
    let faststart = false;
    let audioBitrate: number | undefined;
    for (let offset = 0; offset < bytes; ) {
      const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
      const box = header(buffer, 0, bytes - offset);
      if (!box || bytesRead < box.length) break;
      if (box.type === 'mdat') return { faststart, audioBitrate };
      if (box.type === 'moov') {
        const index = Buffer.alloc(box.size - box.length);
        const read = await file.read(index, 0, index.length, offset + box.length);
        if (read.bytesRead !== index.length) break;
        audioBitrate = audioRate(index);
        faststart = true;
      }
      offset += box.size;
    }
    throw new Error('El video no es un MP4 completo.');
  } finally {
    await file.close();
  }
}
