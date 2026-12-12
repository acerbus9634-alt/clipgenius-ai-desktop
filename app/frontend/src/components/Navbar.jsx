import { Link, NavLink } from 'react-router-dom'
import { Clapperboard, LayoutDashboard, Upload, Sparkles } from 'lucide-react'

const linkClass = ({ isActive }) =>
  `flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
    isActive
      ? 'bg-[var(--primary)]/15 text-[#c9bcff]'
      : 'text-[var(--muted-foreground)] hover:bg-[var(--card-2)] hover:text-[var(--foreground)]'
  }`

export default function Navbar() {
  return (
    <header className="sticky top-0 z-50 border-b border-[var(--border)] bg-[var(--background)]/85 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
        <Link to="/" className="group flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[var(--primary)] to-[var(--accent)] shadow-lg shadow-[var(--primary)]/30">
            <Clapperboard size={17} className="text-white" />
          </span>
          <span className="text-[15px] font-bold tracking-tight">
            ClipGenius <span className="text-gradient">AI</span>
          </span>
        </Link>

        <nav className="flex items-center gap-1">
          <NavLink to="/" end className={linkClass}>
            <LayoutDashboard size={15} />
            Dashboard
          </NavLink>
          <NavLink to="/upload" className={linkClass}>
            <Upload size={15} />
            Upload
          </NavLink>
        </nav>

        <Link to="/upload" className="btn btn-primary hidden sm:inline-flex">
          <Sparkles size={15} />
          New Clip
        </Link>
      </div>
    </header>
  )
}
