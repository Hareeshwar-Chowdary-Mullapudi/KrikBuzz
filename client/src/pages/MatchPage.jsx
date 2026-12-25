import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api } from '../services/api'
import { useMatchSocket } from '../hooks/useMatchSocket'
import Scoreboard from '../components/Scoreboard'
import BallFeed from '../components/BallFeed'
import ChatPanel from '../components/ChatPanel'
import PredictionsPanel from '../components/PredictionsPanel'
import { ErrorState, Loading } from '../components/StatusState'

export default function MatchPage() {
  const { id } = useParams()
  const [match, setMatch] = useState(null)
  const [error, setError] = useState(null)
  const { status, balls, chat, overSettled } = useMatchSocket(id)

  useEffect(() => {
    api
      .getMatch(id)
      .then(({ match }) => setMatch(match))
      .catch((err) => setError(err.message))
  }, [id])

  if (error) return <ErrorState message={error} />
  if (!match) return <Loading label="Loading match…" />

  return (
    <div className="space-y-4">
      <Scoreboard match={match} balls={balls} status={status} />
      <PredictionsPanel matchId={id} balls={balls} overSettled={overSettled} />
      <BallFeed balls={balls} />
      <ChatPanel matchId={id} messages={chat} />
    </div>
  )
}
