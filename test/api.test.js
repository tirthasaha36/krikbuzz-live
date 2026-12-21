import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket } from "ws";
import { createMatch } from "../server.js";
delete process.env.AI_KEY;
async function setup(t) {
  const game = createMatch({ file: ":memory:", interval: 0, seed: 1 });
  t.after(game.stop);
  game.server.listen(0, "127.0.0.1");
  await once(game.server, "listening");
  const host = "127.0.0.1:" + game.server.address().port;
  async function api(path, body, token) {
    const r = await fetch("http://" + host + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
    return { status: r.status, ...(await r.json()) };
  }
  const connect = (since) =>
    new WebSocket("ws://" + host + "/ws?matchId=demo&since=" + since);
  return { ...game, api, connect };
}
const base = "matches/demo/";
test("auth, permissions, scores, persistence contract and moderation", async (t) => {
  const { api, tick, db } = await setup(t);
  assert.equal((await api("health")).status, "ok");
  assert.equal((await api("matches")).matches[0].id, "demo");
  const body = {
    email: "fan@example.com",
    password: "8characters",
    name: "Mira",
    role: "admin",
  };
  const { token, user } = await api("auth/signup", body);
  assert.equal(user.role, "fan");
  assert.equal((await api("auth/login", body)).user.id, user.id);
  assert.equal(
    (await api("auth/login", { ...body, password: "wrongpass" })).status,
    401,
  );
  const post = (path, data = {}) => api(base + path, data, token);
  assert.equal((await api(base + "simulate", {})).status, 401);
  assert.equal((await post("simulate")).status, 403);
  const pick = { innings: 1, over: 2, bucket: "6-10" };
  const parallel = await Promise.all([
    post("predictions", pick),
    post("predictions", pick),
  ]);
  assert.deepEqual(parallel.map((r) => r.status).sort(), [200, 409]);
  for (let i = 0; i < 5; i++) tick(0);
  tick("Wd");
  assert.equal((await post("predictions", pick)).status, 409);
  for (let i = 0; i < 6; i++) tick(1);
  assert.equal((await api(base + "leaderboard")).leaderboard[0].points, 10);
  assert.equal(
    (await post("chat", { text: "you are a fucking idiot" })).status,
    422,
  );
  for (let i = 0; i < 4; i++)
    assert.equal((await post("chat", { text: "Great shot!" })).status, 200);
  assert.equal((await post("chat", { text: "more" })).status, 429);
  assert.match(
    (await post("ask", { question: "What is the score?" })).answer,
    /India 8\/0/,
  );
  db.exec("UPDATE users SET role='admin'");
  assert.equal((await post("simulate")).seq, 14);
  const { balls } = await api(base + "balls?since=11");
  assert.deepEqual(
    balls.map((x) => x.seq),
    [12, 13, 14],
  );
  assert.ok(balls.every((e) => e.commentary && e.type === "ball"));
});
test(
  "50 fans receive all live events in under a second",
  { timeout: 10000 },
  async (t) => {
    const { connect, tick } = await setup(t);
    const fans = Array.from({ length: 50 }, () => connect(1));
    let worst = 0;
    const results = fans.map(
      (ws) =>
        new Promise((resolve) => {
          const received = [];
          ws.on("message", (raw) => {
            const e = JSON.parse(raw);
            if (e.type === "ball") {
              worst = Math.max(worst, Date.now() - e.at);
              received.push(e.seq);
              if (received.length === 4) resolve(received);
            }
          });
        }),
    );
    await Promise.all(fans.map((ws) => once(ws, "open")));
    for (let i = 0; i < 4; i++) tick();
    for (const ids of await Promise.all(results))
      assert.deepEqual(ids, [2, 3, 4, 5]);
    t.diagnostic("Worst local delivery: " + worst + " ms");
    assert.ok(worst < 1000);
  },
);
test(
  "multiple replay pages precede live balls",
  { timeout: 5000 },
  async (t) => {
    const { connect, tick } = await setup(t);
    for (let i = 0; i < 155; i++) tick(1);
    const ws = connect(4),
      ids = [];
    const done = new Promise((resolve) =>
      ws.on("message", (raw) => {
        const e = JSON.parse(raw);
        if (e.type === "ball") ids.push(e.seq);
        if (e.seq === 157) resolve();
      }),
    );
    await once(ws, "open");
    tick(4);
    await done;
    assert.deepEqual(
      ids,
      Array.from({ length: 153 }, (_, i) => 5 + i),
    );
  },
);
