# Krikbuzz Live

[Open the match centre](https://krikbuzz-live-kappa.vercel.app) · [Architecture and trade-offs](ARCHITECTURE.md) · [Mobile preview](docs/mobile.png) · [CI results](https://github.com/tirthasaha36/krikbuzz-live/actions)

An India vs Australia T20 simulator with a replayable WebSocket feed. Follow a chase, predict the next over, compare scores with other fans or ask who leads with the bat.

![Krikbuzz Live desktop match centre showing the live score, commentary and over predictions](docs/match-centre.png)

## Try it

1. Open the [demo](https://krikbuzz-live-kappa.vercel.app) on two devices. Watch the delivery markers and scorecard update together.
2. Sign up with a display name, email and password of at least eight characters. Pick a runs range before the displayed over begins. A correct pick earns 10 points, an adjacent range earns 3.
3. In **Ask the match**, try “Who is the top scorer?” or “What is the run rate?” Use the microphone where speech recognition is supported. Ask for tomorrow’s weather to see the refusal.
4. Disconnect, wait for several balls, then reconnect. The socket resumes from the last applied sequence. A previously loaded scorecard is available offline after the service worker installs.
5. Enable the bell for wicket notifications while the app is running. This uses browser notifications and requires permission. There is no background push subscription.

## Run locally

Use Node.js 22.14+ with npm. The default local server uses Node's built-in SQLite module and creates `data/live.sqlite`. The SQLite experimental warning on Node 22 is expected.

```sh
npm ci
npm run build
npm start
```

Open [localhost:3000](http://localhost:3000). For hot reload, keep the API running and run `npm run dev` in another terminal. Vite proxies HTTP and WebSocket traffic. A Docker build is also provided for a single Node instance with a writable volume at `/data`.

### AI configuration

Copy `.env.example` to `.env` and set `AI_KEY` to a Groq key. Restart the process. The default model is `llama-3.1-8b-instant`. Override `AI_URL` and `AI_MODEL` together to use another compatible chat completions endpoint. Keys stay server-side. With AI enabled, the provider receives delivery facts, submitted questions and chat text for moderation. Avoid personal information in chat.

With no key, provider failure or invalid output, commentary uses delivery-specific templates, questions use local matching and moderation uses a local abuse filter. The footer reports configuration. A configured provider can still hit its limits. The local filter has limited language coverage.

### Deployment

The GitHub main branch deploys to Vercel. The Vite build serves the client. `vercel.json` routes the API and WebSocket upgrade to `api/server.js` in Singapore. Connect a Neon Postgres database in the same region, set `DATABASE_URL` and `AI_KEY` in production, then redeploy. Tables initialize on first use. Keep preview databases separate. No permanent worker or cron job is needed. See [the simulator clock](ARCHITECTURE.md#simulator-clock) for idle behavior.

New users always receive the fan role. To grant admin locally, register first and run `node scripts/admin.js registered@example.com`. On Postgres, an operator can grant the role to a verified account by ID with `UPDATE kb_users SET role='admin' WHERE id = $1` using a bound parameter. No public role assignment endpoint exists.

## Verify

```sh
npm test
npm run load -- http://localhost:3000
npm run load -- https://krikbuzz-live-kappa.vercel.app
```

The load probe opens 50 WebSockets, checks sequence continuity, then measures five live deliveries per connection. Use a synchronized clock. A December 21 production run received all 250 live deliveries with a maximum measured delay of 473 ms. This is a single observation from one network.

CI runs the Node test suite and production build. Tests exercise the SQLite API, WebSocket replay, 50-client fan-out, scoring, restart recovery, AI output validation and Postgres transactions using PGlite. Live provider credentials are never needed in CI.

## API

All examples use match ID `demo`. JSON writes use `Content-Type: application/json`. Authenticated requests send `Authorization: Bearer <token>`.

| Method and path | Input and behavior |
| --- | --- |
| GET /api/health | Returns `{"status":"ok"}` |
| POST /api/auth/signup | `{email,password,name}` returns token and user |
| POST /api/auth/login | `{email,password}` returns token and user |
| POST /api/auth/logout | Revokes the account's sessions |
| GET /api/matches | Returns `matches` with score, seq and open market |
| GET /api/matches/demo/snapshot | Recent balls, scoreboard, leaderboard, chat and signed-in fan's picks |
| GET /api/matches/demo/balls?since=42 | Streams a JSON object with all balls after sequence 42 up to the request's high-water mark |
| WS /ws?matchId=demo&since=42 | Replays missed balls then follows live events |
| POST /api/matches/demo/predictions | Fan submits `{round,innings,over,bucket}`. Round is optional. Overs start at 1. Use the current market and `0-5`, `6-10` or `11+` |
| GET /api/matches/demo/leaderboard | Top 100 fans by cumulative points across demo rounds |
| POST /api/matches/demo/chat | Fan submits `{text}`. Maximum 300 characters. Abuse returns 422, rate limit returns 429 |
| POST /api/matches/demo/ask | `{question}` returns `{answer,seq}` |
| POST /api/matches/demo/simulate | Admin advances the simulation by one extra delivery |

The fixture, scores and commentary are simulated. The stadium background was generated for this project. Icons come from Lucide and fonts are self-hosted through Fontsource.
