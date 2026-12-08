function App() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-stone-100 px-6 text-slate-800">
      <section className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-10 shadow-sm">
        <p className="mb-3 text-sm font-medium tracking-widest text-emerald-700 uppercase">
          Portable Markdown Editor
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">马克本 (MDPad)</h1>
        <p className="mt-4 leading-7 text-slate-600">
          Tauri v2 项目骨架已启动，WebView2 数据将保存在项目内的便携目录中。
        </p>
        <div className="mt-8 flex flex-wrap gap-2 text-xs font-medium text-slate-600">
          {['React', 'TypeScript', 'Vite', 'Tailwind CSS'].map((item) => (
            <span key={item} className="rounded-full bg-stone-100 px-3 py-1.5">
              {item}
            </span>
          ))}
        </div>
      </section>
    </main>
  )
}

export default App
