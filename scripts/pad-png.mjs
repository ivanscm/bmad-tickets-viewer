// Pads a PNG (RGBA, filters 0-4) onto a larger canvas, anchored top-left.
// Usage: node scripts/pad-png.mjs <in.png> <out.png> <width> <height> [r g b]
import { inflateSync, deflateSync } from 'node:zlib'
import { readFileSync, writeFileSync } from 'node:fs'

const [, , input, output, wArg, hArg, ...rgb] = process.argv
const W = Number(wArg), H = Number(hArg)
const bg = rgb.length === 3 ? rgb.map(Number) : [34, 39, 47]

function crcTableInit() {
  const t = new Int32Array(256)
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c }
  return t
}
const CRC = crcTableInit()
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

// parse PNG
const png = readFileSync(input)
let pos = 8, idat = [], width = 0, height = 0, colorType = 6
while (pos < png.length) {
  const len = png.readUInt32BE(pos), type = png.toString('ascii', pos + 4, pos + 8)
  const data = png.subarray(pos + 8, pos + 8 + len)
  if (type === 'IHDR') {
    width = data.readUInt32BE(0); height = data.readUInt32BE(4)
    if (data[8] !== 8 || ![2, 6].includes(data[9])) throw new Error('expect 8-bit RGB/RGBA, got depth=' + data[8] + ' color=' + data[9])
    colorType = data[9]
  }
  if (type === 'IDAT') idat.push(data)
  pos += len + 12
  if (type === 'IEND') break
}
const raw = inflateSync(Buffer.concat(idat))
const stride = width * (colorType === 2 ? 3 : 4)
// unfilter
const img = Buffer.alloc(height * stride)
const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c }
for (let y = 0; y < height; y++) {
  const f = raw[y * (stride + 1)]
  const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
  for (let x = 0; x < stride; x++) {
    const a = x >= 4 ? img[y * stride + x - 4] : 0
    const b = y > 0 ? img[(y - 1) * stride + x] : 0
    const c = x >= 4 && y > 0 ? img[(y - 1) * stride + x - 4] : 0
    let v = row[x]
    if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1; else if (f === 4) v += paeth(a, b, c)
    img[y * stride + x] = v & 0xff
  }
}
// compose onto padded canvas
const out = Buffer.alloc(H * W * 4)
for (let i = 0; i < out.length; i += 4) { out[i] = bg[0]; out[i + 1] = bg[1]; out[i + 2] = bg[2]; out[i + 3] = 255 }
for (let y = 0; y < height; y++) img.copy(out, y * W * 4, y * stride, (y + 1) * stride)
// re-encode
const raw2 = Buffer.alloc(H * (W * 4 + 1))
for (let y = 0; y < H; y++) {
  raw2[y * (W * 4 + 1)] = 0
  out.copy(raw2, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4)
}
const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6
const pngOut = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw2, { level: 9 })), chunk('IEND', Buffer.alloc(0))
])
writeFileSync(output, pngOut)
console.log(`${output}: ${W}x${H}`)
