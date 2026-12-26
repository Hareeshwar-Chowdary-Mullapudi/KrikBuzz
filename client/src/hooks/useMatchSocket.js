import { useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import { createMatchSocket } from '../services/socket'

/** Stored messages plus live ones, without duplicates, oldest first. */
function mergeChat(stored, live) {
  const byId = new Map([...stored, ...live].map((m) => [m.id, m]))
  return [...byId.values()]
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .slice(-100)
}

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
  const [inningsBreak, setInningsBreak] = useState(null)
  const [matchResult, setMatchResult] = useState(null)
  const [inningsSummary, setInningsSummary] = useState(null)
  // Seq of the most recent LIVE ball (after the replay's caught_up marker) —
  // 0 while everything we have is replayed history.
  const [liveSeq, setLiveSeq] = useState(0)
  // Goes up after every reconnect, so pages can refetch what events they missed.
  const [reconnects, setReconnects] = useState(0)
  const seenSeqs = useRef(new Set())
  const caughtUp = useRef(false)

  useEffect(() => {
    seenSeqs.current = new Set()
    caughtUp.current = false
    setBalls([])
    setChat([])
    setOverSettled(null)
    setInningsBreak(null)
    setMatchResult(null)
    setInningsSummary(null)
    setLiveSeq(0)
    setReconnects(0)
    let active = true
    const loadChat = () =>
      api
        .getChat(matchId)
        .then((d) => active && setChat((prev) => mergeChat(d.messages, prev)))
        .catch(() => {}) // live chat still works without history
    setStatus('connecting')

    const socket = createMatchSocket({
      matchId,
      onStatus: setStatus,
      onMessage: (msg) => {
        if (msg.type === 'caught_up') {
          // Drop balls of an earlier demo cycle kept from before a disconnect.
          const start = msg.cycleStartSeq ?? 0
          setBalls((prev) => (prev.some((b) => b.seq <= start) ? prev.filter((b) => b.seq > start) : prev))
          if (caughtUp.current) setReconnects((n) => n + 1)
          caughtUp.current = true
          loadChat()
        } else if (msg.type === 'ball' && !seenSeqs.current.has(msg.seq)) {
          seenSeqs.current.add(msg.seq)
          if (caughtUp.current) {
            // A genuinely live ball (not replayed history): a new
            // innings/cycle may have begun — drop any break or result
            // view so the live scoreboard comes back.
            setLiveSeq(msg.seq)
            setInningsBreak((prev) => (prev ? null : prev))
            setMatchResult((prev) => (prev ? null : prev))
            setInningsSummary((prev) => (prev ? null : prev))
          }
          setBalls((prev) => {
            const next = [...prev, msg.ball]
            next.sort((a, b) => a.seq - b.seq)
            return next
          })
        } else if (msg.type === 'chat') {
          setChat((prev) => mergeChat(prev, [msg.message]))
        } else if (msg.type === 'commentary') {
          // AI commentary arrives after the ball — attach it in place.
          setBalls((prev) =>
            prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.text } : b)),
          )
        } else if (msg.type === 'over_settled') {
          setOverSettled(msg)
        } else if (msg.type === 'innings_summary') {
          setInningsSummary(msg)
        } else if (msg.type === 'innings_break' || msg.type === 'match_result') {
          // New innings / new demo cycle: reset the local feed so the
          // scoreboard shows the current innings only (seqs keep rising).
          seenSeqs.current = new Set()
          setBalls([])
          if (msg.type === 'innings_break') setInningsBreak(msg)
          else setMatchResult(msg)
        }
      },
    })

    return () => {
      active = false
      socket.close()
    }
  }, [matchId])

  return { status, balls, chat, overSettled, inningsBreak, matchResult, inningsSummary, liveSeq, reconnects }
}
