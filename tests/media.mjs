// Run from the project with "node tests/media.mjs". No test files leave memory.
import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { build, normalizePath } from 'vite'
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import piexif from 'piexifjs'

let browser, page, jpeg
const toBase64 = (bytes) => bytes.toString('base64')

function cameraFile(orientation, iso = 125) {
  const tags = {
    '0th': { 271: 'Canon', 272: 'EOS R6', 274: orientation },
    Exif: {
      36867: '2024:05:19 14:36:54',
      33434: [1, 500],
      33437: [28, 10],
      34855: iso,
      37386: [35, 1],
      41989: 52,
      42036: 'RF 35mm f/1.8 IS STM',
    },
    GPS: {
      1: 'S',
      2: [
        [31, 1],
        [10, 1],
        [2, 1],
      ],
      3: 'E',
      4: [
        [121, 1],
        [45, 1],
        [13, 1],
      ],
    },
  }
  return Buffer.from(piexif.insert(piexif.dump(tags), jpeg.toString('binary')), 'binary')
}

before(async () => {
  // This entry exists only in the Vite plugin. Bundle the actual production modules.
  const entry = normalizePath(resolve('tests/virtual-media-entry.ts'))
  const bundle = await build({
    configFile: false,
    logLevel: 'error',
    plugins: [
      {
        name: 'lightmark-media-test',
        resolveId(id) {
          if (normalizePath(id) === entry) return entry
        },
        load(id) {
          if (id !== entry) return
          return [
            "import {importPhoto, importLogo} from '../src/media'",
            "import {exportPhotos, filename} from '../src/export'",
            "import {dimensions, render} from '../src/render'",
            "import {presets} from '../src/presets'",
            "import JSZip from 'jszip'",
            'Object.assign(window, {importPhoto, importLogo, exportPhotos, filename, dimensions, render, presets, JSZip})',
          ].join('\n')
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      target: 'es2022',
      lib: { entry, name: 'LightMarkTests', formats: ['iife'] },
    },
  })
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
  page = await browser.newPage()
  const output = Array.isArray(bundle) ? bundle[0].output : bundle.output
  await page.addScriptTag({ content: output.find((x) => x.type === 'chunk' && x.isEntry).code })
  await page.evaluate(() => {
    window.photo = (data, type = 'image/jpeg', name = '山川.jpg') =>
      importPhoto(
        new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type }),
        presets[0].style,
      )
    window.downloads = []
    // Capture the actual object URL before the browser writes anything to disk.
    HTMLAnchorElement.prototype.click = function () {
      downloads.push({ href: this.href, name: this.download })
    }
    window.options = {
      format: 'png',
      quality: 95,
      mode: 'original',
      ratio: 'original',
      width: 400,
      height: 300,
      long: 600,
      pattern: '{name}_LightMark',
    }
  })

  // A red top-left quadrant on blue makes every mirrored EXIF case testable.
  jpeg = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#2f94e4' } })
    .composite([
      { input: { create: { width: 320, height: 240, channels: 3, background: '#ee0842' } }, left: 0, top: 0 },
    ])
    .jpeg()
    .toBuffer()
})

after(async () => {
  await browser?.close()
})

test('EXIF orientation 1–8, including reflections, in JPEG, PNG and WebP', async () => {
  const redCorners = [0, 1, 3, 2, 0, 1, 3, 2] // TL, TR, BL, BR
  for (let orientation = 1; orientation <= 8; orientation++) {
    const src = cameraFile(orientation)
    const cases = [
      [toBase64(src), 'image/jpeg'],
      [toBase64(await sharp(src).keepExif().png().toBuffer()), 'image/png'],
      [toBase64(await sharp(src).keepExif().webp().toBuffer()), 'image/webp'],
    ]
    const results = await page.evaluate(async (files) => {
      return Promise.all(
        files.map(async ([data, type]) => {
          const p = await photo(data, type)
          const { width: w, height: h } = p
          const ctx = p.preview.getContext('2d')
          const red = [
            [5, 5],
            [w - 5, 5],
            [5, h - 5],
            [w - 5, h - 5],
          ].map(([x, y]) => ctx.getImageData(x, y, 1, 1).data[0] > 175)
          return { width: w, height: h, red, meta: p.meta, gpsVisible: p.style.visible.includes('location') }
        }),
      )
    }, cases)
    for (const [i, result] of results.entries()) {
      const label = cases[i][1] + ' orientation=' + orientation
      assert.deepEqual([result.width, result.height], orientation >= 5 ? [480, 640] : [640, 480], label)
      assert.deepEqual(
        result.red,
        [0, 1, 2, 3].map((c) => c === redCorners[orientation - 1]),
        label,
      )
      const { dimensions, orientation: tag, ...values } = result.meta
      assert.equal(dimensions, result.width + ' × ' + result.height)
      assert.ok(tag, label)
      assert.deepEqual(
        values,
        {
          make: 'Canon',
          model: 'EOS R6',
          lens: 'RF 35mm f/1.8 IS STM',
          focal: '35',
          equiv: '52',
          shutter: '1/500',
          aperture: '2.8',
          iso: '125',
          date: '2024-05-19 14:36:54',
          location: '31.16722° S, 121.75361° E',
        },
        label,
      )
      assert.equal(result.gpsVisible, false)
    }
  }
})

test('missing EXIF stays empty, damaged files and unsupported formats report errors', async () => {
  const png = await sharp(jpeg).png().toBuffer()
  const meta = await page.evaluate(async (data) => (await photo(data, 'image/png')).meta, toBase64(png))
  assert.equal(meta.dimensions, '640 × 480')
  for (const [key, value] of Object.entries(meta)) if (key !== 'dimensions') assert.equal(value, '', key)
  await assert.rejects(
    page.evaluate(() => photo('AQID', 'image/heic', 'test.HEIC')),
    /HEIC/,
  )
  await assert.rejects(
    page.evaluate(() => photo('/9j/', 'image/jpeg')),
    /解码|损坏/,
  )
})

test('all presets use the same hit positions at preview and original resolution', async () => {
  for (const orientation of [1, 6]) {
    const results = await page.evaluate(
      async (data) => {
        const p = await photo(data)
        const rows = []
        for (const preset of presets) {
          p.style = { ...preset.style, photographer: 'Lin Chen', title: '山川', subtitle: 'RIVER' }
          const small = document.createElement('canvas'),
            full = document.createElement('canvas')
          const a = await render(small, p, p.preview, undefined, 240)
          const b = await render(full, p, p.preview)
          const same =
            a.length === b.length &&
            a.every(
              (hit, i) =>
                hit.layer === b[i].layer && ['x', 'y', 'w', 'h'].every((k) => Math.abs(hit[k] - b[i][k]) < 0.01),
            )
          const inside = a.every((h) => h.x >= 0 && h.y >= 0 && h.x <= 1 && h.y <= 1 && h.w > 0 && h.h > 0)
          rows.push({ id: preset.id, same, inside, count: a.length, max: Math.max(small.width, small.height) })
        }
        return rows
      },
      toBase64(cameraFile(orientation)),
    )
    assert.equal(results.length, 8)
    for (const row of results) {
      assert.ok(row.same && row.inside && row.count > 0, JSON.stringify(row))
      assert.equal(row.max, 240)
    }
  }
})

test('lossless export matches canvas preview and preserves every pixel above the new footer', async () => {
  const result = await page.evaluate(
    async (data) => {
      const input = await photo(data)
      const original = input.preview.getContext('2d').getImageData(0, 0, input.width, input.height).data
      const stats = []
      for (const preset of presets) {
        const p = {
          ...input,
          style: { ...preset.style, photographer: 'Lin Chen', title: '山川', subtitle: 'RIVER' },
        }
        const preview = document.createElement('canvas')
        await render(preview, p, p.preview, options)
        const expected = preview.getContext('2d').getImageData(0, 0, preview.width, preview.height).data
        const report = await exportPhotos([p], options, () => {}, new AbortController().signal)
        if (report.errors.length) throw Error(report.errors.join('\n'))
        const blob = await (await fetch(downloads.at(-1).href)).blob()
        const exported = await importPhoto(new File([blob], 'export.png', { type: 'image/png' }), p.style)
        const actual = exported.preview.getContext('2d').getImageData(0, 0, exported.width, exported.height).data
        const same = expected.length === actual.length && expected.every((v, i) => v === actual[i])
        const kept =
          !['white', 'black'].includes(preset.id) ||
          (exported.width === p.width && exported.height > p.height && original.every((v, i) => v === actual[i]))
        stats.push({ id: preset.id, same, kept })
      }
      return stats
    },
    toBase64(cameraFile(6)),
  )
  for (const row of result) assert.ok(row.same && row.kept, JSON.stringify(row))
})

test('safe transparent logo import, no injected script, no remote SVG resources', async () => {
  const result = await page.evaluate(async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" onload="window.hack=1">' +
      '<script>window.hack=2;</script><rect width="55" height="30" fill="#fa2"/></svg>'
    const logo = await importLogo(new File([svg], 'safe.svg', { type: 'image/svg+xml' }))
    const bitmap = await createImageBitmap(await (await fetch(logo)).blob())
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0, 100, 50)
    bitmap.close()
    const png = await importLogo(new File([await (await fetch(logo)).blob()], 'safe.png', { type: 'image/png' }))
    return [logo.slice(0, 22), png.slice(0, 22), ctx.getImageData(99, 49, 1, 1).data[3], !!window.hack]
  })
  assert.deepEqual(result, ['data:image/png;base64,', 'data:image/png;base64,', 0, false])
  await assert.rejects(
    page.evaluate(() =>
      importLogo(
        new File(
          [
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><image href="https://example.invalid/test"/></svg>',
          ],
          'external.svg',
        ),
      ),
    ),
    /引用/,
  )
})

test('ZIP CRC, same-name deduplication, per-photo metadata, partial failure and cancellation', async () => {
  const batch = await page.evaluate(
    async (inputs) => {
      const photos = await Promise.all(inputs.map((data) => photo(data)))
      const fail = { ...photos[0], name: 'bad.jpg', file: new File(['bad'], 'bad.jpg') }
      const progress = []
      const opts = { ...options, pattern: '{author}_{date}_{n}' }
      const custom = filename({ ...photos[0], style: { ...photos[0].style, photographer: 'Chen' } }, opts, 2)
      const report = await exportPhotos(
        [...photos, fail],
        options,
        (p) => progress.push(p.done),
        new AbortController().signal,
      )
      const zipBlob = await (await fetch(downloads.at(-1).href)).blob()
      const zip = await JSZip.loadAsync(await zipBlob.arrayBuffer(), { checkCRC32: true })
      const outputs = []
      for (const [name, item] of Object.entries(zip.files)) {
        const blob = await item.async('blob')
        const decoded = await importPhoto(new File([blob], name, { type: 'image/png' }), presets[0].style)
        const ctx = decoded.preview.getContext('2d')
        const footer = ctx.getImageData(0, photos[0].height, decoded.width, decoded.height - photos[0].height)
        outputs.push({
          name,
          dimensions: [decoded.width, decoded.height],
          gps: decoded.meta.location,
          footer: Array.from(footer.data).reduce((sum, v) => sum + v, 0),
        })
      }
      const count = downloads.length
      const abort = new AbortController()
      abort.abort()
      const cancelled = await exportPhotos(photos, options, () => {}, abort.signal)
      return { custom, report, progress, outputs, cancelled, noDownload: downloads.length === count }
    },
    [toBase64(cameraFile(6)), toBase64(cameraFile(6, 1600)), toBase64(cameraFile(6, 800))],
  )
  assert.equal(batch.custom, 'Chen_20240519_003.png')
  assert.equal(batch.report.done, 4)
  assert.equal(batch.report.errors.length, 1)
  assert.match(batch.report.errors[0], /bad\.jpg/)
  assert.deepEqual(
    batch.progress,
    [...batch.progress].sort((a, b) => a - b),
  )
  assert.deepEqual(
    batch.outputs.map((x) => x.name),
    ['山川_LightMark.png', '山川_LightMark_2.png', '山川_LightMark_3.png'],
  )
  assert.equal(new Set(batch.outputs.map((x) => x.footer)).size, 3)
  for (const entry of batch.outputs) {
    assert.equal(entry.gps, '')
    assert.equal(entry.dimensions[0], 480)
    assert.ok(entry.dimensions[1] > 640)
  }
  assert.ok(batch.noDownload)
  assert.equal(batch.cancelled.phase, '已取消')
})

test('25 MP original, exact sizes, aspect-ratio padding, JPG/WebP encoding, GPS removal', async () => {
  const large = await sharp({ create: { width: 6100, height: 4100, channels: 3, background: '#918322' } })
    .jpeg()
    .toBuffer()
  const result = await page.evaluate(
    async ([small, large]) => {
      const a = await photo(small),
        b = await photo(large)
      const out = []
      for (const [p, format, ratio, mode] of [
        [a, 'jpg', 'original', 'custom'],
        [a, 'webp', '16:9', 'long'],
        [a, 'png', '3:4', 'original'],
        [a, 'png', '1:1', 'original'],
        [b, 'jpg', 'original', 'original'],
      ]) {
        const opts = { ...options, format, ratio, mode }
        const report = await exportPhotos([p], opts, () => {}, new AbortController().signal)
        if (report.errors.length) throw Error(report.errors.join('\n'))
        const file = await (await fetch(downloads.at(-1).href)).blob()
        const exported = await importPhoto(
          new File([file], 'result.' + format, { type: file.type }),
          presets[0].style,
        )
        out.push([file.type, exported.width, exported.height, exported.meta.location])
      }
      return { out, preview: [b.preview.width, b.preview.height], bottom: b.style.margins.bottom }
    },
    [toBase64(cameraFile(1)), toBase64(large)],
  )
  assert.equal(Math.max(...result.preview), 1920)
  assert.deepEqual(result.out, [
    ['image/jpeg', 400, 300, ''],
    ['image/webp', 600, 338, ''],
    ['image/png', 640, 853, ''],
    ['image/png', 640, 640, ''],
    ['image/jpeg', 6100, 4100 + Math.round((6100 * result.bottom) / 100), ''],
  ])
})
