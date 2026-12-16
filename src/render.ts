import {
  keys,
  type Field,
  type EditKey,
  type Layer,
  type Photo,
  type Hit,
  type OutputSize,
  type Style,
} from './types'
import { fonts } from './presets'
import { resolveBrand, brandArtwork, isBrandArtwork } from './brands'

type Ctx = CanvasRenderingContext2D
const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), Math.max(lo, hi))
const px = (n: number) => Math.max(1, Math.round(n))
const percent = (n: number) => clamp(n / 100, 0, 1)

/** Compute borders in pixels on the oriented source before scaling to the output.
 * All additional aspect-ratio padding goes outside the finished photograph. */
function geometry(photo: Photo, size?: OutputSize) {
  const {
    width: w,
    height: h,
    style: { margins: m, frame },
  } = photo
  const edge = (n: number) => Math.round((w * Math.max(0, n)) / 100)
  const sides = frame === 'all' || frame === 'solid' || frame === 'blur'
  const l = sides ? edge(m.left) : 0,
    r = sides ? edge(m.right) : 0
  const t = sides || frame === 'bars' ? edge(m.top) : 0
  const b = frame === 'none' ? 0 : edge(m.bottom)
  const boxW = w + l + r,
    boxH = h + t + b
  let outerW = boxW,
    outerH = boxH
  const ratio =
    size?.mode === 'custom'
      ? size.width / size.height
      : size?.ratio === '3:4'
        ? 0.75
        : size?.ratio === '1:1'
          ? 1
          : size?.ratio === '16:9'
            ? 16 / 9
            : 0
  if (ratio > 0) {
    if (boxW / boxH > ratio) outerH = boxW / ratio
    else outerW = boxH * ratio
  }
  const factor = size?.mode === 'long' ? size.long / Math.max(outerW, outerH) : 1
  const width = px(size?.mode === 'custom' ? size.width : outerW * factor)
  const height = px(size?.mode === 'custom' ? size.height : outerH * factor)
  // A 2000-unit image width keeps text metrics identical for thumbnails and full-size output.
  const u = 2000 / w
  return {
    width,
    height,
    W: outerW * u,
    H: outerH * u,
    x: (l + (outerW - boxW) / 2) * u,
    y: (t + (outerH - boxH) / 2) * u,
    w: 2000,
    h: h * u,
    b: b * u,
    t: t * u,
    l: l * u,
    r: r * u,
  }
}

export function dimensions(photo: Photo, size?: OutputSize) {
  const { width, height } = geometry(photo, size)
  return { width, height }
}

export function sourceOffset(photo: Photo) {
  const g = geometry(photo)
  return {
    x: ((g.x + g.w / 2 - g.W / 2) * g.width) / g.W,
    y: ((g.y + g.h / 2 - g.H / 2) * g.height) / g.H,
  }
}

// Only raster data URLs are accepted here. SVGs are sanitized and rasterized on import.
const assets = new Map<string, Promise<HTMLImageElement>>()
function image(url: string) {
  if (!url) return
  const key = url.replace(/#ink$/, '')
  if (!/^data:image\/(?:png|webp|jpeg);base64,/i.test(key) && !isBrandArtwork(key))
    throw Error('标识必须是本地图像')
  let pending = assets.get(key)
  if (!pending) {
    pending = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => {
        assets.delete(key)
        reject(Error('标识或签名图像无法读取'))
      }
      img.src = key
    })
    if (assets.size >= 12) assets.delete(assets.keys().next().value!)
    assets.set(key, pending)
  }
  return pending
}

function tinted(img: HTMLImageElement, color?: string) {
  if (!color) return img
  const layer = document.createElement('canvas')
  layer.width = img.naturalWidth
  layer.height = img.naturalHeight
  const ctx = layer.getContext('2d')!
  ctx.drawImage(img, 0, 0)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, layer.width, layer.height)
  return layer
}

/** Separable, clamped box filters avoid transparent edges and Safari filter differences.
 * The blurred backdrop alone uses a small buffer, even during a large export. */
function soften(buffer: ImageData, radius: number) {
  const { width: w, height: h, data } = buffer
  const copy = new Uint8ClampedArray(data.length)
  function pass(
    from: Uint8ClampedArray,
    to: Uint8ClampedArray,
    count: number,
    length: number,
    step: number,
    stride: number,
  ) {
    for (let j = 0; j < count; j++) {
      for (let c = 0; c < 3; c++) {
        const start = j * stride + c
        const at = (i: number) => from[start + clamp(i, 0, length - 1) * step]
        let sum = 0
        for (let i = -radius; i <= radius; i++) sum += at(i)
        for (let i = 0; i < length; i++) {
          to[start + i * step] = sum / (2 * radius + 1)
          sum += at(i + radius + 1) - at(i - radius)
        }
      }
    }
  }
  for (let i = 0; i < 3; i++) {
    pass(data, copy, h, w, 4, w * 4)
    pass(copy, data, w, h, w * 4, 4)
  }
}

const blurCache = new WeakMap<HTMLCanvasElement, { key: string; buffer: HTMLCanvasElement; color: string }>()
function ambient(photo: Photo, W: number, H: number, foot: number, background: string) {
  const {
    preview,
    style: { blur },
  } = photo
  const key = [W, H, foot, background, blur, photo.style.autoColor].join('/')
  const saved = blurCache.get(preview)
  if (saved?.key === key) return saved
  const buffer = document.createElement('canvas')
  const k = (blur === 0 ? 1200 : 420) / Math.max(W, H)
  const w = (buffer.width = px(W * k)),
    h = (buffer.height = px(H * k))
  const ctx = buffer.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = background
  ctx.fillRect(0, 0, w, h)
  const scale = Math.max(w / preview.width, h / preview.height)
  const dw = preview.width * scale,
    dh = preview.height * scale
  ctx.drawImage(preview, (w - dw) / 2, (h - dh) / 2, dw, dh)
  if (!photo.style.autoColor) {
    ctx.globalAlpha = 0.32
    ctx.fillRect(0, 0, w, h)
    ctx.globalAlpha = 1
  }
  const pixels = ctx.getImageData(0, 0, w, h)
  if (blur > 0) {
    soften(pixels, Math.max(1, Math.round((w * blur) / 1500)))
    ctx.putImageData(pixels, 0, 0)
  }
  const row = clamp(Math.round(foot * k), 0, h - 1)
  const color =
    '#' +
    [0, 1, 2]
      .map((channel) => {
        let sum = 0
        for (let i = 0; i < w; i++) sum += pixels.data[4 * (row * w + i) + channel]
        return Math.round(sum / w)
          .toString(16)
          .padStart(2, '0')
      })
      .join('')
  const result = { key, buffer, color }
  blurCache.set(preview, result)
  return result
}

function lightBackground(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v < 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18
}

const units: Partial<Record<Field, (text: string) => string>> = {
  focal: (v) => (/mm|毫米/i.test(v) ? v : v + 'mm'),
  equiv: (v) => '等效 ' + (/mm|毫米/i.test(v) ? v : v + 'mm'),
  aperture: (v) => (/^f/i.test(v) ? v : 'f/' + v),
  shutter: (v) => (/[s″"秒]$/i.test(v) ? v : v + 's'),
  iso: (v) => (/^ISO/i.test(v) ? v : 'ISO ' + v),
}

// Carry the source field through formatting. A displayed value can occur twice
// or include spaces, so parsing the final string would give ambiguous targets.
type Segment = { key: EditKey; start: number; end: number }
function joinFields(values: [EditKey, string][], separator: string) {
  let text = ''
  const segments: Segment[] = []
  for (const [key, value] of values) {
    if (!value) continue
    if (text) text += separator
    const start = text.length
    text += value
    segments.push({ key, start, end: text.length })
  }
  return { text, segments }
}

function metadata(photo: Photo) {
  const { meta, style } = photo
  const active = [...new Set([...style.order, ...keys])].filter(
    (k) => style.visible.includes(k) && meta[k]?.trim(),
  )
  const data = (k: Field) => units[k]?.(meta[k].trim()) ?? meta[k].trim()
  const details: Field[] = ['date', 'location', 'dimensions', 'orientation']
  const equipment: Field[] = ['make', 'model', 'lens']
  const camera = active.filter((k) => equipment.includes(k))
  const hasBrandPrefix =
    camera.includes('make') &&
    camera.includes('model') &&
    meta.model
      .trim()
      .toLowerCase()
      .startsWith(meta.make.trim().toLowerCase() + ' ')
  if (hasBrandPrefix) camera.splice(camera.indexOf('make'), 1)
  function split(items: Field[], sub: Field[], space: string) {
    const i = items.findIndex((k) => sub.includes(k) !== sub.includes(items[0]))
    const first = i > -1 ? items.slice(0, i) : items
    const next = i > -1 ? items.slice(i) : []
    return [first, next].map((row) => {
      const fields: [EditKey, string][] = []
      for (const key of row) {
        const text = data(key)
        if (key === 'model' && hasBrandPrefix) {
          const n = meta.make.trim().length
          fields.push(['make', text.slice(0, n)], ['model', text.slice(n + 1)])
        } else fields.push([key, text])
      }
      return joinFields(fields, space)
    })
  }
  const params = active.filter((k) => !equipment.includes(k))
  return { camera: split(camera, ['lens'], ' '), params: split(params, details, '   '), paramsKeys: params, data }
}

type Align = 'left' | 'center' | 'right'
type Slot = { left: number; cy: number; width: number; align: Align; height?: number }
type Line = {
  text: string
  key?: EditKey
  segments?: Segment[]
  size: number
  color?: string
  font?: string
  weight?: number
  space?: number
  stretch?: number
  stroke?: number
  italic?: boolean
  img?: HTMLImageElement
  tint?: string
}
type Rect = { x: number; y: number; w: number; h: number }

function setText(ctx: Ctx, style: Style, line: Line, sz: number) {
  const weight = clamp(line.weight ?? style.weight, 100, 900)
  ctx.font = (line.italic ? 'italic ' : '') + weight + ' ' + sz + 'px ' + (line.font || style.font)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  if ('letterSpacing' in ctx) ctx.letterSpacing = sz * (line.space ?? style.spacing) + 'px'
}

const pendingDraw = new WeakMap<HTMLCanvasElement, object>()
const rendered = new WeakMap<HTMLCanvasElement, Hit[]>()

/** Preview, preset cards and exports use the same layout, including the hit rectangles. */
export async function render(
  canvas: HTMLCanvasElement,
  photo: Photo,
  source: CanvasImageSource,
  size?: OutputSize,
  maxEdge?: number,
  region?: { x: number; y: number; width: number; height: number },
): Promise<Hit[]> {
  const s = photo.style
  const request = {}
  pendingDraw.set(canvas, request)
  const brand = s.show.logo ? resolveBrand(photo) : undefined
  const logoUrl = brand ? brandArtwork(brand, s.logoColor) : s.logo
  const [logoImg, signImg] = await Promise.all([
    image(s.show.logo ? logoUrl : ''),
    image(s.show.signature ? s.signatureImage : ''),
  ])
  if (pendingDraw.get(canvas) !== request) return rendered.get(canvas) ?? []
  const g = geometry(photo, size)
  const { x, y, w, h, W, H, b } = g
  // Pixel inspection draws only the visible region at native resolution.
  // This is a display optimization. Exports always use the whole output geometry.
  const tile = region || { x: 0, y: 0, width: g.width, height: g.height }
  const ratio = maxEdge ? Math.min(1, maxEdge / Math.max(tile.width, tile.height)) : 1
  const outW = px(tile.width * ratio),
    outH = px(tile.height * ratio)
  if (!Number.isFinite(outW * outH) || outW > 65535 || outH > 65535 || outW * outH > 268435456) {
    throw Error('画布超出浏览器可用范围，请调小长边或边距')
  }
  if (canvas.width !== outW) canvas.width = outW
  if (canvas.height !== outH) canvas.height = outH
  const ctx = canvas.getContext('2d')
  if (!ctx || ctx.isContextLost?.()) throw Error('浏览器没有足够的可用内存，请缩小输出尺寸')
  const ax = outW / tile.width,
    ay = outH / tile.height
  ctx.setTransform((ax * g.width) / W, 0, 0, (ay * g.height) / H, -tile.x * ax, -tile.y * ay)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.clearRect(0, 0, W, H)
  const hits: Hit[] = []
  const kind = s.kind
  const bg = (s.autoColor && photo.dominant) || s.background
  const foot = b > 0 ? y + h + b / 2 : y + h - Math.min(h * 0.12, 127)
  let sampled = b > 0 ? bg : photo.dominant
  if (s.frame !== 'none' || W > w || H > h) {
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, W, H)
    if (s.frame === 'blur') {
      const blur = ambient(photo, W, H, foot, bg)
      ctx.drawImage(blur.buffer, 0, 0, W, H)
      sampled = blur.color
    }
  }
  // Never crop the source or spend any of its height on the footer.
  ctx.drawImage(source, x, y, w, h)
  const light = lightBackground(sampled)
  const ink = s.autoText ? (light ? '#101010' : '#ffffff') : s.color
  const muted = s.autoText ? (light ? '#101010c7' : '#ffffffd9') : s.secondary
  const scale = s.scale / 100
  const sizeScale = s.size / 100
  const alpha = percent(s.opacity)
  const body = Math.max(300, s.weight - 200)
  const { camera, params, paramsKeys, data } = metadata(photo)
  const frameHeight = b > 0 ? b * 0.86 : Math.min(h * 0.26, 300)
  const outerPad = 68
  const insetL = Math.max(0, outerPad - g.l)
  const insetR = Math.max(0, outerPad - g.r)
  const left = x + insetL,
    right = x + w - insetR
  const center = x + w / 2
  const slot = (a: number, end: number, align: Align, cy = foot, height = frameHeight): Slot => ({
    left: a,
    width: Math.max(1, end - a),
    align,
    cy,
    height,
  })

  /** Fit each row independently, then place the entire layer by its visible center. */
  function block(layer: Layer, lines: Line[], place: Slot, opacity = alpha): Rect | undefined {
    if (!ctx || !s.show[layer] || opacity <= 0) return
    const pin = s.positions[layer]
    const grown = (s.sizes?.[layer] ?? 100) / 100
    const align = layer === 'logo' || s.align === 'auto' ? place.align : s.align
    const isText = layer !== 'logo'
    // A resized layer keeps the slot's fit limits, scaled with it, so clamped rows scale too.
    const maxWidth = Math.min(W * 0.985, place.width * grown)
    const maxHeight = Math.min(H * 0.985, (place.height ?? H) * grown)
    const rows = lines
      .filter((line) => line.img || line.text.trim())
      .map((line) => {
        const wanted = line.size * scale * grown * (isText && !line.img ? sizeScale : 1)
        if (line.img) {
          const aspect = line.img.naturalWidth / line.img.naturalHeight
          const high = Math.min(wanted, maxWidth / aspect)
          return { line, sz: high, wide: high * aspect, high, ascent: 0 }
        }
        setText(ctx, s, line, wanted)
        const metrics = ctx.measureText(line.text)
        const full = Math.max(1, metrics.width * (line.stretch ?? 1))
        const k = Math.min(1, maxWidth / full)
        const ascent = metrics.actualBoundingBoxAscent || wanted * 0.75
        const descent = metrics.actualBoundingBoxDescent || 0
        return {
          line,
          sz: wanted * k,
          wide: full * k,
          high: Math.max(wanted * 0.72, ascent + descent) * k,
          ascent: (ascent + Math.max(0, wanted * 0.72 - ascent - descent) / 2) * k,
        }
      })
    if (!rows.length) return
    const gap = Math.max(...rows.map((row) => row.sz)) * Math.max(0, s.lineHeight - 0.94)
    const contentH = rows.reduce((sum, row) => sum + row.high, 0) + gap * (rows.length - 1)
    const shrink = Math.min(1, maxHeight / Math.max(0.01, contentH))
    const width = Math.max(...rows.map((row) => row.wide)) * shrink
    const height = contentH * shrink
    const f = align === 'left' ? 0 : align === 'center' ? 0.5 : 1
    const defaultX = place.left + (place.width - width) * f
    // Positions belong to the editor's canvas, before optional social-format padding.
    const a = pin ? x - g.l + pin.x * (w + g.l + g.r) - width / 2 : defaultX
    const top = (pin ? y - g.t + pin.y * (h + g.t + g.b) : place.cy) - height / 2
    const rect = { x: clamp(a, 0, W - width), y: clamp(top, 0, H - height), w: width, h: height }
    ctx.save()
    ctx.globalAlpha = opacity
    ctx.translate(rect.x, rect.y)
    ctx.scale(shrink, shrink)
    const targets: NonNullable<Hit['targets']> = []
    let down = 0
    for (const { line, sz, wide, high, ascent } of rows) {
      const dx = (width / shrink - wide) * f
      const addTarget = (key: EditKey, start: number, end: number) => {
        if (end <= start) return
        targets.push({
          key,
          x: (rect.x + (dx + (start + end) / 2) * shrink) / W,
          y: (rect.y + (down + high / 2) * shrink) / H,
          w: ((end - start) * shrink) / W,
          h: (high * shrink) / H,
        })
      }
      if (line.key) addTarget(line.key, 0, wide)
      if (line.img) {
        const art = tinted(line.img, line.tint)
        ctx.drawImage(art, dx, down, wide, high)
        if (art instanceof HTMLCanvasElement) art.width = art.height = 1
      } else {
        ctx.save()
        ctx.translate(dx, down + ascent)
        ctx.scale(line.stretch ?? 1, 1)
        setText(ctx, s, line, sz)
        if (line.segments?.length) {
          // Measure prefixes in the same font and letter spacing used for paint.
          // Project them into the final fitted row for aligned and dragged layers.
          const length = ctx.measureText(line.text).width
          const offset = (index: number) => {
            if (!index) return 0
            if (index === line.text.length) return wide
            return clamp((ctx.measureText(line.text.slice(0, index)).width / Math.max(1, length)) * wide, 0, wide)
          }
          for (const seg of line.segments) addTarget(seg.key, offset(seg.start), offset(seg.end))
        }
        ctx.fillStyle = line.color || ink
        if (line.stroke) {
          ctx.strokeStyle = ctx.fillStyle
          ctx.lineWidth = line.stroke * sz
          ctx.strokeText(line.text, 0, 0)
        }
        ctx.fillText(line.text, 0, 0)
        ctx.restore()
      }
      down += high + gap
    }
    ctx.restore()
    hits.push({
      layer,
      x: (rect.x + rect.w / 2) / W,
      y: (rect.y + rect.h / 2) / H,
      w: rect.w / W,
      h: rect.h / H,
      targets,
    })
    // Sibling layers follow the original slot. Dragging one layer must not move others.
    return { ...rect, x: defaultX, y: place.cy - height / 2 }
  }

  function rule(at: number, cy: number, length: number) {
    if (!ctx || !s.divider) return
    ctx.save()
    ctx.globalAlpha = alpha * 0.36
    ctx.fillStyle = muted
    ctx.fillRect(at - 1, cy - length / 2, 2.1, length)
    ctx.restore()
  }

  function logo(place: Slot, large = false) {
    const color = s.logoColor === 'black' ? '#000000' : s.logoColor === 'white' ? '#ffffff' : undefined
    const multiplier = ((large ? 1.68 : 1) * s.logoSize) / 100
    const line: Line = logoImg
      ? {
          text: '',
          img: logoImg,
          key: 'logo',
          tint: brand ? undefined : color,
          size: (brand ? Math.min(98, (258 * logoImg.naturalHeight) / logoImg.naturalWidth) : 87) * multiplier,
        }
      : {
          text: photo.meta.make.trim(),
          key: 'logo',
          color: color || ink,
          size: 56 * multiplier,
          weight: 650,
          font: fonts['无衬线体'],
        }
    return block('logo', [line], place, percent(s.logoOpacity) * alpha)
  }

  function cameraText(place: Slot, sz = 56, sub = 34) {
    return block(
      'camera',
      [
        { ...camera[0], size: sz },
        { ...camera[1], size: sub, color: muted, weight: body },
      ],
      place,
    )
  }
  function settings(place: Slot, sz = 40, sub = 33) {
    return block(
      'params',
      [
        { ...params[0], size: sz },
        { ...params[1], size: sub, color: muted, weight: body },
      ],
      place,
    )
  }

  const stem = photo.name.replace(/\.[^.]+$/, '')
  const title = s.title || (kind === 'magazine' || kind === 'cinema' ? stem : '')
  const credit = joinFields(
    [
      ['copyright', s.copyright],
      ['social', s.social],
    ],
    '   ',
  )
  const hasSign = s.show.signature && Boolean(s.photographer || signImg || credit.text)
  const hasTitle = s.show.title && Boolean(title || s.subtitle || s.customText || s.filmNo)
  function heading(place: Slot, sz = 64) {
    return block(
      'title',
      [
        { text: title, key: 'title', size: sz },
        {
          text: s.subtitle,
          key: 'subtitle',
          size: sz * 0.46,
          color: muted,
          weight: body,
          space: s.spacing + 0.12,
        },
        { text: s.customText, key: 'customText', size: sz * 0.6, color: ink, weight: body },
      ],
      place,
    )
  }
  function signature(place: Slot, sz = 69) {
    const scale = s.signatureSize / 100
    const textLine: Line = {
      text: s.photographer,
      key: 'photographer',
      size: sz * scale,
      color: s.signatureColor,
      font: s.font,
    }
    const lines: Line[] = signImg
      ? [
          {
            text: '',
            img: signImg,
            key: 'signatureImage',
            size: sz * scale * 1.54,
            tint: s.signatureImage.endsWith('#ink') ? s.signatureColor : undefined,
          },
        ]
      : [textLine]
    lines.push({
      ...credit,
      size: Math.min(33, sz * 0.75) * scale,
      color: s.signatureColor,
      weight: body,
      font: kind === 'signature' ? fonts['无衬线体'] : s.font,
    })
    return block('signature', lines, place, percent(s.signatureOpacity) * alpha)
  }

  const photoTop = y + Math.min(h * 0.15, 135)
  const photoBottom = y + h - Math.min(h * 0.14, 144)
  const innerL = x + 78,
    innerR = x + w - 78
  const inside = Math.min(h * 0.25, 265)
  const splitY = Math.min(b ? b * 0.19 : 46, 74)
  const half = frameHeight * 0.47
  const cameraOn = s.show.camera && camera[0].text
  const paramsOn = s.show.params && params[0].text
  const logoOn = s.show.logo && (logoImg || photo.meta.make?.trim())
  const stylesWithCredits = ['magazine', 'cinema', 'signature']
  if (kind === 'white' || kind === 'black') {
    const rightText = settings(slot(right - (cameraOn ? 762 : 1130), right, 'right'))
    const split = rightText ? rightText.x - 48 : center + 240
    const logoEnd = kind === 'black' ? Math.min(center + 158, split - 32) : split - 48
    const logoRect = logo(slot(Math.max(left, logoEnd - 380), logoEnd, 'right'))
    const stop = logoRect ? logoRect.x - 43 : rightText ? split - 48 : right
    const cameraEnd = !logoOn && s.divider && paramsOn ? Math.min(center - 44, stop) : stop
    cameraText(slot(left, Math.max(left + 380, cameraEnd), 'left'))
    if (paramsOn && (cameraOn || logoOn) && !s.positions.params && !s.positions.logo && !s.positions.camera) {
      rule(logoOn ? split : (left + right) / 2, foot, Math.min(92 * scale, frameHeight))
    }
  } else if (kind === 'camera') {
    const mark = logo(slot(left, left + 484, 'left'), true)
    const start = mark ? mark.x + mark.w + 92 : left
    const info = settings(slot(right - 704, right, 'right'), 40, 33)
    cameraText(slot(start, info ? info.x - 48 : right, 'left'), 46, 31)
    if (mark && (cameraOn || paramsOn) && !s.positions.logo)
      rule(start - 46, foot, Math.min(100 * scale, frameHeight))
  } else if (kind === 'cinema' || kind === 'magazine') {
    const mag = kind === 'magazine'
    const align = mag ? 'right' : 'left'
    const headlineEnd = center + (mag ? 215 : -85)
    const paramsStart = center + (mag ? 245 : 45)
    const twoLeft = !mag && hasSign && hasTitle
    const twoRight = mag && hasSign && paramsOn
    heading(
      slot(left, headlineEnd, 'left', foot - (twoLeft ? splitY : 0), twoLeft ? half : frameHeight),
      mag ? 99 : 54,
    )
    signature(
      slot(
        mag ? paramsStart : left,
        mag ? right : headlineEnd,
        align,
        foot + (twoLeft ? splitY : twoRight ? -splitY : 0),
        twoLeft || twoRight ? half : frameHeight,
      ),
      mag ? 47 : 32,
    )
    settings(
      slot(paramsStart, right, 'right', foot + (twoRight ? splitY : 0), twoRight ? half : frameHeight),
      mag ? 32 : 36,
      29,
    )
    if (paramsOn && hasTitle) rule((headlineEnd + paramsStart) / 2, foot, Math.min(frameHeight, 125 * scale))
    cameraText(slot(innerL, center - 20, 'left', photoTop, inside), 47)
    logo(slot(center + 40, innerR, 'right', photoTop, inside))
  } else if (kind === 'film') {
    const frameNo = joinFields(
      [
        ['filmNo', s.filmNo],
        ['title', title],
      ],
      '  /  ',
    )
    const caption = joinFields(
      [
        ['subtitle', s.subtitle],
        ['customText', s.customText],
      ],
      '  ',
    )
    const titleRect = block(
      'title',
      [
        { ...frameNo, size: 42, space: s.spacing + 0.06, color: muted },
        { ...caption, size: 29, weight: body },
      ],
      slot(left, left + 550, 'left'),
    )
    const date = paramsKeys.includes('date') ? data('date') : ''
    const stamp = block(
      'params',
      params.map(({ text, segments }) => {
        const dated = segments.find((segment) => segment.key === 'date')
        return dated
          ? {
              text:
                text.slice(0, dated.start) +
                date.replace(/^(\d{4})-(\d\d)-(\d\d)/, '$1.$2.$3') +
                text.slice(dated.end),
              segments,
              size: 42,
              color: muted,
              space: s.spacing + 0.036,
            }
          : { text, segments, size: date ? 30 : 36, color: ink, weight: body }
      }),
      slot(right - 760, right, 'right'),
    )
    const start = titleRect ? titleRect.x + titleRect.w + 65 : left
    cameraText(slot(start, stamp ? stamp.x - 42 : right, 'left'), 39, 30)
    if (titleRect && cameraOn && !s.positions.title) rule(start - 32, foot, 64 * scale)
    logo(slot(center + 120, innerR, 'right', photoTop, inside))
  } else if (kind === 'signature') {
    const signatureY = b ? foot : photoBottom
    const available = b ? frameHeight : inside
    signature(slot(center - 360, b ? right : innerR, 'right', signatureY, available), 108)
    cameraText(slot(b ? left : innerL, center - 390, 'left', signatureY, available), 45, 32)
    settings(slot(innerL, center - 30, 'left', photoTop, inside))
    logo(slot(center + 180, innerR, 'right', photoTop, inside))
    heading(slot(innerL, center, 'left', y + h / 2, inside))
    if (cameraOn && hasSign) rule(center - 360, signatureY, Math.min(88 * scale, available))
  } else {
    const two = cameraOn && paramsOn
    cameraText(slot(left, right, 'center', foot - (two ? splitY : 0), two ? half : frameHeight), 51, 32)
    settings(slot(left, right, 'center', foot + (two ? splitY : 0), two ? half : frameHeight), 33, 28)
    logo(slot(center + 120, innerR, 'right', photoTop, inside))
    if (two && s.divider && !s.positions.camera && !s.positions.params) {
      ctx.save()
      ctx.globalAlpha = alpha * 0.55
      ctx.fillStyle = muted
      ctx.fillRect(center - 140, foot, 280, 2)
      ctx.restore()
    }
  }
  if (!stylesWithCredits.includes(kind)) {
    signature(slot(center + 30, innerR, 'right', b ? photoBottom : y + h * 0.65, inside), 79)
    if (kind !== 'film') heading(slot(innerL, center + 25, 'left', photoTop, inside))
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  rendered.set(canvas, hits)
  return hits
}
