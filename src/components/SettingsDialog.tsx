import { useEffect, useMemo, useRef, useState } from 'react'
import {
  errMsg,
  listSystemFonts,
  setEditorContentWidthPercent,
  setEditorFontFamily,
} from '../api'

const CONTENT_WIDTH_MIN = 50
const CONTENT_WIDTH_MAX = 100

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

export function SettingsDialog({
  currentFamily,
  fontStack,
  currentContentWidth,
  onChange,
  onWidthChange,
  onClose,
}: {
  currentFamily: string | null
  fontStack: string
  currentContentWidth: number
  onChange: (family: string | null) => void
  onWidthChange: (percent: number) => void
  onClose: () => void
}) {
  const [fonts, setFonts] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [fontSaveStatus, setFontSaveStatus] = useState<SaveStatus>('idle')
  const [fontSaveError, setFontSaveError] = useState<string | null>(null)
  const [widthLocal, setWidthLocal] = useState(currentContentWidth)
  const [widthDebounce, setWidthDebounce] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const currentFamilyRef = useRef(currentFamily)
  const revisionRef = useRef(0)
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve())
  currentFamilyRef.current = currentFamily

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    let active = true
    void listSystemFonts()
      .then((items) => {
        if (active) setFonts(items)
      })
      .catch((error) => {
        if (active) setLoadError(errMsg(error))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const options = useMemo(() => {
    if (currentFamily && !fonts.some((font) => font.toLowerCase() === currentFamily.toLowerCase())) {
      return [currentFamily, ...fonts]
    }
    return fonts
  }, [currentFamily, fonts])

  const filteredFonts = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return options
    return options.filter((font) => font.toLowerCase().includes(keyword))
  }, [options, query])

  function chooseFont(family: string | null) {
    const previous = currentFamilyRef.current
    const revision = ++revisionRef.current
    currentFamilyRef.current = family
    onChange(family)
    setFontSaveStatus('saving')
    setFontSaveError(null)

    saveQueueRef.current = saveQueueRef.current
      .catch(() => undefined)
      .then(() => setEditorFontFamily(family))
      .then(() => {
        if (revision === revisionRef.current) setFontSaveStatus('saved')
      })
      .catch((error) => {
        if (revision !== revisionRef.current) return
        currentFamilyRef.current = previous
        onChange(previous)
        setFontSaveStatus('error')
        setFontSaveError(errMsg(error))
      })
  }

  // 正文宽度 debounce 保存：UI 实时响应，300ms 防抖写盘
  useEffect(() => {
    if (widthDebounce !== null) window.clearTimeout(widthDebounce)
    const id = window.setTimeout(() => {
      onWidthChange(widthLocal)
      void setEditorContentWidthPercent(widthLocal)
    }, 300)
    setWidthDebounce(id)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widthLocal])

  const saveHint =
    fontSaveStatus === 'saving'
      ? '正在保存…'
      : fontSaveStatus === 'saved'
        ? '已自动保存'
        : fontSaveStatus === 'error'
          ? '保存失败'
          : '选择后自动保存'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30"
      onMouseDown={onClose}
    >
      <div
        className="w-[460px] max-w-[calc(100vw-32px)] rounded-lg bg-white p-5 shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="设置"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-800">设置</h2>
          <button
            className="flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            onClick={onClose}
            title="关闭"
          >
            ×
          </button>
        </div>

        <label className="mb-2 block text-xs font-medium text-slate-600" htmlFor="font-search">
          编辑器字体
        </label>
        <input
          id="font-search"
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="mb-3 w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm outline-none focus:border-emerald-500"
          placeholder="搜索本机字体"
          spellCheck={false}
        />

        <div className="mb-4 h-24 rounded border border-slate-200 bg-stone-50 px-3 py-2 text-[15px] leading-7 text-slate-700"
          style={{ fontFamily: fontStack }}
          title={currentFamily ?? '默认字体'}
        >
          中文“双引号”与‘单引号’清晰度测试 / Markdown 123
        </div>

        <div className="mb-4 rounded border border-slate-200 px-3 py-2">
          <div className="mb-2 flex items-center justify-between">
            <label className="text-xs font-medium text-slate-600" htmlFor="width-slider">
              正文章节宽度
            </label>
            <span className="text-xs text-slate-500">{widthLocal}%</span>
          </div>
          <input
            id="width-slider"
            type="range"
            min={CONTENT_WIDTH_MIN}
            max={CONTENT_WIDTH_MAX}
            step={1}
            value={widthLocal}
            onChange={(e) => setWidthLocal(parseInt(e.target.value, 10))}
            className="w-full accent-emerald-500"
          />
          <div className="mt-1 flex justify-between text-[10px] text-slate-400">
            <span>窄</span>
            <span>宽</span>
          </div>
        </div>

        <div className="mb-2 flex items-center justify-between text-[11px]">
          <span className={fontSaveStatus === 'error' ? 'text-red-600' : 'text-slate-400'}>
            {saveHint}
          </span>
          <div className="flex gap-1">
            <button
              className="rounded px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
              onClick={() => {
                setWidthLocal(70)
                setEditorContentWidthPercent(70).catch(() => {})
              }}
            >
              重置宽度
            </button>
            <button
              className="rounded px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
              onClick={() => chooseFont(null)}
            >
              重置字体
            </button>
          </div>
        </div>
        {fontSaveError ? <p className="mb-2 text-xs text-red-600">{fontSaveError}</p> : null}

        <div className="h-56 overflow-y-auto rounded border border-slate-200">
          {loading ? (
            <p className="px-3 py-4 text-xs text-slate-400">正在读取本机字体…</p>
          ) : loadError ? (
            <p className="px-3 py-4 text-xs text-red-600">{loadError}</p>
          ) : filteredFonts.length === 0 ? (
            <p className="px-3 py-4 text-xs text-slate-400">没有匹配的字体</p>
          ) : (
            filteredFonts.map((font) => {
              const selected = font.toLowerCase() === currentFamily?.toLowerCase()
              return (
                <button
                  key={font}
                  className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-sm ${
                    selected
                      ? 'bg-emerald-50 text-emerald-800'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                  onClick={() => chooseFont(font)}
                >
                  <span className="truncate">{font}</span>
                  {selected ? <span className="ml-2 text-[11px]">当前</span> : null}
                </button>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
