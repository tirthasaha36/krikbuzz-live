import React, { useState, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  Radio,
  Trophy,
  Bell,
  BellRing,
  UserRound,
  Target,
  MessagesSquare,
  Sparkles,
  Send,
  Mic,
  Activity,
  Table2,
  X,
  Check,
  LockKeyhole,
  Users,
  ChevronRight,
} from "lucide-react";
import "@fontsource-variable/inter";
import "@fontsource/barlow-condensed/700.css";
import "./style.css";
import { useLive, read, api } from "./live";
import { overs, buckets } from "./game";

const user = read("session")?.user;
const voice = window.SpeechRecognition || window.webkitSpeechRecognition;
const tag = (r) => <span className={"ball b" + r}>{r}</span>;
function Flag({ aus }) {
  return aus ? (
    <svg viewBox="0 0 60 36" className="flag">
      <rect width="60" height="36" fill="#072879" />
      <path stroke="white" strokeWidth="4" d="M0 0L28 18M28 0L0 18" />
      <path stroke="#e52c41" strokeWidth="1.5" d="M0 0L28 18M28 0L0 18" />
      <path stroke="white" strokeWidth="6" d="M14 0V18M0 9H28" />
      <path stroke="#e52c41" strokeWidth="3" d="M14 0V18M0 9H28" />
      {[
        [14, 27, 12],
        [44, 29, 7],
        [36, 15, 7],
        [44, 6, 7],
        [53, 13, 7],
        [48, 20, 4],
      ].map(([x, y, n]) => (
        <text
          key={y}
          x={x}
          y={y + n / 3}
          textAnchor="middle"
          fontSize={n}
          fill="white"
        >
          ✷
        </text>
      ))}
    </svg>
  ) : (
    <svg viewBox="0 0 60 36" className="flag">
      <path fill="#ff9738" d="M0 0H60V12H0z" />
      <path fill="white" d="M0 12H60V24H0z" />
      <path fill="#07904a" d="M0 24H60V36H0z" />
      <circle cx="30" cy="18" r="5" stroke="navy" fill="none" />
      {Array.from({ length: 12 }, (_, i) => (
        <path
          key={i}
          transform={"rotate(" + 15 * i + " 30 18)"}
          stroke="navy"
          strokeWidth=".35"
          d="M30 13v10"
        />
      ))}
    </svg>
  );
}
function Hero({ d, status }) {
  const s = d.score;
  const recent = d.balls
    .filter((e) => e.round === s.round && e.innings === s.innings)
    .slice(-12);
  return (
    <section className="hero">
      <div className="pitch">
        <div className="meta">
          <b className={"badge " + status}>
            <i />
            {status}
          </b>{" "}
          T20 International <small>•</small> Demo match
        </div>
        <div className="teams" aria-live="polite">
          {["India", "Australia"].map((name, i) => {
            const score = i ? s.first && s : s.first || s;
            return (
              <React.Fragment key={name}>
                {i === 1 && <em>VS</em>}
                <div className={"team t" + i}>
                  <div className="country">
                    <Flag aus={i} />
                    {name}
                  </div>
                  {score ? (
                    <div className="score">
                      {score.runs}
                      <span>/</span>
                      {score.wickets} <small>({score.overs} ov)</small>
                    </div>
                  ) : (
                    <div className="waiting">Yet to bat</div>
                  )}
                </div>
              </React.Fragment>
            );
          })}
        </div>
        <div className="detail">
          {s.done && s.first
            ? s.runs > s.first.runs
              ? "Australia win"
              : s.runs === s.first.runs
                ? "Match tied"
                : "India win"
            : s.first
              ? "Australia need " +
                (s.first.runs + 1 - s.runs) +
                " from " +
                (120 - s.legal) +
                " balls"
              : s.done
                ? "India finish their innings"
                : "India batting"}{" "}
          <small>•</small> CRR <strong>{s.rate}</strong>
        </div>
      </div>
      <div className="recent">
        <span>Recent balls</span>
        <div>
          {recent.map((e, i) => (
            <React.Fragment key={e.seq}>
              {i > 0 && recent[i - 1].endOver && <i />}
              {tag(e.result)}
            </React.Fragment>
          ))}
        </div>
        <span className="innings">{s.first ? "2nd" : "1st"} innings</span>
      </div>
    </section>
  );
}
function Card({ s }) {
  return (
    <div className="card">
      <h3>
        {s.team} · {s.runs}/{s.wickets}
      </h3>
      <table>
        <thead>
          <tr>
            {["Batter", "R", "B", "4s", "6s", "SR"].map((x) => (
              <th key={x}>{x}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {s.batters.map((a, i) =>
            a.balls || s.pair.includes(i) ? (
              <tr key={i}>
                <td>
                  {a.name}
                  {!a.out && !s.done && i === s.pair[0] && <strong> *</strong>}
                  {a.out && <small> out</small>}
                </td>
                <td>{a.runs}</td>
                <td>{a.balls}</td>
                <td>{a.fours}</td>
                <td>{a.sixes}</td>
                <td>{((100 * a.runs) / (a.balls || 1)).toFixed(1)}</td>
              </tr>
            ) : null,
          )}
        </tbody>
      </table>
      <p>
        Extras {s.extras} · {s.overs} overs
      </p>
      <table>
        <thead>
          <tr>
            {["Bowler", "O", "R", "W", "Econ"].map((x) => (
              <th key={x}>{x}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {s.bowlers
            .filter((b) => b.balls || b.runs)
            .map((b) => (
              <tr key={b.name}>
                <td>{b.name}</td>
                <td>{overs(b.balls)}</td>
                <td>{b.runs}</td>
                <td>{b.wickets}</td>
                <td>{b.balls ? ((b.runs * 6) / b.balls).toFixed(2) : "–"}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}
function Feed({ d }) {
  const [card, show] = useState(false),
    [filter, select] = useState("All");
  const list = d.balls
    .filter(
      (e) =>
        e.round === d.score.round &&
        (filter === "All" || (filter === "Wickets" ? e.wicket : e.runs >= 4)),
    )
    .reverse();
  return (
    <section>
      <div className="tabs">
        <button className={!card ? "on" : ""} onClick={() => show(false)}>
          <Activity />
          Commentary
        </button>
        <button className={card ? "on" : ""} onClick={() => show(true)}>
          <Table2 />
          Scorecard
        </button>
      </div>
      {card ? (
        <>
          <Card s={d.score} />
          {d.score.first && <Card s={d.score.first} />}
        </>
      ) : (
        <>
          <div className="filters">
            {["All", "Boundaries", "Wickets"].map((x) => (
              <button
                key={x}
                className={filter === x ? "active" : ""}
                onClick={() => select(x)}
              >
                {x}
              </button>
            ))}
          </div>
          <div className="scroll">
            {!list.length && (
              <p>No matching deliveries in the last 32 balls.</p>
            )}
            {list.map((e) => (
              <article key={e.seq}>
                <time>
                  {e.over - 1}.{e.ball}
                </time>
                {tag(e.result)}
                <div>
                  <b>
                    {e.bowler} <small>to</small> {e.batter}
                  </b>
                  <p>{e.commentary}</p>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
      {d.summary && (
        <details>
          <summary>Latest innings recap · {d.summary.team}</summary>
          {d.summary.lines.map((x) => (
            <p key={x}>{x}</p>
          ))}
        </details>
      )}
    </section>
  );
}
function Predict({ d, set, login }) {
  const m = d.market,
    [busy, wait] = useState(false),
    [err, error] = useState("");
  const pick =
    m &&
    d.predictions.find(
      (p) =>
        p.round === m.round && p.innings === m.innings && p.over === m.over,
    );
  const settled = d.predictions.find((p) => p.points != null);
  const active = d.predictions.find(
    (p) =>
      p.points == null &&
      p !== pick &&
      p.round === d.score.round &&
      p.innings === d.score.innings,
  );
  async function vote(bucket) {
    if (!user) return login();
    wait(true);
    error("");
    try {
      const p = await api("predictions", { ...m, bucket });
      set((old) => ({
        ...old,
        predictions: [p, ...old.predictions.slice(0, 4)],
      }));
    } catch (e) {
      error(e.message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="predict">
      <h2>
        <Target />
        Predict the over {m && <span>Over {m.over}</span>}
      </h2>
      {m ? (
        <>
          <p>
            {pick
              ? "Your prediction is locked."
              : "How many runs in over " + m.over + "?"}
          </p>
          <div className="choices">
            {buckets.map((b) => (
              <button
                disabled={busy || !!pick}
                className={pick?.bucket === b ? "chosen" : ""}
                key={b}
                onClick={() => vote(b)}
              >
                {pick?.bucket === b && <Check />}
                {b.replace("-", "–")}
              </button>
            ))}
          </div>
          <small>
            <LockKeyhole /> Locks at the first ball{" "}
            <span>+10 pts for exact</span>
          </small>
        </>
      ) : (
        <p>Predictions reopen next innings.</p>
      )}
      {active && (
        <p role="status">
          Over {active.over} in play · Your pick {active.bucket}
        </p>
      )}
      {settled && (
        <p role="status">
          Over {settled.over} · You picked {settled.bucket} · +{settled.points}{" "}
          pts
        </p>
      )}
      {err && <p role="alert">{err}</p>}
    </section>
  );
}
function Community({ d, login }) {
  const [ask, mode] = useState(false),
    [entries, update] = useState([]),
    [busy, wait] = useState(false),
    [err, error] = useState(""),
    [value, write] = useState("");
  const log = useRef();
  useEffect(() => {
    log.current.scrollTop = log.current.scrollHeight;
  }, [d.chat, ask, entries]);
  async function send(text) {
    if (!ask && !user) return login();
    if (!text.trim() || busy) return;
    wait(true);
    error("");
    try {
      const r = await api(
        ask ? "ask" : "chat",
        ask ? { question: text } : { text },
      );
      if (ask)
        update((old) => [
          ...old,
          { name: "You", text },
          { name: "Match AI", text: r.answer },
        ]);
      write("");
    } catch (e) {
      error(e.message);
    } finally {
      wait(false);
    }
  }
  function listen() {
    const rec = new voice();
    rec.lang = "en-IN";
    rec.onresult = (e) => write(e.results[0][0].transcript);
    rec.onerror = () => error("Voice unavailable. Type your question.");
    rec.start();
  }
  const rows = ask ? entries : d.chat;
  return (
    <section className="community">
      <div className="tabs">
        {[false, true].map((x) => (
          <button
            key={String(x)}
            className={x === ask ? "on" : ""}
            onClick={() => {
              mode(x);
              write("");
              error("");
            }}
          >
            {x ? (
              <>
                <Sparkles />
                Ask the match
              </>
            ) : (
              <>
                <MessagesSquare />
                Fan chat
              </>
            )}
          </button>
        ))}
      </div>
      <div className="log" ref={log} role="log">
        {!rows.length ? (
          <div className="empty">
            {ask ? (
              <>
                <Sparkles />
                <button onClick={() => send("Who is the top scorer?")}>
                  Who is the top scorer? <ChevronRight />
                </button>
                <button onClick={() => send("What is the run rate?")}>
                  What is the run rate? <ChevronRight />
                </button>
              </>
            ) : (
              <>
                <MessagesSquare />
                <b>Start the conversation</b>
                <small>Be the first to cheer on your team.</small>
              </>
            )}
          </div>
        ) : (
          rows.map((r, i) => (
            <p key={r.id || i}>
              <strong>{r.name} </strong>
              {r.text}
            </p>
          ))
        )}
      </div>
      {err && <p role="alert">{err}</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(value);
        }}
      >
        <input
          aria-label={ask ? "Question" : "Message"}
          maxLength="300"
          value={value}
          onChange={(e) => write(e.target.value)}
          placeholder={
            ask
              ? "Ask about this match…"
              : user
                ? "Write a message…"
                : "Sign in to chat"
          }
          readOnly={!ask && !user}
          onClick={() => {
            if (!ask && !user) login();
          }}
        />
        {ask && voice && (
          <button type="button" aria-label="Voice input" onClick={listen}>
            <Mic />
          </button>
        )}
        <button disabled={busy} aria-label="Send">
          <Send />
        </button>
      </form>
    </section>
  );
}
function Login({ close }) {
  const [signup, toggle] = useState(false),
    [err, error] = useState(""),
    [busy, wait] = useState(false);
  const ref = useRef();
  useEffect(() => {
    ref.current.showModal();
  }, []);
  async function submit(e) {
    e.preventDefault();
    wait(true);
    try {
      const session = await api(
        "auth/" + (signup ? "signup" : "login"),
        Object.fromEntries(new FormData(e.target)),
      );
      localStorage.setItem("session", JSON.stringify(session));
      location.reload();
    } catch (e) {
      error(e.message);
      wait(false);
    }
  }
  return (
    <dialog ref={ref} onCancel={close}>
      <button aria-label="Close" className="close" onClick={close}>
        <X />
      </button>
      {user ? (
        <>
          <h2>{user.name}</h2>
          <button
            className="primary"
            onClick={async () => {
              try {
                await api("auth/logout", {});
              } finally {
                localStorage.removeItem("session");
                location.reload();
              }
            }}
          >
            Sign out
          </button>
        </>
      ) : (
        <>
          <h2>{signup ? "Create account" : "Sign in"}</h2>
          <p>Join fan chat and predict each over.</p>
          <form onSubmit={submit}>
            {signup && (
              <label>
                Display name
                <input name="name" required maxLength={36} />
              </label>
            )}
            <label>
              Email
              <input name="email" type="email" required />
            </label>
            <label>
              Password
              <input
                type="password"
                name="password"
                minLength={8}
                placeholder="At least 8 characters"
                required
              />
            </label>
            {err && <p role="alert">{err}</p>}
            <button disabled={busy} className="primary">
              {signup ? "Create account" : "Sign in"}
            </button>
          </form>
          <button
            onClick={() => {
              toggle(!signup);
              error("");
            }}
          >
            {signup ? "Already registered? Sign in" : "New fan? Create account"}
          </button>
        </>
      )}
    </dialog>
  );
}
function App() {
  const [d, status, set] = useLive(),
    [board, show] = useState(false),
    [modal, open] = useState(false),
    [alerted, alerts] = useState(localStorage.wickets === "yes");
  function login() {
    open(true);
  }
  async function notify() {
    if (
      !alerted &&
      (!("Notification" in window) ||
        !navigator.serviceWorker ||
        (await Notification.requestPermission()) !== "granted")
    )
      return alert(
        "Allow browser notifications to get wicket alerts while the match is open.",
      );
    localStorage.wickets = alerted ? "no" : "yes";
    alerts(!alerted);
  }
  return (
    <>
      <header>
        <div className="wrap">
          <a href="/" className="logo">
            <img src="/k.svg" alt="" />
            Krikbuzz<span>Live</span>
          </a>
          <nav>
            <button className={!board ? "on" : ""} onClick={() => show(false)}>
              <Radio />
              Match centre
            </button>
            <button className={board ? "on" : ""} onClick={() => show(true)}>
              <Trophy />
              Leaderboard
            </button>
          </nav>
          <button
            title="Wicket alerts while open"
            aria-label="Wicket alerts"
            aria-pressed={alerted}
            onClick={notify}
          >
            {alerted ? <BellRing color="#bafa52" /> : <Bell />}
          </button>
          <button className="primary" onClick={login}>
            <UserRound />
            {user ? user.name.slice(0, 12) : "Sign in"}
          </button>
        </div>
      </header>
      <main className="wrap">
        <div className="title">
          <h1>India vs Australia</h1>
          <span>
            <Users />
            {status === "Live" ? d?.online + " watching" : status}
          </span>
        </div>
        {!d ? (
          <p role="status">
            {status === "Offline"
              ? "Connection lost. Retrying…"
              : "Loading live match…"}
          </p>
        ) : (
          <>
            <Hero d={d} status={status} />
            <div className="columns">
              <div className="left">
                {board ? (
                  <section className="card">
                    <h2>
                      <Trophy />
                      Leaderboard
                    </h2>
                    <p>
                      10 points for a correct pick, 3 for an adjacent bucket.
                      Scores carry over between demo matches.
                    </p>
                    {!d.leaderboard.length ? (
                      <p>No points yet. Predict an over to get started.</p>
                    ) : (
                      <table>
                        <thead>
                          <tr>
                            <th>Fan</th>
                            <th>Overs</th>
                            <th>Points</th>
                          </tr>
                        </thead>
                        <tbody>
                          {d.leaderboard.map((v, i) => (
                            <tr key={v.id}>
                              <td>
                                {i + 1}. {v.name}
                                {user?.id === v.id ? " (you)" : ""}
                              </td>
                              <td>{v.played}</td>
                              <td>{v.points}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </section>
                ) : (
                  <Feed d={d} />
                )}
              </div>
              <aside>
                <Predict d={d} set={set} login={login} />
                <Community d={d} login={login} />
              </aside>
            </div>
            <footer>
              Simulated T20 · Match {d.score.round} ·{" "}
              {d.ai
                ? "AI enabled with local fallback"
                : "Local commentary & match answers"}
            </footer>
          </>
        )}
      </main>
      {modal && <Login close={() => open(false)} />}
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
if ("serviceWorker" in navigator && import.meta.env.PROD)
  navigator.serviceWorker.register("/sw.js");
