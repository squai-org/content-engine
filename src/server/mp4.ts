import { open } from 'node:fs/promises';

/** Lo que dice la caja de sí misma, quepa o no. Tamaño de 32 bits, 1 seguido de 64 bits o 0 hasta el final del contenedor. */
function declared(bytes: Buffer, offset: number, remaining: number) {
  if (remaining < 8) return;
  let size = bytes.readUInt32BE(offset);
  const length = size === 1 ? 16 : 8;
  if (remaining < length) return;
  if (size === 1) size = Number(bytes.readBigUInt64BE(offset + 8));
  else if (size === 0) size = remaining;
  if (size < length) return;
  return { type: bytes.toString('latin1', offset + 4, offset + 8), length, size };
}

function header(bytes: Buffer, offset: number, remaining: number) {
  const box = declared(bytes, offset, remaining);
  return box && box.size <= remaining ? box : undefined;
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

type Rates = { audioBitrate?: number; videoMaxBitrate?: number };

/** btrt conserva el máximo de video y la tasa configurada de AAC incluso en silencio. */
function rates(moov: Buffer): Rates {
  const result: Rates = {};
  for (const track of boxes(moov, 'trak')) {
    const table = child(child(child(track, 'mdia'), 'minf'), 'stbl');
    // stsd tiene 8 bytes de versión, banderas y contador. Los encabezados de audio y video ocupan 28 y 78.
    const description = child(table, 'stsd');
    const audio = child(child(description, 'mp4a', 8), 'btrt', 28);
    const video = child(child(description, 'avc1', 8) ?? child(description, 'avc3', 8), 'btrt', 78);
    if (audio && audio.length >= 12) result.audioBitrate = audio.readUInt32BE(4);
    if (video && video.length >= 12) result.videoMaxBitrate = video.readUInt32BE(4);
  }
  return result;
}

/** Solo lee las cabeceras y el índice. faststart exige moov antes del primer mdat. */
export async function mp4Index(path: string, bytes: number) {
  const file = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(16);
    let index: Rates | undefined;
    for (let offset = 0; offset < bytes; ) {
      const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
      const box = header(buffer, 0, bytes - offset);
      if (!box || bytesRead < box.length) break;
      if (box.type === 'mdat') return { faststart: !!index, ...index };
      if (box.type === 'moov') {
        const moov = Buffer.alloc(box.size - box.length);
        const read = await file.read(moov, 0, moov.length, offset + box.length);
        if (read.bytesRead !== moov.length) break;
        index = rates(moov);
      }
      offset += box.size;
    }
    throw new Error('El video no es un MP4 completo.');
  } finally {
    await file.close();
  }
}

/** Las cajas sin las que faltan imagen, sonido o su índice. */
const CONTENT = ['moov', 'moof', 'mdat'];

/**
 * Si el archivo trae entero lo que sus cajas dicen que miden. Con el índice al principio, uno cortado se abre y dice su duración
 * completa. Lo que sobre al final no le quita nada.
 */
export async function isWhole(path: string): Promise<boolean> {
  const file = await open(path, 'r');
  try {
    const { size: bytes } = await file.stat();
    const buffer = Buffer.alloc(16);
    let content = false;
    for (let offset = 0; offset < bytes; ) {
      await file.read(buffer, 0, buffer.length, offset);
      const box = declared(buffer, 0, bytes - offset);
      if (!box) break;
      if (box.size > bytes - offset) return content && !CONTENT.includes(box.type);
      content ||= box.type === 'mdat';
      offset += box.size;
    }
    return content;
  } finally {
    await file.close();
  }
}
