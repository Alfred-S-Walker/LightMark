// End-to-end acceptance checks for the standalone file, without a development server.
// Run "npm run build" first. Set CHROME_PATH to test a particular Chromium build.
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
const title = (root, text) => root.getByTitle(text, { exact: true })
const button = (root, name) => root.getByRole('button', { name, exact: true })
const field = (root, label) => root.getByLabel(label, { exact: true })
const preview = '.artwork canvas'
const modal = 'dialog[open]'
const presetName = '山川 · 旅行黑框'
let browser, files

before(async () => {
  assert.ok(existsSync(file), '请先执行 npm run build，生成 dist/index.html')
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
  if (!executablePath) throw Error('请安装 Chrome 或 Edge，或设置 CHROME_PATH。')
  browser = await chromium.launch({ executablePath, headless: true })
  const pixels = sharp({ create: { width: 960, height: 640, channels: 3, background: '#286f95' } })
  const plain = await pixels.clone().jpeg().toBuffer()
  function jpeg(name, model, iso, orientation, date) {
    const tags = {
      '0th': { 271: 'Canon', 272: model, 274: orientation },
      Exif: { 36867: date, 33434: [1, 500], 33437: [28, 10], 34855: iso, 37386: [35, 1], 42036: 'RF 35mm' },
    }
    const buffer = Buffer.from(piexif.insert(piexif.dump(tags), plain.toString('binary')), 'binary')
    return { name, mimeType: 'image/jpeg', buffer }
  }
  files = [
    jpeg('Blue.jpg', 'EOS R6', 125, 1, '2025:04:05 16:48:22'),
    jpeg('River.jpg', 'EOS R5', 1600, 6, '2022:09:12 09:17:53'),
    { name: 'Plain.png', mimeType: 'image/png', buffer: await pixels.clone().png().toBuffer() },
  ]
})

after(async () => {
  await browser?.close()
})

async function openApp(t, mobile = false) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: 1,
    acceptDownloads: true,
    locale: 'zh-CN',
    offline: true,
  })
  const page = await context.newPage()
  const errors = [],
    outside = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) outside.push(req.url())
  })
  page.setDefaultTimeout(9000)
  t.after(async () => {
    await context.close()
    assert.deepEqual(errors, [], '页面脚本错误')
    assert.deepEqual(outside, [], '离线版本不应向外部服务发出请求')
  })
  await page.goto(pathToFileURL(file).href)
  await page.locator(preview).waitFor()
  await page.waitForFunction((sel) => document.querySelector(sel)?.width > 300, preview)
  return page
}

async function importFiles(page, list = files) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('header button[title^="导入照片"]').click(),
  ])
  assert.ok(chooser.isMultiple())
  await chooser.setFiles(list)
  await page.waitForFunction((sel) => document.querySelector(sel)?.width === 960, preview)
  await page.locator(modal).waitFor({ state: 'hidden' })
}

async function expand(page, n) {
  const heading = page.locator('.lmi-group[data-group="' + n + '"] .lmi-title')
  if ((await heading.getAttribute('aria-expanded')) !== 'true') await heading.click()
}

async function downloadFile(page, count) {
  const dialog = page.locator(modal)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button(dialog, '导出 ' + count + ' 张').click(),
  ])
  await dialog.getByText('导出完成', { exact: true }).waitFor()
  assert.match(await dialog.innerText(), new RegExp('成功 ' + count + ' 张\\s*失败 0 张'))
  assert.equal(await download.failure(), null)
  const buffer = await readFile(await download.path())
  await button(dialog, '完成').click()
  return { buffer, name: download.suggestedFilename() }
}

test('desktop file:// workflow — import, compare, edit, undo, batch, ZIP and IndexedDB', async (t) => {
  const p = await openApp(t)
  const library = p.locator('.library'),
    strip = p.locator('.strip'),
    dialog = p.locator(modal)
  const tabs = library.locator('.tabs')
  const shot = (name) => title(strip, name)
  const input = (key) => p.locator('#lm-meta-' + key)
  const toolbar = p.locator('header')
  assert.equal(await library.locator('.sample').count(), 8)
  await importFiles(p)
  assert.equal(await strip.locator('.shot').count(), 3)
  assert.equal(await strip.locator('.current .thumb').getAttribute('title'), 'Blue.jpg')

  // The compare action should switch the live canvas back to the source on press.
  await p.locator('.compare').hover()
  await p.mouse.down()
  await p.waitForFunction((sel) => document.querySelector(sel).height === 640, preview)
  await p.mouse.up()
  await p.waitForFunction((sel) => document.querySelector(sel).height > 640, preview)
  await p.locator('.fullbtn').click()
  await p.locator('.stage.full').waitFor()
  await p.keyboard.press('Escape')
  await p.locator('.stage.full').waitFor({ state: 'hidden' })

  await expand(p, 2)
  assert.equal(await input('model').inputValue(), 'EOS R6')
  await expand(p, 3)
  assert.equal(await input('iso').inputValue(), '125')
  await title(p, '显示拍摄地点').waitFor()
  const original = await p.locator(preview).evaluate((c) => c.toDataURL())
  await input('iso').fill('3200')
  await p.waitForFunction(
    ([sel, before]) => document.querySelector(sel).toDataURL() !== before,
    [preview, original],
  )
  await toolbar.locator('button[title^="撤销"]').click()
  assert.equal(await input('iso').inputValue(), '125')
  await p.waitForFunction(
    ([sel, before]) => document.querySelector(sel).toDataURL() === before,
    [preview, original],
  )
  await toolbar.locator('button[title^="重做"]').click()
  assert.equal(await input('iso').inputValue(), '3200')
  await title(library, '应用经典黑框').click()
  await expand(p, 5)
  const author = field(p.locator('.lm-inspector'), '摄影师')
  const copyright = field(p.locator('.lm-inspector'), '版权声明')
  await author.fill('Chen')
  await copyright.fill('© Solo')
  await toolbar.locator('.save-btn').click()
  await dialog.getByPlaceholder('为模板命名').fill(presetName)
  await button(dialog, '保存模板').click()
  await button(tabs, '我的').click()
  await title(library, '收藏' + presetName).click()
  await button(tabs, '收藏').click()
  await title(library, '取消收藏' + presetName).waitFor()

  await button(strip, '全选').click()
  assert.equal(await strip.locator('.picked').count(), 3)
  await button(strip, '应用到所选').click()
  await field(dialog, '摄影师').check()
  await button(dialog, '确认应用').click()
  await shot('River.jpg').click()
  assert.equal(await input('model').inputValue(), 'EOS R5')
  assert.equal(await input('iso').inputValue(), '1600')
  assert.equal(await author.inputValue(), 'Chen')
  assert.equal(await copyright.inputValue(), '')
  assert.equal(await p.locator('.dimensions').innerText(), '640 × 960')
  await shot('Plain.png').click()
  assert.equal(await input('model').inputValue(), '')
  assert.equal(await input('iso').inputValue(), '')
  await shot('Blue.jpg').click()
  assert.equal(await input('iso').inputValue(), '3200')
  await shot('River.jpg').click({ modifiers: ['Control'] })
  assert.equal(await strip.locator('.picked').count(), 2)

  await toolbar.locator('.export-btn').click()
  assert.equal(await field(dialog, '导出范围').inputValue(), 'selected')
  await button(dialog, 'PNG').click()
  await field(dialog, '文件命名').selectOption('{author}_{date}_{n}')
  const output = await downloadFile(p, 2)
  assert.match(output.name, /\.zip$/i)
  const zip = await JSZip.loadAsync(output.buffer, { checkCRC32: true })
  assert.deepEqual(Object.keys(zip.files), ['Chen_20250405_001.png', 'Chen_20220912_002.png'])
  for (const [i, entry] of Object.values(zip.files).entries()) {
    const file = await entry.async('nodebuffer')
    const meta = await sharp(file).metadata()
    assert.equal(meta.format, 'png')
    assert.equal(meta.exif, undefined)
    assert.equal(meta.width, i ? 640 : 960)
    assert.ok(meta.height > (i ? 960 : 640))
    const corner = await sharp(file)
      .extract({ left: 1, top: meta.height - 2, width: 1, height: 1 })
      .raw()
      .toBuffer()
    assert.deepEqual([...corner.subarray(0, 3)], [0, 0, 0], '批量应用的黑框应同时出现在两张照片上')
  }

  // Check persistence from the UI after the whole file has been reopened.
  await title(toolbar, '切换浅色模式').click()
  await p.locator('html[data-theme="light"]').waitFor()
  await button(tabs, '我的').click()
  await title(library, '管理模板').click()
  await button(library, '复制模板').click()
  await title(library, '应用' + presetName + ' 副本').waitFor()
  await library.locator('.preset').first().getByTitle('管理模板').click()
  await button(library, '删除模板').click()
  await button(dialog, '删除').click()
  await title(library, '应用' + presetName + ' 副本').waitFor({ state: 'detached' })
  await p.reload()
  await p.locator(preview).waitFor()
  await p.locator('html[data-theme="light"]').waitFor()
  await button(tabs, '收藏').click()
  assert.equal(await library.locator('.sample').count(), 1)
  await title(library, '应用' + presetName).click()
  await expand(p, 5)
  assert.equal(await author.inputValue(), 'Chen')
  assert.equal(await copyright.inputValue(), '© Solo')
  await expand(p, 3)
  assert.notEqual(await input('iso').inputValue(), '3200', '模板不应保存第一张照片的 EXIF')
  await toolbar.locator('.export-btn').click()
  assert.equal(await dialog.locator('.seg .on').innerText(), 'PNG')
  assert.equal(await field(dialog, '文件命名').inputValue(), '{author}_{date}_{n}')
  await button(dialog, '取消').click()
})

test('drag and drop, unsupported file, ordering, selection and removal', async (t) => {
  const p = await openApp(t)
  const strip = p.locator('.strip'),
    dialog = p.locator(modal)
  await p.evaluate(
    (list) => {
      const transfer = new DataTransfer()
      for (const [name, type, data] of list) {
        transfer.items.add(new File([Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))], name, { type }))
      }
      transfer.items.add(new File(['unsupported'], 'test.HEIC', { type: 'image/heic' }))
      document
        .querySelector('main')
        .dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true }))
    },
    files.map((f) => [f.name, f.mimeType, f.buffer.toString('base64')]),
  )
  await dialog.getByText('导入结果').waitFor()
  assert.match(await dialog.innerText(), /成功 3 张\s*失败 1 张/)
  assert.match(await dialog.innerText(), /HEIC/)
  await button(dialog, '完成').click()
  await title(strip, '照片排序').click()
  await button(strip, '反转当前顺序').click()
  assert.equal(await strip.locator('.thumb').first().getAttribute('title'), 'Plain.png')
  await title(strip, 'Plain.png').click()
  await title(strip, 'River.jpg').click({ modifiers: ['Shift'] })
  assert.equal(await strip.locator('.picked').count(), 2)
  await strip.locator('button[title^="移除所选照片"]').click()
  await button(dialog, '移除').click()
  assert.equal(await strip.locator('.thumb').count(), 1)
  assert.equal(await strip.locator('.thumb').getAttribute('title'), 'Blue.jpg')
})

test('phone toolbar, touch swipe, pinch, metadata editing and a real single-file download', async (t) => {
  const p = await openApp(t, true)
  const dialog = p.locator(modal),
    tools = p.locator('.tools')
  await importFiles(p, [files[0]])
  if (await p.locator('.sheet-0').isVisible()) await title(p, '关闭模板').click()
  const cdp = await p.context().newCDPSession(p)
  const touch = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    })
  const bounds = await p.locator(preview).boundingBox()
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2
  await touch('touchStart', [[x + 60, y]])
  await touch('touchMove', [[x - 60, y]])
  await touch('touchEnd', [])
  // Chromium can suppress a synthesized tap immediately after a fast swipe.
  // Wait for the rendered black footer and use a regular click for this action.
  await p.waitForFunction((sel) => {
    const c = document.querySelector(sel)
    const pixel = c.getContext('2d').getImageData(1, c.height - 2, 1, 1).data
    return pixel[3] === 255 && pixel[0] === 0
  }, preview)
  if (!(await p.locator('.sheet-0').isVisible())) await button(tools, '模板').click()
  await p.locator('.library .chosen .sample[title="应用经典黑框"]').waitFor()
  await title(p, '关闭模板').tap()
  const before = parseInt(await p.locator('.zoomvalue').textContent())
  await touch('touchStart', [
    [x - 50, y],
    [x + 50, y],
  ])
  await touch('touchMove', [
    [x - 95, y],
    [x + 95, y],
  ])
  await touch('touchEnd', [])
  await p.waitForFunction((v) => parseInt(document.querySelector('.zoomvalue').textContent) > v, before)
  await button(tools, '参数').click()
  await p.locator('#lm-meta-iso').fill('800')
  await title(p, '收起设置').tap()
  await button(tools, '参数').tap()
  assert.equal(await p.locator('#lm-meta-iso').inputValue(), '800')
  await title(p, '收起设置').tap()
  await p.locator('header .export-btn').tap()
  await button(dialog, 'WebP').tap()
  await field(dialog, '输出尺寸').selectOption('custom')
  await field(dialog, '宽度').fill('540')
  await field(dialog, '高度').fill('720')
  const { buffer, name } = await downloadFile(p, 1)
  assert.equal(name, 'Blue_LightMark.webp')
  const image = await sharp(buffer).metadata()
  assert.deepEqual([image.format, image.width, image.height], ['webp', 540, 720])
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('all presets, zoom, uploaded logo storage, drawn signature and draggable layers', async (t) => {
  const p = await openApp(t)
  await importFiles(p, [files[0]])
  const library = p.locator('.library')
  const inspector = p.locator('.lm-inspector')
  const artwork = p.locator(preview)
  const drag = async (x, y, dx, dy) => {
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x + dx, y + dy, { steps: 10 })
    await p.mouse.up()
  }
  await p.locator('.actual').click()
  await p.waitForFunction(() => document.querySelector('.zoomvalue').textContent.startsWith('100%'))
  await p.locator('.viewport').hover()
  await p.mouse.wheel(0, -130)
  await p.waitForFunction(() => parseInt(document.querySelector('.zoomvalue').textContent) > 100)
  await p.locator('.fit').click()
  for (const sample of await library.locator('.sample').all()) {
    await sample.click()
    assert.equal(await sample.getAttribute('aria-pressed'), 'true')
  }
  await title(library, '应用品牌经典').click()
  await expand(p, 4)
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 40"><path fill="#dd9911" d="M0 40L40 0L80 40Z"/></svg>'
  await field(inspector, '上传 Logo').setInputFiles({
    name: 'mountain.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(svg),
  })
  await inspector.getByAltText('当前标识').waitFor()
  assert.match(await inspector.getByAltText('个人标识 1').getAttribute('src'), /^data:image\/png;base64,/)
  await button(inspector, '品牌标识居中').click()
  await p.waitForFunction((sel) => {
    const c = document.querySelector(sel)
    const rgba = c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data
    return rgba[0] > 175 && rgba[1] > 120 && rgba[2] < 60
  }, preview)
  const box = await artwork.boundingBox()
  await drag(box.x + box.width / 2, box.y + box.height / 2, 80, 50)
  assert.equal(await button(inspector, '品牌标识居中').getAttribute('aria-pressed'), 'false')
  await title(library, '应用艺术签名').click()
  await expand(p, 5)
  await button(inspector, '手写签名').click()
  const pad = p.locator('dialog.lmi-pad')
  const r = await pad.locator('canvas').boundingBox()
  await drag(r.x + 40, r.y + 30, 100, 60)
  await drag(r.x + 55, r.y + 80, 120, -40)
  await title(pad, '撤销一笔').click()
  await button(pad, '使用签名').click()
  await inspector.getByAltText('签名预览').waitFor()
  await p.reload()
  await artwork.waitFor()
  await expand(p, 4)
  await inspector.getByAltText('个人标识 1').waitFor()
})

test('high-resolution inspection uses a viewport tile and compare stays registered', async (t) => {
  const p = await openApp(t)
  const large = await sharp({ create: { width: 6100, height: 4100, channels: 3, background: '#183264' } })
    .jpeg()
    .toBuffer()
  await p
    .locator('main > input[type=file]')
    .setInputFiles({ name: 'large.jpg', mimeType: 'image/jpeg', buffer: large })
  await p.locator('.dimensions').getByText('6100 × 4100').waitFor()
  const original = p.getByLabel('照片实时预览')
  await p.locator('.actual').click()
  const tile = p.locator('canvas.detail-tile')
  await p.waitForFunction(() => document.querySelector('.detail-tile')?.width > 400)
  const stats = await tile.evaluate((c) => [
    c.width,
    c.height,
    ...c.getContext('2d').getImageData(40, 40, 1, 1).data,
  ])
  assert.ok(stats[0] < 1800 && stats[1] < 1500)
  assert.ok(Math.abs(stats[2] - 24) < 4 && Math.abs(stats[4] - 100) < 4)
  const rect = await original.boundingBox()
  await p.locator('.compare').hover()
  await p.mouse.down()
  await p.locator('.compare-flag').waitFor()
  const after = await original.boundingBox()
  assert.ok(
    Math.abs(rect.x - after.x) < 1 &&
      Math.abs(rect.y - after.y) < 1 &&
      after.width === 6100 &&
      after.height === 4100,
  )
  await p.mouse.up()
  await p.locator('.fit').click()
  await tile.waitFor({ state: 'detached' })
})
