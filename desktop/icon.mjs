import fs from 'node:fs'
import zlib from 'node:zlib'

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const tag = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0)
  return Buffer.concat([len, tag, data, crcBuf])
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type RGBA
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace

  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const idat = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

function roundedBoxSdf(px, py, half, radius) {
  const qx = Math.abs(px) - half + radius
  const qy = Math.abs(py) - half + radius
  const ox = Math.max(qx, 0)
  const oy = Math.max(qy, 0)
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - radius
}

function segmentDist(px, py, ax, ay, bx, by) {
  const pax = px - ax
  const pay = py - ay
  const bax = bx - ax
  const bay = by - ay
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)))
  return Math.hypot(pax - bax * h, pay - bay * h)
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0))
  return t * t * (3 - 2 * t)
}

function renderSample(u, v) {
  // u, v in [-0.5, 0.5], top-down (v=-0.5 is top)
  const half = 0.465
  const radius = 0.115 // ~24.7% of box half*2 -> crisp modern squircle
  const box = roundedBoxSdf(u, v, half, radius)
  if (box > 0.01) return [0, 0, 0, 0]

  // Dark obsidian diagonal gradient
  const grad = clamp01(0.5 + (u * 0.45 + v * 0.75))
  let r = 25 * (1 - grad) + 8 * grad
  let g = 19 * (1 - grad) + 7 * grad
  let b = 27 * (1 - grad) + 11 * grad

  // Subtle top highlight sheen
  const sheen = clamp01(1 - (v + 0.5) * 2.2) * 0.08
  r += 255 * sheen
  g += 220 * sheen
  b += 240 * sheen

  // Soft crimson ambient glow behind //
  const glowDist = Math.hypot(u * 0.95, (v - 0.02) * 1.1)
  const glow = Math.pow(clamp01(1 - glowDist / 0.44), 2.1) * 0.34
  r = r * (1 - glow) + 255 * glow
  g = g * (1 - glow) + 38 * glow
  b = b * (1 - glow) + 64 * glow

  // Crisp subtle inner rim border
  const rim = smoothstep(-0.018, -0.004, box) * smoothstep(0.004, -0.004, box)
  const rimAlpha = 0.22 * rim
  const rimTone = clamp01(0.65 - (v + 0.5) * 0.5)
  r = r * (1 - rimAlpha) + (255 * (0.45 + 0.35 * rimTone)) * rimAlpha
  g = g * (1 - rimAlpha) + (110 + 95 * rimTone) * rimAlpha
  b = b * (1 - rimAlpha) + (135 + 100 * rimTone) * rimAlpha

  // Slanted "//" mark (leans right at top, left at bottom)
  const d1 = segmentDist(u, v, -0.032, -0.215, -0.178, 0.215)
  const d2 = segmentDist(u, v, 0.178, -0.215, 0.032, 0.215)
  const d = Math.min(d1, d2)

  // Red neon halo tightly around slashes
  const halo = Math.pow(clamp01(1 - d / 0.19), 2.5) * 0.28
  r = r * (1 - halo) + 255 * halo
  g = g * (1 - halo) + 42 * halo
  b = b * (1 - halo) + 68 * halo

  // Main slash body with subtle top-to-bottom highlight
  const barRadius = 0.056
  const barMask = clamp01(1 - smoothstep(barRadius - 0.003, barRadius + 0.003, d))
  if (barMask > 0) {
    const shade = clamp01((0.5 - v) * 0.9)
    const sr = 255
    const sg = 40 + shade * 30
    const sb = 66 + shade * 24
    r = r * (1 - barMask) + sr * barMask
    g = g * (1 - barMask) + sg * barMask
    b = b * (1 - barMask) + sb * barMask
  }

  // Smooth rounded-corner alpha edge
  const alpha = clamp01(0.5 - box / 0.006)
  return [clamp01(r / 255), clamp01(g / 255), clamp01(b / 255), alpha]
}

function renderIcon(size) {
  const ss = size <= 32 ? 4 : size <= 64 ? 3 : 2
  const rgba = Buffer.alloc(size * size * 4)
  const inv = 1 / (ss * ss)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let ar = 0, ag = 0, ab = 0, aa = 0
      for (let sy = 0; sy < ss; sy++) {
        const v = (y + (sy + 0.5) / ss) / size - 0.5
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size - 0.5
          const [r, g, b, a] = renderSample(u, v)
          // Premultiplied accumulation for clean alpha edges
          ar += r * a
          ag += g * a
          ab += b * a
          aa += a
        }
      }
      const alpha = aa * inv
      const idx = (y * size + x) * 4
      if (alpha > 1e-4) {
        rgba[idx] = Math.round(clamp01((ar * inv) / alpha) * 255)
        rgba[idx + 1] = Math.round(clamp01((ag * inv) / alpha) * 255)
        rgba[idx + 2] = Math.round(clamp01((ab * inv) / alpha) * 255)
        rgba[idx + 3] = Math.round(clamp01(alpha) * 255)
      }
    }
  }
  return rgba
}

function encodeBmpIcoFrame(size, rgba) {
  const headerSize = 40
  const xorSize = size * size * 4
  const maskRow = Math.ceil(size / 32) * 4
  const andSize = maskRow * size
  const buf = Buffer.alloc(headerSize + xorSize + andSize)
  buf.writeUInt32LE(headerSize, 0)
  buf.writeInt32LE(size, 4)
  buf.writeInt32LE(size * 2, 8)
  buf.writeUInt16LE(1, 12)
  buf.writeUInt16LE(32, 14)
  buf.writeUInt32LE(0, 16)
  buf.writeUInt32LE(xorSize + andSize, 20)

  // Bottom-up BGRA
  for (let y = 0; y < size; y++) {
    const srcY = size - 1 - y
    for (let x = 0; x < size; x++) {
      const s = (srcY * size + x) * 4
      const d = headerSize + (y * size + x) * 4
      buf[d] = rgba[s + 2]     // B
      buf[d + 1] = rgba[s + 1] // G
      buf[d + 2] = rgba[s]     // R
      buf[d + 3] = rgba[s + 3] // A
      if (rgba[s + 3] < 16) {
        const mOff = headerSize + xorSize + y * maskRow + (x >> 3)
        buf[mOff] |= 0x80 >> (x & 7)
      }
    }
  }
  return buf
}

function encodeIco(entries) {
  const header = Buffer.alloc(6 + entries.length * 16)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)
  let offset = header.length
  entries.forEach(({ size, data }, i) => {
    const base = 6 + i * 16
    header[base] = size >= 256 ? 0 : size
    header[base + 1] = size >= 256 ? 0 : size
    header[base + 2] = 0
    header[base + 3] = 0
    header.writeUInt16LE(1, base + 4)
    header.writeUInt16LE(32, base + 6)
    header.writeUInt32LE(data.length, base + 8)
    header.writeUInt32LE(offset, base + 12)
    offset += data.length
  })
  return Buffer.concat([header, ...entries.map(e => e.data)])
}

const icon256 = renderIcon(256)
const png256 = encodePng(256, 256, icon256)

const entries = [
  { size: 256, data: png256 },
  ...[64, 48, 32, 16].map(size => ({ size, data: encodeBmpIcoFrame(size, renderIcon(size)) }))
]

fs.mkdirSync('desktop/icons', { recursive: true })
fs.writeFileSync('desktop/icons/icon.ico', encodeIco(entries))
fs.writeFileSync('desktop/icons/icon.png', png256)
fs.writeFileSync('web/icon.png', png256)
console.log('Generated desktop/icons/icon.ico, desktop/icons/icon.png, web/icon.png')
