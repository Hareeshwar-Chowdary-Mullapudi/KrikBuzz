import { useState } from "react";
import { Link } from "react-router-dom";
import { api, setSession } from "../api.js";

export default function AuthPage({ mode, onAuth }) {
  const isSignup = mode === "signup";
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const data = await api(isSignup ? "/api/auth/signup" : "/api/auth/login", {
        method: "POST",
        auth: false,
        body: isSignup ? form : { email: form.email, password: form.password },
      });
      setSession(data.token, data.user);
      onAuth(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-8">
      <p className="text-sm uppercase tracking-[0.3em] text-[var(--gold)]">Krikbuzz Live</p>
      <h1 className="mt-3 text-3xl font-semibold">{isSignup ? "Create your fan account" : "Back to the match"}</h1>
      <p className="mt-2 text-[var(--muted)]">Scores, predictions, chat and Ask the match in one screen.</p>
      <form className="mt-8 space-y-4 rounded-3xl border border-[var(--line)] bg-[var(--panel)] p-5" onSubmit={onSubmit}>
        {isSignup && (
          <label className="block text-sm">
            Name
            <input className="mt-1 w-full rounded-xl border border-[var(--line)] bg-[#0b1a14] px-3 py-3" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </label>
        )}
        <label className="block text-sm">
          Email
          <input type="email" autoComplete="email" className="mt-1 w-full rounded-xl border border-[var(--line)] bg-[#0b1a14] px-3 py-3" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
        </label>
        <label className="block text-sm">
          Password
          <input type="password" autoComplete={isSignup ? "new-password" : "current-password"} className="mt-1 w-full rounded-xl border border-[var(--line)] bg-[#0b1a14] px-3 py-3" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={6} />
        </label>
        {error && <p className="text-sm text-[var(--live)]" role="alert">{error}</p>}
        <button className="w-full rounded-xl bg-[var(--gold)] px-4 py-3 font-semibold text-[#1a1404] disabled:opacity-60" disabled={loading}>
          {loading ? "Please wait…" : isSignup ? "Sign up" : "Log in"}
        </button>
      </form>
      <p className="mt-4 text-sm text-[var(--muted)]">
        {isSignup ? "Already watching?" : "New here?"}{" "}
        <Link className="text-[var(--gold)] underline" to={isSignup ? "/login" : "/signup"}>
          {isSignup ? "Log in" : "Create an account"}
        </Link>
      </p>
      <p className="mt-6 text-xs text-[var(--muted)]">Demo fan: fan@krikbuzz.live / fan123 · Admin: admin@krikbuzz.live / admin123</p>
    </main>
  );
}
