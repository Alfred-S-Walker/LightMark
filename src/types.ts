export const keys = [
  'make',
  'model',
  'lens',
  'focal',
  'equiv',
  'aperture',
  'shutter',
  'iso',
  'date',
  'location',
  'dimensions',
  'orientation',
] as const
export type Field = (typeof keys)[number]
export type Meta = Record<Field, string>
export type Layer = 'camera' | 'params' | 'signature' | 'logo' | 'title'
export type Point = { x: number; y: number } // center as fractions of full canvas
export type EditKey =
  | Field
  | 'photographer'
  | 'title'
  | 'subtitle'
  | 'copyright'
  | 'social'
  | 'customText'
  | 'filmNo'
  | 'signatureImage'
  | 'logo'
export type EditTarget = Point & { w: number; h: number; key: EditKey }
export type Hit = Point & { w: number; h: number; layer: Layer; targets?: EditTarget[] } // fractional size
export type EditRequest = { key: EditKey; group: number }
export type Sel = { layer: Layer; key?: EditKey } // element picked on the stage, Esc hides it
export function editGroup(key: EditKey) {
  if (key === 'logo') return 4
  if (key === 'make' || key === 'model' || key === 'lens') return 2
  return (keys as readonly string[]).includes(key) ? 3 : 5
}
export type Kind = 'white' | 'black' | 'camera' | 'cinema' | 'film' | 'magazine' | 'signature' | 'ambient'
export type Frame = 'none' | 'bottom' | 'all' | 'bars' | 'solid' | 'blur'
export type Style = {
  kind: Kind
  frame: Frame
  margins: { top: number; right: number; bottom: number; left: number } // % original width
  background: string
  autoColor: boolean
  color: string
  secondary: string
  autoText: boolean
  font: string
  size: number
  weight: number
  spacing: number
  lineHeight: number
  opacity: number
  align: 'auto' | 'left' | 'center' | 'right'
  // font CSS family, size 100 default %, spacing in em, lineHeight multiplier, opacity 0..100
  visible: Field[]
  order: Field[]
  show: Record<Layer, boolean>
  positions: Partial<Record<Layer, Point>>
  sizes?: Partial<Record<Layer, number>> // Per-layer % of the base size, set by dragging a corner. Absent means 100.
  logo: string
  brandId?: string // Empty or absent means the brand is resolved per photo.
  logoSize: number
  logoOpacity: number
  logoColor: 'original' | 'black' | 'white'
  // logo and signatureImage are data URLs, logoSize is % of base size, default 100
  photographer: string
  title: string
  subtitle: string
  copyright: string
  social: string
  customText: string
  filmNo: string
  signatureImage: string
  signatureSize: number
  signatureColor: string
  signatureOpacity: number
  divider: boolean
  snap: boolean
  guides: boolean
  blur: number
  scale: number // blur 0..100, scale in %, global watermark
}
export type Photo = {
  id: string
  name: string
  file: File
  width: number
  height: number
  preview: HTMLCanvasElement
  thumb: string
  dominant: string
  meta: Meta
  style: Style
  demo?: boolean
}
export type Preset = { id: string; name: string; en: string; style: Style }
export type OutputSize = {
  mode: 'original' | 'long' | 'custom'
  long: number
  width: number
  height: number
  ratio: 'original' | '3:4' | '1:1' | '16:9'
}
export type ExportOptions = OutputSize & { format: 'jpg' | 'png' | 'webp'; quality: number; pattern: string } // 1..100, {name} {author} {date} {n}
export type Progress = { done: number; total: number; errors: string[]; phase: string }
