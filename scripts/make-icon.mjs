// Generates assets/icon.png (256×256) and assets/cover.png (800×500) with a small
// dependency-free PNG encoder (zlib from Node core). Kanban-columns motif, dark theme.
// Run: npm run assets  (or node scripts/make-icon.mjs)
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'

const crcTable = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

/** width×height RGBA canvas with helper ops. */
function canvas(width, height, bg) {
  const px = Buffer.alloc(width * height * 4)
  const set = (x, y, [r, g, b, a = 255]) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const i = (y * width + x) * 4
    const na = a / 255
    px[i] = Math.round(px[i] * (1 - na) + r * na)
    px[i + 1] = Math.round(px[i + 1] * (1 - na) + g * na)
    px[i + 2] = Math.round(px[i + 2] * (1 - na) + b * na)
    px[i + 3] = Math.max(px[i + 3], a)
  }
  const rect = (x, y, w, h, color, radius = 0) => {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        if (radius > 0) {
          const dx = Math.min(xx - x, x + w - 1 - xx)
          const dy = Math.min(yy - y, y + h - 1 - yy)
          if (dx < radius && dy < radius && dx * dx + dy * dy > radius * radius) continue
        }
        set(xx, yy, color)
      }
    }
  }
  for (let i = 0; i < px.length; i += 4) {
    px[i] = bg[0]
    px[i + 1] = bg[1]
    px[i + 2] = bg[2]
    px[i + 3] = bg[3] ?? 255
  }
  return { px, set, rect }
}

function encodePng(width, height, px) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const raw = Buffer.alloc(height * (width * 4 + 1))
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0 // filter: none
    px.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

// Palette: dark surface, three kanban columns, card strips in state colors.
const BG = [34, 39, 47]
const COLUMN = [58, 64, 77]
const BLUE = [79, 140, 255]
const GREEN = [63, 178, 111]
const AMBER = [217, 154, 43]
const GRAY = [130, 138, 152]

/** Three kanban columns with card strips. */
function drawKanban(c, x0, y0, w, h) {
  const gap = Math.max(4, Math.round(w * 0.04))
  const colW = Math.round((w - gap * 2) / 3)
  const colors = [BLUE, AMBER, GREEN]
  const strips = [
    [0.62, 0.18, 0.62],
    [0.4, 0.5, 0.72],
    [0.55, 0.3, 0.45]
  ]
  for (let i = 0; i < 3; i++) {
    const cx = x0 + i * (colW + gap)
    c.rect(cx, y0, colW, h, COLUMN, Math.round(colW * 0.08))
    let cy = y0 + Math.round(h * 0.08)
    for (const [frac, alpha, widthFrac] of strips) {
      const sh = Math.round(h * 0.1)
      const sw = Math.round(colW * 0.8 * widthFrac)
      c.rect(cx + Math.round(colW * 0.1), cy, sw, sh, [...colors[i], Math.round(alpha * 255)], 3)
      cy += sh + Math.round(h * 0.07)
      if (cy + sh > y0 + h) break
    }
  }
}

// --- icon: 256×256, three columns on dark rounded tile
{
  const S = 256
  const c = canvas(S, S, BG)
  // rounded tile slightly inset, lighter than the background
  c.rect(8, 8, S - 16, S - 16, [44, 50, 60], 24)
  drawKanban(c, 40, 62, S - 80, S - 124)
  mkdirSync('assets', { recursive: true })
  writeFileSync('assets/icon.png', encodePng(S, S, c.px))
}

// --- cover: 800×500, wider kanban
{
  const W = 800
  const H = 500
  const c = canvas(W, H, BG)
  c.rect(24, 24, W - 48, H - 48, [44, 50, 60], 28)
  drawKanban(c, 90, 110, W - 180, H - 220)
  mkdirSync('assets', { recursive: true })
  writeFileSync('assets/cover.png', encodePng(W, H, c.px))
}

console.log('assets/icon.png (256×256) and assets/cover.png (800×500) written')
