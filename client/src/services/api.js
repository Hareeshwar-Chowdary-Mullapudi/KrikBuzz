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

async function request(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new ApiError(data.error || `Request failed (${res.status})`, res.status)
  }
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
}
