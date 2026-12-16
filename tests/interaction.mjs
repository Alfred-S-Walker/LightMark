// Black-box tests. Click the ink in the rendered photograph, independently of
// LightMark's own hit rectangles, React state, helper functions and hover UI.
import { strict as assert } from 'node:assert'
import { test, before, after } from 'node:test'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import JSZip from 'jszip'
import piexif from 'piexifjs'
import sharp from 'sharp'

const file = resolve(process.env.LIGHTMARK_HTML || 'dist/index.html')
const button = (root, name) => root.getByRole('button', { name, exact: true })
const preview = (p) => p.getByLabel('照片实时预览')
const targets = [
  ['sony', 'SONY', 'ILCE-7RM5'],
  ['nikon', 'NIKON CORPORATION', 'NIKON Z 8'],
  ['fujifilm', 'FUJI PHOTO FILM CO., LTD.', 'X-T5'],
  ['leica', 'Leica Camera AG', 'LEICA M11'],
  ['panasonic', 'Panasonic', 'DC-S5M2'],
  ['hasselblad', 'Hasselblad AB', 'X2D 100C'],
  ['canon', 'Canon', 'Canon EOS R5'],
  ['xiaomi', 'Xiaomi', 'Xiaomi 14 Ultra'],
  ['vivo', 'vivo', 'V2307A'],
  ['huawei', 'HUAWEI', 'HUAWEI P60 Pro'],
  ['apple', 'Apple', 'iPhone 15 Pro'],
  ['oppo', 'OPPO', 'PHZ110'],
]
let browser, jpeg
before(async () => {
  assert.ok(existsSync(file), '请先执行 npm run build')
  const executablePath = [
    process.env.CHROME_PATH,
    chromium.executablePath(),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].find((path) => path && existsSync(path))
  assert.ok(executablePath, '请安装 Chrome 或 Edge，或设置 CHROME_PATH')
  browser = await chromium.launch({ executablePath, headless: true })
  jpeg = await sharp({ create: { width: 960, height: 640, channels: 3, background: '#147290' } })
    .jpeg()
    .toBuffer()
})
after(async () => {
  await browser?.close()
})

function photo([name, make, model]) {
  const tags = {
    '0th': { 271: make, 272: model, 274: 1 },
    Exif: {
      36867: '2025:09:21 12:34:56',
      33434: [1, 500],
      33437: [28, 10],
      34855: 125,
      37386: [35, 1],
      42036: 'FE 24-70mm F2.8 GM II',
    },
  }
  const buffer = Buffer.from(piexif.insert(piexif.dump(tags), jpeg.toString('binary')), 'binary')
  return { name: name + '.jpg', mimeType: 'image/jpeg', buffer }
}
async function start(t, mobile = false, images = [photo(targets[0])]) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 840 },
    offline: true,
    locale: 'zh-CN',
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile ? 2 : 1,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(6000)
  const issues = []
  p.on('pageerror', (e) => issues.push(e.message))
  p.on('request', (req) => {
    if (/^https?:/.test(req.url())) issues.push(req.url())
  })
  t.after(async () => {
    await context.close()
    assert.deepEqual(issues, [], '离线使用不应请求远程图标或抛出异常')
  })
  await p.goto(pathToFileURL(file).href)
  await preview(p).waitFor()
  await p.locator('main > input[type=file]').setInputFiles(images)
  await p.locator('dialog[open]').waitFor({ state: 'hidden' })
  await p.waitForFunction(() => document.querySelector('canvas[aria-label="照片实时预览"]')?.width === 960)
  return p
}
const frames = (p) =>
  p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
async function glyphs(p) {
  await frames(p)
  return preview(p).evaluate((c) => {
    const rect = c.getBoundingClientRect(),
      ctx = c.getContext('2d')
    const sample = ctx.getImageData(0, 640, c.width, c.height - 640)
    const ink = (x, y) => {
      const idx = (y * sample.width + x) * 4
      return Math.min(sample.data[idx], sample.data[idx + 1], sample.data[idx + 2]) < 155
    }
    // Project dark pixels onto each axis. The widest gaps separate the four
    // exposure values (a smaller space separates "ISO" from its number).
    function runs(lo, hi, occupied) {
      const parts = []
      for (let n = lo; n < hi; n++) {
        if (!occupied(n)) continue
        const last = parts.at(-1)
        if (last && last[1] === n - 1) last[1] = n
        else parts.push([n, n])
      }
      return parts
    }
    function words(x1, x2, counts) {
      const rows = runs(0, sample.height, (y) => {
        for (let x = x1; x < x2; x++) if (ink(x, y)) return true
        return false
      })
      if (rows.length !== counts.length)
        throw Error('未找到预期的文字行 ' + JSON.stringify({ x1, x2, rows, counts }))
      return rows.flatMap(([top, bottom], i) => {
        const letters = runs(x1, x2, (x) => {
          for (let y = top; y <= bottom; y++) if (ink(x, y)) return true
          return false
        })
        const gaps = letters.slice(1).map(([start], i) => ({ size: start - letters[i][1], index: i + 1 }))
        const boundaries = gaps
          .sort((a, b) => b.size - a.size)
          .slice(0, counts[i] - 1)
          .map((g) => g.index)
          .sort((a, b) => a - b)
        boundaries.push(letters.length)
        return boundaries.map((end, j) => {
          const begin = boundaries[j - 1] || 0
          const x = (letters[begin][0] + letters[end - 1][1] + 1) / 2
          const y = 640 + (top + bottom + 1) / 2
          return { x: rect.left + (rect.width * x) / c.width, y: rect.top + (rect.height * y) / c.height }
        })
      })
    }
    const [make, model, lens] = words(0, 300, [2, 1])
    const [logo] = words(300, 638, [1])
    const [focal, aperture, shutter, iso, date] = words(638, 960, [4, 1])
    return { make, model, lens, logo, focal, aperture, shutter, iso, date }
  })
}
async function clickAndFocus(p, key, mobile = false, position = key) {
  const { x, y } = (await glyphs(p))[position]
  if (mobile) await p.touchscreen.tap(x, y)
  else await p.mouse.click(x, y)
  const id = key === 'logo' ? 'lm-logo-select' : 'lm-meta-' + key
  await p
    .waitForFunction(
      (id) => {
        const input = document.getElementById(id)
        if (input !== document.activeElement) return false
        const rect = input.getBoundingClientRect(),
          bounds = input.closest('.lmi-scroll').getBoundingClientRect()
        return rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1
      },
      id,
      { timeout: 2400 },
    )
    .catch(async (e) => {
      throw Error(
        '点击 ' + key + ' 后未定位到 ' + id + '，当前焦点 ' + (await p.evaluate(() => document.activeElement.id)),
        { cause: e },
      )
    })
}
const group = (p, n) => p.locator('.lmi-group[data-group="' + n + '"]')
async function expand(p, n) {
  const heading = group(p, n).locator('.lmi-title')
  if ((await heading.getAttribute('aria-expanded')) !== 'true') await heading.click()
}

test('actual desktop watermark pixels focus distinct EXIF controls after collapse, reordering and zoom', async (t) => {
  const p = await start(t)
  for (const key of ['make', 'model', 'lens', 'focal', 'aperture', 'shutter', 'iso', 'date', 'logo'])
    await clickAndFocus(p, key)
  assert.equal(await p.locator('#lm-logo-select').inputValue(), 'auto')
  const panel = group(p, 3)
  await panel.locator('.lmi-title').click()
  await clickAndFocus(p, 'iso')
  await button(panel, '调整顺序').click()
  await button(panel, '上移感光度').click()
  await button(panel, '完成').click()
  await clickAndFocus(p, 'iso', false, 'shutter')
  await p.setViewportSize({ width: 1660, height: 1160 })
  await p.locator('.actual').click()
  await clickAndFocus(p, 'shutter', false, 'iso')
  await p.locator('#lm-meta-shutter').fill('1/800')
  await clickAndFocus(p, 'shutter', false, 'iso')
  assert.equal(await p.locator('#lm-meta-shutter').inputValue(), '1/800')
})

test('touching each small camera or exposure value opens its own mobile settings input', async (t) => {
  const p = await start(t, true)
  for (const key of ['iso', 'aperture', 'date', 'make', 'model', 'lens', 'shutter', 'focal', 'logo'])
    await clickAndFocus(p, key, true)
})

test('dragging a parameter moves its layer without opening the editor, then the moved layer is clickable', async (t) => {
  const p = await start(t)
  const { x, y } = (await glyphs(p)).iso
  const before = await preview(p).evaluate((c) => c.toDataURL())
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x - 44, y - 70, { steps: 9 })
  await p.mouse.up()
  await frames(p)
  assert.notEqual(await preview(p).evaluate((c) => c.toDataURL()), before)
  assert.equal(await group(p, 3).locator('.lmi-title').getAttribute('aria-expanded'), 'false')
  await p.mouse.click(x - 44, y - 70)
  await p.locator('#lm-meta-iso:focus').waitFor()
})

async function checkBrand(p, id) {
  await p
    .waitForFunction(
      (id) => {
        const img = document.querySelector('.lmi-brand-preview img[data-brand]')
        return img?.dataset.brand === id && img.complete && img.naturalWidth > 0
      },
      id,
      { timeout: 2800 },
    )
    .catch(() => {
      throw Error('未匹配品牌 ' + id)
    })
  await frames(p)
}
test('twelve real EXIF makes retain independent offline artwork through batch sync and PNG ZIP export', async (t) => {
  const p = await start(t, false, targets.map(photo))
  for (const [n, label] of [
    [2, '显示相机信息'],
    [3, '显示拍摄参数'],
  ]) {
    await expand(p, n)
    await group(p, n).getByRole('switch', { name: label, exact: true }).click()
  }
  await expand(p, 4)
  const strip = p.locator('.strip'),
    dialog = p.locator('dialog[open]')
  await button(strip, '批量应用').click()
  await button(dialog, '确认应用').click()
  const expected = new Map()
  for (const [id] of targets) {
    await strip.getByTitle(id + '.jpg', { exact: true }).click()
    await checkBrand(p, id)
    const uri = await preview(p).evaluate((c) => c.toDataURL())
    const footer = await sharp(Buffer.from(uri.split(',')[1], 'base64'))
      .extract({ left: 0, top: 640, width: 960, height: 106 })
      .removeAlpha()
      .raw()
      .toBuffer()
    assert.ok(
      footer.some((v) => v < 150),
      id + ' 水印为空',
    )
    expected.set(id, footer)
  }
  assert.equal(new Set([...expected.values()].map((f) => f.toString('base64'))).size, targets.length)
  await p.locator('.export-btn').click()
  await dialog.getByLabel('导出范围').selectOption('all')
  await button(dialog, 'PNG').click()
  const [download] = await Promise.all([
    p.waitForEvent('download'),
    button(dialog, '导出 ' + targets.length + ' 张').click(),
  ])
  const zip = await JSZip.loadAsync(await readFile(await download.path()), { checkCRC32: true })
  assert.equal(Object.keys(zip.files).length, targets.length)
  for (const [id, original] of expected) {
    const output = await zip.file(id + '_LightMark.png').async('nodebuffer')
    const footer = await sharp(output)
      .extract({ left: 0, top: 640, width: 960, height: 106 })
      .removeAlpha()
      .raw()
      .toBuffer()
    assert.ok(footer.equals(original), id + ' 导出与预览不符')
  }
})

test('manual brand and transparent logo overrides can return to auto, unknown makes remain literal', async (t) => {
  const p = await start(t)
  await clickAndFocus(p, 'logo')
  await checkBrand(p, 'sony')
  const panel = group(p, 4)
  const select = p.locator('#lm-logo-select')
  await select.selectOption('canon')
  await checkBrand(p, 'canon')
  await select.selectOption('auto')
  await checkBrand(p, 'sony')
  const buffer = await sharp({ create: { width: 80, height: 60, channels: 4, background: '#19cb6c' } })
    .png()
    .toBuffer()
  await panel
    .getByLabel('上传 Logo', { exact: true })
    .setInputFiles({ name: 'custom.png', mimeType: 'image/png', buffer })
  await panel.getByAltText('当前标识').waitFor()
  await button(panel, '恢复自动匹配').click()
  await checkBrand(p, 'sony')
  assert.equal(await select.inputValue(), 'auto')
  await expand(p, 2)
  const make = p.locator('#lm-meta-make'),
    model = p.locator('#lm-meta-model')
  await model.fill('P42')
  await make.fill('MysteryOptics')
  await panel
    .locator('.lmi-brand-preview')
    .getByText('MysteryOptics', { exact: false })
    .or(panel.locator('.lmi-brand-preview').filter({ hasText: 'MysteryOptics' }))
    .first()
    .waitFor()
  assert.equal(await panel.locator('.lmi-brand-preview img[data-brand]').count(), 0)
  await make.fill('哈索')
  await checkBrand(p, 'hasselblad')
  await make.fill('')
  await model.fill('iPhone 15 Pro')
  await checkBrand(p, 'apple')
})
