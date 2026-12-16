import { importPhoto } from './media'
import { presets } from './presets'
import type { Photo, Style, Meta, Preset } from './types'
import a from './assets/alpine.jpg?inline'
import b from './assets/lake.jpg?inline'
import c from './assets/rain.jpg?inline'
import d from './assets/coast.jpg?inline'
import e from './assets/dune.jpg?inline'

// Illustrative values are confined to the bundled demo session. User imports never use these.
const examples = [
  [
    a,
    'DSC08426.JPG',
    'SONY',
    'α7R V',
    'FE 24-70mm F2.8 GM II',
    '35',
    '2.8',
    '1/500',
    '100',
    '2025-10-18 17:42:06',
    '日照金山',
    'LAST LIGHT',
  ],
  [
    b,
    'DSC08463.JPG',
    'NIKON',
    'Z 8',
    'NIKKOR Z 24-120mm f/4 S',
    '58',
    '4',
    '1/125',
    '400',
    '2025-10-20 06:31:27',
    '湖畔清晨',
    'STILL WATERS',
  ],
  [
    c,
    'DSC08501.JPG',
    'SONY',
    'α7 IV',
    'FE 35mm F1.4 GM',
    '35',
    '1.8',
    '1/160',
    '800',
    '2025-11-11 20:25:58',
    '雨夜',
    'TOKYO IN RAIN',
  ],
  [
    d,
    'IMG_8472.JPG',
    'Canon',
    'EOS R5',
    'RF 15-35mm F2.8 L IS USM',
    '24',
    '8',
    '1/800',
    '200',
    '2025-11-19 14:32:08',
    '海岸线',
    'THE COAST',
  ],
  [
    e,
    'DSCF8611.JPG',
    'FUJIFILM',
    'X-T5',
    'XF50-140mmF2.8 R LM OIS WR',
    '90',
    '5.6',
    '1/640',
    '125',
    '2025-12-04 17:07:43',
    '沙丘',
    'DUNE',
  ],
]
export async function demos(): Promise<Photo[]> {
  return Promise.all(
    examples.map(
      async ([src, name, make, model, lens, focal, aperture, shutter, iso, date, title, subtitle], i) => {
        const file = new File([await (await fetch(src)).blob()], name, { type: 'image/jpeg' })
        const p = await importPhoto(file, {
          ...presets[0].style,
          photographer: 'Lin Chen',
          title,
          subtitle,
          filmNo: '0' + (i + 1),
        })
        return {
          ...p,
          id: 'demo-' + i,
          demo: true,
          meta: { ...p.meta, make, model, lens, focal, aperture, shutter, iso, date } as Meta,
        }
      },
    ),
  )
}
export const fixed = [
  'photographer',
  'title',
  'subtitle',
  'customText',
  'copyright',
  'social',
  'filmNo',
  'signatureImage',
] as const
export function applyPreset(preset: Preset, current: Style): Style {
  if (preset.id !== preset.style.kind) return preset.style
  const style = { ...preset.style }
  for (const k of fixed) if (current[k]) style[k] = current[k]
  if (current.logo) style.logo = current.logo
  if (current.brandId) style.brandId = current.brandId
  return style
}
