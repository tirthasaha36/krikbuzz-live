import { test } from "node:test";
import assert from "node:assert/strict";
import { initial, deliver, market, points, bucket } from "../game.js";
import { ask, refusal } from "../ai.js";
test("extras lock predictions without using a legal ball", () => {
  let s = initial();
  assert.equal(market(s).over, 1);
  for (const [i, r] of ["Wd", "Nb", 1, 0, 4, 0, 0, "W"].entries()) {
    s = deliver(s, i + 1, r).score;
    assert.equal(market(s).over, 2);
  }
  assert.equal(s.overs, "1.0");
  assert.equal(s.rate, "7.00");
  assert.equal(s.extras, 2);
  assert.equal(s.wickets, 1);
  assert.deepEqual(s.pair, [0, 2]);
  assert.equal(s.batters[1].runs, 4);
});
test("all out, chase, and loop keep separate rounds", () => {
  let s = initial();
  for (let i = 1; i <= 10; i++) s = deliver(s, i, "W").score;
  assert.equal(s.done, true);
  const e = deliver(s, 11, "Wd");
  assert.equal(e.score.first.wickets, 10);
  assert.equal(e.score.done, true);
  const next = deliver(e.score, 12, 0);
  assert.equal(next.round, 2);
  assert.equal(next.innings, 1);
  assert.equal(next.score.overs, "0.1");
});
test("bucket boundaries and adjacent scoring", () => {
  assert.deepEqual([5, 6, 10, 11].map(bucket), ["0-5", "6-10", "6-10", "11+"]);
  assert.deepEqual(
    ["0-5", "6-10", "11+"].map((x) => points(x, 5)),
    [10, 3, 0],
  );
});
test("answers use the score record and refuse missing information", async () => {
  delete process.env.AI_KEY;
  const e = deliver(initial(), 1, 6);
  assert.match(
    await ask("Who is the top scorer?", e),
    /Rohit Sharma leads with 6/,
  );
  assert.equal(await ask("Who will win tomorrow?", e), refusal);
});
