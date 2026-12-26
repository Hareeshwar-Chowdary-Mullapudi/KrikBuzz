/**
 * WebSocket client for the live ball feed.
 *
 * Reconnect strategy (M3): the last received seq is tracked and sent as
 * `since` on every (re)connect, so the server replays missed balls in
 * order before live ones. Exponential backoff with a 10s cap.
 */
export function createMatchSocket({ matchId, onMessage, onStatus }) {
  let ws = null
  let lastSeq = 0
  let attempts = 0
  let closedByUser = false
  let reconnectTimer = null

  function connect() {
    if (closedByUser) return
    // In split-origin production (e.g. Vercel + Render), set VITE_WS_URL to
    // wss://<your-backend>.onrender.com/ws. Locally it uses the Vite proxy.
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const wsBase = (import.meta.env.VITE_WS_URL || `${proto}://${window.location.host}/ws`).replace(/\/+$/, '')
    ws = new WebSocket(`${wsBase}?matchId=${matchId}&since=${lastSeq}`)

    ws.onopen = () => {
      attempts = 0
      onStatus?.('live')
    }

    ws.onmessage = (event) => {
      let msg
      try {
        msg = JSON.parse(event.data)
      } catch {
        return
      }
      if (msg.type === 'ball' && typeof msg.seq === 'number') {
        lastSeq = Math.max(lastSeq, msg.seq)
      }
      onMessage?.(msg)
    }

    ws.onclose = () => {
      if (closedByUser) return
      onStatus?.('reconnecting')
      scheduleReconnect()
    }

    ws.onerror = () => {
      ws.close()
    }
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer)
    // Exponential backoff capped at 10s.
    const delay = Math.min(1000 * 2 ** attempts, 10_000)
    attempts += 1
    reconnectTimer = setTimeout(connect, delay)
  }

  // Network recovery: reconnect immediately instead of waiting out the backoff.
  function handleOnline() {
    if (closedByUser) return
    if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
      attempts = 0
      clearTimeout(reconnectTimer)
      connect()
    }
  }
  window.addEventListener('online', handleOnline)

  connect()

  return {
    close() {
      closedByUser = true
      window.removeEventListener('online', handleOnline)
      clearTimeout(reconnectTimer)
      ws?.close()
    },
    get lastSeq() {
      return lastSeq
    },
  }
}
