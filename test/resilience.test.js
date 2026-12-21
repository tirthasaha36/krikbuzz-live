import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMatch } from "../server.js";
import { initial, deliver } from "../game.js";
import { commentary, ask, blocked, refusal } from "../ai.js";

test("a restart resumes at the exact next delivery", (t) => {
  delete process.env.AI_KEY;
  const dir = mkdtempSync(join(tmpdir(), "krikbuzz-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const options = { file: join(dir, "test.sqlite"), interval: 0, seed: 1 };
  const a = createMatch(options);
  a.tick("Wd");
  a.stop();
  const b = createMatch(options);
  try {
    const e = b.tick(4);
    assert.equal(e.seq, 3);
    assert.equal(e.score.runs, 6);
    assert.equal(e.score.overs, "0.2");
  } finally {
    b.stop();
  }
});
test("AI output must be tied to the delivery or an existing fact", async (t) => {
  Object.assign(process.env, {
    AI_KEY: "test",
    AI_URL: "https://example.invalid",
    AI_MODEL: "test",
  });
  const e = deliver(initial(), 1, 4);
  e.commentary = "Four runs.";
  let output = "Invented 999 runs!";
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ choices: [{ message: { content: output } }] }),
  );
  assert.equal(await commentary(e), e.commentary);
  assert.equal(await ask("Who wins next year?", e), refusal);
  output = "Four! " + e.bowler + " to " + e.batter + ".";
  assert.equal(await commentary(e), output);
  output = "1";
  assert.equal(await blocked("mock content"), true);
  assert.match(await ask("Top scorer?", e), /Rohit Sharma leads with 4/);
});
