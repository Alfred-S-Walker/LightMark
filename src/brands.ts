import type { Photo, Style } from './types'

const artwork = import.meta.glob<string>('./brands/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
})

type Rule = { id: string; name: string; make: RegExp; model: RegExp }
const rules: Rule[] = [
  {
    id: 'sony',
    name: '索尼 Sony',
    make: /\bsony\b|索尼|索妮/i,
    model: /^(?:sony\b|ilce-|ilme-|dsc-|slt-|nex-|dslr-a\d|zv-[1e]|α\s*[1679])/i,
  },
  {
    id: 'nikon',
    name: '尼康 Nikon',
    make: /\bnikon\b|尼康/i,
    model: /^(?:nikon\b|coolpix\b|z\s*(?:[5-9](?:ii+)?|f|fc|30|50|50ii)\b)/i,
  },
  {
    id: 'fujifilm',
    name: '富士 Fujifilm',
    make: /\bfuji(?:film|\s+photo\s+film|\s+film)?\b|富士/i,
    model: /^(?:fujifilm\b|finepix\b|gfx\s*\d|x-(?:t|h|pro|e|s|a|m)\d|x100(?:[fstv]|vi)?\b)/i,
  },
  { id: 'leica', name: '徕卡 Leica', make: /\bleica\b|[徕徠莱萊]卡/i, model: /^(?:leica\b|[dmv]-lux\b)/i },
  {
    id: 'panasonic',
    name: '松下 Panasonic',
    make: /\b(?:panasonic|lumix|matsushita)\b|松下/i,
    model: /^(?:panasonic\b|lumix\b|dmc-|dc-(?:s|g|tz|fz|lx|zs|ft)\w)/i,
  },
  {
    id: 'hasselblad',
    name: '哈苏 Hasselblad',
    make: /\bhasselblad\b|哈[苏蘇索]/i,
    model: /^(?:hasselblad\b|x[12]d(?:\s|$|-)|cfv(?:\s|$|-)|907x\b)/i,
  },
  { id: 'canon', name: '佳能 Canon', make: /\bcanon\b|佳能/i, model: /^(?:canon\b|eos\b|powershot\b|ixus\b)/i },
  {
    id: 'xiaomi',
    name: '小米 Xiaomi',
    make: /\b(?:xiaomi|redmi|poco)\b|小米|[红紅]米/i,
    model: /^(?:xiaomi\b|redmi\b|poco\b|mi\s+(?:note\b|\d))/i,
  },
  { id: 'vivo', name: 'vivo', make: /\b(?:vivo|iqoo)\b|维沃|維沃/i, model: /^(?:vivo\b|iqoo\b)/i },
  {
    id: 'huawei',
    name: '华为 HUAWEI',
    make: /\bhuawei\b|[华華][为為]/i,
    model: /^(?:huawei\b|mate\s*\d|pura\s*\d)/i,
  },
  { id: 'apple', name: '苹果 Apple', make: /\bapple\b|苹果|蘋果/i, model: /^(?:apple\b|iphone|ipad|ipod)/i },
  { id: 'oppo', name: 'OPPO', make: /\boppo\b|欧珀|歐珀/i, model: /^(?:oppo\b|find\s+[xn]\d|reno\s*\d)/i },
  {
    id: 'samsung',
    name: '三星 Samsung',
    make: /\bsamsung\b|三星/i,
    model: /^(?:samsung\b|galaxy\b|sm-[agfsn]\d)/i,
  },
  { id: 'dji', name: '大疆 DJI', make: /\bdji\b|\bda-jiang\b|大疆/i, model: /^(?:dji\b|osmo\b|mavic\b)/i },
  { id: 'oneplus', name: '一加 OnePlus', make: /\bone\s*plus\b|一加/i, model: /^one\s*plus\b/i },
  { id: 'honor', name: '荣耀 HONOR', make: /\bhonor\b|荣耀|榮耀/i, model: /^honor\b/i },
  {
    id: 'insta360',
    name: '影石 Insta360',
    make: /\binsta\s*360\b|影石|arashi\s+vision/i,
    model: /^insta\s*360\b/i,
  },
]

const svgUrl = (svg: string) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
export const brands = rules.map(({ id, name }) => {
  const svg = artwork['./brands/' + id + '.svg']
  if (!svg) throw new Error('缺少品牌标识 ' + name)
  const recolor = (color: string) => svgUrl(svg.replace(/fill="#[a-f0-9]{6}"/i, 'fill="' + color + '"'))
  return { id, name, src: svgUrl(svg), black: recolor('#000000'), white: recolor('#FFFFFF') }
})
const trustedArtwork = new Set(brands.flatMap((brand) => [brand.src, brand.black, brand.white]))
export const isBrandArtwork = (url: string) => trustedArtwork.has(url)

export function matchBrand(make: string, model: string) {
  const maker = make.normalize('NFKC').replace(/_/g, ' ').trim()
  const device = model.normalize('NFKC').trim()
  const emptyMaker = !maker || /^(?:unknown|n\/a|none|undefined|null|未知)$/i.test(maker)
  // A populated manufacturer takes precedence over partner badges and lens branding.
  const index = rules.findIndex((rule) => (emptyMaker ? rule.model.test(device) : rule.make.test(maker)))
  return brands[index]
}
export function resolveBrand(photo: Pick<Photo, 'style' | 'meta'>) {
  if (photo.style.logo) return undefined
  const override = photo.style.brandId && brands.find((b) => b.id === photo.style.brandId)
  return override || matchBrand(photo.meta.make, photo.meta.model)
}
export function brandArtwork(brand: (typeof brands)[number], color: Style['logoColor']) {
  return color === 'black' ? brand.black : color === 'white' ? brand.white : brand.src
}
