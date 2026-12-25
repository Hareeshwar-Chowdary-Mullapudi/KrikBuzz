import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Radio } from "lucide-react";
import { api } from "../api.js";

export default function MatchesPage({ user, onLogout }) {
  const [matches, setMatches] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api("/api/matches", { auth: false })
      .then((data) => setMatches(data.matches || []))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-4 py-6">
      <header className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.3em] text-[var(--gold)]">Krikbuzz Live</p>
          <h1 className="text-2xl font-semibold">Match centre</h1>
        </div>
        <button className="rounded-full border border-[var(--line)] px-3 py-2 text-sm" onClick={onLogout}>
          Log out {user.name}
        </button>
      </header>
      {loading && <p className="mt-8 text-[var(--muted)]" role="status">Loading matches…</p>}
      {error && <p className="mt-8 text-[var(--live)]" role="alert">{error}</p>}
      {!loading && !error && matches.length === 0 && <p className="mt-8 text-[var(--muted)]">No matches yet.</p>}
      <ul className="mt-6 space-y-3">
        {matches.map((match) => (
          <li key={match.id}>
            <Link to={`/match/${match.id}`} className="block rounded-3xl border border-[var(--line)] bg-[var(--panel)] p-4">
              <div className="flex items-center justify-between">
                <p className="font-semibold">{match.title}</p>
                <span className="inline-flex items-center gap-1 text-xs uppercase tracking-widest text-[var(--live)]">
                  <Radio size={14} aria-hidden="true" /> Live
                </span>
              </div>
              <p className="mt-2 text-3xl font-semibold">
                {match.scoreboard.runs}/{match.scoreboard.wickets}
                <span className="ml-2 text-base font-normal text-[var(--muted)]">{match.scoreboard.overs} ov</span>
              </p>
              <p className="mt-1 text-sm text-[var(--muted)]">{match.battingTeam} batting · RR {match.scoreboard.runRate}</p>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
