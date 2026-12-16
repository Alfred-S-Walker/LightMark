import { parse } from 'exifr'
import type { Meta, Photo, Style } from './types'

type Tags = Record<string, unknown>
type Format = 'jpg' | 'png' | 'webp'

async function identify(file: File): Promise<Format> {
  if (!file.size) throw Error('文件为空')
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const head = String.fromCharCode(...bytes)
  if (head.startsWith('\xff\xd8\xff')) return 'jpg'
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'png'
  if (head.startsWith('RIFF') && head.slice(8) === 'WEBP') return 'webp'
  if (/\.(heic|heif|dng|arw|nef|cr[23]|raf|raw|rw2|orf|pef|srw)$/i.test(file.name))
    throw Error('暂不支持 HEIC 或 RAW，请先转换为 JPG、PNG 或 WebP')
  throw Error('文件格式不受支持或文件已损坏，请使用 JPG、JPEG、PNG 或 WebP')
}

// WebP stores an optional TIFF payload in a padded RIFF chunk. Skip the
// compressed image rather than loading a large file into an ArrayBuffer.
async function webpExif(file: File) {
  let offset = 12
  for (let i = 0; i < 8192 && offset + 8 <= file.size; i++) {
    const header = new DataView(await file.slice(offset, offset + 8).arrayBuffer())
    const length = header.getUint32(4, true)
    const start = offset + 8
    if (start + length > file.size) break
    if (header.getUint32(0) === 0x45584946 && length <= 16 * 1024 ** 2) {
      const tiff = new Uint8Array(await file.slice(start, start + length).arrayBuffer())
      const data = String.fromCharCode(...tiff.subarray(0, 6)) === 'Exif\0\0' ? tiff.slice(6) : tiff
      return { data, offset }
    }
    offset = start + length + (length & 1)
  }
}

type DecodePlan = { tags: Tags; source: Blob; rotation: number }
const plans = new WeakMap<File, Promise<DecodePlan>>()

// JPEG orientation is native in current browsers. PNG and WebP support varies.
// Remove the orientation-bearing chunk before applying its transform manually,
// so the same file works both with and without native support.
async function stripPngExif(file: File) {
  let offset = 8
  while (offset + 12 <= file.size) {
    const header = new DataView(await file.slice(offset, offset + 8).arrayBuffer())
    const end = offset + header.getUint32(0) + 12
    if (end > file.size || header.getUint32(4) === 0x49454e44) break
    if (header.getUint32(4) === 0x65584966) {
      return new Blob([file.slice(0, offset), file.slice(end)], { type: 'image/png' })
    }
    offset = end
  }
  return file
}

async function readPlan(file: File): Promise<DecodePlan> {
  const format = await identify(file)
  const unchanged = { tags: {}, source: file, rotation: 1 }
  try {
    const chunk = format === 'webp' ? await webpExif(file) : undefined
    if (format === 'webp' && !chunk) return unchanged
    // Keep the camera's local time, including when the browser's time zone differs.
    const tags: Tags =
      (await parse(chunk?.data ?? file, {
        tiff: true,
        exif: true,
        gps: true,
        reviveValues: false,
        translateValues: false,
        sanitize: false,
        ihdr: false,
        xmp: false,
        iptc: false,
        icc: false,
      })) ?? {}
    const rotation = Number(tags.Orientation)
    if (Number.isInteger(rotation) && rotation >= 2 && rotation <= 8) {
      if (chunk) {
        // A JUNK chunk keeps RIFF offsets and padding intact, while making the
        // embedded EXIF invisible to the decoder. VP8X's EXIF flag is bit 3.
        const header = new Uint8Array(await file.slice(0, 21).arrayBuffer())
        if (String.fromCharCode(...header.slice(12, 16)) === 'VP8X') header[20] &= ~8
        const source = new Blob([header, file.slice(21, chunk.offset), 'JUNK', file.slice(chunk.offset + 4)], {
          type: 'image/webp',
        })
        return { tags, source, rotation }
      }
      if (format === 'png') {
        const source = await stripPngExif(file)
        if (source !== file) return { tags, source, rotation }
      }
    }
    return { ...unchanged, tags }
  } catch {
    // Broken metadata should not prevent editing a decodable photograph.
    return unchanged
  }
}

function planFor(file: File) {
  const pending = plans.get(file) ?? readPlan(file)
  plans.set(file, pending)
  return pending
}

const clean = (val: unknown) => (typeof val === 'string' ? val.replace(/[\x00-\x1f]/g, '').trim() : '')
function number(val: unknown, digits = 3) {
  const n = Number(Array.isArray(val) ? val[0] : val)
  return Number.isFinite(n) && n > 0 ? String(Number(n.toFixed(digits))) : ''
}

function shutterTime(value: number) {
  if (!Number.isFinite(value) || value <= 0) return ''
  const denominator = Math.round(1 / value)
  if (value < 1 && Math.abs(denominator * value - 1) < 0.005) return '1/' + denominator
  return number(value, 6)
}

function dateTime(value: unknown) {
  const local = clean(value)
  const parts = local.match(/^(\d{4})[:-](\d\d)[:-](\d\d)(?:[ T](\d\d:\d\d:\d\d))?/)
  if (!parts || !+parts[1] || +parts[2] < 1 || +parts[2] > 12 || +parts[3] < 1 || +parts[3] > 31) return ''
  return [parts[1], parts[2], parts[3]].join('-') + (parts[4] ? ' ' + parts[4] : '')
}

function gps(t: Tags) {
  const coordinate = (dms: unknown, ref: unknown, decimal: unknown, axis: 'NS' | 'EW') => {
    if (typeof decimal === 'number' && Number.isFinite(decimal)) return decimal
    if (!Array.isArray(dms) || dms.length !== 3 || (ref !== axis[0] && ref !== axis[1])) return NaN
    return (Number(dms[0]) + Number(dms[1]) / 60 + Number(dms[2]) / 3600) * (ref === axis[0] ? 1 : -1)
  }
  const lat = coordinate(t.GPSLatitude, t.GPSLatitudeRef, t.latitude, 'NS')
  const lon = coordinate(t.GPSLongitude, t.GPSLongitudeRef, t.longitude, 'EW')
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return ''
  return (
    Math.abs(lat).toFixed(5) +
    '° ' +
    (lat < 0 ? 'S' : 'N') +
    ', ' +
    Math.abs(lon).toFixed(5) +
    '° ' +
    (lon < 0 ? 'W' : 'E')
  )
}

function metadata(t: Tags, width: number, height: number): Meta {
  const orientations = [
    '',
    '正常',
    '水平镜像',
    '旋转 180°',
    '垂直镜像',
    '转置',
    '向右旋转 90°',
    '反向转置',
    '向左旋转 90°',
  ]
  const shutter = typeof t.ShutterSpeedValue === 'number' ? 2 ** -t.ShutterSpeedValue : NaN
  const aperture = typeof t.ApertureValue === 'number' ? 2 ** (t.ApertureValue / 2) : NaN
  return {
    make: clean(t.Make),
    model: clean(t.Model),
    lens: clean(t.LensModel),
    focal: number(t.FocalLength),
    equiv: number(t.FocalLengthIn35mmFormat),
    aperture: number(t.FNumber) || number(aperture, 1),
    shutter: shutterTime(Number(t.ExposureTime)) || shutterTime(shutter),
    iso: number(t.ISO ?? t.ISOSpeedRatings ?? t.PhotographicSensitivity),
    date: dateTime(t.DateTimeOriginal) || dateTime(t.CreateDate),
    location: gps(t),
    dimensions: width + ' × ' + height,
    orientation: orientations[Number(t.Orientation)] ?? '',
  }
}

export type Decoded = {
  source: ImageBitmap | HTMLImageElement | HTMLCanvasElement
  width: number
  height: number
  close: () => void
}

async function imageElement(file: Blob): Promise<Decoded> {
  const url = URL.createObjectURL(file)
  const image = new Image()
  try {
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) throw Error()
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      close() {
        image.removeAttribute('src')
        URL.revokeObjectURL(url)
      },
    }
  } catch {
    URL.revokeObjectURL(url)
    throw Error('无法解码图像，请检查文件是否损坏或尺寸过大')
  }
}

async function nativeDecode(file: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() }
    } catch {
      /* fall through for browsers without this bitmap option */
    }
  }
  return imageElement(file)
}

export async function decodePhoto(file: File): Promise<Decoded> {
  const plan = await planFor(file)
  const raw = await nativeDecode(plan.source)
  if (plan.rotation === 1) return raw
  const { width: w, height: h } = raw
  const transforms: Record<number, [number, number, number, number, number, number]> = {
    2: [-1, 0, 0, 1, w, 0],
    3: [-1, 0, 0, -1, w, h],
    4: [1, 0, 0, -1, 0, h],
    5: [0, 1, 1, 0, 0, 0],
    6: [0, 1, -1, 0, h, 0],
    7: [0, -1, -1, 0, h, w],
    8: [0, -1, 1, 0, 0, w],
  }
  const oriented = document.createElement('canvas')
  oriented.width = plan.rotation >= 5 ? h : w
  oriented.height = plan.rotation >= 5 ? w : h
  try {
    const ctx = oriented.getContext('2d')
    if (!ctx) throw Error('内存不足，无法校正图像方向')
    ctx.setTransform(...transforms[plan.rotation])
    ctx.drawImage(raw.source, 0, 0)
    return {
      source: oriented,
      width: oriented.width,
      height: oriented.height,
      close() {
        oriented.width = oriented.height = 0
      },
    }
  } finally {
    raw.close()
  }
}

function raster(source: CanvasImageSource, width: number, height: number, maxEdge: number, enlarge = false) {
  const scale = Math.min(enlarge ? Infinity : 1, maxEdge / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('可用内存不足，请减少同时打开的照片数量')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

function dominantColor(thumb: HTMLCanvasElement) {
  const small = raster(thumb, thumb.width, thumb.height, 48)
  const data = small.getContext('2d')!.getImageData(0, 0, small.width, small.height).data
  const buckets = new Map<number, number[]>()
  let best = [0, 0, 0, 0]
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 64) continue
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2]
    const bucket = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5)
    const sum = buckets.get(bucket) || [0, 0, 0, 0]
    sum[0] += r
    sum[1] += g
    sum[2] += b
    sum[3]++
    if (sum[3] > best[3]) best = sum
    buckets.set(bucket, sum)
  }
  small.width = small.height = 0
  return best[3]
    ? '#' +
        best
          .slice(0, 3)
          .map((x) =>
            Math.round(x / best[3])
              .toString(16)
              .padStart(2, '0'),
          )
          .join('')
    : '#202020'
}

export async function importPhoto(file: File, style: Style, previewMax = 1920): Promise<Photo> {
  const { tags } = await planFor(file)
  const decoded = await decodePhoto(file)
  const { width, height } = decoded
  try {
    const preview = raster(decoded.source, width, height, previewMax)
    const mini = raster(preview, preview.width, preview.height, 320)
    const dominant = dominantColor(mini)
    const thumb = mini.toDataURL('image/jpeg', 0.88)
    mini.width = mini.height = 0
    return {
      id: Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join('-'),
      name: file.name,
      file,
      width,
      height,
      preview,
      thumb,
      dominant,
      meta: metadata(tags, width, height),
      style: structuredClone(style),
    }
  } finally {
    decoded.close()
  }
}

const svgNamespace = 'http://www.w3.org/2000/svg'
const geometry = new Set(
  'svg g defs path rect circle ellipse line polyline polygon text tspan title desc linearGradient radialGradient stop clipPath mask'.split(
    ' ',
  ),
)
const attributes = new Set(
  (
    'id viewBox preserveAspectRatio x y x1 y1 x2 y2 cx cy fx fy r rx ry dx dy width height d points ' +
    'transform gradientUnits gradientTransform spreadMethod offset maskUnits maskContentUnits clipPathUnits ' +
    'stroke stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-dasharray stroke-dashoffset ' +
    'fill fill-opacity fill-rule opacity clip-path clip-rule mask color stop-color stop-opacity text-anchor font-family font-size font-weight'
  ).split(' '),
)

// Build a new detached tree, never mount user markup. No script, event handlers,
// animation, remote resources, embedded HTML, fonts, or arbitrary CSS survive.
function logoSvg(text: string): Blob {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error('SVG 不能包含文档类型或实体声明')
  const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement
  if (root.localName !== 'svg' || root.querySelector('parsererror')) throw Error('SVG 结构无效')
  let count = 0
  const copy = (source: Element, depth: number): SVGElement => {
    if (++count > 25000 || depth > 64) throw Error('SVG 过于复杂，请先转换为 PNG')
    const target = document.createElementNS(svgNamespace, source.localName)
    const attribute = (key: string, value: string) => {
      if (!attributes.has(key)) return
      if (/\\|\/\*|@|[<>{}]|javascript\s*:|data\s*:|https?\s*:/i.test(value)) return
      if (/url\s*\(/i.test(value) && !/^url\(\s*#[\w.:-]+\s*\)$/i.test(value)) return
      target.setAttribute(key, value)
    }
    for (const a of Array.from(source.attributes)) {
      if (a.name === 'style') {
        for (const pair of a.value.split(';')) {
          const at = pair.indexOf(':')
          if (at > 0) attribute(pair.slice(0, at).trim(), pair.slice(at + 1).trim())
        }
      } else attribute(a.name, a.value)
    }
    for (const child of Array.from(source.childNodes)) {
      if (child instanceof Element) {
        if (geometry.has(child.localName)) target.append(copy(child, depth + 1))
        else if (/^(style|use|image|symbol|pattern)$/i.test(child.localName))
          throw Error('此 SVG 使用了样式表或外部引用，请先转为轮廓或透明 PNG')
      } else if (child.nodeType === Node.TEXT_NODE && /^(text|tspan)$/.test(source.localName)) {
        target.append(document.createTextNode(child.textContent ?? ''))
      }
    }
    return target
  }
  const clean = copy(root, 0)
  const view = clean
    .getAttribute('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number)
  const w = view?.[2] || parseFloat(clean.getAttribute('width') || '')
  const h = view?.[3] || parseFloat(clean.getAttribute('height') || '')
  if (!(w > 0 && h > 0 && Number.isFinite(w + h))) throw Error('SVG 缺少有效的宽高或 viewBox')
  if (!view) clean.setAttribute('viewBox', '0 0 ' + w + ' ' + h)
  clean.setAttribute('width', String(Math.max(1, Math.round((2048 * w) / Math.max(w, h)))))
  clean.setAttribute('height', String(Math.max(1, Math.round((2048 * h) / Math.max(w, h)))))
  return new Blob([new XMLSerializer().serializeToString(clean)], { type: 'image/svg+xml' })
}

export async function importLogo(file: File): Promise<string> {
  if (!file.size || file.size > 16 * 1024 ** 2) throw Error('请选择大小在 16 MB 以内的 PNG 或 SVG')
  const svg = /\.svg$/i.test(file.name) || file.type === 'image/svg+xml'
  if (svg && file.size > 4 * 1024 ** 2) throw Error('SVG 过大，请转为透明 PNG 或使用 4 MB 以内的 SVG')
  if (!svg) {
    const head = new DataView(await file.slice(0, 24).arrayBuffer())
    if (head.byteLength < 24 || head.getUint32(0) !== 0x89504e47 || head.getUint32(4) !== 0x0d0a1a0a)
      throw Error('标识仅支持 PNG 或 SVG')
    if (head.getUint32(16) * head.getUint32(20) > 64000000) throw Error('标识尺寸过大，请先缩小图片')
  }
  const decoded = svg ? await imageElement(logoSvg(await file.text())) : await decodePhoto(file)
  try {
    const canvas = raster(decoded.source, decoded.width, decoded.height, 2048, svg)
    const check = raster(canvas, canvas.width, canvas.height, 128)
    const pixels = check.getContext('2d')!.getImageData(0, 0, check.width, check.height).data
    if (!pixels.some((v, i) => i % 4 === 3 && v > 0)) throw Error('标识没有可见内容，请检查图片或导出为透明 PNG')
    const url = canvas.toDataURL('image/png')
    check.width = check.height = canvas.width = canvas.height = 0
    if (!url.startsWith('data:image/png')) throw Error('无法生成标识，请换用较小的图片')
    return url
  } finally {
    decoded.close()
  }
}
