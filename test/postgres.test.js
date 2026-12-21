import { PGlite } from "@electric-sql/pglite";
import test from "node:test";
import assert from "node:assert/strict";
import { store } from "../postgres.js";
test("Postgres persists pages, serializes guesses, limits chat and catches up after idle", async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  const storage = store({
    query: (sql, args) => (args ? db.query(sql, args) : db.exec(sql)),
    connect: () => ({ query: (...a) => db.query(...a), release() {} }),
  });
  const { query, advance, read, limit } = storage;
  const { last } = await advance();
  assert.ok(last.seq >= 46);
  const [id] = await query(
    "INSERT INTO kb_users(name) VALUES('A') RETURNING id",
  );
  const { market } = await import("../game.js");
  const pick = { uid: id.id, ...market(last.score), bucket: "6-10" };
  assert.ok((await advance(false, pick)).accepted);
  assert.equal((await advance(false, pick)).accepted, undefined);
  for (let i = 0; i < 6; i++)
    assert.equal(await limit("fan1", 5, 10000), i === 5);
  await query(
    "UPDATE kb_state SET head=jsonb_set(head,'{at}',to_jsonb((head->>'at')::bigint-520000))",
  );
  const next = await advance();
  const balls = await read(0, next.last.seq);
  assert.deepEqual(balls.at(-1).score, next.last.score);
  assert.equal(balls.length, next.last.seq);
  assert.notEqual((await query("SELECT points FROM kb_picks"))[0].points, null);
});
