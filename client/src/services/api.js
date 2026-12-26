/**
 * Thin fetch wrapper for the KrikBuzz API.
 * Attaches the Bearer token from localStorage when present.
 */

const TOKEN_KEY = 'krikbuzz.token'

export function getToken() {
  return localStorage.getItem(TOKEN_KEY)
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token)
  else localStorage.removeItem(TOKEN_KEY)
}

// Offline scorecard support: every successful read of match data is
// timestamped into localStorage; when the network is gone the last good
// response is served with `__cachedAt` so the UI can say exactly how
// stale it is ("last updated …").
const CACHE_PREFIX = 'krikbuzz.cache:'
const isCacheable = (path) => path.startsWith('/matches')

function readCache(path) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + path)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeCache(path, data) {
  try {
    localStorage.setItem(CACHE_PREFIX + path, JSON.stringify({ at: Date.now(), data }))
  } catch {
    /* storage full/blocked — offline mode just won't have this entry */
  }
}

// In split-origin production (e.g. Vercel + Render), set VITE_API_URL to
// https://<your-backend>.onrender.com/api. Locally it falls back to /api
// (proxied by Vite to localhost:4000).
const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '')

async function request(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`

  let res
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch (networkErr) {
    // Network down (offline): fall back to the last good read, clearly marked.
    if (method === 'GET' && isCacheable(path)) {
      const cached = readCache(path)
      if (cached) return { ...cached.data, __cachedAt: cached.at }
    }
    throw networkErr
  }

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new ApiError(data.error || `Request failed (${res.status})`, res.status)
  }
  if (method === 'GET' && isCacheable(path)) writeCache(path, data)
  return data
}

export class ApiError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

export const api = {
  health: () => request('/health'),
  signup: (payload) => request('/auth/signup', { method: 'POST', body: payload }),
  login: (payload) => request('/auth/login', { method: 'POST', body: payload }),
  me: () => request('/auth/me'),
  listMatches: () => request('/matches'),
  getMatch: (id) => request(`/matches/${id}`),
  getBalls: (id, since = 0) => request(`/matches/${id}/balls?since=${since}`),
  getScorecard: (id, innings) =>
    request(`/matches/${id}/scorecard${innings ? `?innings=${innings}` : ''}`),
  simulateBall: (id, payload) => request(`/matches/${id}/simulate`, { method: 'POST', body: payload }),
  predict: (id, payload) => request(`/matches/${id}/predictions`, { method: 'POST', body: payload }),
  leaderboard: (id) => request(`/matches/${id}/leaderboard`),
  postChat: (id, text) => request(`/matches/${id}/chat`, { method: 'POST', body: { text } }),
  getChat: (id) => request(`/matches/${id}/chat`),
  ask: (id, question) => request(`/matches/${id}/ask`, { method: 'POST', body: { question } }),
  getInningsSummary: (id, innings) => request(`/matches/${id}/innings-summary?innings=${innings}`),
}
