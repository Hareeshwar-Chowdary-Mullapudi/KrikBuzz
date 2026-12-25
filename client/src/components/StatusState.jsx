/** Shared loading / empty / error states (M7). */

export function Loading({ label = 'Loading…' }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 py-16 text-zinc-400">
      <span
        aria-hidden
        className="size-5 animate-spin rounded-full border-2 border-zinc-600 border-t-emerald-400"
      />
      {label}
    </div>
  )
}

export function ErrorState({ message, onRetry }) {
  return (
    <div role="alert" className="rounded-xl border border-red-900/60 bg-red-950/40 p-6 text-center">
      <p className="text-red-300">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-md border border-red-700 px-4 py-1.5 text-sm text-red-200 hover:bg-red-900/50"
        >
          Try again
        </button>
      )}
    </div>
  )
}

export function EmptyState({ title, hint }) {
  return (
    <div className="rounded-xl border border-zinc-800 p-10 text-center">
      <p className="text-zinc-300">{title}</p>
      {hint && <p className="mt-1 text-sm text-zinc-500">{hint}</p>}
    </div>
  )
}
