import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  GripVertical,
  ImagePlus,
  PenLine,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import type { EditRequest, Field, Frame, Layer, Meta, Photo, Point, Style } from './types'
import { brands, resolveBrand, brandArtwork } from './brands'
import { importLogo } from './media'
import { fonts } from './presets'
import './inspector.css'

type Props = {
  request?: EditRequest
  onNavigated: () => void
  photo: Photo
  onStyle: (patch: Partial<Style>) => void
  onMeta: (patch: Partial<Meta>) => void
  onReset: () => void
  notify: (message: string) => void
  mobileGroup?: number
  onClose?: () => void
  assets: string[]
  onAssets: (urls: string[]) => void
}

const sectionTitles = [
  '水印布局',
  '相机信息',
  '拍摄参数',
  '品牌标识',
  '摄影师签名',
  '文字样式',
  '边框设置',
  '颜色设置',
  '高级设置',
]
export const layerNames: Record<Layer, string> = {
  camera: '相机信息',
  params: '拍摄参数',
  logo: '品牌标识',
  signature: '摄影师签名',
  title: '作品文字',
}
export const labels: Record<Field, string> = {
  make: '相机品牌',
  model: '相机型号',
  lens: '镜头型号',
  focal: '实际焦距',
  equiv: '等效焦距',
  aperture: '光圈',
  shutter: '快门',
  iso: '感光度',
  date: '拍摄时间',
  location: '拍摄地点',
  dimensions: '照片尺寸',
  orientation: '照片方向',
}
const units: Partial<Record<Field, string>> = {
  focal: 'mm',
  equiv: 'mm',
  aperture: 'ƒ/',
  shutter: 's',
  iso: 'ISO',
}
const generalFields = ['make', 'model', 'lens']
const layouts: Array<[Frame, string]> = [
  ['bottom', '底部留白'],
  ['all', '四周留白'],
  ['none', '图内叠加'],
]
const frames: Array<[Frame, string]> = [
  ...layouts,
  ['bars', '上下边框'],
  ['solid', '纯色背景'],
  ['blur', '模糊背景'],
]
const marginsByFrame: Record<Frame, number[]> = {
  none: [0, 0, 0, 0],
  bottom: [0, 0, 11, 0],
  all: [4, 4, 13, 4],
  bars: [8, 0, 12, 0],
  solid: [7, 7, 16, 7],
  blur: [7, 7, 16, 7],
}
const marginNames = { top: '上边距', bottom: '下边距', left: '左边距', right: '右边距' }
const positions = ['左上', '顶部居中', '右上', '左侧居中', '居中', '右侧居中', '左下', '底部居中', '右下']
const groups: Record<number, number[]> = { 1: [1, 9], 2: [2, 3], 3: [2, 3], 5: [5, 6], 6: [5, 6], 9: [1, 9] }
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: number, b: number) {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function Range({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '%',
  change,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  change: (n: number) => void
}) {
  const fill = Math.max(0, Math.min(100, (100 * (value - min)) / (max - min)))
  return (
    <label className="lmi-range">
      <span>{label}</span>
      <input
        type="range"
        aria-label={label}
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => change(e.currentTarget.valueAsNumber)}
        style={{ '--fill': fill + '%' } as CSSProperties}
      />
      <output>
        {Number(value.toFixed(2))}
        {unit}
      </output>
    </label>
  )
}
function Toggle({ label, value, change }: { label: string; value: boolean; change: (v: boolean) => void }) {
  return (
    <button className="lmi-switch" type="button" role="switch" aria-checked={value} onClick={() => change(!value)}>
      {label}
      <span />
    </button>
  )
}
function Select({
  id,
  label,
  value,
  options,
  change,
}: {
  id?: string
  label: string
  value: string
  options: Array<[string, string]>
  change: (v: string) => void
}) {
  return (
    <label className="lmi-select">
      <span>{label}</span>
      <span>
        <select id={id} value={value} aria-label={label} onChange={(e) => change(e.currentTarget.value)}>
          {options.map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
        <ChevronDown size={14} />
      </span>
    </label>
  )
}
function IconButton({
  label,
  onClick,
  children,
  disabled = false,
  active,
}: {
  label: string
  onClick: () => void
  children: ReactNode
  disabled?: boolean
  active?: boolean
}) {
  return (
    <button
      type="button"
      className="lmi-icon"
      aria-label={label}
      title={label}
      onClick={onClick}
      aria-pressed={active}
      disabled={disabled}
    >
      {children}
    </button>
  )
}
function ColorPicker({ label, value, change }: { label: string; value: string; change: (v: string) => void }) {
  const [hex, setHex] = useState(value)
  useEffect(() => {
    setHex(value)
  }, [value])
  function commit() {
    const v = hex.replace(/^#/, '')
    if (/^[a-f\d]{6}$/i.test(v)) change('#' + v)
    else if (/^[a-f\d]{3}$/i.test(v))
      change(
        '#' +
          v
            .split('')
            .map((c) => c + c)
            .join(''),
      )
    else setHex(value)
  }
  return (
    <div className="lmi-color">
      <span>{label}</span>
      <div>
        <label title={'选择' + label} style={{ backgroundColor: value }}>
          <input type="color" aria-label={label} value={value} onChange={(e) => change(e.currentTarget.value)} />
        </label>
        <input
          aria-label={label + '色值'}
          value={hex}
          maxLength={7}
          spellCheck={false}
          onChange={(e) => setHex(e.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
      </div>
    </div>
  )
}
function LayoutIcon({ frame }: { frame: Frame }) {
  const x = frame === 'all' ? 4.6 : 1
  const y = frame === 'all' ? 4.3 : 1
  const b = frame === 'none' ? 23 : 16.6
  return (
    <svg width="34" height="24" viewBox="0 0 34 24" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="32" height="22" rx="2.6" stroke="currentColor" strokeWidth="1.35" />
      {frame === 'all' && (
        <rect x={x} y={y} width={34 - x * 2} height={b - y} rx="1" stroke="currentColor" strokeWidth="1.15" />
      )}
      {frame === 'bottom' && <path d="M1 16.6H33" stroke="currentColor" strokeWidth="1.25" />}
      <path
        d={`M${x + 1} ${b - 1} L${x + 8} ${b - 7.5} L${x + 13} ${b - 3} L${34 - x - 8} ${y + 4} L${34 - x - 1} ${b - 2}V${b}H${x + 1}Z`}
        fill="currentColor"
        opacity=".35"
      />
      <circle cx={x + 6.2} cy={y + 4.1} r="1.55" fill="currentColor" />
      <path
        d={frame === 'none' ? 'M17 18.5H29' : 'M5 19.8H13 M25 19.8H29'}
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
    </svg>
  )
}

// A fixed-resolution, transparent ink buffer keeps signatures crisp on small touch screens.
function SignaturePad({ close, save }: { close: () => void; save: (url: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const pad = useRef<HTMLCanvasElement>(null)
  const paths = useRef<Point[][]>([])
  const pointer = useRef<number | null>(null)
  const [count, setCount] = useState(0)
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  function paint() {
    const c = pad.current!
    const g = c.getContext('2d')!
    g.clearRect(0, 0, c.width, c.height)
    g.lineWidth = 8
    g.lineCap = 'round'
    g.lineJoin = 'round'
    g.strokeStyle = '#1b1b1b'
    for (const path of paths.current) {
      g.beginPath()
      g.moveTo(path[0].x, path[0].y)
      if (path.length === 1) g.lineTo(path[0].x + 0.1, path[0].y)
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1],
          b = path[i]
        g.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2)
      }
      g.lineTo(path[path.length - 1].x, path[path.length - 1].y)
      g.stroke()
    }
    setCount(paths.current.length)
  }
  function draw(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (e.pointerId !== pointer.current) return
    const c = e.currentTarget,
      r = c.getBoundingClientRect()
    paths.current[paths.current.length - 1].push({
      x: Math.max(0, Math.min(c.width, ((e.clientX - r.left) * c.width) / r.width)),
      y: Math.max(0, Math.min(c.height, ((e.clientY - r.top) * c.height) / r.height)),
    })
    paint()
  }
  function finish() {
    if (!paths.current.length) return
    const c = pad.current!
    let left = c.width,
      right = 0,
      top = c.height,
      bottom = 0
    for (const line of paths.current)
      for (const p of line) {
        left = Math.min(left, Math.floor(p.x) - 8)
        top = Math.min(top, Math.floor(p.y) - 8)
        right = Math.max(right, Math.ceil(p.x) + 8)
        bottom = Math.max(bottom, Math.ceil(p.y) + 8)
      }
    const out = document.createElement('canvas')
    out.width = right - left
    out.height = bottom - top
    out.getContext('2d')!.drawImage(c, -left, -top)
    save(out.toDataURL('image/png') + '#ink')
    close()
  }
  return createPortal(
    <dialog
      className="lmi-pad"
      ref={dialog}
      aria-label="手写签名"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div>
        <strong>手写签名</strong>
        <IconButton label="关闭签名板" onClick={close}>
          <X size={18} />
        </IconButton>
      </div>
      <canvas
        width={1600}
        height={620}
        ref={pad}
        aria-label="签名画板"
        onPointerDown={(e) => {
          if (pointer.current !== null || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          pointer.current = e.pointerId
          paths.current.push([])
          draw(e)
        }}
        onPointerMove={draw}
        onLostPointerCapture={(e) => {
          if (e.pointerId === pointer.current) pointer.current = null
        }}
      />
      <div>
        <IconButton
          label="撤销一笔"
          disabled={!count}
          onClick={() => {
            paths.current.pop()
            paint()
          }}
        >
          <Undo2 size={16} />
        </IconButton>
        <button
          type="button"
          onClick={() => {
            paths.current = []
            paint()
          }}
          disabled={!count}
        >
          清空
        </button>
        <button type="button" className="lmi-primary" disabled={!count} onClick={finish}>
          使用签名
        </button>
      </div>
    </dialog>,
    document.body,
  )
}

export function Inspector({
  photo,
  request,
  onNavigated,
  onStyle,
  onMeta,
  onReset,
  notify,
  mobileGroup,
  onClose,
  assets,
  onAssets,
}: Props) {
  const s = photo.style
  const brand = resolveBrand(photo)
  const mobile = mobileGroup !== undefined
  const [open, setOpen] = useState<number[]>([1])
  const [active, setActive] = useState(mobileGroup ?? 1)
  const [layer, setLayer] = useState<Layer>('camera')
  const [pad, setPad] = useState(false)
  const [moving, setMoving] = useState<Field | null>(null)
  const [reorder, setReorder] = useState<number | null>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const switches = groups[mobileGroup ?? 0] ?? [mobileGroup ?? 1]
  const current = switches.includes(active) ? active : (mobileGroup ?? 1)
  const currentId = useRef(photo.id)
  currentId.current = photo.id
  useLayoutEffect(() => {
    if (mobileGroup) setActive(mobileGroup)
    setReorder(null)
  }, [mobileGroup])
  useLayoutEffect(() => {
    if (scroll.current && mobile) scroll.current.scrollTop = 0
  }, [current, mobile])
  useLayoutEffect(() => {
    if (!request) return
    const { key, group } = request
    if (reorder !== null) setReorder(null)
    if (mobile && current !== group) setActive(group)
    if (!mobile && !open.includes(group)) setOpen([...open, group])
    const id = key === 'logo' ? 'lm-logo-select' : (key in labels ? 'lm-meta-' : 'lm-style-') + key
    const field = scroll.current?.querySelector<HTMLElement>('#' + id)
    if (!field || (mobile && current !== group)) return
    field.focus({ preventScroll: true })
    const view = scroll.current!
    const bounds = view.getBoundingClientRect(),
      row = field.getBoundingClientRect()
    if (row.top < bounds.top + 8 || row.bottom > bounds.bottom - 8)
      view.scrollTop += (row.top + row.bottom - bounds.top - bounds.bottom) / 2
    onNavigated()
  }, [request, current, open, reorder, mobile, onNavigated])

  function expand(n: number) {
    if (open.includes(n)) return setOpen(open.filter((i) => i !== n))
    setOpen([...open, n])
    requestAnimationFrame(() => {
      const box = scroll.current
      const section = box?.querySelector<HTMLElement>('[data-group="' + n + '"]')
      if (!box || !section) return
      const b = box.getBoundingClientRect(),
        a = section.getBoundingClientRect()
      const overflow = a.bottom - b.bottom
      if (overflow > 0) box.scrollBy({ top: Math.min(overflow + 6, a.top - b.top), behavior: 'smooth' })
    })
  }
  function visibility(key: Layer) {
    return (
      <Toggle
        label={'显示' + layerNames[key]}
        value={s.show[key]}
        change={(v) => onStyle({ show: { ...s.show, [key]: v } })}
      />
    )
  }
  function styleInput(
    key: 'photographer' | 'copyright' | 'social' | 'title' | 'subtitle' | 'customText' | 'filmNo',
    label: string,
  ) {
    const keyLayer = ['photographer', 'copyright', 'social'].includes(key) ? 'signature' : 'title'
    return (
      <label className="lmi-text">
        <span>{label}</span>
        <input
          id={'lm-style-' + key}
          value={s[key]}
          placeholder="未填写"
          maxLength={180}
          onChange={(e) => onStyle({ [key]: e.target.value, show: { ...s.show, [keyLayer]: true } })}
        />
      </label>
    )
  }
  function chooseFrame(f: Frame) {
    if (f === s.frame) return
    const [top, right, bottom, left] = marginsByFrame[f]
    const patch: Partial<Style> = { frame: f, margins: { top, right, bottom, left }, positions: {} }
    if (f === 'none')
      Object.assign(patch, { autoText: false, color: '#ffffff', secondary: '#eeeeee', signatureColor: '#ffffff' })
    else if (s.frame === 'none') Object.assign(patch, { autoText: true })
    if (f === 'blur') Object.assign(patch, { blur: s.blur || 55, autoText: true })
    if (s.kind === 'signature' && f !== 'none') {
      const bg = luminance(s.autoColor || f === 'blur' ? photo.dominant : s.background)
      if (contrast(bg, luminance(s.signatureColor)) < 3) patch.signatureColor = bg > 0.18 ? '#171717' : '#ffffff'
    }
    onStyle(patch)
  }
  function setBackground(color: string, automatic = false) {
    const bg = luminance(color)
    const adjustSign =
      ['signature', 'cinema', 'magazine'].includes(s.kind) && contrast(bg, luminance(s.signatureColor)) < 3
    onStyle({
      ...(adjustSign ? { signatureColor: bg > 0.18 ? '#171717' : '#ffffff' } : {}),
      ...(!automatic ? { background: color } : {}),
      autoColor: automatic,
      autoText: s.autoText || contrast(bg, luminance(s.color)) < 3,
    })
  }
  function locationControl(key: Layer) {
    const p = s.positions[key]
    const size = s.sizes?.[key]
    const position = (pt?: Point) => {
      const updated = { ...s.positions }
      if (pt) updated[key] = pt
      else delete updated[key]
      onStyle({ positions: updated })
    }
    // A corner resize moves the layer as well, so both return to the preset together.
    function restore() {
      const positions = { ...s.positions },
        sizes = { ...s.sizes }
      delete positions[key]
      delete sizes[key]
      onStyle({ positions, sizes })
    }
    return (
      <div className="lmi-position">
        <div role="group" aria-label={layerNames[key] + '位置'}>
          {positions.map((name, i) => {
            const x = [0.1, 0.5, 0.9][i % 3],
              y = [0.09, 0.5, 0.91][Math.floor(i / 3)]
            return (
              <button
                type="button"
                key={name}
                title={name}
                aria-label={layerNames[key] + name}
                aria-pressed={p?.x === x && p.y === y}
                onClick={() => position({ x, y })}
              >
                <span />
              </button>
            )
          })}
        </div>
        <div>
          <span>九宫格定位</span>
          <small>可拖动，四角等比缩放</small>
          <button type="button" disabled={!p && size === undefined} onClick={restore}>
            <RotateCcw size={13} />
            恢复默认位置和大小
          </button>
        </div>
      </div>
    )
  }
  function fields(n: number) {
    const keys = s.order.filter((key) => generalFields.includes(key) === (n === 2))
    const sorting = reorder === n
    function move(from: Field, to: Field) {
      if (!keys.includes(from) || !keys.includes(to) || from === to) return
      const seq = [...keys]
      seq.splice(keys.indexOf(from), 1)
      seq.splice(keys.indexOf(to), 0, from)
      let i = 0
      onStyle({ order: s.order.map((key) => (keys.includes(key) ? seq[i++] : key)) })
    }
    return (
      <>
        {visibility(n === 2 ? 'camera' : 'params')}
        <div className="lmi-metahead">
          <span>{sorting ? '拖动或使用箭头排序' : photo.demo ? '示例参数' : 'EXIF 信息'}</span>
          <button type="button" onClick={() => setReorder(sorting ? null : n)}>
            {sorting ? '完成' : '调整顺序'}
          </button>
        </div>
        {keys.map((key, i) => {
          const visible = s.visible.includes(key)
          if (sorting)
            return (
              <div
                key={key}
                className="lmi-sort"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', key)
                  setMoving(key)
                }}
                onDragOver={(e) => {
                  if (moving) e.preventDefault()
                }}
                onDrop={(e) => {
                  if (moving) {
                    e.preventDefault()
                    e.stopPropagation()
                    move(moving, key)
                  }
                  setMoving(null)
                }}
                onDragEnd={() => setMoving(null)}
              >
                <GripVertical size={15} />
                <span>{labels[key]}</span>
                <IconButton label={'上移' + labels[key]} disabled={i === 0} onClick={() => move(key, keys[i - 1])}>
                  <ChevronUp size={16} />
                </IconButton>
                <IconButton
                  label={'下移' + labels[key]}
                  disabled={i === keys.length - 1}
                  onClick={() => move(key, keys[i + 1])}
                >
                  <ChevronDown size={16} />
                </IconButton>
              </div>
            )
          return (
            <div className="lmi-field" key={key}>
              <label htmlFor={'lm-meta-' + key}>{labels[key]}</label>
              <div>
                {(key === 'aperture' || key === 'iso') && <span>{units[key]}</span>}
                <input
                  id={'lm-meta-' + key}
                  value={photo.meta[key]}
                  title={photo.meta[key]}
                  placeholder="未填写"
                  maxLength={180}
                  spellCheck={false}
                  onChange={(e) => onMeta({ [key]: e.target.value })}
                />
                {units[key] && key !== 'aperture' && key !== 'iso' && <span>{units[key]}</span>}
              </div>
              <IconButton
                label={(visible ? '隐藏' : '显示') + labels[key]}
                active={visible}
                onClick={() =>
                  onStyle({ visible: visible ? s.visible.filter((k) => k !== key) : [...s.visible, key] })
                }
              >
                {visible ? <Eye size={16} /> : <EyeOff size={16} />}
              </IconButton>
            </div>
          )
        })}
        {n === 3 && (
          <small className="lmi-note">地点默认隐藏。开启后，输入的地点或 GPS 坐标会出现在照片上。</small>
        )}
      </>
    )
  }
  function useImage(key: 'logo' | 'signatureImage', url: string) {
    const layer = key === 'logo' ? 'logo' : 'signature'
    onStyle({ [key]: url, show: { ...s.show, [layer]: true } })
  }
  async function readAsset(file: File, key: 'logo' | 'signatureImage') {
    try {
      if (key === 'signatureImage' && !/\.png$/i.test(file.name)) throw new Error('请使用透明背景的 PNG 签名')
      const url = await importLogo(file)
      if (currentId.current !== photo.id) return
      useImage(key, url)
      if (key === 'logo') onAssets([url, ...assets.filter((a) => a !== url)])
    } catch (error) {
      notify(error instanceof Error ? error.message : '无法读取图片')
    }
  }
  function upload(key: 'logo' | 'signatureImage') {
    const logo = key === 'logo'
    return (
      <label className="lmi-upload">
        <ImagePlus size={16} />
        {logo ? '上传 Logo' : '上传 PNG'}
        <input
          type="file"
          aria-label={logo ? '上传 Logo' : '上传 PNG 签名'}
          accept={logo ? '.png,.svg' : '.png'}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (file) void readAsset(file, key)
          }}
        />
      </label>
    )
  }
  function contents(n: number) {
    switch (n) {
      case 1:
        return (
          <>
            <div className="lmi-layout">
              {layouts.map(([key, name]) => (
                <button
                  type="button"
                  key={key}
                  aria-pressed={s.frame === key || (key === 'all' && ['solid', 'blur'].includes(s.frame))}
                  onClick={() => chooseFrame(key)}
                >
                  <LayoutIcon frame={key} />
                  <span>{name}</span>
                </button>
              ))}
            </div>
            <Range label="水印大小" min={50} max={160} value={s.scale} change={(scale) => onStyle({ scale })} />
            <Range
              label="不透明度"
              min={0}
              max={100}
              value={s.opacity}
              change={(opacity) => onStyle({ opacity })}
            />
          </>
        )
      case 2:
      case 3:
        return fields(n)
      case 4:
        return (
          <>
            {visibility('logo')}
            <Select
              id="lm-logo-select"
              label="标识来源"
              value={s.logo ? 'upload' : s.brandId || 'auto'}
              options={[
                ['auto', '自动匹配照片品牌'],
                ...(s.logo ? [['upload', '已上传的 Logo'] as [string, string]] : []),
                ...brands.map((b) => [b.id, b.name] as [string, string]),
              ]}
              change={(value) =>
                onStyle({ brandId: value === 'auto' ? '' : value, logo: '', show: { ...s.show, logo: true } })
              }
            />
            {!s.logo && (
              <div className="lmi-brand-preview">
                {brand ? (
                  <>
                    <span className="lmi-brand-art" data-tone={s.logoColor}>
                      <img
                        src={brandArtwork(brand, s.logoColor)}
                        data-brand={brand.id}
                        alt={brand.name + ' Logo'}
                      />
                    </span>
                    <span>
                      {s.brandId ? '已指定' : '自动匹配'} · {brand.name}
                    </span>
                  </>
                ) : (
                  <span>
                    {photo.meta.make
                      ? '未收录该品牌，显示「' + photo.meta.make + '」'
                      : '暂无可匹配的品牌，可手动选择'}
                  </span>
                )}
              </div>
            )}
            {upload('logo')}
            <small className="lmi-note">支持透明 PNG 和 SVG。</small>
            {s.logo && (
              <div className="lmi-asset">
                <img src={s.logo} alt="当前标识" />
                <button type="button" onClick={() => onStyle({ logo: '', brandId: '' })}>
                  恢复自动匹配
                </button>
              </div>
            )}
            {!!assets.length && (
              <div className="lmi-assets" aria-label="个人标识素材">
                {assets.map((url, i) => (
                  <div key={i}>
                    <button type="button" aria-pressed={url === s.logo} onClick={() => useImage('logo', url)}>
                      <img src={url} alt={'个人标识 ' + (i + 1)} />
                    </button>
                    <IconButton
                      label={'移除素材 ' + (i + 1)}
                      onClick={() => onAssets(assets.filter((a) => a !== url))}
                    >
                      <X size={12} />
                    </IconButton>
                  </div>
                ))}
              </div>
            )}
            <Select
              label="标识颜色"
              value={s.logoColor}
              change={(v) => onStyle({ logoColor: v as Style['logoColor'] })}
              options={[
                ['original', '原色'],
                ['black', '黑色'],
                ['white', '白色'],
              ]}
            />
            <Range
              label="标识大小"
              min={30}
              max={240}
              value={s.logoSize}
              change={(logoSize) => onStyle({ logoSize })}
            />
            <Range
              label="不透明度"
              min={0}
              max={100}
              value={s.logoOpacity}
              change={(logoOpacity) => onStyle({ logoOpacity })}
            />
            <Toggle label="显示分隔线" value={s.divider} change={(divider) => onStyle({ divider })} />
            {locationControl('logo')}
          </>
        )
      case 5:
        return (
          <>
            {visibility('signature')}
            {styleInput('photographer', '摄影师')}
            {styleInput('copyright', '版权声明')}
            {styleInput('social', '社交账号')}
            <div className="lmi-duo">
              <button id="lm-style-signatureImage" type="button" onClick={() => setPad(true)}>
                <PenLine size={15} />
                手写签名
              </button>
              {upload('signatureImage')}
            </div>
            {s.signatureImage && (
              <div className="lmi-asset">
                <img src={s.signatureImage} alt="签名预览" />
                <IconButton label="移除签名图片" onClick={() => onStyle({ signatureImage: '' })}>
                  <Trash2 size={16} />
                </IconButton>
              </div>
            )}
            {s.signatureImage && <small className="lmi-note">移除图片后，将显示摄影师的文字签名。</small>}
            <Range
              label="签名大小"
              min={30}
              max={240}
              value={s.signatureSize}
              change={(signatureSize) => onStyle({ signatureSize })}
            />
            <Range
              label="不透明度"
              min={0}
              max={100}
              value={s.signatureOpacity}
              change={(signatureOpacity) => onStyle({ signatureOpacity })}
            />
            <ColorPicker
              label="签名颜色"
              value={s.signatureColor}
              change={(signatureColor) => onStyle({ signatureColor })}
            />
            {locationControl('signature')}
            <div className="lmi-rule" />
            {visibility('title')}
            {styleInput('title', '作品名称')}
            {styleInput('subtitle', '英文副标题')}
            {styleInput('customText', '自定义文字')}
            {s.kind === 'film' && styleInput('filmNo', '胶片编号')}
          </>
        )
      case 6:
        return (
          <>
            <Select
              label="字体"
              value={s.font}
              options={Object.entries(fonts).map(([name, stack]) => [stack, name])}
              change={(font) => onStyle({ font })}
            />
            <Select
              label="字重"
              value={String(s.weight)}
              options={['细体', '常规', '中等', '半粗', '粗体', '特粗', '黑体'].map((name, i) => [
                String((i + 3) * 100),
                name,
              ])}
              change={(weight) => onStyle({ weight: Number(weight) })}
            />
            <div className="lmi-align">
              <span>对齐</span>
              <div>
                {(['auto', 'left', 'center', 'right'] as const).map((align, i) => {
                  const Icon = [null, AlignLeft, AlignCenter, AlignRight][i]
                  return (
                    <button
                      type="button"
                      key={align}
                      aria-pressed={align === s.align}
                      aria-label={['自动对齐', '左对齐', '居中对齐', '右对齐'][i]}
                      onClick={() => onStyle({ align })}
                    >
                      {Icon ? <Icon size={16} /> : '自动'}
                    </button>
                  )
                })}
              </div>
            </div>
            <Range label="字号" min={60} max={180} value={s.size} change={(size) => onStyle({ size })} />
            <Range
              label="字间距"
              min={-0.05}
              max={0.4}
              step={0.01}
              unit="em"
              value={s.spacing}
              change={(spacing) => onStyle({ spacing })}
            />
            <Range
              label="行高"
              min={0.9}
              max={2}
              step={0.05}
              unit=""
              value={s.lineHeight}
              change={(lineHeight) => onStyle({ lineHeight })}
            />
            <Range
              label="不透明度"
              min={0}
              max={100}
              value={s.opacity}
              change={(opacity) => onStyle({ opacity })}
            />
          </>
        )
      case 7:
        return (
          <>
            <Select label="边框类型" value={s.frame} options={frames} change={(v) => chooseFrame(v as Frame)} />
            {s.frame === 'blur' && (
              <Range label="模糊强度" min={0} max={100} value={s.blur} change={(blur) => onStyle({ blur })} />
            )}
            {s.frame !== 'none' &&
              (Object.keys(marginNames) as Array<keyof Style['margins']>)
                .filter((k) =>
                  s.frame === 'bottom'
                    ? k === 'bottom'
                    : s.frame === 'bars'
                      ? ['top', 'bottom'].includes(k)
                      : true,
                )
                .map((k) => (
                  <Range
                    key={k}
                    label={marginNames[k]}
                    min={0}
                    max={40}
                    step={0.5}
                    value={s.margins[k]}
                    change={(v) => onStyle({ margins: { ...s.margins, [k]: v } })}
                  />
                ))}
            {s.frame !== 'none' && <small className="lmi-note">边距按原图宽度计算，向外扩展画布。</small>}
          </>
        )
      case 8:
        return (
          <>
            {s.frame === 'none' ? (
              <small className="lmi-note">图内叠加没有背景。添加边框后可选择背景颜色。</small>
            ) : (
              <>
                {s.frame === 'blur' && <small className="lmi-note">选择背景颜色可为模糊边框调色。</small>}
                <Toggle
                  label="照片自动取色"
                  value={s.autoColor}
                  change={(v) => setBackground(v ? photo.dominant : s.background, v)}
                />
                <div className="lmi-swatches">
                  {[
                    ['#ffffff', '白色'],
                    ['#000000', '黑色'],
                    ['#f4eee0', '米白色'],
                    [photo.dominant, '照片主色'],
                  ].map(([color, name]) => {
                    const current = !s.autoColor && color.toLowerCase() === s.background.toLowerCase()
                    return (
                      <button
                        type="button"
                        key={name}
                        aria-label={name}
                        title={name}
                        aria-pressed={current}
                        style={{ background: color }}
                        onClick={() => setBackground(color)}
                      >
                        {current && <Check size={14} />}
                      </button>
                    )
                  })}
                </div>
                <ColorPicker
                  label="背景颜色"
                  value={s.autoColor ? photo.dominant : s.background}
                  change={(background) => setBackground(background)}
                />
              </>
            )}
            <div className="lmi-rule" />
            <Toggle label="自动匹配文字明暗" value={s.autoText} change={(autoText) => onStyle({ autoText })} />
            <ColorPicker
              label="主要文字"
              value={s.color}
              change={(color) => onStyle({ color, autoText: false })}
            />
            <ColorPicker
              label="辅助文字"
              value={s.secondary}
              change={(secondary) => onStyle({ secondary, autoText: false })}
            />
          </>
        )
      case 9:
        return (
          <>
            <Toggle label="吸附对齐" value={s.snap} change={(snap) => onStyle({ snap })} />
            <Toggle label="辅助参考线" value={s.guides} change={(guides) => onStyle({ guides })} />
            <div className="lmi-rule" />
            <Select
              label="定位元素"
              options={Object.entries(layerNames)}
              value={layer}
              change={(v) => setLayer(v as Layer)}
            />
            {visibility(layer)}
            {locationControl(layer)}
            <button
              type="button"
              className="lmi-restore"
              disabled={!Object.keys(s.positions).length && !Object.keys(s.sizes ?? {}).length}
              onClick={() => onStyle({ positions: {}, sizes: {} })}
            >
              <RotateCcw size={14} />
              恢复所有元素位置和大小
            </button>
          </>
        )
    }
  }
  return (
    <div className={'lm-inspector' + (mobile ? ' lmi-mobile' : '')}>
      <div className="lmi-head">
        <SlidersHorizontal size={17} strokeWidth={1.8} />
        <strong>{mobile ? sectionTitles[current - 1] : '水印设置'}</strong>
        <IconButton label="重置水印设置" onClick={onReset}>
          <RotateCcw size={16} />
        </IconButton>
        {mobile && onClose && (
          <IconButton label="收起设置" onClick={onClose}>
            <X size={19} />
          </IconButton>
        )}
      </div>
      {mobile && switches.length > 1 && (
        <div className="lmi-tabs">
          {switches.map((n) => (
            <button type="button" key={n} aria-pressed={current === n} onClick={() => setActive(n)}>
              {sectionTitles[n - 1]}
            </button>
          ))}
        </div>
      )}
      <div className="lmi-scroll" ref={scroll}>
        {mobile ? (
          <div className="lmi-list" key={current}>
            {contents(current)}
          </div>
        ) : (
          sectionTitles.map((name, i) => {
            const n = i + 1,
              shown = open.includes(n)
            return (
              <section key={name} data-group={n} className="lmi-group">
                <button type="button" className="lmi-title" aria-expanded={shown} onClick={() => expand(n)}>
                  <span>{String(n).padStart(2, '0')}</span>
                  {name}
                  <ChevronDown size={16} />
                </button>
                {shown && <div className="lmi-list">{contents(n)}</div>}
              </section>
            )
          })
        )}
      </div>
      {pad && <SignaturePad close={() => setPad(false)} save={(url) => useImage('signatureImage', url)} />}
    </div>
  )
}
