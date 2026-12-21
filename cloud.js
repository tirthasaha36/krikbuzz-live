import express from "express";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { scrypt, randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { WebSocketServer } from "ws";
import { once } from "node:events";
import { store, period } from "./postgres.js";
import { market, buckets, teams } from "./game.js";
import * as ai from "./ai.js";

const derive = promisify(scrypt);
const digest = (t) => createHash("sha256").update(t).digest("hex");
const valid = (s, max) => typeof s === "string" && s.trim() && s.length <= max;
const fail = (res, status, error) => res.status(status).json({ error });
const cursor = (s) => /^\d+$/.test(s) && Number.isSafeInteger(+s);

export function cloud(pool) {
  const { query, advance, read, enrich, limit, latestLine } = store(pool);
  const app = express(),
    server = createServer(app),
    hub = new WebSocketServer({ server, maxPayload: 1024 });
  const board = () =>
    query(
      "SELECT uid as id,name,sum(points)::int AS points,count(*)::int AS played FROM kb_picks JOIN kb_users ON uid=id WHERE points IS NOT NULL GROUP BY uid,name ORDER BY points DESC,uid LIMIT 100",
    );
  const summary = async () =>
    (await query("SELECT body FROM kb_summary ORDER BY seq DESC LIMIT 1"))[0]
      ?.body || null;
  const chats = async (after = 0) =>
    (
      await query(
        "SELECT id,name,text,at FROM kb_chat WHERE id>$1 ORDER BY id DESC LIMIT 50",
        [after],
      )
    ).reverse();
  let inflight;
  let cached;
  async function sync(force = false, pick = null) {
    if (!force && !pick && inflight) return inflight;
    if (!force && !pick && cached && Date.now() < cached.last.at + period)
      return cached;
    const work = advance(force, pick).then((r) => {
      if (!cached || r.last.seq >= cached.last.seq) cached = r;
      enrich(r).catch((e) => console.error(e.message));
      return r;
    });
    if (!force && !pick) {
      inflight = work;
      try {
        return await work;
      } finally {
        inflight = null;
      }
    }
    return work;
  }
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.path === "/api/server" && typeof req.query.route === "string")
      req.url =
        "/api/" + req.query.route + new URL(req.url, "https://local").search;
    next();
  });
  app.use(express.json({ limit: "8kb" }));
  app.get("/api/health", (_, res) => res.json({ status: "ok" }));
  app.post(["/api/auth/signup", "/api/auth/login"], async (req, res) => {
    if (await limit("auth" + req.ip, 60, 60000))
      return fail(res, 429, "Try again later.");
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
        "Enter a valid email and at least 8 password characters.",
      );
    const address = email.toLowerCase();
    if (req.path.endsWith("signup")) {
      if (!valid(name, 36)) return fail(res, 400, "Enter a display name.");
      const salt = randomBytes(16).toString("hex");
      const saved = await query(
        "INSERT INTO kb_users(email,name,salt,hash) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",
        [address, name.trim(), salt, await derive(password, salt, 64)],
      );
      if (!saved.length) return fail(res, 409, "Email already registered.");
    }
    const [row] = await query("SELECT * FROM kb_users WHERE email=$1", [
      address,
    ]);
    const hash = await derive(password, row?.salt || "unknown", 64);
    if (!row || !timingSafeEqual(hash, row.hash))
      return fail(res, 401, "Invalid email or password.");
    const token = randomBytes(32).toString("hex");
    await query(
      "INSERT INTO kb_sessions VALUES($1,$2,now()+interval '7 days')",
      [digest(token), row.id],
    );
    res.json({
      token,
      user: { id: row.id, name: row.name, email: row.email, role: row.role },
    });
  });
  app.use("/api", async (req, res, next) => {
    const token = req.headers.authorization?.match(/^Bearer (\w+)$/i)?.[1];
    if (token)
      [req.user] = await query(
        "SELECT id,name,role FROM kb_sessions JOIN kb_users ON uid=id WHERE token=$1 AND expires>now()",
        [digest(token)],
      );
    if (req.method === "POST" && !req.user && !req.path.endsWith("/ask"))
      return fail(res, 401, "Sign in to continue.");
    next();
  });
  app.post("/api/auth/logout", async (req, res) => {
    await query("DELETE FROM kb_sessions WHERE uid=$1", [req.user.id]);
    res.json({ ok: true });
  });
  const match = ({ seq, score }) => ({
    id: "demo",
    teams,
    seq,
    score,
    market: market(score),
  });
  app.get("/api/matches", async (_, res) =>
    res.json({ matches: [match((await sync()).last)] }),
  );
  const api = express.Router();
  app.use("/api/matches/demo", api);
  api.get("/snapshot", async (req, res) => {
    const { last } = await sync();
    const [balls, chat, leaderboard, predictions, recap] = await Promise.all([
      read(Math.max(0, last.seq - 32), last.seq),
      chats(),
      board(),
      req.user
        ? query(
            'SELECT round,innings,over_no as "over",bucket,points FROM kb_picks WHERE uid=$1 ORDER BY round DESC,innings DESC,over_no DESC LIMIT 5',
            [req.user.id],
          )
        : [],
      summary(),
    ]);
    res.json({
      ...match(last),
      balls,
      chat,
      leaderboard,
      predictions,
      summary: recap,
      ai: ai.configured(),
      online: hub.clients.size,
    });
  });
  api.get("/balls", async (req, res) => {
    const raw = req.query.since ?? 0;
    if (!cursor(raw)) return fail(res, 400, "Invalid sequence.");
    let seen = +raw;
    const { last } = await sync();
    res.type("json").write('{"balls":[');
    let comma = "";
    while (seen < last.seq && !res.destroyed) {
      const batch = await read(seen, Math.min(seen + 128, last.seq));
      if (!batch.length) throw Error("Missing delivery");
      seen = batch.at(-1).seq;
      if (!res.write(comma + JSON.stringify(batch).slice(1, -1)))
        await once(res, "drain");
      comma = ",";
    }
    res.end("]}");
  });
  api.get("/leaderboard", async (_, res) => {
    await sync();
    res.json({ leaderboard: await board() });
  });
  api.post("/predictions", async (req, res) => {
    if (!buckets.includes(req.body?.bucket))
      return fail(res, 400, "Invalid bucket.");
    const { accepted } = await sync(false, { ...req.body, uid: req.user.id });
    if (!accepted) return fail(res, 409, "Over locked or already predicted.");
    res.json(accepted);
  });
  api.post("/chat", async (req, res) => {
    const text = req.body?.text;
    if (!valid(text, 300)) return fail(res, 400, "Enter 1–300 characters.");
    if (await limit("chat" + req.user.id, 5, 10000))
      return fail(res, 429, "Five messages per 10 seconds.");
    if (await ai.blocked(text)) return fail(res, 422, "Keep chat respectful.");
    const [message] = await query(
      "INSERT INTO kb_chat(name,text,at) VALUES($1,$2,$3) RETURNING *",
      [req.user.name, text.trim(), Date.now()],
    );
    res.json({ type: "chat", ...message });
  });
  api.post("/ask", async (req, res) => {
    const question = req.body?.question;
    if (!valid(question, 300)) return fail(res, 400, "Enter a question.");
    if (await limit("ask" + (req.user?.id || req.ip), 20, 60000))
      return fail(res, 429, "Try again later.");
    const { last } = await sync();
    res.json({ answer: await ai.ask(question.trim(), last), seq: last.seq });
  });
  api.post("/simulate", async (req, res) => {
    if (req.user.role !== "admin") return fail(res, 403, "Admin only.");
    res.json((await sync(true)).last);
  });
  app.use((_, res) => fail(res, 404, "Not found."));
  app.use((err, req, res, next) => {
    console.error(err.message);
    if (res.headersSent) return res.destroy();
    fail(res, err.status || 500, "Request failed.");
  });
  let running = false,
    chatId = null,
    lastRecap = 0,
    previous = 0,
    previousLine;
  const send = (c, e) => {
    if (c.readyState === 1) c.send(JSON.stringify(e));
  };
  const broadcast = (e) => {
    for (const c of hub.clients) if (c.live) send(c, e);
  };
  async function pump() {
    if (running) return;
    running = true;
    try {
      while (hub.clients.size) {
        const before = Date.now();
        const { last } = await sync();
        const audience = [...hub.clients].filter(
          (c) => c.seen != null && c.readyState === 1,
        );
        const batches = new Map();
        let settle = false;
        for (const c of audience) {
          if (c.bufferedAmount > 2000000) {
            c.terminate();
            continue;
          }
          if (c.bufferedAmount > 256000) continue;
          if (c.seen > last.seq) {
            c.close(1008, "Invalid cursor");
            continue;
          }
          if (c.seen < last.seq) {
            if (!batches.has(c.seen))
              batches.set(
                c.seen,
                await read(c.seen, Math.min(last.seq, c.seen + 128)),
              );
            for (const e of batches.get(c.seen)) {
              send(c, e);
              c.seen = e.seq;
              if (e.endOver || e.score.done) settle = true;
            }
          }
          if (!c.live && c.seen === last.seq) {
            c.live = true;
            broadcast({ type: "presence", online: hub.clients.size });
          }
        }
        if (settle)
          broadcast({ type: "leaderboard", leaderboard: await board() });
        const messages = await chats(chatId || 0);
        if (chatId !== null)
          for (const m of messages) broadcast({ type: "chat", ...m });
        chatId = messages.at(-1)?.id ?? chatId ?? 0;
        if (previous !== last.seq) {
          previous = last.seq;
          previousLine = last.commentary;
          const recap = await summary();
          if (recap && recap.seq > lastRecap) {
            broadcast(recap);
            lastRecap = recap.seq;
          }
        } else if (ai.configured() && previousLine === last.commentary) {
          const line = await latestLine(last.seq);
          if (line && previousLine !== line) {
            previousLine = line;
            broadcast({
              type: "commentary",
              seq: last.seq,
              commentary: line,
            });
          }
        }
        if (!audience.some((c) => c.seen < last.seq))
          await new Promise((r) =>
            setTimeout(
              r,
              Math.max(
                25,
                Math.min(
                  380 - (Date.now() - before),
                  last.at + period - Date.now() + 5,
                ),
              ),
            ),
          );
      }
    } catch (e) {
      console.error(e.message);
      for (const c of hub.clients) c.terminate();
    } finally {
      running = false;
      chatId = null;
    }
  }
  hub.on("connection", (c, req) => {
    c.on("error", () => c.terminate());
    const q = new URL(req.url, "https://host").searchParams;
    const since = q.get("since") ?? "0";
    if (q.get("matchId") !== "demo" || !cursor(since))
      return c.close(1008, "Invalid match or cursor");
    c.seen = +since;
    c.on("close", () =>
      broadcast({ type: "presence", online: hub.clients.size }),
    );
    pump();
  });
  return server;
}
