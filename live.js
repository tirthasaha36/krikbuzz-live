import { useEffect, useState } from "react";
import { market, points } from "./game";
export const read = (k) => JSON.parse(localStorage.getItem(k) || "null");
export async function api(path, data) {
  const token = read("session")?.token;
  const r = await fetch(
    "/api/" + (path.startsWith("auth/") ? "" : "matches/demo/") + path,
    {
      method: data ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(data),
    },
  );
  const obj = await r.json();
  if (!r.ok) {
    if (r.status === 401 && token) {
      localStorage.removeItem("session");
      location.reload();
    }
    throw Error(obj.error);
  }
  return obj;
}
export function useLive() {
  const [state, set] = useState(() => read("card")),
    [status, change] = useState("Connecting");
  useEffect(() => {
    let ws,
      retry,
      watch,
      dead = false,
      seen = 0,
      round;
    const offline = () => {
      if (dead) return;
      change("Offline");
      clearTimeout(retry);
      retry = setTimeout(connect, 1800);
    };
    async function connect() {
      try {
        const snap = await api("snapshot");
        if (dead) return;
        if (!seen || seen > snap.seq) {
          seen = snap.seq;
          round = snap.score.round;
          set(snap);
        } else
          set((prev) => ({
            ...snap,
            seq: prev.seq,
            balls: prev.balls,
            score: prev.score,
            market: prev.market,
          }));
        ws = new WebSocket(
          (location.protocol === "https:" ? "wss" : "ws") +
            "://" +
            location.host +
            "/ws?matchId=demo&since=" +
            seen,
        );
        function reset() {
          clearTimeout(watch);
          watch = setTimeout(() => ws.close(), 9500);
        }
        reset();
        ws.onclose = () => {
          clearTimeout(watch);
          offline();
        };
        ws.onmessage = ({ data }) => {
          const e = JSON.parse(data);
          if (e.type === "presence") change("Live");
          if (e.type === "ball") {
            reset();
            if (e.seq !== seen + 1) return ws.close();
            seen = e.seq;
            const newRound = e.round !== round;
            round = e.round;
            if (
              !newRound &&
              e.wicket &&
              Date.now() - e.at < 4000 &&
              localStorage.wickets === "yes"
            )
              navigator.serviceWorker?.ready.then((r) =>
                r.showNotification("Wicket! " + e.batter, {
                  body: e.commentary,
                  icon: "/k.svg",
                }),
              );
            set((p) => ({
              ...p,
              seq: e.seq,
              score: e.score,
              market: market(e.score),
              balls: [...p.balls.slice(-31), e],
              predictions: p.predictions.map((pick) =>
                (e.endOver || e.score.done) &&
                pick.round === e.round &&
                pick.innings === e.innings &&
                pick.over === e.over
                  ? { ...pick, points: points(pick.bucket, e.overRuns) }
                  : pick,
              ),
            }));
          } else if (e.type === "chat")
            set((p) =>
              p.chat.some((m) => m.id === e.id)
                ? p
                : { ...p, chat: [...p.chat.slice(-49), e] },
            );
          else if (e.type === "commentary")
            set((p) => ({
              ...p,
              balls: p.balls.map((x) =>
                x.seq === e.seq ? { ...x, commentary: e.commentary } : x,
              ),
            }));
          else if (e.type === "summary") set((p) => ({ ...p, summary: e }));
          else if (e.type === "leaderboard")
            set((p) => ({ ...p, leaderboard: e.leaderboard }));
          else if (e.type === "presence")
            set((p) => ({ ...p, online: e.online }));
        };
      } catch {
        offline();
      }
    }
    connect();
    return () => {
      dead = true;
      clearTimeout(watch);
      clearTimeout(retry);
      ws?.close();
    };
  }, []);
  useEffect(() => {
    if (state)
      try {
        localStorage.setItem(
          "card",
          JSON.stringify({
            ...state,
            chat: [],
            predictions: [],
            leaderboard: [],
          }),
        );
      } catch {}
  }, [state?.seq]);
  return [state, status, set];
}
