import { useEffect, useMemo, useRef, useState } from 'react'
import { errMsg, listSystemFonts, setEditorContentWidthPercent, setEditorFontFamily, setShowHidden, setThemeMode, type ThemeMode } from '../api'
import { CheckIcon, CloseIcon, SearchIcon, SettingsIcon } from './icons'

const CONTENT_WIDTH_MIN = 50
const CONTENT_WIDTH_MAX = 100
const CONTENT_WIDTH_DEFAULT = 70
const THEME_OPTIONS: { value: ThemeMode; label: string }[] = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
]

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

export function SettingsDialog({
  currentFamily,
  fontStack,
  currentContentWidth,
  themeMode,
  onThemeChange,
  showHidden,
  onShowHiddenChange,
  onHiddenEntriesChanged,
  onChange,
  onWidthChange,
  onClose,
}: {
  currentFamily: string | null
  fontStack: string
  currentContentWidth: number
  themeMode: ThemeMode
  onThemeChange: (mode: ThemeMode) => void
  showHidden: boolean
  onShowHiddenChange: (next: boolean) => void
  onHiddenEntriesChanged: () => Promise<void>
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
  const [themeError, setThemeError] = useState<string | null>(null)
  const [hiddenError, setHiddenError] = useState<string | null>(null)
  const [widthLocal, setWidthLocal] = useState(currentContentWidth)
  const [widthDebounce, setWidthDebounce] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const currentFamilyRef = useRef(currentFamily)
  const revisionRef = useRef(0)
  const themeRevisionRef = useRef(0)
  const hiddenRevisionRef = useRef(0)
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
      .then((items) => { if (active) setFonts(items) })
      .catch((error) => { if (active) setLoadError(errMsg(error)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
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

  function chooseTheme(mode: ThemeMode) {
    const previous = themeMode
    const revision = ++themeRevisionRef.current
    setThemeError(null)
    onThemeChange(mode)
    void setThemeMode(mode).catch((error) => {
      if (revision !== themeRevisionRef.current) return
      onThemeChange(previous)
      setThemeError(errMsg(error))
    })
  }

  function chooseHidden(next: boolean) {
    const previous = showHidden
    const revision = ++hiddenRevisionRef.current
    setHiddenError(null)
    onShowHiddenChange(next)
    void setShowHidden(next)
      .then(() => onHiddenEntriesChanged())
      .catch((error) => {
        if (revision !== hiddenRevisionRef.current) return
        onShowHiddenChange(previous)
        setHiddenError(errMsg(error))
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-gutter-xl" onMouseDown={onClose}>
      <div
        className="flex max-h-[calc(100vh-48px)] w-[480px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-lg border border-line bg-surface text-fg shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="设置"
      >
        <header className="flex items-center justify-between border-b border-line bg-surface-lowest px-gutter-xl py-gutter-lg">
          <div className="flex items-center gap-gutter-sm">
            <SettingsIcon className="h-[18px] w-[18px] text-primary" />
            <h2 className="text-[15px] font-semibold text-fg">设置</h2>
          </div>
          <button
            type="button"
            className="flex h-7 w-7 items-center justify-center rounded text-fg-muted transition-colors hover:bg-surface-container hover:text-fg"
            onClick={onClose}
            title="关闭"
            aria-label="关闭设置"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        </header>

        <div className="flex flex-col gap-gutter-lg overflow-y-auto p-gutter-xl">
          {/* 外观 */}
          <section className="flex flex-col gap-gutter-sm rounded-md border border-line bg-surface-lowest p-gutter-lg">
            <span className="text-[13px] font-semibold text-fg">外观</span>
            <span className="text-xs text-fg-muted">主题</span>
            <div role="radiogroup" aria-label="主题" className="grid grid-cols-3 gap-gutter-sm">
              {THEME_OPTIONS.map((option) => {
                const active = themeMode === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`flex items-center justify-center rounded border px-gutter-sm py-gutter-sm text-xs transition-colors ${active ? 'border-primary bg-primary-container text-on-primary-container' : 'border-line bg-surface-lowest text-fg hover:bg-surface-low'}`}
                    onClick={() => chooseTheme(option.value)}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>
            {themeError ? <p className="text-[11px] text-danger">{themeError}</p> : null}
          </section>

          {/* 文件 */}
          <section className="flex flex-col gap-gutter-sm rounded-md border border-line bg-surface-lowest p-gutter-lg">
            <span className="text-[13px] font-semibold text-fg">文件</span>
            <label className="flex items-center gap-gutter-sm text-xs text-fg">
              <input
                type="checkbox"
                checked={showHidden}
                onChange={(event) => chooseHidden(event.target.checked)}
              />
              <span>显示以 . 开头的文件或文件夹</span>
            </label>
            {hiddenError ? <p className="text-[11px] text-danger">{hiddenError}</p> : null}
          </section>

          {/* 编辑器字体 */}
          <section className="flex flex-col gap-gutter-md rounded-md border border-line bg-surface-lowest p-gutter-lg">
            <label className="flex flex-col gap-gutter-sm">
              <span className="text-[13px] font-semibold text-fg">编辑器字体</span>
              <span className="flex items-center gap-gutter-sm rounded border border-line border-b-2 bg-surface-lowest px-gutter-md py-gutter-sm transition-colors focus-within:border-b-primary">
                <SearchIcon className="h-4 w-4 shrink-0 text-fg-muted" />
                <input
                  id="font-search"
                  ref={inputRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className="w-full bg-transparent p-0 text-[13px] text-fg outline-none placeholder:text-fg-muted"
                  placeholder="搜索本机字体"
                  spellCheck={false}
                />
              </span>
            </label>

            <div
              className="rounded border border-line bg-surface-low px-gutter-md py-gutter-md text-[15px] leading-7 text-fg"
              style={{ fontFamily: fontStack }}
              title={currentFamily ?? '默认字体'}
            >
              中文“双引号”与‘单引号’清晰度测试 / Markdown 123
            </div>

            <div className="max-h-[160px] divide-y divide-line overflow-y-auto rounded border border-line bg-surface-lowest">
              {loading ? (
                <p className="px-gutter-md py-gutter-md text-xs text-fg-muted">正在读取本机字体…</p>
              ) : loadError ? (
                <p className="px-gutter-md py-gutter-md text-xs text-danger">{loadError}</p>
              ) : filteredFonts.length === 0 ? (
                <p className="px-gutter-md py-gutter-md text-xs text-fg-muted">没有匹配的字体</p>
              ) : (
                <>
                  {!query.trim() || '系统默认'.includes(query.trim()) ? (
                    <button
                      type="button"
                      className={`relative flex w-full items-center justify-between px-gutter-md py-gutter-sm text-left text-[13px] transition-colors ${currentFamily === null ? 'bg-primary-container font-medium text-on-primary-container' : 'text-fg hover:bg-surface-low'}`}
                      onClick={() => chooseFont(null)}
                    >
                      <span className="flex min-w-0 items-center gap-gutter-sm">
                        {currentFamily === null ? <span className="h-3.5 w-0.5 shrink-0 rounded-full bg-primary" /> : null}
                        <span className="truncate">系统默认</span>
                      </span>
                      {currentFamily === null ? <CheckIcon className="ml-2 h-4 w-4 shrink-0 text-primary" /> : null}
                    </button>
                  ) : null}
                  {filteredFonts.map((font) => {
                    const selected = font.toLowerCase() === currentFamily?.toLowerCase()
                    return (
                      <button
                        key={font}
                        type="button"
                        className={`flex w-full items-center justify-between px-gutter-md py-gutter-sm text-left text-[13px] transition-colors ${selected ? 'bg-primary-container font-medium text-on-primary-container' : 'text-fg hover:bg-surface-low'}`}
                        onClick={() => chooseFont(font)}
                      >
                        <span className="flex min-w-0 items-center gap-gutter-sm">
                          {selected ? <span className="h-3.5 w-0.5 shrink-0 rounded-full bg-primary" /> : null}
                          <span className="truncate">{font}</span>
                        </span>
                        {selected ? <CheckIcon className="ml-2 h-4 w-4 shrink-0 text-primary" /> : null}
                      </button>
                    )
                  })}
                </>
              )}
            </div>
          </section>

          {/* 正文章节宽度 */}
          <section className="flex flex-col gap-gutter-sm rounded-md border border-line bg-surface-lowest p-gutter-lg">
            <div className="flex items-center justify-between">
              <label className="text-[13px] font-semibold text-fg" htmlFor="width-slider">
                正文章节宽度
              </label>
              <span className="font-mono text-xs tabular-nums text-primary">{widthLocal}%</span>
            </div>
            <input
              id="width-slider"
              type="range"
              min={CONTENT_WIDTH_MIN}
              max={CONTENT_WIDTH_MAX}
              step={1}
              value={widthLocal}
              onChange={(e) => setWidthLocal(parseInt(e.target.value, 10))}
              className="mdp-slider w-full"
            />
            <div className="flex items-center justify-between text-[11px] text-fg-muted">
              <span>窄</span>
              <span>宽</span>
            </div>
          </section>
        </div>

        <footer className="flex items-center justify-between gap-gutter-md border-t border-line bg-surface-lowest px-gutter-xl py-gutter-md">
          <div className="min-w-0">
            <span className={`text-[11px] ${fontSaveStatus === 'error' ? 'text-danger' : 'text-fg-muted'}`}>{saveHint}</span>
            {fontSaveError ? <p className="text-[11px] text-danger">{fontSaveError}</p> : null}
          </div>
          <div className="flex shrink-0 items-center gap-gutter-sm">
            <button
              type="button"
              className="rounded border border-line bg-surface-lowest px-gutter-md py-gutter-xs text-xs text-fg transition-colors hover:bg-surface-low"
              onClick={() => {
                setWidthLocal(CONTENT_WIDTH_DEFAULT)
                setEditorContentWidthPercent(CONTENT_WIDTH_DEFAULT).catch(() => {})
              }}
            >
              重置宽度
            </button>
            <button
              type="button"
              className="rounded border border-line bg-surface-lowest px-gutter-md py-gutter-xs text-xs text-fg transition-colors hover:bg-surface-low"
              onClick={() => chooseFont(null)}
            >
              重置字体
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}
