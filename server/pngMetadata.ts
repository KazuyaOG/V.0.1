import zlib from 'node:zlib';

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makeTextChunk(keyword: string, text: string): Buffer {
  const keyBuf = Buffer.from(keyword.replace(/[^\x20-\x7E]/g, '').slice(0, 79), 'latin1');
  const valBuf = Buffer.from(text, 'latin1');
  return makeChunk('tEXt', Buffer.concat([keyBuf, Buffer.from([0]), valBuf]));
}

export function injectPngTextChunks(png: Buffer, entries: Record<string, string>): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (png.length < 33 || !png.subarray(0, 8).equals(sig)) {
    return png;
  }
  // Insert right after IHDR (8 bytes sig + 4 len + 4 type + 13 data + 4 crc = 33)
  const ihdrLen = png.readUInt32BE(8);
  const insertAt = 8 + 4 + 4 + ihdrLen + 4;
  const textChunks = Object.entries(entries).map(([k, v]) => makeTextChunk(k, v));
  return Buffer.concat([png.subarray(0, insertAt), ...textChunks, png.subarray(insertAt)]);
}

export function readPngTextChunks(png: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (png.length < 8 || !png.subarray(0, 8).equals(sig)) return out;

  let offset = 8;
  while (offset + 8 <= png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > png.length) break;

    if (type === 'tEXt') {
      const data = png.subarray(dataStart, dataEnd);
      const nulIdx = data.indexOf(0);
      if (nulIdx > 0) {
        const key = data.subarray(0, nulIdx).toString('latin1');
        const val = data.subarray(nulIdx + 1).toString('latin1');
        out[key] = val;
      }
    }
    if (type === 'IEND') break;
    offset = dataEnd + 4;
  }
  return out;
}

/**
 * Creates a clean, deterministic dark-room gradient PNG frame (no fake photography)
 * with embedded real PNG tEXt provenance metadata chunks.
 */
export function createStudioFramePng(
  width: number,
  height: number,
  seed: number,
  metadataEntries: Record<string, string>
): Buffer {
  // Keep file size lightweight while preserving exact declared aspect ratio
  const scale = Math.min(1, 512 / Math.max(width, height, 1));
  const w = Math.max(128, Math.round(width * scale));
  const h = Math.max(128, Math.round(height * scale));

  // Deterministic pseudo-random color harmony from seed
  const s = Math.abs(seed || 42);
  const hueA = (s * 47) % 360;
  const hueB = (hueA + 38 + (s % 40)) % 360;

  const hslToRgb = (hue: number, sat: number, light: number): [number, number, number] => {
    const c = (1 - Math.abs(2 * light - 1)) * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = light - c / 2;
    let r = 0, g = 0, b = 0;
    if (hue < 60) [r, g, b] = [c, x, 0];
    else if (hue < 120) [r, g, b] = [x, c, 0];
    else if (hue < 180) [r, g, b] = [0, c, x];
    else if (hue < 240) [r, g, b] = [0, x, c];
    else if (hue < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return [
      Math.round((r + m) * 255),
      Math.round((g + m) * 255),
      Math.round((b + m) * 255),
    ];
  };

  const c1 = hslToRgb(hueA, 0.32, 0.14);
  const c2 = hslToRgb(hueB, 0.58, 0.48);
  const c3 = hslToRgb((hueA + 180) % 360, 0.25, 0.08);

  const rowStride = 1 + w * 3;
  const raw = Buffer.alloc(rowStride * h);
  const cx = w * (0.35 + ((s % 30) / 100));
  const cy = h * (0.35 + (((s * 7) % 30) / 100));
  const maxDist = Math.hypot(w, h) * 0.72;

  for (let y = 0; y < h; y++) {
    const rowOff = y * rowStride;
    raw[rowOff] = 0; // filter none
    const gy = y / h;
    for (let x = 0; x < w; x++) {
      const gx = x / w;
      const dist = Math.min(1, Math.hypot(x - cx, y - cy) / maxDist);
      const wave = 0.5 + 0.5 * Math.sin((gx * 4.5 + gy * 2.2) + (s % 10));
      const glow = Math.pow(1 - dist, 1.8) * 0.65;
      const gridLine = (x % 64 === 0 || y % 64 === 0) ? 10 : 0;

      const r = Math.min(255, Math.max(0, Math.round(c3[0] * gy + c1[0] * (1 - gy) + (c2[0] - c1[0]) * glow + wave * 12 + gridLine)));
      const g = Math.min(255, Math.max(0, Math.round(c3[1] * gy + c1[1] * (1 - gy) + (c2[1] - c1[1]) * glow + wave * 9 + gridLine)));
      const b = Math.min(255, Math.max(0, Math.round(c3[2] * gy + c1[2] * (1 - gy) + (c2[2] - c1[2]) * glow + wave * 7 + gridLine)));

      const px = rowOff + 1 + x * 3;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw, { level: 6 });

  const basePng = Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);

  return injectPngTextChunks(basePng, metadataEntries);
}
