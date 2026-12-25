import { useEffect, useRef, useState } from 'react'
import { createMatchSocket } from '../services/socket'

/**
 * Streams balls + chat for a match over the WS hub.
 * Returns { status, balls, chat } where status is 'connecting' | 'live' | 'reconnecting'.
 * Replayed balls arrive first (in order) and are merged by seq, so the
 * feed is gap-free even across reconnects.
 */
export function useMatchSocket(matchId) {
  const [status, setStatus] = useState('connecting')
  const [balls, setBalls] = useState([])
  const [chat, setChat] = useState([])
  const [overSettled, setOverSettled] = useState(null)
  const seenSeqs = useRef(new Set())

  useEffect(() => {
    seenSeqs.current = new Set()
    setBalls([])
    setChat([])
    setOverSettled(null)
    setStatus('connecting')

    const socket = createMatchSocket({
      matchId,
      onStatus: setStatus,
      onMessage: (msg) => {
        if (msg.type === 'ball' && !seenSeqs.current.has(msg.seq)) {
          seenSeqs.current.add(msg.seq)
          setBalls((prev) => {
            const next = [...prev, msg.ball]
            next.sort((a, b) => a.seq - b.seq)
            return next
          })
        } else if (msg.type === 'chat') {
          setChat((prev) => [...prev.slice(-99), msg.message])
        } else if (msg.type === 'commentary') {
          // AI commentary arrives after the ball — attach it in place.
          setBalls((prev) =>
            prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.text } : b)),
          )
        } else if (msg.type === 'over_settled') {
          setOverSettled(msg)
        } else if (msg.type === 'innings_break' || msg.type === 'match_result') {
          // New innings / new demo cycle: reset the local feed so the
          // scoreboard shows the current innings only (seqs keep rising).
          seenSeqs.current = new Set()
          setBalls([])
        }
      },
    })

    return () => socket.close()
  }, [matchId])

  return { status, balls, chat, overSettled }
}
