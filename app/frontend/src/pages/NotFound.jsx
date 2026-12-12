import { Link } from 'react-router-dom'
import { Clapperboard } from 'lucide-react'

export default function NotFound() {
  return (
    <div className="panel mx-auto mt-16 flex max-w-lg flex-col items-center gap-4 px-6 py-14 text-center">
      <Clapperboard size={34} className="text-[var(--primary)]" />
      <h1 className="text-2xl font-bold">404 — page not found</h1>
      <p className="text-sm text-[var(--muted-foreground)]">
        The page you are looking for does not exist or the clip has moved on.
      </p>
      <Link to="/" className="btn btn-primary">
        Back to dashboard
      </Link>
    </div>
  )
}
