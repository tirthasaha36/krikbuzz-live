# Architecture

[Live match](https://krikbuzz-live-kappa.vercel.app) · [Run locally and inspect the API](README.md)

```mermaid
flowchart LR
  F[React fan client] -->|HTTPS| V[Vercel Node function]
  F <-->|WebSocket| V
  F <-->|last score and assets| C[Browser cache]
  V --> G[Cricket reducer]
  V <-->|sequence pages and transactional state| P[(Neon Postgres)]
  V -->|delivery facts or moderated text| A[Groq]
  A -->|validated output| V
  W[Other function instances] <--> P
```

The production entry point is `api/server.js`. It exports a Node HTTP server with Express and ws. Each process owns its sockets. Processes share durable match state through Neon. The local entry point `server.js` implements the contract on SQLite for development and single-container use. Both transports use the cricket reducer in `game.js` and the same AI validation in `ai.js`. Maintaining two HTTP adapters adds drift risk. The contract tests target SQLite, the Postgres tests exercise the shared store, and the public load script tests the deployed transport.

## Simulator clock

There is one demo fixture. India bats first, Australia chases, then a new round begins. Innings end after 120 legal balls, 10 wickets or a successful chase. A wide or no-ball adds one extra, locks the over and leaves the legal-ball count unchanged. The simplified simulator omits byes, free hits, run-outs and rain rules. Strike rotates after odd runs and at the end of an over. Run rate is six times total runs divided by legal deliveries.

In production the next scheduled time is the persisted delivery timestamp plus 2,600 ms. On a fresh database, 46 deliveries bootstrap the scorecard. An active WebSocket loop checks the next deadline. Reads and prediction submissions also advance the clock. Postgres locks the single match head with `FOR UPDATE`, generates elapsed deliveries, appends compact outcomes, settles affected predictions and updates the head in one transaction. A second instance taking the lock sees the new head. Only the transaction that created the delivery starts its AI enrichment.

Vercel can suspend functions when idle. Without viewers or requests, no process runs continuously. The next read materializes elapsed deliveries in order, using their scheduled timestamps. Very long idle gaps add work to the first read. Idle catch-up uses local commentary for historical events and enriches the newest one. A dedicated worker would be needed for continuous background inference. The SQLite server instead ticks every 2,700 ms while its process runs and resumes from the last stored delivery after restart.

## Replay and fan-out

1. The browser reads a snapshot containing the latest sequence, 32 recent balls and the current score. It opens `/ws?matchId=demo&since=N` with that sequence. This covers balls committed between the HTTP read and the upgrade.
2. Each socket has its own cursor. The hub reads strictly after that cursor up to a committed head. Postgres pages contain 128 compact outcome records and a starting score. The reducer reconstructs the same ball and score for HTTP and WebSocket replay. SQLite stores compressed full events.
3. The production loop groups sockets at the same cursor to share a page read. It sends events in sequence and advances each cursor. A client becomes live when it reaches the captured head. The same ordered loop handles the next head, so new live deliveries cannot overtake replay.
4. The client accepts only the expected next ball. On a gap or a silent connection it reconnects with the last applied sequence. A browser reload starts from a fresh snapshot. Only the last 32 deliveries are rendered, while older history remains available from the balls API.
5. Slow sockets pause at a send buffer of 256 KB and disconnect above 2 MB in production. They can reconnect from their own cursor. Vercel duration limits also close sockets, so recovery is part of normal operation.

Ball sequence is global across innings and rounds. Other event types include chat, leaderboard, summary, commentary and presence. Commentary updates replace text by sequence and never change the score. Chat uses a recent-history snapshot and polling by ID. Only deliveries have a complete replay guarantee. Presence counts are per process.

## Integrity and access

- Passwords use scrypt with independent random salts. Only a SHA-256 digest of each random 256-bit bearer token is stored. Sessions expire after seven days. The server reads roles from the database on protected requests. Logout revokes all sessions for that user.
- The browser stores its token in local storage, so XSS would expose it. React renders submitted text as text nodes. Tightening the content security policy and rotating tokens would be useful production hardening.
- The open market uses the current over only before its first delivery. Once a delivery exists, even an extra, only the following over is eligible. A unique key on round, innings, over and user prevents double submissions. The Postgres write checks eligibility under the same lock as delivery insertion.
- An over earns 10 points for the exact bucket, 3 for an adjacent bucket and zero otherwise. A chase or all-out ending mid-over settles the partial over. Predictions for an over that never starts are unscored. Ranking spans repeated demo rounds.
- Chat allows five attempts per user over ten seconds, including attempts blocked by moderation. Postgres updates each user's recent timestamps atomically. Local SQLite mode maintains rate counters in memory. A local filter rejects common abuse before the model classifies remaining messages. Provider failure degrades to the local filter.

## How the AI stays grounded

The browser never calls Groq directly. A ball gets a local factual line before fan-out. The model receives only the batter, bowler, outcome and valid sentence components. A generated sentence must match an allowed combination for that exact event. A valid change updates the stored event and can be delivered separately. A timeout or invalid output leaves the original intact.

For questions the server computes candidate answers from the committed scorecard, including the top scorer with ties, individual totals, boundaries, run rate, target and last event. The model returns an index. Only text already computed by the server can reach the fan. Index zero is a refusal. Unsupported output falls back to local intent matching. This prevents invented numbers, although a model can still choose an irrelevant true fact. An innings recap orders three server-calculated highlights. Invalid order choices preserve the default ordering.

The Groq free tier can throttle sustained traffic. The public demo keeps working with deterministic responses when a key is missing, a call exceeds 3.5 seconds or a rate limit is reached.

## What breaks first at 100,000 fans?

A full score snapshot of roughly 3 KB sent to 100,000 sockets every 2.6 seconds would require about 115 MB/s of outgoing payload before protocol overhead. Serializing per connection, buffering slow sockets, repeated database polling and the cost of holding connections become bottlenecks. Each new connection also triggers a presence broadcast. Simultaneous predictions compete for a single lock, and a reconnect surge multiplies replay reads.

For that scale, partition gateways by match, elect one writer and publish committed sequences through an outbox to Redis Streams. Gateways can encode a small delta once and reuse it across sockets. Keep Postgres as replay authority, cache hot pages, batch presence changes and maintain incremental leaderboard totals. Use jittered reconnects, bounded queues, a separate moderation pool and a durable inference queue with a budget. Track end-to-end p99 latency, reconnect lag, sequence gaps, lock wait, dropped clients and fallback rates. This deployment uses Postgres coordination and has no Redis cluster.

## Operations

The health endpoint checks the HTTP process. Probe the snapshot and the WebSocket separately to verify database access and sequence movement. Use `npm run load -- https://krikbuzz-live-kappa.vercel.app` from a clock-synchronized machine. Watch Vercel function duration, Neon compute and storage, and Groq quotas. Free hosting has no uptime guarantee. Keep database credentials and AI keys in server environment variables and out of source control.
