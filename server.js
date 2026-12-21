import express from "express";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { scrypt, randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { WebSocketServer } from "ws";
import { initial, deliver, market, buckets, points } from "./game.js";
import * as ai from "./ai.js";
if (existsSync(".env")) process.loadEnvFile();
const derive = promisify(scrypt);
const digest = (t) => createHash("sha256").update(t).digest("hex");
const valid = (s, max) => typeof s === "string" && s.trim() && s.length <= max;
const fail = (res, status, error) => res.status(status).json({ error });
const cursor = (s) => /^\d+$/.test(s) && Number.isSafeInteger(+s);
const decode = (row) => ({
  ...JSON.parse(gunzipSync(row.payload)),
  commentary: row.commentary,
});
export function createMatch({
  file = process.env.DB_PATH || "data/live.sqlite",
  interval = 2700,
  seed = 46,
} = {}) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
 PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,name TEXT,salt TEXT,hash BLOB,role TEXT);
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER REFERENCES users,expires INTEGER);
 CREATE TABLE IF NOT EXISTS balls(seq INTEGER PRIMARY KEY,payload BLOB,commentary TEXT);
 CREATE TABLE IF NOT EXISTS predictions(uid INTEGER REFERENCES users,round INTEGER,innings INTEGER,over INTEGER,bucket TEXT,points INTEGER,PRIMARY KEY(round,innings,over,uid));
 CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY,uid INTEGER REFERENCES users,text TEXT,at INTEGER);
 CREATE TABLE IF NOT EXISTS recaps(seq INTEGER PRIMARY KEY,body TEXT);
 `);
  const sql = (s) => db.prepare(s);
  const leaderboard = () =>
    sql(
      "SELECT uid as id,name,sum(points) as points,count(*) as played FROM predictions JOIN users ON uid=users.id WHERE points IS NOT NULL GROUP BY uid ORDER BY points DESC,uid LIMIT 100",
    ).all();
  const app = express(),
    server = createServer(app),
    hub = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  let last = sql("SELECT * FROM balls ORDER BY seq DESC LIMIT 1").get();
  let current = last ? decode(last) : null,
    closed = false;
  const broadcast = (event) => {
    const msg = JSON.stringify(event);
    for (const client of hub.clients)
      if (client.readyState === 1 && !client.replaying) {
        if (client.bufferedAmount > 2e6) client.terminate();
        else client.send(msg);
      }
  };
  function tick(result, bootstrap = false) {
    const e = deliver(
      current?.score || initial(),
      (current?.seq || 0) + 1,
      result,
    );
    e.commentary = ai.lines(e)[e.seq % 2];
    db.exec("BEGIN IMMEDIATE");
    try {
      sql("INSERT INTO balls VALUES(?,?,?)").run(
        e.seq,
        gzipSync(JSON.stringify(e)),
        e.commentary,
      );
      if (e.endOver || e.score.done) {
        for (const p of sql(
          "SELECT uid,bucket FROM predictions WHERE round=? AND innings=? AND over=?",
        ).all(e.round, e.innings, e.over)) {
          sql(
            "UPDATE predictions SET points=? WHERE round=? AND innings=? AND over=? AND uid=?",
          ).run(
            points(p.bucket, e.overRuns),
            e.round,
            e.innings,
            e.over,
            p.uid,
          );
        }
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    current = e;
    if (bootstrap) return;
    broadcast(e);
    if (e.endOver || e.score.done)
      broadcast({ type: "leaderboard", leaderboard: leaderboard() });
    if (e.score.done)
      ai.highlights(e.score).then((lines) => {
        if (closed) return;
        const summary = {
          type: "summary",
          lines,
          team: e.score.team,
          seq: e.seq,
        };
        sql("INSERT INTO recaps VALUES(?,?)").run(
          e.seq,
          JSON.stringify(summary),
        );
        broadcast(summary);
      });
    if (ai.configured())
      ai.commentary(e).then((commentary) => {
        if (closed || commentary === e.commentary) return;
        sql("UPDATE balls SET commentary=? WHERE seq=?").run(commentary, e.seq);
        e.commentary = commentary;
        broadcast({ type: "commentary", seq: e.seq, commentary });
      });
    return e;
  }
  if (!current)
    for (let i = 0; i < seed; i++)
      tick(
        [
          1,
          0,
          4,
          1,
          2,
          0,
          1,
          6,
          0,
          1,
          1,
          0,
          4,
          1,
          0,
          2,
          1,
          "W",
          0,
          1,
          4,
          1,
          2,
          1,
        ][i % 24],
        true,
      );
  const windowed = new Map();
  function limited(key, max, ms) {
    const now = Date.now(),
      times = (windowed.get(key) || []).filter((t) => t > now - ms);
    if (times.length >= max) return true;
    windowed.set(key, [...times, now]);
    return false;
  }
  app.disable("x-powered-by");
  app.use(express.json({ limit: "8kb" }));
  app.get("/api/health", (_, res) => res.json({ status: "ok" }));
  app.post(["/api/auth/signup", "/api/auth/login"], async (req, res) => {
    if (limited("auth" + req.ip, 60, 60000))
      return fail(res, 429, "Try again in a minute.");
    const { email, password, name } = req.body || {};
    if (
      !valid(email, 254) ||
      !/^\S+@\S+\.\S+$/.test(email) ||
      !valid(password, 128) ||
      password.length < 8
    )
      return fail(
        res,
        400,
        "Enter an email and a password of at least 8 characters.",
      );
    const address = email.toLowerCase();
    if (req.path.endsWith("signup")) {
      if (!valid(name, 36)) return fail(res, 400, "Enter your display name.");
      const salt = randomBytes(16).toString("hex"),
        hash = await derive(password, salt, 64);
      if (
        !sql(
          "INSERT OR IGNORE INTO users(email,name,salt,hash,role) VALUES(?,?,?,?,'fan')",
        ).run(address, name.trim(), salt, hash).changes
      )
        return fail(res, 409, "Email already registered.");
    }
    const row = sql("SELECT * FROM users WHERE email=?").get(address);
    const hash = await derive(password, row?.salt || "unknown", 64);
    if (!row || !timingSafeEqual(hash, row.hash))
      return fail(res, 401, "Invalid email or password.");
    const token = randomBytes(32).toString("hex");
    sql("INSERT INTO sessions VALUES(?,?,?)").run(
      digest(token),
      row.id,
      Date.now() + 604800000,
    );
    res.json({
      token,
      user: { id: row.id, email: address, name: row.name, role: row.role },
    });
  });
  app.use("/api", (req, res, next) => {
    const token = req.headers.authorization?.match(/^Bearer (\w+)$/i)?.[1];
    if (token)
      req.user = sql(
        "SELECT id,name,role FROM sessions JOIN users ON users.id=uid WHERE token=? AND expires>?",
      ).get(digest(token), Date.now());
    if (req.method === "POST" && !req.user && !req.path.endsWith("/ask"))
      return fail(res, 401, "Sign in to continue.");
    next();
  });
  app.post("/api/auth/logout", (req, res) => {
    sql("DELETE FROM sessions WHERE uid=?").run(req.user.id);
    res.json({ ok: true });
  });
  const match = () => ({
    id: "demo",
    teams: ["India", "Australia"],
    seq: current.seq,
    score: current.score,
    market: market(current.score),
  });
  app.get("/api/matches", (_, res) => res.json({ matches: [match()] }));
  const api = express.Router();
  app.use("/api/matches/demo", api);
  api.get("/snapshot", (req, res) =>
    res.json({
      ...match(),
      balls: sql("SELECT * FROM balls ORDER BY seq DESC LIMIT 32")
        .all()
        .map(decode)
        .reverse(),
      chat: sql(
        "SELECT chat.id,name,text,at FROM chat JOIN users ON users.id=uid ORDER BY chat.id DESC LIMIT 50",
      )
        .all()
        .reverse(),
      leaderboard: leaderboard(),
      predictions: req.user
        ? sql(
            "SELECT * FROM predictions WHERE uid=? ORDER BY rowid DESC LIMIT 5",
          ).all(req.user.id)
        : [],
      summary: JSON.parse(
        sql("SELECT body FROM recaps ORDER BY seq DESC LIMIT 1").get()?.body ||
          "null",
      ),
      ai: ai.configured(),
      online: hub.clients.size,
    }),
  );
  const page = (since) =>
    sql("SELECT * FROM balls WHERE seq>? ORDER BY seq LIMIT 64")
      .all(since)
      .map(decode);
  api.get("/balls", (req, res) => {
    let since = req.query.since ?? 0;
    if (!cursor(since)) return fail(res, 400, "Invalid sequence.");
    const end = current.seq;
    res.type("json").write('{"balls":[');
    let comma = "";
    function stream() {
      if (res.destroyed) return;
      const rows = page(+since).filter((e) => e.seq <= end);
      if (!rows.length) return res.end("]}");
      since = rows.at(-1).seq;
      const ok = res.write(comma + JSON.stringify(rows).slice(1, -1));
      comma = ",";
      if (ok) setImmediate(stream);
      else res.once("drain", stream);
    }
    stream();
  });
  api.get("/leaderboard", (_, res) => res.json({ leaderboard: leaderboard() }));
  api.post("/predictions", (req, res) => {
    const { innings, over, bucket, round } = req.body || {},
      m = market(current.score);
    if (!buckets.includes(bucket)) return fail(res, 400, "Invalid bucket.");
    if (
      !m ||
      m.innings !== innings ||
      m.over !== over ||
      (round != null && round !== m.round)
    )
      return fail(res, 409, "Over locked. Try the next one.");
    if (
      !sql("INSERT OR IGNORE INTO predictions VALUES(?,?,?,?,?,NULL)").run(
        req.user.id,
        m.round,
        innings,
        over,
        bucket,
      ).changes
    )
      return fail(res, 409, "Already predicted this over.");
    res.json({ ...m, bucket });
  });
  api.post("/chat", async (req, res) => {
    const text = req.body?.text;
    if (!valid(text, 300)) return fail(res, 400, "Enter 1â€“300 characters.");
    if (limited("chat" + req.user.id, 5, 10000))
      return fail(res, 429, "Five messages per 10 seconds. Slow down.");
    if (await ai.blocked(text)) return fail(res, 422, "Keep chat respectful.");
    const at = Date.now(),
      id = sql("INSERT INTO chat(uid,text,at) VALUES(?,?,?)").run(
        req.user.id,
        text.trim(),
        at,
      ).lastInsertRowid;
    const message = {
      type: "chat",
      id,
      name: req.user.name,
      text: text.trim(),
      at,
    };
    broadcast(message);
    res.json(message);
  });
  api.post("/ask", async (req, res) => {
    const q = req.body?.question;
    if (!valid(q, 300)) return fail(res, 400, "Enter a question.");
    if (limited("ask" + (req.user?.id || req.ip), 20, 60000))
      return fail(res, 429, "Try again in a minute.");
    const e = current;
    res.json({ answer: await ai.ask(q.trim(), e), seq: e.seq });
  });
  api.post("/simulate", (req, res) => {
    if (req.user.role !== "admin") return fail(res, 403, "Admin only.");
    res.json(tick());
  });
  app.use("/api", (_, res) => fail(res, 404, "Not found."));
  app.use(express.static("dist"));
  app.use((err, req, res, next) => {
    if (!err.status) console.error(err);
    fail(res, err.status || 500, "Request failed.");
  });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url, "http://localhost"),
      since = url.searchParams.get("since") ?? "0";
    if (
      url.pathname !== "/ws" ||
      url.searchParams.get("matchId") !== "demo" ||
      !cursor(since) ||
      +since > current.seq
    )
      return socket.destroy();
    hub.handleUpgrade(req, socket, head, (client) => {
      client.on("error", () => client.terminate());
      client.alive = true;
      client.on("pong", () => (client.alive = true));
      client.replaying = true;
      let seen = +since;
      function replay() {
        if (client.readyState !== 1) return;
        if (seen === current.seq) {
          client.replaying = false;
          broadcast({ type: "presence", online: hub.clients.size });
          return;
        }
        if (client.bufferedAmount > 512000) return setTimeout(replay, 25);
        for (const e of page(seen)) {
          client.send(JSON.stringify(e));
          seen = e.seq;
        }
        setImmediate(replay);
      }
      replay();
      client.on("close", () =>
        broadcast({ type: "presence", online: hub.clients.size }),
      );
    });
  });
  const timer = interval && setInterval(() => tick(), interval);
  const ping = setInterval(() => {
    for (const c of hub.clients) {
      if (!c.alive) c.terminate();
      else {
        c.alive = false;
        c.ping();
      }
    }
    for (const [key, list] of windowed)
      if (list.at(-1) < Date.now() - 60000) windowed.delete(key);
  }, 15000);
  function stop() {
    closed = true;
    clearInterval(timer);
    clearInterval(ping);
    for (const c of hub.clients) c.terminate();
    hub.close();
    server.close();
    db.close();
  }
  return { server, stop, tick, db };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const { server } = createMatch();
  const port = Number(process.env.PORT || 3000);
  server.listen(port, () =>
    console.log("Krikbuzz Live at http://localhost:" + port),
  );
}
