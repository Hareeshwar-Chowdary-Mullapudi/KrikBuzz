import { Link } from 'react-router-dom'

export default function NotFoundPage() {
  return (
    <div className="py-16 text-center">
      <p className="text-5xl" aria-hidden>
        🏏
      </p>
      <h1 className="mt-4 text-xl font-bold">Bowled! Page not found.</h1>
      <p className="mt-2 text-sm text-zinc-500">The page you're after has walked back to the pavilion.</p>
      <Link
        to="/"
        className="mt-6 inline-block rounded-md bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-emerald-400"
      >
        Back to matches
      </Link>
    </div>
  )
}
