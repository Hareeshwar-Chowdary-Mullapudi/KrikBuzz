import { useEffect, useRef, useState } from "react";

export default function useMatchSocket(matchId, { onBall, onEvent }) {
  const [status, setStatus] = useState("connecting");
  const lastSeq = useRef(Number(sessionStorage.getItem(`seq:${matchId}`) || 0));
  const handlers = useRef({ onBall, onEvent });
  handlers.current = { onBall, onEvent };

  useEffect(() => {
    let closed = false;
    let socket;
    let retry;

    function connect() {
      if (closed) return;
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${protocol}://${window.location.host}/ws?matchId=${matchId}&since=${lastSeq.current}`);
      setStatus("connecting");
      socket.addEventListener("open", () => setStatus("live"));
      socket.addEventListener("message", (event) => {
        const payload = JSON.parse(event.data);
        if (payload.type === "ball") {
          lastSeq.current = Math.max(lastSeq.current, payload.seq);
          sessionStorage.setItem(`seq:${matchId}`, String(lastSeq.current));
          handlers.current.onBall?.(payload);
        }
        handlers.current.onEvent?.(payload);
      });
      socket.addEventListener("close", () => {
        setStatus("reconnecting");
        retry = window.setTimeout(connect, 1200);
      });
      socket.addEventListener("error", () => socket.close());
    }

    connect();
    return () => {
      closed = true;
      window.clearTimeout(retry);
      socket?.close();
    };
  }, [matchId]);

  return { status, lastSeq };
}
