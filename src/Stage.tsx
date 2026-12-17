import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { PointerEvent as PE } from 'react'
import { Minus, Plus, Maximize, Minimize, ChevronDown, Scan, ImagePlus, Check, Scaling } from 'lucide-react'
import { render, dimensions, sourceOffset } from './render'
import { decodePhoto } from './media'
import type { Photo, Hit, Style, Point, OutputSize, EditKey, EditTarget, Sel } from './types'

export function Print({ photo, size, edge = 460 }: { photo: Photo; size?: OutputSize; edge?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let valid = true
    const buffer = document.createElement('canvas')
    render(buffer, photo, photo.preview, size, edge)
      .then(() => {
        const c = ref.current
        if (valid && c) {
          c.width = buffer.width
          c.height = buffer.height
          c.getContext('2d')?.drawImage(buffer, 0, 0)
        }
      })
      .catch(() => {})
      .finally(() => {
        buffer.width = buffer.height = 0
      })
    return () => {
      valid = false
    }
  }, [photo, size, edge])
  return <canvas ref={ref} aria-label="水印缩略图" />
}
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const threshold = 4 // screen pixels before a press counts as a drag

type SelRect = { x: number; y: number; w: number; h: number } // center and size as fractions of the canvas
const rect = ({ x, y, w, h }: Point & { w: number; h: number }): SelRect => ({ x, y, w, h })
// Corner handles scale a layer uniformly around the opposite corner.
const corners = ['nw', 'ne', 'se', 'sw'] as const
type Corner = (typeof corners)[number]
const cursors: Record<Corner, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' }
const sizeRange = [20, 400] as const
const boxStyle = (r: SelRect) => ({
  left: (r.x - r.w / 2) * 100 + '%',
  top: (r.y - r.h / 2) * 100 + '%',
  width: r.w * 100 + '%',
  height: r.h * 100 + '%',
})
// 2px matches the frame's outline offset, so each handle centers on an outline corner.
const handles: Record<Corner, CSSProperties> = {
  nw: { left: -2, top: -2, transform: 'translate(-50%, -50%)' },
  ne: { right: -2, top: -2, transform: 'translate(50%, -50%)' },
  se: { right: -2, bottom: -2, transform: 'translate(50%, 50%)' },
  sw: { left: -2, bottom: -2, transform: 'translate(-50%, 50%)' },
}
const handle = (e: { target: EventTarget | null }) =>
  (e.target as Element).closest<HTMLElement>('[data-corner]')?.dataset.corner as Corner | undefined
type HitResult = { layer: Hit; target?: EditTarget } // the layer under a pointer and its closest word
type Props = {
  photo: Photo
  compare: boolean
  full: boolean
  onFull: () => void
  patch: (s: Partial<Style>, key?: string) => void
  notify: (s: string) => void
  onEdit: (key: EditKey) => void
  sel?: Sel
  onPick: (sel?: Sel) => void
}
export function Stage({ photo, compare, full, onFull, patch, notify, onEdit, sel, onPick }: Props) {
  const area = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    detail = useRef<HTMLCanvasElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 }),
    [zoom, setZoom] = useState<number | null>(null),
    [pan, setPan] = useState({ x: 0, y: 0 })
  const [menu, setMenu] = useState(false),
    [moving, setMoving] = useState(''),
    [snap, setSnap] = useState({ x: false, y: false }),
    [resize, setResize] = useState<Corner>()
  const [fine, setFine] = useState<Awaited<ReturnType<typeof decodePhoto>>>()
  const [hover, setHover] = useState<EditTarget>()
  // The picked field or layer, and the whole layer that the handles resize.
  const [selBox, setSelBox] = useState<{ target?: SelRect; frame?: SelRect }>({})
  const selRef = useRef<Sel | undefined>(undefined)
  selRef.current = sel
  // One pointer drives a gesture: panning, dragging a layer or resizing from a corner handle.
  const pointer = useRef<number | undefined>(undefined)
  const hits = useRef<Hit[]>([]),
    start = useRef({
      x: 0,
      y: 0,
      pan,
      hit: undefined as Hit | undefined,
      under: undefined as HitResult | undefined,
      target: undefined as EditTarget | undefined,
      moved: false,
      at: 0,
      zoom: 1,
      corner: undefined as Corner | undefined,
      size: 100,
      box: undefined as undefined | Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
    })
  const composed = dimensions(photo)
  const size = compare ? { width: photo.width, height: photo.height } : composed
  const pad = Math.max(48, Math.min(94, box.w * 0.105))
  const fit = Math.max(0.001, Math.min((box.w - pad) / composed.width, (box.h - 46) / composed.height))
  const factor = zoom ?? fit
  const offset = compare ? sourceOffset(photo) : { x: 0, y: 0 }
  const shiftX = pan.x + offset.x * factor,
    shiftY = pan.y + offset.y * factor
  const width = size.width * factor,
    height = size.height * factor
  const needsFine =
    !!zoom &&
    zoom * Math.max(photo.width, photo.height) * devicePixelRatio >
      Math.max(photo.preview.width, photo.preview.height) * 1.1
  useLayoutEffect(() => {
    const obs = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }))
    obs.observe(area.current!)
    return () => obs.disconnect()
  }, [])
  useEffect(() => {
    let active = true,
      d: Awaited<ReturnType<typeof decodePhoto>> | undefined
    if (needsFine) {
      const timer = setTimeout(
        () =>
          decodePhoto(photo.file)
            .then((v) => {
              if (!active) v.close()
              else {
                d = v
                setFine(v)
              }
            })
            .catch(() => notify('无法加载原图细节，当前显示缩放预览')),
        140,
      )
      return () => {
        clearTimeout(timer)
        active = false
        d?.close()
        setFine(undefined)
      }
    }
  }, [needsFine, photo.file])
  useLayoutEffect(() => {
    let alive = true
    setHover(undefined)
    const frame = requestAnimationFrame(async () => {
      const temp = document.createElement('canvas')
      try {
        const src = photo.preview
        let zones: Hit[] = []
        const limit = 2400
        if (compare) {
          const sc = Math.min(1, limit / Math.max(photo.width, photo.height), photo.preview.width / photo.width)
          temp.width = Math.round(photo.width * sc)
          temp.height = Math.round(photo.height * sc)
          temp.getContext('2d')!.drawImage(src, 0, 0, temp.width, temp.height)
        } else zones = await render(temp, photo, src, undefined, limit)
        if (!alive || !canvas.current) return
        const c = canvas.current
        hits.current = zones
        c.width = temp.width
        c.height = temp.height
        c.getContext('2d')!.drawImage(temp, 0, 0)
        // The selection follows the element across renders and drags.
        const pick = selRef.current
        if (pick) {
          const zone = zones.find((z) => z.layer === pick.layer)
          const target = zone?.targets?.find((t) => t.key === pick.key)
          setSelBox({ frame: zone && rect(zone), target: target && rect(target) })
        }
      } catch (e) {
        if (alive) notify(e instanceof Error ? e.message : '预览渲染失败')
      } finally {
        temp.width = temp.height = 0
      }
    })
    return () => {
      alive = false
      cancelAnimationFrame(frame)
    }
  }, [photo, compare])
  useLayoutEffect(() => {
    if (!fine || !detail.current || !needsFine) return
    const tile = detail.current
    const x = Math.max(0, Math.floor(((width - box.w) / 2 - shiftX - 48) / factor))
    const y = Math.max(0, Math.floor(((height - box.h) / 2 - shiftY - 64) / factor))
    const w = Math.min(size.width - x, Math.ceil((box.w + 96) / factor))
    const h = Math.min(size.height - y, Math.ceil((box.h + 128) / factor))
    if (w < 1 || h < 1) return
    let valid = true
    const job = requestAnimationFrame(async () => {
      const tmp = document.createElement('canvas')
      try {
        if (compare) {
          const ratio = Math.min(1, 3650 / Math.max(w, h))
          tmp.width = Math.round(w * ratio)
          tmp.height = Math.round(h * ratio)
          tmp.getContext('2d')!.drawImage(fine.source, x, y, w, h, 0, 0, tmp.width, tmp.height)
        } else await render(tmp, photo, fine.source, undefined, 3650, { x, y, width: w, height: h })
        if (!valid) return
        tile.width = tmp.width
        tile.height = tmp.height
        tile.getContext('2d')!.drawImage(tmp, 0, 0)
        Object.assign(tile.style, {
          left: x * factor + 'px',
          top: y * factor + 'px',
          width: w * factor + 'px',
          height: h * factor + 'px',
        })
      } catch {
        if (valid) notify('当前设备无法显示原图细节，已保留缩放预览')
      } finally {
        tmp.width = tmp.height = 0
      }
    })
    return () => {
      valid = false
      cancelAnimationFrame(job)
    }
  }, [fine, needsFine, photo, compare, width, height, box, pan, factor])
  function reset() {
    setZoom(null)
    setPan({ x: 0, y: 0 })
    setMenu(false)
  }
  function capPan(p: Point, f: number) {
    const dx = Math.max(0, (size.width * f - box.w) / 2 + box.w * 0.33),
      dy = Math.max(0, (size.height * f - box.h) / 2 + box.h * 0.33)
    return { x: clamp(p.x, -dx, dx), y: clamp(p.y, -dy, dy) }
  }
  function magnify(to: number, x = 0, y = 0) {
    setHover(undefined)
    const v = clamp(to, Math.min(fit * 0.5, 0.05), Math.max(fit * 4, 5))
    setPan(capPan({ x: x - ((x - pan.x) * v) / factor, y: y - ((y - pan.y) * v) / factor }, v))
    setZoom(v)
    setMenu(false)
  }
  const wheel = useRef((_: WheelEvent) => {})
  wheel.current = (e) => {
    e.preventDefault()
    const r = area.current!.getBoundingClientRect()
    magnify(
      factor * Math.exp(clamp(-e.deltaY * 0.002, -0.7, 0.7)),
      e.clientX - r.left - r.width / 2,
      e.clientY - r.top - r.height / 2,
    )
  }
  useEffect(() => {
    const el = area.current!,
      fn = (e: WheelEvent) => wheel.current(e)
    el.addEventListener('wheel', fn, { passive: false })
    return () => el.removeEventListener('wheel', fn)
  }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        document.querySelector('dialog[open]') ||
        /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement)?.tagName)
      )
        return
      if (e.key === '0') reset()
      if (e.key === '1') magnify(1)
      if (e.key === '+' || e.key === '=') magnify(factor * 1.25)
      if (e.key === '-') magnify(factor / 1.25)
      if (e.key === 'Escape') setMenu(false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function hit(e: PE) {
    if (compare) return
    const r = canvas.current!.getBoundingClientRect(),
      x = (e.clientX - r.left) / r.width,
      y = (e.clientY - r.top) / r.height
    const padding = 5
    // Compare distances in screen pixels, keeping the individual values on a
    // shared line clickable even in a narrow portrait preview.
    let result: HitResult | undefined
    let best = padding + 0.01
    const gap = (t: { x: number; y: number; w: number; h: number }) =>
      Math.hypot(
        Math.max(0, Math.abs(x - t.x) - t.w / 2) * r.width,
        Math.max(0, Math.abs(y - t.y) - t.h / 2) * r.height,
      )
    for (let i = hits.current.length - 1; i >= 0; i--) {
      const layer = hits.current[i]
      if (gap(layer) > padding) continue
      result ??= { layer }
      for (const target of layer.targets ?? []) {
        const distance = gap(target)
        if (distance < best) {
          result = { layer, target }
          best = distance
          if (!distance) return result
        }
      }
    }
    return result
  }
  function down(e: PE<HTMLDivElement>) {
    if (e.button !== 0) return
    setMenu(false)
    setHover(undefined)
    e.currentTarget.setPointerCapture(e.pointerId)
    pointer.current = e.pointerId
    const pick = selRef.current,
      under = hit(e)
    // A corner handle resizes the selected layer. A tap still reaches the word beneath it.
    const corner = pick ? handle(e) : undefined
    const zone = pick && corner ? hits.current.find((z) => z.layer === pick.layer) : undefined
    const h = zone ?? under?.layer
    const r = zone ? canvas.current!.getBoundingClientRect() : undefined
    start.current = {
      x: e.clientX,
      y: e.clientY,
      at: performance.now(),
      pan,
      hit: h,
      under,
      target: under?.target,
      moved: false,
      zoom: factor,
      corner: zone && corner,
      size: h ? (photo.style.sizes?.[h.layer] ?? 100) : 100,
      box: r && { left: r.left, top: r.top, width: r.width, height: r.height },
    }
    setMoving(h?.layer || 'pan')
    setResize(zone && corner)
    // Pressing on a watermark element selects it; an empty press clears the selection.
    // A pressed handle leaves the selection alone until the gesture is known.
    if (zone) return
    if (under) {
      onPick({ layer: under.layer.layer, key: under.target?.key })
      setSelBox({ frame: rect(under.layer), target: under.target && rect(under.target) })
    } else {
      onPick(undefined)
      setSelBox({})
    }
  }
  function move(e: PE<HTMLDivElement>) {
    if (pointer.current !== e.pointerId) {
      const zone = hit(e)
      setHover(zone?.target)
      e.currentTarget.style.cursor = zone?.target ? 'pointer' : zone ? 'move' : 'grab'
      return
    }
    const a = start.current,
      dx = e.clientX - a.x,
      dy = e.clientY - a.y,
      h = a.hit
    if (!a.moved && Math.hypot(dx, dy) < threshold) return
    a.moved = true
    if (a.corner && h && a.box) {
      // The opposite corner stays fixed. The layer scales with the pointer's distance from it.
      const west = a.corner === 'nw' || a.corner === 'sw'
      const north = a.corner === 'nw' || a.corner === 'ne'
      const { width: bw, height: bh } = a.box
      const ax = (h.x + (west ? h.w / 2 : -h.w / 2)) * bw
      const ay = (h.y + (north ? h.h / 2 : -h.h / 2)) * bh
      const sx = a.x - a.box.left - ax
      const sy = a.y - a.box.top - ay
      const k = Math.hypot(sx + dx, sy + dy) / Math.max(1, Math.hypot(sx, sy))
      const size = clamp(a.size * k, sizeRange[0], sizeRange[1])
      const f = size / a.size
      const ox = ax / bw
      const oy = ay / bh
      patch(
        {
          sizes: { ...photo.style.sizes, [h.layer]: size },
          positions: { ...photo.style.positions, [h.layer]: { x: ox + f * (h.x - ox), y: oy + f * (h.y - oy) } },
        },
        'resize' + a.at,
      )
    } else if (h) {
      let x = h.x + dx / width,
        y = h.y + dy / height
      const sx = photo.style.snap && Math.abs(x - 0.5) * width < 8,
        sy = photo.style.snap && Math.abs(y - 0.5) * height < 8
      x = sx ? 0.5 : clamp(x, Math.min(0.5, h.w / 2), Math.max(0.5, 1 - h.w / 2))
      y = sy ? 0.5 : clamp(y, Math.min(0.5, h.h / 2), Math.max(0.5, 1 - h.h / 2))
      setSnap({ x: sx, y: sy })
      patch({ positions: { ...photo.style.positions, [h.layer]: { x, y } } }, 'drag' + a.at)
    } else setPan(capPan({ x: a.pan.x + dx, y: a.pan.y + dy }, factor))
  }
  function release(e: PE) {
    if (pointer.current !== e.pointerId) return
    pointer.current = undefined
    const a = start.current,
      dx = e.clientX - a.x,
      dy = e.clientY - a.y
    if (!a.moved && e.type === 'pointerup' && Math.hypot(dx, dy) < threshold && !compare && a.target) {
      // A tap on a corner handle selects the word beneath it like any other tap.
      if (a.corner && a.under) {
        onPick({ layer: a.under.layer.layer, key: a.target.key })
        setSelBox({ frame: rect(a.under.layer), target: rect(a.target) })
      }
      onEdit(a.target.key)
    }
    setMoving('')
    setResize(undefined)
    setSnap({ x: false, y: false })
  }
  return (
    <section className={'stage' + (full ? ' full' : '')}>
      <div
        className="viewport"
        ref={area}
        onDoubleClick={() => {
          if (!start.current.hit) zoom ? reset() : magnify(1)
        }}
        onPointerLeave={() => setHover(undefined)}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={release}
        style={{ cursor: resize ? cursors[resize] : moving ? 'grabbing' : 'grab' }}
      >
        <div
          className="artwork"
          style={{ width, height, transform: 'translate(' + shiftX + 'px,' + shiftY + 'px)' }}
        >
          <canvas ref={canvas} aria-label="照片实时预览" />
          {fine && needsFine && <canvas ref={detail} aria-hidden="true" className="detail-tile" />}
          {hover && !compare && !moving && (
            <span aria-hidden="true" className="field-hint" data-watermark-key={hover.key} style={boxStyle(hover)} />
          )}
          {sel && selBox.target && !compare && (!moving || resize) && (
            <span
              aria-hidden="true"
              className="field-sel"
              data-watermark-key={sel.key}
              style={boxStyle(selBox.target)}
            />
          )}
          {sel && selBox.frame && !compare && (!moving || resize) && (
            <span
              aria-hidden="true"
              className="field-frame"
              data-watermark-layer={sel.layer}
              style={boxStyle(selBox.frame)}
            >
              {corners.map((corner) => (
                <i key={corner} data-corner={corner} style={handles[corner]} />
              ))}
            </span>
          )}
          {!compare && photo.style.guides && <div className="gridlines" />}
          {snap.x && <i className="snapx" />}
          {snap.y && <i className="snapy" />}
        </div>
        {compare && <span className="compare-flag">原图</span>}
      </div>
      <div className="zoomrow">
        <span className="dimensions">
          {photo.width} × {photo.height}
        </span>
        <div className="zoomgroup">
          <button title="缩小 (−)" onClick={() => magnify(factor / 1.25)}>
            <Minus />
          </button>
          <div className="zoomvalue">
            <button onClick={() => setMenu(!menu)} title="选择缩放比例">
              {Math.round(factor * 100)}% <ChevronDown size={13} />
            </button>
            {menu && (
              <>
                <div className="scrim" onClick={() => setMenu(false)} />
                <div className="popup up">
                  {[0, 0.25, 0.5, 0.75, 1, 1.5, 2].map((v) => (
                    <button key={v} onClick={() => (v ? magnify(v) : reset())}>
                      {v ? v * 100 + '%' : '适应窗口'}
                      {(zoom ?? 0) === v && <Check size={14} />}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <button title="放大 (+)" onClick={() => magnify(factor * 1.25)}>
            <Plus />
          </button>
          <b className="vline" />
          <button title="适应窗口 (0)" className="fit" onClick={reset}>
            <Scan />
            <span>适应窗口</span>
          </button>
          <button className="actual" title="实际大小 (1)" onClick={() => magnify(1)}>
            <Scaling />
            <span>100%</span>
          </button>
        </div>
        <button className="fullbtn" title={full ? '退出全屏 (Esc)' : '全屏预览 (F)'} onClick={onFull}>
          {full ? <Minimize /> : <Maximize />}
        </button>
      </div>
    </section>
  )
}
export function Empty({ open }: { open: () => void }) {
  return (
    <div className="empty">
      <ImagePlus size={42} />
      <h2>拖放照片到这里</h2>
      <p>支持 JPG、PNG 和 WebP，可一次选择多张</p>
      <button className="gold" onClick={open}>
        导入照片
      </button>
    </div>
  )
}
