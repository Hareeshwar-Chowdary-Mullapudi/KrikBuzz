import { useEffect } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { isSimId } from '../data/catalogue'

export default function Layout() {
  const { user, logout } = useAuth()
  const { pathname } = useLocation()
  // Multi-column pages use the full width; forms and the live feed stay narrow.
  const wide = pathname === '/' || isSimId(pathname.split('/')[2] ?? '')

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])

  return (
    <div className="flex min-h-svh w-full flex-col">
      <header className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur">
        <nav className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3" aria-label="Main">
          <Link to="/" className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <span aria-hidden>🏏</span> KrikBuzz <span className="text-emerald-400">Live</span>
          </Link>
          <div className="flex items-center gap-3 text-sm">
            {user ? (
              <>
                <span className="hidden text-zinc-400 sm:inline">Hi, {user.name}</span>
                {user.role === 'ADMIN' && (
                  <NavLink to="/admin" className="rounded-md px-3 py-1.5 hover:bg-zinc-800">
                    Admin
                  </NavLink>
                )}
                <button
                  type="button"
                  onClick={logout}
                  className="rounded-md border border-zinc-700 px-3 py-1.5 hover:bg-zinc-800"
                >
                  Log out
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login" className="rounded-md px-3 py-1.5 hover:bg-zinc-800">
                  Log in
                </NavLink>
                <NavLink
                  to="/signup"
                  className="rounded-md bg-emerald-500 px-3 py-1.5 font-medium text-zinc-950 hover:bg-emerald-400"
                >
                  Sign up
                </NavLink>
              </>
            )}
          </div>
        </nav>
      </header>

      <main className={`mx-auto w-full flex-1 px-4 py-4 sm:py-6 ${wide ? 'max-w-7xl' : 'max-w-3xl'}`}>
        <Outlet />
      </main>

      <footer className="border-t border-zinc-800 px-4 py-3 text-center text-xs text-zinc-500">
        KrikBuzz Live — real-time cricket match centre
      </footer>
    </div>
  )
}
