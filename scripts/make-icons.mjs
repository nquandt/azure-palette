// Draws the extension icon (a palette prompt: "›_" on an Azure-blue tile) into PNG files.
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Shapes in a 0..1 unit square.
const sdRoundRect = (x, y, cx, cy, hw, hh, r) => {
  const qx = Math.abs(x - cx) - hw + r, qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const sdSegment = (x, y, ax, ay, bx, by) => {
  const px = x - ax, py = y - ay, dx = bx - ax, dy = by - ay;
  const h = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - dx * h, py - dy * h);
};

function draw(size) {
  const buf = Buffer.alloc(size * size * 4);
  const ss = 4;
  const stroke = size <= 16 ? 0.085 : 0.07;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let a = 0, r = 0, g = 0, b = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = (px + (sx + 0.5) / ss) / size;
          const y = (py + (sy + 0.5) / ss) / size;
          if (sdRoundRect(x, y, 0.5, 0.5, 0.48, 0.48, 0.2) > 0) continue;
          // Tile: diagonal gradient from #0078d4 to #1aa0f0.
          const t = (x + y) / 2;
          let cr = 0x00 + (0x1a - 0x00) * t, cg = 0x78 + (0xa0 - 0x78) * t, cb = 0xd4 + (0xf0 - 0xd4) * t;
          const chevron = Math.min(sdSegment(x, y, 0.26, 0.3, 0.46, 0.5), sdSegment(x, y, 0.46, 0.5, 0.26, 0.7));
          const under = sdSegment(x, y, 0.54, 0.7, 0.76, 0.7);
          if (Math.min(chevron, under) < stroke) { cr = 255; cg = 255; cb = 255; }
          r += cr; g += cg; b += cb; a += 1;
        }
      }
      const n = ss * ss, i = (py * size + px) * 4;
      if (a) { buf[i] = r / a; buf[i + 1] = g / a; buf[i + 2] = b / a; }
      buf[i + 3] = Math.round((a / n) * 255);
    }
  }
  return buf;
}

mkdirSync('src/static/icons', { recursive: true });
for (const s of [16, 32, 48, 128]) writeFileSync(`src/static/icons/icon${s}.png`, png(s, draw(s)));
console.log('icons written');
