// Draws the extension's icons: `node apps/chrome-extension/scripts/make-icons.mjs`.
//
// The mark is the same as `scripts/mark.svg`: a graphite rounded square, a paper ring and the
// desktop's dark accent as a dot. It is rasterised here with 4x4 supersampling and written as PNG
// with Node's own zlib, so no image dependency is needed. Colours are the desktop's tokens
// (`apps/desktop/src/renderer/tokens.css`): --text-primary (light) for the graphite,
// --surface-canvas (light) for the paper, --accent (dark) for the dot.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const graphite = [0x26, 0x31, 0x40];
const paper = [0xf5, 0xf7, 0xf9];
const accent = [0x65, 0xd6, 0xe8];
const sizes = [16, 32, 48, 128];
const samples = 4;

/** The colour of the mark at a point of the unit square, or null for transparent. */
function colourAt(x, y) {
  const half = 0.5;
  const radius = 0.22;
  // Rounded square: distance to the inner rectangle's corner region.
  const dx = Math.max(Math.abs(x - half) - (half - radius), 0);
  const dy = Math.max(Math.abs(y - half) - (half - radius), 0);
  if (Math.hypot(dx, dy) > radius) return null;
  const distance = Math.hypot(x - half, y - half);
  if (distance <= 0.1) return accent;
  if (distance >= 0.2 && distance <= 0.31) return paper;
  return graphite;
}

function render(size) {
  const pixels = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let covered = 0;
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const colour = colourAt(
            (px + (sx + 0.5) / samples) / size,
            (py + (sy + 0.5) / samples) / size
          );
          if (!colour) continue;
          r += colour[0];
          g += colour[1];
          b += colour[2];
          covered += 1;
        }
      }
      const offset = (py * size + px) * 4;
      if (covered > 0) {
        pixels[offset] = Math.round(r / covered);
        pixels[offset + 1] = Math.round(g / covered);
        pixels[offset + 2] = Math.round(b / covered);
      }
      pixels[offset + 3] = Math.round((covered / (samples * samples)) * 255);
    }
  }
  return pixels;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

function png(size, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    rows[y * (size * 4 + 1)] = 0; // filter: none
    pixels.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

const out = join(dirname(fileURLToPath(import.meta.url)), "../public/icons");
mkdirSync(out, { recursive: true });
for (const size of sizes) writeFileSync(join(out, `icon-${size}.png`), png(size, render(size)));
console.log(`wrote ${sizes.map((size) => `icon-${size}.png`).join(", ")} to ${out}`);
