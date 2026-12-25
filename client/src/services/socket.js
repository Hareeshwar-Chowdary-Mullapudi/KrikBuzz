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
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
    ws = new WebSocket(`${proto}://${window.location.host}/ws?matchId=${matchId}&since=${lastSeq}`)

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
      const delay = Math.min(1000 * 2 ** attempts, 10_000)
      attempts += 1
      reconnectTimer = setTimeout(connect, delay)
    }

    ws.onerror = () => {
      ws.close()
    }
  }

  connect()

  return {
    close() {
      closedByUser = true
      clearTimeout(reconnectTimer)
      ws?.close()
    },
    get lastSeq() {
      return lastSeq
    },
  }
}
