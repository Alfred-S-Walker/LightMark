import JSZip from 'jszip'
import { decodePhoto } from './media'
import { dimensions, render } from './render'
import type { ExportOptions, Photo, Progress } from './types'

const mime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

function safeStem(name: string) {
  const clean = name
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, '_')
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '')
  // Leave space for the extension and a deduplication suffix on common filesystems.
  let bytes = 0,
    result = ''
  for (const ch of clean) {
    const code = ch.codePointAt(0)!
    bytes += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4
    if (bytes > 220) break
    result += ch
  }
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(result) ? '_' + result : result
}

export function filename(photo: Photo, options: ExportOptions, index: number) {
  const date = photo.meta.date.match(/^(\d{4})[-.\/]?(\d\d)[-.\/]?(\d\d)/)
  const tokens: Record<string, string> = {
    name: photo.name.replace(/\.[^.]+$/, ''),
    author: photo.style.photographer.trim(),
    date: date ? date.slice(1).join('') : '',
    n: String(index + 1).padStart(3, '0'),
  }
  const pattern = (options.pattern.trim() || '{name}_LightMark').replace(/\.(jpg|jpeg|png|webp)$/i, '')
  const stem = pattern.replace(/\{(name|author|date|n)\}/g, (_, token: string) => tokens[token])
  return (safeStem(stem) || 'LightMark_' + tokens.n) + '.' + options.format
}

function uniqueName(name: string, used: Set<string>) {
  let candidate = name
  let number = 2
  while (used.has(candidate.normalize().toLowerCase())) {
    candidate = name.replace(/(\.[^.]+)$/, '_' + number++ + '$1')
  }
  used.add(candidate.normalize().toLowerCase())
  return candidate
}

function encode(canvas: HTMLCanvasElement, options: ExportOptions): Promise<Blob> {
  const type = mime[options.format]
  const quality = Math.min(100, Math.max(1, options.quality)) / 100
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob?.size) reject(Error('图片编码失败，请减小导出尺寸或释放内存'))
        else if (blob.type !== type)
          reject(Error('浏览器不支持 ' + options.format.toUpperCase() + ' 编码，请更换导出格式'))
        else resolve(blob)
      },
      type,
      quality,
    )
  })
}

async function renderFile(photo: Photo, options: ExportOptions, signal: AbortSignal) {
  const { width, height } = dimensions(photo, options)
  const side = Math.max(width, height)
  if (!(width > 0 && height > 0 && Number.isFinite(side))) throw Error('导出尺寸无效')
  if (options.format === 'webp' && side > 16383)
    throw Error('WebP 单边最大为 16383 像素，请缩小尺寸或换用其他格式')
  if (side > 65535 || width * height > 268435456) throw Error('超出画布容量，请选择较小的长边或自定义尺寸')
  const canvas = document.createElement('canvas')
  try {
    const original = await decodePhoto(photo.file)
    try {
      signal.throwIfAborted()
      await render(canvas, photo, original.source, options)
    } finally {
      // Free the decoded photo before the encoder allocates its own buffer.
      original.close()
    }
    signal.throwIfAborted()
    if (canvas.width !== width || canvas.height !== height) throw Error('浏览器无法创建目标画布，请减小导出尺寸')
    // Canvas exports contain only pixels. Never append the source EXIF or GPS.
    return await encode(canvas, options)
  } finally {
    canvas.width = canvas.height = 0
  }
}

// JSZip normally retains every source ArrayBuffer until generateAsync finishes.
// Assemble its single-entry STORE archives incrementally. Only the current file
// is in JavaScript memory. Previous images are immutable Blob slices plus small
// central directory records. All records, Unicode names and CRCs come from JSZip.
class BatchArchive {
  private entries: Blob[] = []
  private records: ArrayBuffer[] = []
  private offset = 0
  private recordBytes = 0

  async add(name: string, image: Blob) {
    const packed = await new JSZip().file(name, image).generateAsync({
      type: 'blob',
      compression: 'STORE',
      streamFiles: false,
    })
    const end = new DataView(await packed.slice(-22).arrayBuffer())
    const bytes = end.getUint32(12, true)
    const localSize = end.getUint32(16, true)
    if (end.getUint32(0, true) !== 0x06054b50 || localSize + bytes + 22 !== packed.size)
      throw Error('无法生成有效的 ZIP 文件')
    if (this.entries.length >= 65534 || this.offset + this.recordBytes + packed.size >= 0xffffffff)
      throw Error('ZIP 已达到容量上限，请分批导出')
    const record = await packed.slice(localSize, localSize + bytes).arrayBuffer()
    const view = new DataView(record)
    if (view.getUint32(0, true) !== 0x02014b50) throw Error('ZIP 文件目录无效')
    view.setUint32(42, this.offset, true)
    this.entries.push(packed.slice(0, localSize))
    this.records.push(record)
    this.offset += localSize
    this.recordBytes += bytes
  }

  finish() {
    const end = new DataView(new ArrayBuffer(22))
    end.setUint32(0, 0x06054b50, true)
    end.setUint16(8, this.entries.length, true)
    end.setUint16(10, this.entries.length, true)
    end.setUint32(12, this.recordBytes, true)
    end.setUint32(16, this.offset, true)
    return new Blob([...this.entries, ...this.records, end.buffer], { type: 'application/zip' })
  }
}

function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  const url = URL.createObjectURL(blob)
  a.href = url
  a.download = name
  a.style.display = 'none'
  document.body.append(a)
  try {
    a.click()
  } finally {
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
}

export async function exportPhotos(
  photos: Photo[],
  options: ExportOptions,
  progress: (p: Progress) => void,
  signal: AbortSignal,
): Promise<Progress> {
  const total = photos.length
  const errors: string[] = []
  const used = new Set<string>()
  const zip = total > 1 ? new BatchArchive() : undefined
  let done = 0
  const report = (phase: string) => {
    const current = { phase, done, total, errors: [...errors] }
    progress(current)
    return current
  }
  if (!total) throw Error('请先选择要导出的照片')
  report('准备导出')
  await document.fonts.ready
  for (let i = 0; i < total; i++) {
    if (signal.aborted) return report('已取消')
    const photo = photos[i]
    report('正在渲染 ' + (i + 1) + ' / ' + total)
    try {
      const blob = await renderFile(photo, options, signal)
      if (signal.aborted) return report('已取消')
      const name = uniqueName(filename(photo, options, i), used)
      if (zip) {
        report('正在打包 ' + (i + 1) + ' / ' + total)
        await zip.add(name, blob)
      } else download(blob, name)
    } catch (error) {
      if (signal.aborted) return report('已取消')
      errors.push(photo.name + ' · ' + (error instanceof Error ? error.message : '导出失败'))
    }
    done++
    // Give the UI and garbage collector a turn between high-resolution decodes.
    if (zip) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  if (signal.aborted) return report('已取消')
  if (done === errors.length) return report('导出失败')
  if (zip) {
    report('正在生成 ZIP')
    download(zip.finish(), 'LightMark_' + (done - errors.length) + '.zip')
  }
  return report('导出完成')
}
