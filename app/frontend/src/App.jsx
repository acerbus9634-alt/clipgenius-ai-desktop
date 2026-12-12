import { Route, Routes, useLocation } from 'react-router-dom'
import { useEffect } from 'react'
import Navbar from './components/Navbar.jsx'
import Dashboard from './pages/Dashboard.jsx'
import UploadPage from './pages/UploadPage.jsx'
import GeneratorPage from './pages/GeneratorPage.jsx'
import EditorPage from './pages/EditorPage.jsx'
import NotFound from './pages/NotFound.jsx'

function ScrollToTop() {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return null
}

export default function App() {
  const { pathname } = useLocation()
  // The NLE editor is a full-bleed workspace; every other page is a centered column.
  const isEditor = pathname.startsWith('/editor/')

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <ScrollToTop />
      <Navbar />
      <main
        className={
          isEditor
            ? 'mx-auto max-w-none px-0 pb-0 pt-0'
            : 'mx-auto max-w-7xl px-4 pb-16 pt-6 sm:px-6'
        }
      >
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/upload" element={<UploadPage />} />
          <Route path="/generate/:videoId" element={<GeneratorPage />} />
          <Route path="/editor/:videoId" element={<EditorPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
    </div>
  )
}
