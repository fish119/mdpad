import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary'
import { scheduleWindowShowFallback } from './utils/windowShowFallback'

// 屏蔽 WebView2 默认右键菜单（含「检查 / Inspect」）：
// 文件树与编辑区各自先处理 contextmenu（已 preventDefault，文件树还会 stopPropagation），
// 此处只做全局兜底；输入框 / 文本域保留系统剪切、复制、粘贴菜单。
window.addEventListener('contextmenu', (event) => {
  const target = event.target
  if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
    return
  }
  event.preventDefault()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

// 首帧显示兜底：App 正常启动会在三栏首帧提交后自己 show()，这里只是 1.5 秒后的 no-op 复调用；
// 若 App 首帧直接抛错（show() 永不执行），由它把已经渲染好的兜底页顶出来，避免窗口一直隐藏。
scheduleWindowShowFallback()
