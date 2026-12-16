import { useState, useEffect, useRef, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import { get, set } from 'idb-keyval'
import {
  Undo2,
  Redo2,
  Columns2,
  Sun,
  Moon,
  Download,
  BookmarkPlus,
  ImagePlus,
  ChevronDown,
  ChevronLeft,
  Grid2X2,
  Camera,
  Type,
  LayoutPanelTop,
  Stamp,
  Frame,
  Palette,
  Images,
  Check,
} from 'lucide-react'
import './style.css'
import { Inspector, labels, layerNames } from './Inspector'
import { Stage, Empty } from './Stage'
import { Strip, Library } from './Library'
import { Batch, Save, ExportDialog, Dialog, Confirm, defaultOptions } from './Dialogs'
import { demos, applyPreset, fixed } from './demo'
import { importPhoto } from './media'
import { presets } from './presets'
import {
  editGroup,
  keys,
  type EditKey,
  type EditRequest,
  type Field,
  type Photo,
  type Meta,
  type Style,
  type Preset,
  type ExportOptions,
  type Sel,
} from './types'

type Settings = {
  theme: string
  assets: string[]
  personal: Preset[]
  favorites: string[]
  recent: string[]
  last?: Style
  options: ExportOptions
}
const blank: Settings = {
  theme: 'dark',
  assets: [],
  personal: [],
  favorites: [],
  recent: [],
  options: defaultOptions,
}
const id = 'lightmark-library-1'
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2)
const actions = [
  ['模板', 0, Grid2X2],
  ['布局', 1, LayoutPanelTop],
  ['参数', 3, Camera],
  ['文字', 5, Type],
  ['Logo', 4, Stamp],
  ['边框', 7, Frame],
  ['颜色', 8, Palette],
  ['照片', 10, Images],
  ['保存', 11, BookmarkPlus],
] as const
const mq = matchMedia('(max-width:900px), (max-height:540px) and (pointer:coarse)')
type Modal =
  | 'save'
  | 'export'
  | 'batch'
  | 'remove'
  | 'delete'
  | 'about'
  | 'import'
  | 'error'
  | 'reset'
  | 'menu'
  | null
type Entry = {
  before: Photo[]
  after: Photo[]
  beforeIds: Record<string, string>
  afterIds: Record<string, string>
  focus: string
  key: string
  at: number
}
function Brand() {
  return (
    <svg className="brandicon" viewBox="0 0 40 40" aria-hidden="true">
      <g fill="currentColor" stroke="var(--deep)" strokeWidth="1.25" strokeLinejoin="round">
        {[0, 60, 120, 180, 240, 300].map((angle) => (
          <path
            key={angle}
            transform={'rotate(' + angle + ' 20 20)'}
            d="M3.77 12.2 A18 18 0 0 1 18.64 2.05 L24.5 12.2 Z"
          />
        ))}
      </g>
    </svg>
  )
}
function App() {
  const [settings, change] = useState<Settings>(blank),
    [ready, start] = useState(false)
  const [photos, update] = useState<Photo[]>([]),
    [samples, setSamples] = useState<Photo[]>([])
  const [current, focus] = useState(''),
    [selected, selectIds] = useState<string[]>([])
  const photo = photos.find((i) => i.id === current) || photos[0]
  const [mobile, small] = useState(mq.matches),
    [group, showGroup] = useState(mq.matches ? 0 : -1)
  const [modal, open] = useState<Modal>(null),
    [target, setTarget] = useState<Preset>()
  const [compare, preview] = useState(false),
    [full, maximize] = useState(false)
  const [message, toast] = useState(''),
    [fileMenu, dropdown] = useState(false),
    [dragging, drag] = useState(false)
  const [status, progress] = useState({ done: 0, total: 0, errors: [] as string[] })
  const [chosen, mark] = useState<Record<string, string>>({})
  const [editRequest, requestEdit] = useState<EditRequest>()
  const [selEl, setSelEl] = useState<Sel>()
  function editWatermark(key: EditKey) {
    const targetGroup = editGroup(key)
    maximize(false)
    dropdown(false)
    if (mobile) showGroup(targetGroup === 2 ? 3 : targetGroup)
    requestEdit({ key, group: targetGroup })
  }
  const [persistError, setPersistError] = useState(false)
  const input = useRef<HTMLInputElement>(null),
    timer = useRef<number>(0),
    working = useRef(false),
    cancel = useRef(false)
  const undoStack = useRef<Entry[]>([]),
    redoStack = useRef<Entry[]>([])
  const notify = useCallback((s: string) => {
    clearTimeout(timer.current)
    toast(s)
    timer.current = window.setTimeout(() => toast(''), 3200)
  }, [])
  const pref = (v: Partial<Settings>) => change((old) => ({ ...old, ...v }))
  const light = settings.theme === 'light'
  const chooseTheme = () => pref({ theme: light ? 'dark' : 'light' })
  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', light ? '#efefef' : '#141414')
  }, [settings.theme])
  useEffect(() => {
    const fn = () => {
      small(mq.matches)
      showGroup(-1)
    }
    mq.addEventListener('change', fn)
    Promise.all([
      demos().catch((e) => {
        notify('示例照片加载失败，可直接导入本地照片')
        console.warn(e)
        return [] as Photo[]
      }),
      get<Settings>(id).catch(() => {
        notify('浏览器已禁用本地存储，本次更改仅在当前窗口有效')
        return undefined
      }),
    ]).then(([photos, prefs]) => {
      setSamples(photos)
      update(photos)
      if (photos.length) single(photos[0].id)
      if (prefs) change({ ...blank, ...prefs })
      start(true)
    })
    return () => mq.removeEventListener('change', fn)
  }, [])
  useEffect(() => {
    if (!ready) return
    let saved = false
    const flush = () => {
      if (saved) return
      saved = true
      set(id, settings)
        .then(() => setPersistError(false))
        .catch(() => {
          setPersistError(true)
          notify('本地保存失败，请检查存储空间和浏览器权限')
        })
    }
    // Rapid continuous slider and pointer input must not queue hundreds of IndexedDB writes.
    const pending = window.setTimeout(flush, 120)
    window.addEventListener('pagehide', flush)
    return () => {
      clearTimeout(pending)
      window.removeEventListener('pagehide', flush)
    }
  }, [settings, ready])
  function close() {
    open(null)
    setTarget(undefined)
  }
  function single(pid: string) {
    focus(pid)
    selectIds([pid])
    dropdown(false)
    preview(false)
    setSelEl(undefined)
  }
  function select(pid: string, add = false, range = false) {
    if (range) {
      const a = photos.findIndex((p) => p.id === current),
        b = photos.findIndex((p) => p.id === pid)
      selectIds(photos.slice(Math.min(a, b), Math.max(a, b) + 1).map((p) => p.id))
      focus(pid)
    } else if (add) {
      if (selected.includes(pid)) {
        const next = selected.filter((i) => i !== pid)
        if (next.length) {
          selectIds(next)
          if (pid === current) focus(next[0])
        }
      } else {
        selectIds([...selected, pid])
      }
    } else single(pid)
  }
  function clearHistory() {
    undoStack.current = []
    redoStack.current = []
  }
  function commit(next: Photo[], key = '', ids?: Record<string, string>) {
    const stack = undoStack.current,
      last = stack.at(-1),
      at = Date.now()
    const afterIds = ids ? { ...chosen, ...ids } : chosen
    const groupable = key && !['style:show', 'style:visible', 'style:order', 'style:positions'].includes(key)
    if (
      groupable &&
      last?.key === key &&
      last.focus === current &&
      (key.startsWith('drag') || key.startsWith('resize') || at - last.at < 550)
    ) {
      last.after = next
      last.afterIds = afterIds
      last.at = at
    } else {
      stack.push({ before: photos, after: next, beforeIds: chosen, afterIds, focus: current, key, at })
      if (stack.length > 65) stack.shift()
    }
    redoStack.current = []
    update(next)
    if (ids) mark((old) => ({ ...old, ...ids }))
    const changed = next.find((i) => i.id === current)
    if (changed && !changed.demo && photo.style !== changed.style) pref({ last: safeStyle(changed.style) })
  }
  function safeStyle(style: Style) {
    return { ...style, visible: style.visible.filter((k) => k !== 'location') }
  }
  function edit(style: Partial<Style>, key?: string) {
    const s = { ...photo.style, ...style }
    commit(
      photos.map((p) => (p === photo ? { ...p, style: s } : p)),
      key || 'style:' + Object.keys(style).join(),
    )
  }
  function meta(data: Partial<Meta>) {
    commit(
      photos.map((p) => (p === photo ? { ...p, meta: { ...p.meta, ...data } } : p)),
      'meta:' + Object.keys(data).join(),
    )
  }
  // Esc on a picked watermark element hides it, the same as its eye toggle.
  function dismiss() {
    if (!selEl || !photo) return
    const { layer, key } = selEl
    const field = !!key && (keys as readonly string[]).includes(key)
    if (field) edit({ visible: photo.style.visible.filter((f) => f !== key) }, 'style:visible')
    else edit({ show: { ...photo.style.show, [layer]: false } }, 'style:show')
    setSelEl(undefined)
    ;(document.activeElement as HTMLElement | null)?.blur()
    notify('已隐藏「' + (field && key ? labels[key as Field] : layerNames[layer]) + '」，Ctrl+Z 可恢复')
  }
  function history(back: boolean) {
    const from = back ? undoStack.current : redoStack.current,
      to = back ? redoStack.current : undoStack.current
    const item = from.pop()
    if (!item) return
    to.push(item)
    const state = back ? item.before : item.after
    update(state)
    const changed = state.find((i) => i.id === item.focus)
    if (changed) {
      if (current !== changed.id) single(changed.id)
      if (!changed.demo) pref({ last: safeStyle(changed.style) })
    }
    mark(back ? item.beforeIds : item.afterIds)
  }
  const selectedId = photo
    ? settings.personal.some((p) => p.id === chosen[photo.id])
      ? chosen[photo.id]
      : photo.style.kind
    : ''
  const saveCurrent = () => {
    setTarget(settings.personal.find((t) => t.id === selectedId))
    open('save')
  }
  function choose(t: Preset) {
    if (!photo) return
    const style = applyPreset(t, photo.style)
    commit(
      photos.map((p) => (p === photo ? { ...p, style } : p)),
      '',
      { [current]: t.id },
    )
    pref({ recent: [t.id, ...settings.recent.filter((i) => i !== t.id)].slice(0, 20) })
    if (style.kind === 'signature' && !style.signatureImage && !style.photographer)
      notify('请在「摄影师签名」中输入姓名、手写或上传签名')
  }
  function swipe(d: number) {
    choose(presets[(presets.findIndex((p) => p.id === photo.style.kind) + d + presets.length) % presets.length])
  }
  function manage(t: Preset, a: 'copy' | 'edit' | 'delete') {
    if (a === 'copy') {
      pref({ personal: [{ ...t, id: uid(), name: t.name + ' 副本' }, ...settings.personal] })
      notify('模板已复制')
    } else {
      if (a === 'edit' && selectedId !== t.id) choose(t)
      setTarget(t)
      open(a === 'delete' ? 'delete' : 'save')
    }
  }
  function save(name: string, style: Style, replacing: boolean) {
    const item = { name, style: safeStyle(style), id: replacing && target ? target.id : uid(), en: '' }
    pref({ personal: [item, ...settings.personal.filter((t) => t.id !== item.id)] })
    mark({ ...chosen, [current]: item.id })
    close()
    notify(persistError ? '浏览器存储不可用，模板仅在当前窗口有效' : '已保存至「我的」模板')
  }
  function batch(all: boolean, fields: readonly string[]) {
    const ids: Record<string, string> = {}
    const next = photos.map((p) => {
      if (p === photo || (!all && !selected.includes(p.id))) return p
      const style = { ...photo.style }
      for (const k of fixed) if (!fields.includes(k)) style[k] = p.style[k]
      if (!p.style.visible.includes('location')) style.visible = style.visible.filter((k) => k !== 'location')
      ids[p.id] = selectedId
      return { ...p, style }
    })
    commit(next, '', ids)
    close()
    notify('已同步到 ' + Object.keys(ids).length + ' 张其他照片')
  }
  function remove() {
    const next = photos.filter((p) => !selected.includes(p.id)),
      i = photos.indexOf(photo)
    update(next)
    single(next[Math.min(next.length - 1, i)]?.id || '')
    clearHistory()
    showGroup(-1)
    close()
  }
  function move(from: string, to: string) {
    const a = photos.findIndex((p) => p.id === from),
      b = photos.findIndex((p) => p.id === to)
    if (a < 0 || b < 0 || a === b) return
    const next = photos.slice()
    next.splice(b, 0, ...next.splice(a, 1))
    commit(next)
  }
  function sort(rule: string) {
    const next = photos.slice()
    if (rule.startsWith('反转')) next.reverse()
    else
      next.sort((a, b) =>
        rule.startsWith('文件')
          ? a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
          : a.meta.date.localeCompare(b.meta.date) * (rule.endsWith('降序') ? -1 : 1),
      )
    commit(next)
  }
  function importClick() {
    input.current?.click()
  }
  async function ingest(files: File[]) {
    if (!ready || working.current || !files.length) return
    working.current = true
    cancel.current = false
    drag(false)
    showGroup(-1)
    maximize(false)
    dropdown(false)
    const errors: string[] = [],
      added: Photo[] = []
    let style = settings.last || presets[0].style
    if (photo && !photo.demo) style = photo.style
    if (photo?.demo && undoStack.current.length) {
      style = { ...photo.style }
      const sample = samples.find((p) => p.id === photo.id)
      for (const k of fixed)
        if (sample?.style[k] === style[k]) style[k] = presets.find((v) => v.id === style.kind)!.style[k]
    }
    const s = safeStyle(style)
    open('import')
    progress({ done: 0, total: files.length, errors })
    const count = files.length + (photo?.demo ? 0 : photos.length)
    const edge = count > 60 ? 768 : count > 20 ? 1200 : 1920
    for (const f of files) {
      if (cancel.current) break
      try {
        added.push(await importPhoto(f, s, edge))
      } catch (e) {
        errors.push(f.name + ' · ' + (e instanceof Error ? e.message : '无法读取照片'))
      }
      progress({ done: added.length + errors.length, total: files.length, errors: [...errors] })
    }
    if (added.length) {
      update(photo?.demo ? added : [...photos, ...added])
      single(added[0].id)
      clearHistory()
      pref({ last: s })
      notify(
        '已导入 ' +
          added.length +
          ' 张照片' +
          (!added[0].meta.model && !added[0].meta.focal ? ' · 当前照片缺少拍摄参数，可手动补充' : ''),
      )
    }
    open(errors.length ? 'error' : null)
    working.current = false
  }
  function toggleAll() {
    if (selected.length === photos.length) single(current)
    else selectIds(photos.map((p) => p.id))
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (modal || !photo || document.querySelector('dialog[open]')) return
      const k = e.key.toLowerCase()
      // A picked watermark element is deleted first, even from a focused field.
      if (k === 'escape' && selEl) {
        dismiss()
        return
      }
      if (/INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement)?.tagName)) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && ['z', 'y', 'a', 's', 'o', 'e'].includes(k)) {
        e.preventDefault()
        if (k === 'z' || k === 'y') history(k === 'z' && !e.shiftKey)
        if (k === 'a') selectIds(photos.map((p) => p.id))
        if (k === 's') saveCurrent()
        if (k === 'o') importClick()
        if (k === 'e') open('export')
        return
      }
      if (mod) return
      if (e.code === 'Space' && !(e.target as HTMLElement).matches(':focus-visible:is(button)')) {
        e.preventDefault()
        preview(true)
      }
      if (k === 'escape') {
        maximize(false)
        showGroup(-1)
        dropdown(false)
        preview(false)
      }
      if (k === 'f') maximize(!full)
      if (k === 'delete') open('remove')
      if (k === 'arrowright' || k === 'arrowleft')
        single(photos[(photos.indexOf(photo) + (k === 'arrowright' ? 1 : -1) + photos.length) % photos.length].id)
    }
    const release = () => preview(false)
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') release()
    }
    window.addEventListener('keydown', key)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', release)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', release)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
    }
  })
  const format = 'JPG、JPEG、PNG、WebP'
  const inspector = photo && (
    <Inspector
      photo={photo}
      request={editRequest}
      onNavigated={() => requestEdit(undefined)}
      onStyle={edit}
      onMeta={meta}
      onReset={() => open('reset')}
      notify={notify}
      assets={settings.assets}
      onAssets={(assets) => pref({ assets })}
      mobileGroup={mobile ? group : undefined}
      onClose={() => showGroup(-1)}
    />
  )
  const library = photo && (
    <Library
      photo={photo}
      examples={samples}
      personal={settings.personal}
      active={selectedId}
      favorites={settings.favorites}
      recent={settings.recent}
      mobile={mobile}
      choose={choose}
      heart={(v) =>
        pref({
          favorites: settings.favorites.includes(v)
            ? settings.favorites.filter((x) => x !== v)
            : [...settings.favorites, v],
        })
      }
      manage={manage}
      close={() => showGroup(-1)}
      save={saveCurrent}
    />
  )
  const strip = photo && (
    <Strip
      photos={photos}
      active={current}
      selected={selected}
      select={select}
      setAll={toggleAll}
      remove={() => open('remove')}
      batch={() => open('batch')}
      add={importClick}
      sort={sort}
      reorder={move}
      mobile={mobile}
    />
  )
  const theme = (
    <button className="icon theme" title={light ? '切换深色模式' : '切换浅色模式'} onClick={chooseTheme}>
      {light ? <Moon /> : <Sun />}
    </button>
  )
  const logo = (
    <button className="brand" onClick={() => open('about')} title="关于光印 LightMark">
      <Brand />
      <strong>光印</strong>
      <span>LightMark</span>
    </button>
  )
  return (
    <main
      className="app"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          if (!modal) drag(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) drag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        drag(false)
        if (!modal) ingest([...e.dataTransfer.files])
      }}
    >
      <input
        hidden
        ref={input}
        type="file"
        multiple
        aria-label="导入照片"
        accept=".jpg,.jpeg,.png,.webp,.heic,.heif,.dng,.arw,.nef,.cr2,.cr3,.raf,.raw"
        onChange={(e) => {
          ingest([...(e.target.files || [])])
          e.target.value = ''
        }}
      />
      <header className="top">
        {mobile ? (
          <button className="icon" title="返回" onClick={() => (group >= 0 ? showGroup(-1) : open('menu'))}>
            <ChevronLeft size={23} />
          </button>
        ) : (
          logo
        )}
        <div className="filetools">
          {!mobile && photo && (
            <>
              <div className="relative filename">
                <button title={photo.name} onClick={() => dropdown(!fileMenu)}>
                  <span>{photo.name}</span>
                  {photo.demo && <em>示例</em>}
                  <ChevronDown size={14} />
                </button>
                {fileMenu && (
                  <>
                    <div className="scrim" onClick={() => dropdown(false)} />
                    <div className="popup filelist">
                      {photos.map((p) => (
                        <button key={p.id} onClick={() => single(p.id)}>
                          <img src={p.thumb} />
                          <span>{p.name}</span>
                          {p.id === current && <Check size={14} />}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
              <b className="vline" />
            </>
          )}
          <button
            className="icon"
            title="撤销 (Ctrl+Z)"
            disabled={!undoStack.current.length}
            onClick={() => history(true)}
          >
            <Undo2 />
          </button>
          <button
            className="icon"
            title="重做 (Ctrl+Shift+Z)"
            disabled={!redoStack.current.length}
            onClick={() => history(false)}
          >
            <Redo2 />
          </button>
          <b className="vline" />
          <button
            className={'compare' + (compare ? ' accented' : '')}
            title="按住查看原图（空格）"
            disabled={!photo}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              e.preventDefault()
              preview(true)
            }}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') preview(true)
            }}
            onKeyUp={() => preview(false)}
          >
            <Columns2 />
            <span>原图</span>
          </button>
        </div>
        <div className="top-actions">
          {!mobile && (
            <>
              {theme}
              <b className="vline" />
            </>
          )}
          <button
            className={mobile ? 'icon' : 'outline import-btn'}
            title="导入照片 (Ctrl+O)"
            disabled={!ready}
            onClick={importClick}
          >
            <ImagePlus />
            {!mobile && '导入照片'}
          </button>
          {!mobile && (
            <button className="outline save-btn" title="保存模板 (Ctrl+S)" disabled={!photo} onClick={saveCurrent}>
              <BookmarkPlus />
              保存模板
            </button>
          )}
          <button
            className="gold export-btn"
            title="导出照片 (Ctrl+E)"
            disabled={!photo}
            onClick={() => open('export')}
          >
            <Download />
            {mobile ? '导出' : '导出照片'}
          </button>
        </div>
      </header>
      {photo ? (
        <div className="workspace">
          {!mobile && library}
          <div className="middle">
            {mobile && (
              <button className="phone-file" onClick={() => showGroup(group === 10 ? -1 : 10)} title="切换照片">
                <span>{photo.name}</span>
                {photo.demo && <em>示例</em>}
                <ChevronDown size={13} />
              </button>
            )}
            <Stage
              key={current}
              photo={photo}
              full={full}
              compare={compare}
              onFull={() => maximize(!full)}
              patch={edit}
              onEdit={editWatermark}
              notify={notify}
              mobile={mobile}
              onSwipe={swipe}
              sel={selEl}
              onPick={setSelEl}
            />
            {!mobile && strip}
            {mobile && group >= 0 && (
              <div className={'sheet sheet-' + group}>
                {group === 0 ? library : group === 10 ? strip : inspector}
              </div>
            )}
            {mobile && (
              <nav className="tools">
                {actions.map(([name, i, Icon]) => (
                  <button
                    key={i}
                    className={group === i ? 'accented' : ''}
                    onClick={() => (i === 11 ? saveCurrent() : showGroup(group === i ? -1 : i))}
                  >
                    <Icon size={20} />
                    {name}
                  </button>
                ))}
              </nav>
            )}
          </div>
          {!mobile && <div className="inspector-wrap">{inspector}</div>}
        </div>
      ) : ready ? (
        <Empty open={importClick} />
      ) : (
        <div className="empty">
          <Brand />
        </div>
      )}
      {dragging && (
        <div className="dropzone">
          <ImagePlus size={44} />
          <strong>松开以导入照片</strong>
          <span>{format}</span>
        </div>
      )}
      {message && !modal && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
      {modal === 'save' && <Save photo={photo} target={target} onClose={close} save={save} />}
      {modal === 'batch' && (
        <Batch photo={photo} selected={selected} count={photos.length} apply={batch} onClose={close} />
      )}
      {modal === 'export' && (
        <ExportDialog
          photos={photos}
          photo={photo}
          selected={selected}
          initial={settings.options}
          onClose={close}
          remember={(options) => pref({ options })}
        />
      )}
      {modal === 'remove' && (
        <Confirm
          title={'移除 ' + selected.length + ' 张照片？'}
          details="这些照片的编辑记录将被清除。原始文件会保留在设备上。"
          action="移除"
          onClose={close}
          ok={remove}
        />
      )}
      {modal === 'reset' && (
        <Confirm
          title="重置水印设置？"
          details="恢复当前模板的初始样式，保留本张照片的拍摄参数。"
          action="重置"
          onClose={close}
          ok={() => {
            const preset =
              settings.personal.find((t) => t.id === selectedId) || presets.find((t) => t.id === photo.style.kind)!
            edit(
              photo.demo && preset.id === preset.style.kind
                ? applyPreset(preset, samples.find((p) => p.id === current)!.style)
                : preset.style,
            )
            close()
          }}
        />
      )}
      {modal === 'delete' && target && (
        <Confirm
          title="删除模板？"
          details={'「' + target.name + '」将从本机模板库中永久删除，已应用的照片不受影响。'}
          action="删除"
          onClose={close}
          ok={() => {
            pref({
              personal: settings.personal.filter((p) => p.id !== target.id),
              favorites: settings.favorites.filter((i) => i !== target.id),
              recent: settings.recent.filter((i) => i !== target.id),
            })
            mark({})
            close()
          }}
        />
      )}
      {(modal === 'import' || modal === 'error') && (
        <Dialog
          title={modal === 'import' ? '正在导入照片' : '导入结果'}
          locked={modal === 'import'}
          onClose={close}
        >
          <progress value={status.done} max={status.total} />
          <p>
            成功 {status.done - status.errors.length} 张　失败 {status.errors.length} 张　共 {status.total} 张
          </p>
          <div className="errorlist">
            {status.errors.map((e, i) => (
              <p key={i}>{e}</p>
            ))}
          </div>
          <footer>
            {modal === 'import' ? (
              <button
                className="outline"
                onClick={() => {
                  cancel.current = true
                }}
              >
                停止导入
              </button>
            ) : (
              <button className="gold" onClick={close}>
                完成
              </button>
            )}
          </footer>
        </Dialog>
      )}
      {(modal === 'about' || modal === 'menu') && (
        <Dialog title="光印 LightMark" onClose={close}>
          <div className="about">
            <Brand />
            <h2>让每一次快门，都留下自己的印记。</h2>
            <p className="note">
              照片只在设备上处理。个人模板、标识和偏好保存在当前浏览器中，重新打开时请再次导入照片。
            </p>
            <p className="note">
              内置示例使用 AI 生成的图像及演示参数。导入本地文件后，只读取照片本身的 EXIF。拍摄地点默认隐藏。
            </p>
            {!mobile && (
              <p className="note">
                按住空格查看原图，按 F 全屏。用方向键切换照片，拖动水印可调整位置，拖动四角可等比缩放。点按水印文字选中，按 Esc 隐藏。按 Ctrl 或 Shift 多选照片。
              </p>
            )}
            <footer>
              {theme}
              {!!samples.length && !photos.length && (
                <button
                  className="outline"
                  onClick={() => {
                    update(samples)
                    single(samples[0].id)
                    clearHistory()
                    close()
                  }}
                >
                  查看示例
                </button>
              )}
              <button
                className="gold"
                onClick={() => {
                  close()
                  importClick()
                }}
              >
                导入照片
              </button>
            </footer>
          </div>
        </Dialog>
      )}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
