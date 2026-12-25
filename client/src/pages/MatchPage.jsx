import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from '../services/api'
import { useMatchSocket } from '../hooks/useMatchSocket'
import Scoreboard from '../components/Scoreboard'
import BallFeed from '../components/BallFeed'
import ChatPanel from '../components/ChatPanel'
import PredictionsPanel from '../components/PredictionsPanel'
import AskPanel from '../components/AskPanel'
import { ErrorState, Loading } from '../components/StatusState'

export default function MatchPage() {
  const { id } = useParams()
  const [match, setMatch] = useState(null)
  const [error, setError] = useState(null)
  const [target, setTarget] = useState(null)
  const [maxOvers, setMaxOvers] = useState(20)
  // Completed match loaded mid-break (no match_result event seen on this socket).
  const [completedView, setCompletedView] = useState(null)
  const { status, balls, chat, overSettled, inningsBreak, matchResult, liveSeq } = useMatchSocket(id)

  useEffect(() => {
    api
      .getMatch(id)
      .then(async (data) => {
        setMatch(data.match)
        setTarget(data.target ?? null)
        setMaxOvers(data.maxOvers ?? 20)
        // Opened the page after the match ended: rebuild the final view
        // (result text + both innings' scores) from the API.
        if (data.match.status === 'COMPLETED' && data.match.result) {
          const [one, two] = await Promise.all([
            api.getScorecard(id, 1),
            api.getScorecard(id, 2),
          ])
          setCompletedView({
            result: data.match.result,
            target: data.target,
            innings1: one.scorecard,
            chase: two.scorecard,
          })
        }
      })
      .catch((err) => setError(err.message))
  }, [id])

  // Only a genuinely live ball (never replayed history) means a new cycle
  // has begun — that's when the restored completed view goes away.
  useEffect(() => {
    if (liveSeq > 0) setCompletedView(null)
  }, [liveSeq])

  // Live chase context: the break sets the target, the result clears it.
  useEffect(() => {
    if (inningsBreak) {
      setTarget(inningsBreak.target ?? null)
      setMaxOvers(inningsBreak.maxOvers ?? 20)
    }
  }, [inningsBreak])
  useEffect(() => {
    if (matchResult) setTarget(null)
  }, [matchResult])

  if (error) return <ErrorState message={error} />
  if (!match) return <Loading label="Loading match…" />

  return (
    <div className="space-y-4">
      <Scoreboard
        match={match}
        balls={balls}
        status={status}
        target={target}
        maxOvers={maxOvers}
        result={matchResult ?? completedView}
      />
      <div className="flex justify-end">
        <Link to={`/matches/${id}/scorecard`} className="text-sm text-emerald-400 hover:underline">
          Full scorecard →
        </Link>
      </div>
      <PredictionsPanel matchId={id} balls={balls} overSettled={overSettled} />
      <BallFeed balls={balls} />
      <AskPanel matchId={id} />
      <ChatPanel matchId={id} messages={chat} />
    </div>
  )
}
