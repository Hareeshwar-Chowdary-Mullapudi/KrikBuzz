import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { MessageCircle, Mic, Radio, Trophy, WandSparkles } from "lucide-react";
import { api } from "../api.js";
import useMatchSocket from "../hooks/useMatchSocket.js";

const BUCKETS = ["0-5", "6-10", "11+"];

function ballLabel(ball) {
  if (ball.wicket) return "W";
  if (ball.extraType === "wide") return "Wd";
  if (ball.extraType === "noball") return "Nb";
  return String(ball.runs);
}

export default function MatchCentre({ user, onLogout }) {
  const { id } = useParams();
  const matchId = id || "demo";
  const [match, setMatch] = useState(null);
  const [scoreboard, setScoreboard] = useState(null);
  const [windowInfo, setWindowInfo] = useState(null);
  const [balls, setBalls] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [messages, setMessages] = useState([]);
  const [summaries, setSummaries] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [chatText, setChatText] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    const [matchData, ballData, board, chat, mine] = await Promise.all([
      api(`/api/matches/${matchId}`, { auth: false }),
      api(`/api/matches/${matchId}/balls?since=0`, { auth: false }),
      api(`/api/matches/${matchId}/leaderboard`, { auth: false }),
      api(`/api/matches/${matchId}/chat`, { auth: false }),
      api(`/api/matches/${matchId}/predictions/me`).catch(() => ({ predictions: [] })),
    ]);
    setMatch(matchData.match);
    setScoreboard(matchData.scoreboard);
    setWindowInfo(matchData.predictionWindow);
    setSummaries(matchData.summaries || []);
    setBalls(ballData.balls || []);
    setLeaderboard(board.leaderboard || []);
    setMessages(chat.messages || []);
    setMyPredictions(mine.predictions || []);
    const last = ballData.balls?.at(-1)?.seq || 0;
    sessionStorage.setItem(`seq:${matchId}`, String(last));
  }, []);

  useEffect(() => {
    load()
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [load]);

  const onBall = useCallback((ball) => {
    setBalls((current) => (current.some((item) => item.seq === ball.seq) ? current : [...current, ball]));
    if (ball.scoreboard) setScoreboard(ball.scoreboard);
    if (ball.wicket && Notification.permission === "granted") {
      new Notification("Wicket!", { body: `${ball.batter} is out. ${ball.bowler} strikes.` });
    }
  }, []);

  const onEvent = useCallback((payload) => {
    if (payload.type === "hello" && payload.scoreboard) setScoreboard(payload.scoreboard);
    if (payload.type === "score") setScoreboard(payload.scoreboard);
    if (payload.type === "commentary") {
      setBalls((current) => current.map((ball) => (ball.seq === payload.seq ? { ...ball, commentary: payload.commentary } : ball)));
    }
    if (payload.type === "chat") {
      setMessages((current) => (current.some((item) => item.id === payload.id) ? current : [...current, payload]));
    }
    if (payload.type === "leaderboard") setLeaderboard(payload.leaderboard || []);
    if (payload.type === "innings_summary") {
      setSummaries((current) => [...current.filter((item) => item.innings !== payload.innings), payload]);
    }
    if (payload.type === "match_complete") setNotice(payload.result);
  }, []);

  const { status } = useMatchSocket(matchId, { onBall, onEvent });

  useEffect(() => {
    if (status === "live") {
      api(`/api/matches/${matchId}`, { auth: false })
        .then((data) => {
          setMatch(data.match);
          setWindowInfo(data.predictionWindow);
          setScoreboard(data.scoreboard);
        })
        .catch(() => {});
    }
  }, [status, balls.length]);

  const recent = useMemo(() => balls.slice(-18).reverse(), [balls]);
  const myOpenPick = myPredictions.find((item) => item.innings === windowInfo?.innings && item.over === windowInfo?.openOver);

  async function predict(bucket) {
    setBusy("predict");
    setError("");
    try {
      const data = await api(`/api/matches/${matchId}/predictions`, {
        method: "POST",
        body: { innings: windowInfo.innings, over: windowInfo.openOver, bucket },
      });
      setMyPredictions((current) => [...current, data.prediction]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  async function sendChat(event) {
    event.preventDefault();
    setBusy("chat");
    setError("");
    try {
      await api(`/api/matches/${matchId}/chat`, { method: "POST", body: { text: chatText } });
      setChatText("");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  async function ask(event) {
    event.preventDefault();
    setBusy("ask");
    setError("");
    try {
      const data = await api(`/api/matches/${matchId}/ask`, { method: "POST", body: { question } });
      setAnswer(data.answer);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  function listen() {
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Speech) {
      setError("Voice input is not supported in this browser.");
      return;
    }
    const recognition = new Speech();
    recognition.lang = "en-IN";
    recognition.onresult = (event) => setQuestion(event.results[0][0].transcript);
    recognition.start();
  }

  async function enableAlerts() {
    if (!("Notification" in window)) return;
    await Notification.requestPermission();
  }

  async function simulate() {
    setBusy("sim");
    try {
      await api(`/api/matches/${matchId}/simulate`, { method: "POST", body: {} });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  if (loading) {
    return <main className="grid min-h-screen place-items-center"><p role="status">Loading live match…</p></main>;
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl px-4 py-4 pb-10">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/" className="text-xs uppercase tracking-[0.3em] text-[var(--gold)]">Krikbuzz Live</Link>
          <h1 className="text-2xl font-semibold">{match?.title || "Demo match"}</h1>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="inline-flex items-center gap-1 rounded-full bg-[#2a140f] px-3 py-1 text-[var(--live)]" aria-live="polite">
            <Radio size={14} aria-hidden="true" /> {status}
          </span>
          <button className="rounded-full border border-[var(--line)] px-3 py-1" onClick={enableAlerts}>Wicket alerts</button>
          <button className="rounded-full border border-[var(--line)] px-3 py-1" onClick={onLogout}>Log out</button>
        </div>
      </header>

      {error && <p className="mt-3 rounded-xl bg-[#2a140f] px-3 py-2 text-sm text-[var(--live)]" role="alert">{error}</p>}
      {notice && <p className="mt-3 rounded-xl bg-[#1d2a14] px-3 py-2 text-sm" role="status">{notice}</p>}

      <section className="mt-4 rounded-[2rem] border border-[var(--line)] bg-[var(--panel)] p-5" aria-labelledby="score-heading">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p id="score-heading" className="text-sm text-[var(--muted)]">{scoreboard?.battingTeam} batting</p>
            <p className="text-5xl font-semibold" aria-live="polite">
              {scoreboard?.runs ?? 0}/{scoreboard?.wickets ?? 0}
            </p>
          </div>
          <div className="text-right text-sm text-[var(--muted)]">
            <p>{scoreboard?.overs || "0.0"} overs</p>
            <p>RR {scoreboard?.runRate ?? 0}</p>
            {scoreboard?.target ? <p>Target {scoreboard.target}</p> : null}
          </div>
        </div>
        <p className="mt-3 text-sm text-[var(--muted)]">{scoreboard?.bowlingTeam} bowling · signed in as {user.name}</p>
        {user.role === "admin" && (
          <button className="mt-3 rounded-xl border border-[var(--gold)] px-3 py-2 text-sm text-[var(--gold)]" onClick={simulate} disabled={busy === "sim"}>
            Admin: bowl next ball
          </button>
        )}
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.3fr_0.9fr]">
        <section className="rounded-3xl border border-[var(--line)] bg-[var(--panel)] p-4" aria-labelledby="feed-heading">
          <h2 id="feed-heading" className="text-lg font-semibold">Ball-by-ball</h2>
          {recent.length === 0 && <p className="mt-3 text-sm text-[var(--muted)]">Waiting for the first ball…</p>}
          <ol className="mt-3 space-y-3">
            {recent.map((ball) => (
              <li key={ball.seq} className="flex gap-3 rounded-2xl bg-[#0b1a14] p-3">
                <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-semibold ${ball.wicket ? "bg-[var(--live)] text-white" : "bg-[#1d3a2d]"}`}>
                  {ballLabel(ball)}
                </span>
                <div>
                  <p className="text-sm text-[var(--muted)]">Over {ball.over}.{ball.ballInOver} · {ball.bowler} to {ball.batter}</p>
                  <p>{ball.commentary || "Commentary arriving…"}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <div className="space-y-4">
          <section className="rounded-3xl border border-[var(--line)] bg-[var(--panel)] p-4" aria-labelledby="predict-heading">
            <h2 id="predict-heading" className="text-lg font-semibold">Predict the next over</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">
              {windowInfo?.accepting ? `Open for innings ${windowInfo.innings}, over ${windowInfo.openOver}` : "Predictions are closed for this innings."}
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {BUCKETS.map((bucket) => (
                <button
                  key={bucket}
                  className={`rounded-xl px-2 py-3 text-sm ${myOpenPick?.bucket === bucket ? "bg-[var(--gold)] text-[#1a1404]" : "border border-[var(--line)]"}`}
                  disabled={!windowInfo?.accepting || Boolean(myOpenPick) || busy === "predict"}
                  onClick={() => predict(bucket)}
                >
                  {bucket}
                </button>
              ))}
            </div>
            {myOpenPick && <p className="mt-2 text-sm text-[var(--muted)]">Locked in: {myOpenPick.bucket}</p>}
          </section>

          <section className="rounded-3xl border border-[var(--line)] bg-[var(--panel)] p-4" aria-labelledby="board-heading">
            <h2 id="board-heading" className="flex items-center gap-2 text-lg font-semibold"><Trophy size={18} aria-hidden="true" /> Leaderboard</h2>
            {leaderboard.length === 0 && <p className="mt-3 text-sm text-[var(--muted)]">Scores appear after the first over.</p>}
            <ol className="mt-3 space-y-2">
              {leaderboard.map((row) => (
                <li key={row.userId} className="flex justify-between text-sm">
                  <span>{row.rank}. {row.name}</span>
                  <span>{row.points} pts</span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <section className="rounded-3xl border border-[var(--line)] bg-[var(--panel)] p-4" aria-labelledby="chat-heading">
          <h2 id="chat-heading" className="flex items-center gap-2 text-lg font-semibold"><MessageCircle size={18} aria-hidden="true" /> Fan chat</h2>
          <ul className="mt-3 max-h-64 space-y-2 overflow-auto">
            {messages.length === 0 && <li className="text-sm text-[var(--muted)]">No messages yet. Start the chatter.</li>}
            {messages.map((message) => (
              <li key={message.id} className="rounded-xl bg-[#0b1a14] px-3 py-2 text-sm">
                <span className="text-[var(--gold)]">{message.user?.name}: </span>{message.text}
              </li>
            ))}
          </ul>
          <form className="mt-3 flex gap-2" onSubmit={sendChat}>
            <label className="sr-only" htmlFor="chat-text">Chat message</label>
            <input id="chat-text" className="flex-1 rounded-xl border border-[var(--line)] bg-[#0b1a14] px-3 py-2" value={chatText} onChange={(e) => setChatText(e.target.value)} maxLength={280} />
            <button className="rounded-xl bg-[var(--gold)] px-4 py-2 font-semibold text-[#1a1404]" disabled={busy === "chat"}>Send</button>
          </form>
        </section>

        <section className="rounded-3xl border border-[var(--line)] bg-[var(--panel)] p-4" aria-labelledby="ask-heading">
          <h2 id="ask-heading" className="flex items-center gap-2 text-lg font-semibold"><WandSparkles size={18} aria-hidden="true" /> Ask the match</h2>
          <form className="mt-3 space-y-2" onSubmit={ask}>
            <label className="sr-only" htmlFor="ask-question">Ask a question about this match</label>
            <textarea id="ask-question" className="min-h-24 w-full rounded-xl border border-[var(--line)] bg-[#0b1a14] px-3 py-2" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Who is the top scorer?" />
            <div className="flex gap-2">
              <button className="rounded-xl bg-[var(--gold)] px-4 py-2 font-semibold text-[#1a1404]" disabled={busy === "ask"}>Ask</button>
              <button type="button" className="inline-flex items-center gap-1 rounded-xl border border-[var(--line)] px-3 py-2" onClick={listen}>
                <Mic size={16} aria-hidden="true" /> Voice
              </button>
            </div>
          </form>
          {answer && <p className="mt-3 rounded-xl bg-[#0b1a14] p-3 text-sm" aria-live="polite">{answer}</p>}
        </section>
      </div>

      {summaries.length > 0 && (
        <section className="mt-4 rounded-3xl border border-[var(--line)] bg-[var(--panel)] p-4">
          <h2 className="text-lg font-semibold">Innings summaries</h2>
          {summaries.map((item) => (
            <article key={`${item.cycle}-${item.innings}`} className="mt-3">
              <p>{item.summary}</p>
              <ul className="mt-2 list-disc pl-5 text-sm text-[var(--muted)]">
                {(item.highlights || []).map((line) => <li key={line}>{line}</li>)}
              </ul>
            </article>
          ))}
        </section>
      )}
    </main>
  );
}
