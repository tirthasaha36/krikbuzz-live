import { deliver, initial, market, points, buckets } from "./game.js";
import * as ai from "./ai.js";

const schema = `
CREATE TABLE IF NOT EXISTS kb_state(id int PRIMARY KEY, head jsonb);
CREATE TABLE IF NOT EXISTS kb_pages(id int PRIMARY KEY, start_score jsonb, items jsonb);
CREATE TABLE IF NOT EXISTS kb_users(id serial PRIMARY KEY, email text UNIQUE, name text, salt text, hash bytea, role text DEFAULT 'fan');
CREATE TABLE IF NOT EXISTS kb_sessions(token text PRIMARY KEY, uid int REFERENCES kb_users, expires timestamptz);
CREATE TABLE IF NOT EXISTS kb_picks(uid int REFERENCES kb_users, round int, innings int, over_no int, bucket text, points int, PRIMARY KEY(round,innings,over_no,uid));
CREATE TABLE IF NOT EXISTS kb_chat(id serial PRIMARY KEY, name text, text text, at bigint);
CREATE TABLE IF NOT EXISTS kb_limits(key text PRIMARY KEY, times bigint[]);
CREATE TABLE IF NOT EXISTS kb_summary(seq int PRIMARY KEY, body jsonb);
`;
const size = 128;
export const period = 2600;
const page = (seq) => Math.floor((seq - 1) / size);
const json = JSON.stringify;
export function store(pool) {
  let initialized;
  async function init() {
    await pool.query(schema);
    const head = { seq: 0, at: Date.now() - 46 * period, score: initial() };
    await pool.query(
      "INSERT INTO kb_state VALUES(1,$1) ON CONFLICT DO NOTHING",
      [json(head)],
    );
  }
  async function ready() {
    initialized ??= init().catch((e) => {
      initialized = null;
      throw e;
    });
    return initialized;
  }
  async function query(sql, args = []) {
    await ready();
    return (await pool.query(sql, args)).rows;
  }
  async function locked(fn) {
    await ready();
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const {
        rows: [{ head }],
      } = await db.query("SELECT head FROM kb_state WHERE id=1 FOR UPDATE");
      const result = await fn(db, head);
      await db.query("COMMIT");
      return result;
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    } finally {
      db.release();
    }
  }
  async function read(since, end) {
    if (end <= since) return [];
    const pages = await query(
      "SELECT id,start_score,items FROM kb_pages WHERE id BETWEEN $1 AND $2 ORDER BY id",
      [page(since + 1), page(end)],
    );
    const events = [];
    for (const p of pages) {
      let score = p.start_score;
      for (let i = 0; i < p.items.length; i++) {
        const seq = p.id * size + i + 1;
        if (seq > end) break;
        const [result, at, line] = p.items[i];
        const e = deliver(score, seq, result);
        score = e.score;
        if (seq > since)
          events.push({ ...e, at, commentary: line || ai.lines(e)[seq % 2] });
      }
    }
    return events;
  }
  async function advance(force = false, pick = null) {
    return locked(async (db, head) => {
      const now = Date.now();
      const due =
        Math.max(0, Math.floor((now - head.at) / period)) + (force ? 1 : 0);
      const pages = [],
        ends = [],
        settlements = [];
      let last = head;
      for (let i = 0; i < due; i++) {
        const e = deliver(last.score, last.seq + 1);
        e.at = force && i === due - 1 ? now : last.at + period;
        e.commentary = ai.lines(e)[e.seq % 2];
        const id = page(e.seq);
        if (pages.at(-1)?.id !== id)
          pages.push({ id, score: last.score, items: [] });
        pages.at(-1).items.push([e.result, e.at]);
        if (e.endOver || e.score.done)
          settlements.push({
            r: e.round,
            i: e.innings,
            o: e.over,
            a: points(buckets[0], e.overRuns),
            b: points(buckets[1], e.overRuns),
            c: points(buckets[2], e.overRuns),
          });
        if (e.score.done) ends.push(e);
        last = e;
      }
      if (due) {
        await db.query(
          `INSERT INTO kb_pages SELECT id,score,items FROM jsonb_to_recordset($1) AS p(id int,score jsonb,items jsonb)
 ON CONFLICT(id) DO UPDATE SET items=kb_pages.items||excluded.items`,
          [json(pages)],
        );
        await db.query("UPDATE kb_state SET head=$1 WHERE id=1", [json(last)]);
        if (settlements.length)
          await db.query(
            `UPDATE kb_picks SET points=CASE bucket WHEN '0-5' THEN a WHEN '6-10' THEN b ELSE c END
 FROM jsonb_to_recordset($1) AS s(r int,i int,o int,a int,b int,c int) WHERE round=r AND innings=i AND over_no=o`,
            [json(settlements)],
          );
      }
      let accepted;
      if (pick) {
        const m = market(last.score);
        if (
          m &&
          pick.innings === m.innings &&
          pick.over === m.over &&
          (pick.round == null || pick.round === m.round)
        ) {
          const r = await db.query(
            "INSERT INTO kb_picks VALUES($1,$2,$3,$4,$5,NULL) ON CONFLICT DO NOTHING RETURNING uid",
            [pick.uid, m.round, m.innings, m.over, pick.bucket],
          );
          if (r.rows.length) accepted = { ...m, bucket: pick.bucket };
        }
      }
      return { last, created: due > 0, end: ends.at(-1), accepted };
    });
  }
  async function enrich({ last, end, created }) {
    if (!created) return;
    if (end) {
      const summary = {
        type: "summary",
        team: end.score.team,
        seq: end.seq,
        lines: await ai.highlights(end.score),
      };
      await query(
        "INSERT INTO kb_summary VALUES($1,$2) ON CONFLICT DO NOTHING",
        [end.seq, json(summary)],
      );
    }
    if (ai.configured()) {
      const line = await ai.commentary(last);
      if (line !== last.commentary)
        await query(
          "UPDATE kb_pages SET items=jsonb_set(items,$1::text[],to_jsonb($2::text)) WHERE id=$3",
          [[String((last.seq - 1) % size), "2"], line, page(last.seq)],
        );
    }
  }
  async function limit(key, n, ms) {
    const now = Date.now();
    const [row] = await query(
      `INSERT INTO kb_limits VALUES($1,ARRAY[$2::bigint]) ON CONFLICT(key) DO UPDATE
 SET times=ARRAY(SELECT t FROM unnest(kb_limits.times) t WHERE t>$3 ORDER BY t DESC LIMIT $4)||$2::bigint RETURNING cardinality(times) AS count`,
      [key, now, now - ms, n],
    );
    return row.count > n;
  }
  async function latestLine(seq) {
    const [row] = await query(
      "SELECT items->($1::int)->>2 AS line FROM kb_pages WHERE id=$2",
      [(seq - 1) % size, page(seq)],
    );
    return row?.line;
  }
  return { query, advance, read, enrich, limit, latestLine };
}
