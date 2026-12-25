import { Navigate, Route, Routes } from "react-router-dom";
import { useEffect, useState } from "react";
import { api, clearSession, getStoredUser, getToken } from "./api.js";
import AuthPage from "./pages/AuthPage.jsx";
import MatchesPage from "./pages/MatchesPage.jsx";
import MatchCentre from "./pages/MatchCentre.jsx";

export default function App() {
  const [user, setUser] = useState(getStoredUser());
  const [booting, setBooting] = useState(Boolean(getToken()));

  useEffect(() => {
    if (!getToken()) {
      setBooting(false);
      return;
    }
    api("/api/auth/me")
      .then((data) => setUser(data.user))
      .catch(() => {
        clearSession();
        setUser(null);
      })
      .finally(() => setBooting(false));
  }, []);

  if (booting) {
    return (
      <main className="grid min-h-screen place-items-center px-4">
        <p className="text-[var(--muted)]" role="status">Loading Krikbuzz Live…</p>
      </main>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <AuthPage mode="login" onAuth={setUser} />} />
      <Route path="/signup" element={user ? <Navigate to="/" replace /> : <AuthPage mode="signup" onAuth={setUser} />} />
      <Route path="/" element={user ? <MatchesPage user={user} onLogout={() => { clearSession(); setUser(null); }} /> : <Navigate to="/login" replace />} />
      <Route path="/match/:id" element={user ? <MatchCentre user={user} onLogout={() => { clearSession(); setUser(null); }} /> : <Navigate to="/login" replace />} />
    </Routes>
  );
}
