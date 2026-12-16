import { memo, useState, useMemo, useRef, useEffect } from 'react'
import {
  LayoutGrid,
  Check,
  Heart,
  Ellipsis,
  Rows2,
  ChevronDown,
  ChevronUp,
  Plus,
  Images,
  ArrowDownWideNarrow,
  Trash2,
  Layers,
  Copy,
  Pencil,
  Grid2X2,
  CheckSquare2,
  Square,
  BookmarkPlus,
  X,
  PanelsTopLeft,
} from 'lucide-react'
import { Print } from './Stage'
import { presets } from './presets'
import { applyPreset, fixed } from './demo'
import type { Photo, Preset } from './types'

type LibraryProps = {
  photo: Photo
  examples: Photo[]
  personal: Preset[]
  active: string
  favorites: string[]
  recent: string[]
  mobile: boolean
  choose: (p: Preset) => void
  heart: (id: string) => void
  manage: (p: Preset, action: 'copy' | 'edit' | 'delete') => void
  close: () => void
  save: () => void
}
const categories = ['全部', '收藏', '我的', '最近']
const exampleIndex = [0, 2, 1, 4, 3, 0, 1, 3]
const Preview = memo(
  function Preview({ photo, preset }: { photo: Photo; preset: Preset }) {
    const p = useMemo(() => ({ ...photo, style: applyPreset(preset, photo.style) }), [photo, preset])
    return <Print photo={p} />
  },
  (a, b) =>
    a.preset === b.preset &&
    a.photo.file === b.photo.file &&
    a.photo.meta === b.photo.meta &&
    a.photo.style.logo === b.photo.style.logo &&
    a.photo.style.brandId === b.photo.style.brandId &&
    fixed.every((k) => a.photo.style[k] === b.photo.style[k]),
)
export function Library({
  photo,
  examples,
  personal,
  active,
  favorites,
  recent,
  mobile,
  choose,
  heart,
  manage,
  close,
  save,
}: LibraryProps) {
  const [tab, setTab] = useState(0),
    [compact, setCompact] = useState(false),
    [menu, setMenu] = useState('')
  const [kind, setKind] = useState(0),
    [kinds, setKinds] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const all = [...presets, ...personal]
  const groups = ['全部风格', '经典边框', '艺术排版', '图内签名', '氛围边框']
  const filterKinds = [
    [],
    ['white', 'black', 'camera'],
    ['cinema', 'film', 'magazine'],
    ['signature'],
    ['ambient'],
  ]
  const items = (
    tab === 1
      ? all.filter((i) => favorites.includes(i.id))
      : tab === 2
        ? personal
        : tab === 3
          ? recent.map((id) => all.find((i) => i.id === id)).filter((x): x is Preset => !!x)
          : all
  ).filter((i) => !kind || filterKinds[kind].includes(i.style.kind))
  useEffect(() => {
    list.current?.scrollTo(0, 0)
  }, [tab, kind])
  return (
    <aside className={'library' + (compact ? ' compact' : '')}>
      <div className="libheading">
        <LayoutGrid size={18} />
        <strong>水印模板</strong>
        <div className="relative ml-auto">
          <button
            className={'icon' + (kind ? ' accented' : '')}
            title="筛选模板风格"
            onClick={() => setKinds(true)}
          >
            <PanelsTopLeft size={16} />
            <ChevronDown size={12} />
          </button>
          {kinds && (
            <>
              <div className="scrim" onClick={() => setKinds(false)} />
              <div className="popup right">
                {groups.map((v, i) => (
                  <button
                    key={v}
                    onClick={() => {
                      setKind(i)
                      setKinds(false)
                    }}
                  >
                    {v}
                    {i === kind && <Check size={13} />}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        {mobile ? (
          <button className="icon" title="关闭模板" onClick={close}>
            <X size={18} />
          </button>
        ) : (
          <button className="icon" title={compact ? '大图视图' : '双列视图'} onClick={() => setCompact(!compact)}>
            {compact ? <Rows2 size={16} /> : <Grid2X2 size={16} />}
          </button>
        )}
      </div>
      <nav className="tabs">
        {categories.map((s, i) => (
          <button
            key={s}
            className={i === tab ? 'selected' : ''}
            onClick={() => {
              setTab(i)
              setKind(0)
            }}
          >
            {s}
          </button>
        ))}
      </nav>
      <div className="presets" ref={list}>
        {items.map((p) => {
          const on = active === p.id,
            liked = favorites.includes(p.id),
            own = p.id !== p.style.kind
          const example = photo.demo && !own ? examples[exampleIndex[presets.indexOf(p)]] || photo : photo
          return (
            <div key={p.id} className={'preset' + (on ? ' chosen' : '')}>
              <button className="sample" onClick={() => choose(p)} title={'应用' + p.name} aria-pressed={on}>
                <Preview photo={example} preset={p} />
                {on && (
                  <i>
                    <Check size={12} strokeWidth={3} />
                  </i>
                )}
              </button>
              <div className="p-caption">
                <button className="p-name" onClick={() => choose(p)} title={p.name}>
                  <span>{p.name}</span>
                  {!own && <small>{p.en}</small>}
                </button>
                {own && (
                  <div className="relative">
                    <button className="icon" title="管理模板" onClick={() => setMenu(p.id)}>
                      <Ellipsis size={17} />
                    </button>
                    {menu === p.id && (
                      <>
                        <div className="scrim" onClick={() => setMenu('')} />
                        <div className="popup up right">
                          <button
                            onClick={() => {
                              setMenu('')
                              manage(p, 'edit')
                            }}
                          >
                            <Pencil size={14} />
                            编辑模板
                          </button>
                          <button
                            onClick={() => {
                              setMenu('')
                              manage(p, 'copy')
                            }}
                          >
                            <Copy size={14} />
                            复制模板
                          </button>
                          <button
                            onClick={() => {
                              setMenu('')
                              manage(p, 'delete')
                            }}
                          >
                            <Trash2 size={14} />
                            删除模板
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
                <button
                  className={'icon like' + (liked ? ' accented' : '')}
                  title={(liked ? '取消收藏' : '收藏') + p.name}
                  onClick={() => heart(p.id)}
                >
                  <Heart size={15} fill={liked ? 'currentColor' : 'none'} />
                </button>
              </div>
            </div>
          )
        })}
        {!items.length && (
          <div className="noitems">
            {kind ? (
              <button onClick={() => setKind(0)}>清除风格筛选</button>
            ) : (
              ['暂无模板', '点按爱心收藏模板', '还没有个人模板', '选用模板后会出现在这里'][tab]
            )}
            {tab === 2 && (
              <button className="outline" onClick={save}>
                <BookmarkPlus size={16} />
                保存当前模板
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  )
}

type StripProps = {
  photos: Photo[]
  active: string
  selected: string[]
  select: (id: string, add?: boolean, range?: boolean) => void
  setAll: () => void
  remove: () => void
  batch: () => void
  add: () => void
  sort: (rule: string) => void
  reorder: (a: string, b: string) => void
  mobile: boolean
}
export function Strip({
  photos,
  active,
  selected,
  select,
  setAll,
  remove,
  batch,
  add,
  sort,
  reorder,
  mobile,
}: StripProps) {
  const [collapsed, setCollapsed] = useState(false),
    [menu, setMenu] = useState(false)
  const row = useRef<HTMLDivElement>(null)
  const all = selected.length === photos.length
  const multi = selected.length > 1
  useEffect(() => {
    row.current
      ?.querySelector('.current')
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' })
  }, [active, collapsed])
  return (
    <section className={'strip' + (collapsed ? ' collapsed' : '')}>
      <div className="stripbar">
        <button
          className="strip-heading"
          title={collapsed ? '展开照片栏' : '收起照片栏'}
          onClick={() => setCollapsed(!collapsed)}
        >
          <Images size={17} />
          照片<span className="count">{photos.length}</span>
          {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
        <div className="spacer" />
        {multi && <span className="sel-count">已选 {selected.length} 张</span>}
        <button onClick={setAll} className="all">
          {all ? <CheckSquare2 size={15} /> : <Square size={15} />}全选
        </button>
        <button className="batch-btn" onClick={batch} disabled={photos.length < 2}>
          <Layers size={16} />
          {multi ? '应用到所选' : '批量应用'}
        </button>
        <b className="vline" />
        <div className="relative">
          <button title="照片排序" onClick={() => setMenu(!menu)}>
            <ArrowDownWideNarrow size={17} />
          </button>
          {menu && (
            <>
              <div className="scrim" onClick={() => setMenu(false)} />
              <div className="popup up right">
                {['文件名升序', '拍摄时间升序', '拍摄时间降序', '反转当前顺序'].map((rule) => (
                  <button
                    key={rule}
                    onClick={() => {
                      sort(rule)
                      setMenu(false)
                    }}
                  >
                    {rule}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <button onClick={remove} title="移除所选照片 (Delete)">
          <Trash2 size={16} />
        </button>
      </div>
      {!collapsed && (
        <div
          className="film"
          ref={row}
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
          }}
        >
          {photos.map((p, i) => {
            const on = selected.includes(p.id)
            return (
              <div
                key={p.id}
                className={'shot' + (on ? ' picked' : '') + (active === p.id ? ' current' : '')}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/lightmark', p.id)
                  e.dataTransfer.effectAllowed = 'move'
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  const src = e.dataTransfer.getData('text/lightmark')
                  if (src) {
                    e.preventDefault()
                    e.stopPropagation()
                    reorder(src, p.id)
                  }
                }}
              >
                <button
                  className="thumb"
                  title={p.name}
                  onClick={(e) => select(p.id, e.ctrlKey || e.metaKey, e.shiftKey)}
                >
                  <img draggable={false} alt={p.name} src={p.thumb} />
                  <span>{i + 1}</span>
                </button>
                <button
                  className={'tick' + (on ? ' on' : '')}
                  title={(on ? '取消选择' : '选择') + p.name}
                  onClick={() => select(p.id, true)}
                >
                  {on && <Check size={11} strokeWidth={3} />}
                </button>
              </div>
            )
          })}
          <button className="addshot" title="添加照片" onClick={add}>
            <Plus size={22} />
            {mobile && '导入'}
          </button>
        </div>
      )}
    </section>
  )
}
