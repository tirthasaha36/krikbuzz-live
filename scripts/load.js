import WebSocket from "ws";
import assert from "node:assert/strict";
const host = process.argv[2] || "http://localhost:3000";
const { matches } = await (await fetch(new URL("/api/matches", host))).json();
const { seq } = matches[0];
const url = new URL("/ws?matchId=demo&since=" + seq, host);
url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
const deltas = [];
const clients = [];
const deadline = setTimeout(() => {
  console.error("Timed out waiting for deliveries");
  process.exit(1);
}, 30000);
try {
  await Promise.all(
    Array.from(
      { length: 50 },
      () =>
        new Promise((resolve, reject) => {
          const ws = new WebSocket(url);
          clients.push(ws);
          let seen = seq,
            ready = false,
            count = 0;
          ws.on("error", reject);
          ws.on("message", (data) => {
            const e = JSON.parse(data);
            if (e.type === "presence") ready = true;
            if (e.type !== "ball") return;
            if (e.seq !== ++seen) return reject(Error("Gap at " + seen));
            if (ready) {
              deltas.push(Date.now() - e.at);
              if (++count === 5) resolve();
            }
          });
        }),
    ),
  );
  console.log(
    "50 clients, 5 live events each. Worst delay (requires synchronized clocks):",
    Math.max(...deltas),
    "ms",
  );
  assert.ok(
    Math.max(...deltas) < 1000 && Math.min(...deltas) >= -100,
    "Check latency and clock synchronization",
  );
} finally {
  clearTimeout(deadline);
  for (const client of clients) client.terminate();
}
