import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X, Download, ShieldCheck, Check, BookmarkPlus } from 'lucide-react'
import { exportPhotos, filename } from './export'
import { dimensions } from './render'
import { Print } from './Stage'
import type { Photo, Style, ExportOptions, Progress, Preset } from './types'
import { fixed } from './demo'

export function Dialog({
  title,
  children,
  onClose,
  wide = false,
  locked = false,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
  locked?: boolean
}) {
  const d = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = d.current!
    el.showModal()
    el.querySelector<HTMLInputElement>('.stack input')?.focus()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={d}
      className={'modal' + (wide ? ' wide' : '')}
      onCancel={(e) => {
        e.preventDefault()
        if (!locked) onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !locked) onClose()
      }}
    >
      <div className="dialogbody">
        <div className="dialoghead">
          <h2>{title}</h2>
          <button title="关闭" className="icon" disabled={locked} onClick={onClose}>
            <X size={19} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export const defaultOptions: ExportOptions = {
  mode: 'original',
  ratio: 'original',
  quality: 96,
  format: 'jpg',
  width: 2400,
  height: 1600,
  long: 3000,
  pattern: '{name}_LightMark',
}
type ExportProps = {
  photos: Photo[]
  selected: string[]
  photo: Photo
  initial: ExportOptions
  onClose: () => void
  remember: (o: ExportOptions) => void
}
export function ExportDialog({ photos, selected, photo, initial, onClose, remember }: ExportProps) {
  const [o, set] = useState(initial),
    [scope, setScope] = useState(selected.length > 1 ? 'selected' : 'single'),
    [running, run] = useState(false)
  const [p, setProgress] = useState<Progress>(),
    ctrl = useRef(new AbortController())
  const list =
    scope === 'all' ? photos : scope === 'selected' ? photos.filter((v) => selected.includes(v.id)) : [photo]
  const current = list.includes(photo) ? photo : list[0]
  const patch = (v: Partial<ExportOptions>) => set({ ...o, ...v })
  const valid =
    o.mode === 'original' ||
    (o.mode === 'long' ? [o.long] : [o.width, o.height]).every((v) => Number.isInteger(v) && v >= 1 && v <= 65535)
  const { width, height } = dimensions(current, valid ? o : defaultOptions)
  const patternName = filename(current, o, list.indexOf(current))
  const busy = !!p && running
  async function start() {
    if (!valid || running) return
    run(true)
    remember(o)
    ctrl.current = new AbortController()
    setProgress({ total: list.length, done: 0, phase: '准备导出', errors: [] })
    try {
      setProgress(await exportPhotos(list, o, setProgress, ctrl.current.signal))
    } catch (e) {
      setProgress((prev) => ({
        total: list.length,
        done: prev?.done || 0,
        phase: '导出失败',
        errors: [...(prev?.errors || []), String(e instanceof Error ? e.message : e)],
      }))
    } finally {
      run(false)
    }
  }
  return (
    <Dialog title={p ? p.phase : '导出照片'} onClose={onClose} wide={!p} locked={busy}>
      {p ? (
        <div className="progressview">
          <div className="progressline">
            <span>
              已处理 {p.done} / {p.total} 张
            </span>
            <span>{Math.round((100 * p.done) / p.total)}%</span>
          </div>
          <progress value={p.done} max={p.total} />
          <p>
            成功 {Math.max(0, p.done - p.errors.length)} 张　失败 {p.errors.length} 张
          </p>
          {p.errors.length > 0 && (
            <div className="errorlist">
              {p.errors.map((v, i) => (
                <p key={i}>{v}</p>
              ))}
            </div>
          )}
          {p.phase === '导出完成' && (
            <p className="note">已生成{list.length > 1 ? ' ZIP 压缩包' : '图片文件'}，请查看浏览器的下载记录。</p>
          )}
          <footer>
            {busy ? (
              <button className="outline" onClick={() => ctrl.current.abort()}>
                取消导出
              </button>
            ) : (
              <>
                <button className="outline" onClick={() => setProgress(undefined)}>
                  返回设置
                </button>
                <button className="gold" onClick={onClose}>
                  完成
                </button>
              </>
            )}
          </footer>
        </div>
      ) : (
        <>
          <div className="exportgrid">
            <section className="outlook">
              <div className="proof">
                <Print photo={current} size={valid ? o : defaultOptions} edge={730} />
              </div>
              <strong>{valid ? width + ' × ' + height + ' px' : '请检查输出尺寸'}</strong>
              <small>{patternName}</small>
            </section>
            <div className="out-opts">
              <label>
                导出范围
                <select aria-label="导出范围" value={scope} onChange={(e) => setScope(e.target.value)}>
                  <option value="single">当前照片</option>
                  {selected.length > 1 && <option value="selected">所选 {selected.length} 张 · ZIP</option>}
                  <option value="all">
                    全部 {photos.length} 张{photos.length > 1 ? ' · ZIP' : ''}
                  </option>
                </select>
              </label>
              <label>
                图片格式
                <div className="seg">
                  {(['jpg', 'png', 'webp'] as const).map((f) => (
                    <button key={f} className={o.format === f ? 'on' : ''} onClick={() => patch({ format: f })}>
                      {f === 'webp' ? 'WebP' : f.toUpperCase()}
                    </button>
                  ))}
                </div>
              </label>
              {o.format !== 'png' && (
                <label>
                  图片质量
                  <span className="quality">
                    <input
                      aria-label="图片质量"
                      type="range"
                      min={1}
                      max={100}
                      value={o.quality}
                      onChange={(e) => patch({ quality: +e.target.value })}
                    />
                    {o.quality}%
                  </span>
                </label>
              )}
              <label>
                输出尺寸
                <select
                  aria-label="输出尺寸"
                  value={o.mode}
                  onChange={(e) => patch({ mode: e.target.value as ExportOptions['mode'] })}
                >
                  <option value="original">原始分辨率</option>
                  <option value="long">指定长边</option>
                  <option value="custom">自定义尺寸</option>
                </select>
              </label>
              {o.mode === 'long' && (
                <label>
                  长边像素
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={o.long || ''}
                    onChange={(e) => patch({ long: +e.target.value })}
                  />
                </label>
              )}
              {o.mode === 'custom' ? (
                <label>
                  宽 × 高
                  <span className="duo">
                    <input
                      aria-label="宽度"
                      type="number"
                      value={o.width || ''}
                      onChange={(e) => patch({ width: +e.target.value })}
                    />
                    ×
                    <input
                      aria-label="高度"
                      type="number"
                      value={o.height || ''}
                      onChange={(e) => patch({ height: +e.target.value })}
                    />
                  </span>
                </label>
              ) : (
                <label>
                  画幅比例
                  <select
                    aria-label="画幅比例"
                    value={o.ratio}
                    onChange={(e) => patch({ ratio: e.target.value as ExportOptions['ratio'] })}
                  >
                    <option value="original">保持模板画幅</option>
                    <option value="3:4">小红书 3:4</option>
                    <option value="1:1">朋友圈 1:1</option>
                    <option value="16:9">横版 16:9</option>
                  </select>
                </label>
              )}
              <label>
                文件命名
                <select
                  aria-label="文件命名"
                  value={['{name}_LightMark', '{author}_{date}_{n}'].includes(o.pattern) ? o.pattern : 'custom'}
                  onChange={(e) => patch({ pattern: e.target.value === 'custom' ? '' : e.target.value })}
                >
                  <option value="{name}_LightMark">原文件名_LightMark</option>
                  <option value="{author}_{date}_{n}">摄影师_日期_序号</option>
                  <option value="custom">自定义命名</option>
                </select>
              </label>
              <input
                aria-label="命名规则"
                value={o.pattern}
                maxLength={150}
                placeholder="输入文件名或选择下方变量"
                onChange={(e) => patch({ pattern: e.target.value })}
              />
              <div className="tokens">
                {['name', 'author', 'date', 'n'].map((k, i) => (
                  <button key={k} onClick={() => patch({ pattern: o.pattern + '{' + k + '}' })}>
                    + {['原名', '摄影师', '日期', '序号'][i]}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <footer>
            <span className="privacy">
              <ShieldCheck size={16} />
              完整保留构图，移除原始 EXIF 和 GPS
            </span>
            <button className="outline" onClick={onClose}>
              取消
            </button>
            <button className="gold" disabled={!valid} onClick={start}>
              <Download size={16} />
              导出 {list.length} 张
            </button>
          </footer>
        </>
      )}
    </Dialog>
  )
}

export function Batch({
  photo,
  selected,
  count,
  apply,
  onClose,
}: {
  photo: Photo
  selected: string[]
  count: number
  apply: (all: boolean, keys: readonly string[]) => void
  onClose: () => void
}) {
  const [all, forAll] = useState(selected.length < 2),
    [fields, setFields] = useState<string[]>([])
  const labels = ['摄影师', '作品标题', '英文副标题', '自定义文字', '版权信息', '社交账号', '胶片编号', '签名图片']
  return (
    <Dialog title="批量应用水印" onClose={onClose}>
      <p className="note">同步当前水印的布局、样式、可见字段与标识。每张照片保留自己的拍摄参数和位置数据。</p>
      <div className="seg">
        {selected.length > 1 && (
          <button className={!all ? 'on' : ''} onClick={() => forAll(false)}>
            已选 {selected.length} 张
          </button>
        )}
        <button className={all ? 'on' : ''} onClick={() => forAll(true)}>
          全部 {count} 张
        </button>
      </div>
      {fixed.some((k) => photo.style[k]) && (
        <>
          <h3>同时同步以下内容</h3>
          <div className="fixeditems">
            {fixed.map((k, i) =>
              photo.style[k] ? (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={fields.includes(k)}
                    onChange={() => setFields(fields.includes(k) ? fields.filter((f) => f !== k) : [...fields, k])}
                  />
                  {labels[i]}
                </label>
              ) : null,
            )}
          </div>
        </>
      )}
      <footer>
        <button className="outline" onClick={onClose}>
          取消
        </button>
        <button className="gold" onClick={() => apply(all, fields)}>
          <Check size={16} />
          确认应用
        </button>
      </footer>
    </Dialog>
  )
}
export function Save({
  photo,
  target,
  onClose,
  save,
}: {
  photo: Photo
  target?: Preset
  onClose: () => void
  save: (name: string, style: Style, update: boolean) => void
}) {
  const [name, setName] = useState(target?.name || ''),
    [update, setUpdate] = useState(!!target)
  const [text, withText] = useState(!photo.demo || !!target)
  const s = { ...photo.style }
  if (!text) for (const k of fixed) s[k] = ''
  return (
    <Dialog title={target ? '编辑个人模板' : '保存模板'} onClose={onClose}>
      <div className="save-preview">
        <Print photo={{ ...photo, style: s }} edge={600} />
      </div>
      <label className="stack">
        模板名称
        <input
          autoFocus
          maxLength={40}
          placeholder="为模板命名"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && name.trim()) save(name.trim(), s, update)
          }}
        />
      </label>
      <label className="checkrow">
        <input type="checkbox" checked={text} onChange={(e) => withText(e.target.checked)} />
        保存固定文字和签名
      </label>
      {target && (
        <label className="checkrow">
          <input type="checkbox" checked={update} onChange={(e) => setUpdate(e.target.checked)} />
          更新「{target.name}」的名称和当前样式
        </label>
      )}
      <p className="note">模板保存在当前浏览器中，不包含照片或拍摄参数。</p>
      <footer>
        <button className="outline" onClick={onClose}>
          取消
        </button>
        <button className="gold" disabled={!name.trim()} onClick={() => save(name.trim(), s, update)}>
          <BookmarkPlus size={16} />
          {update ? '更新模板' : '保存模板'}
        </button>
      </footer>
    </Dialog>
  )
}
export function Confirm({
  title,
  details,
  action,
  onClose,
  ok,
}: {
  title: string
  details: string
  action: string
  onClose: () => void
  ok: () => void
}) {
  return (
    <Dialog title={title} onClose={onClose}>
      <p className="note">{details}</p>
      <footer>
        <button className="outline" onClick={onClose}>
          取消
        </button>
        <button className="gold" onClick={ok}>
          {action}
        </button>
      </footer>
    </Dialog>
  )
}
