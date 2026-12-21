export const squads = [
  [
    "Rohit Sharma",
    "Shubman Gill",
    "Virat Kohli",
    "Suryakumar Yadav",
    "Hardik Pandya",
    "Rinku Singh",
    "Ravindra Jadeja",
    "Axar Patel",
    "Jasprit Bumrah",
    "Kuldeep Yadav",
    "Arshdeep Singh",
  ],
  [
    "Travis Head",
    "David Warner",
    "Mitchell Marsh",
    "Glenn Maxwell",
    "Josh Inglis",
    "Tim David",
    "Marcus Stoinis",
    "Pat Cummins",
    "Mitchell Starc",
    "Adam Zampa",
    "Josh Hazlewood",
  ],
];
export const teams = ["India", "Australia"];
export const buckets = ["0-5", "6-10", "11+"];
export const bucket = (r) => buckets[r <= 5 ? 0 : r <= 10 ? 1 : 2];
export const points = (guess, r) =>
  [10, 3, 0][Math.abs(buckets.indexOf(guess) - buckets.indexOf(bucket(r)))];
export const overs = (n) => Math.floor(n / 6) + "." + (n % 6);
export function initial(round = 1, first = null) {
  const side = first ? 1 : 0;
  return {
    round,
    innings: side + 1,
    first,
    team: teams[side],
    runs: 0,
    wickets: 0,
    legal: 0,
    extras: 0,
    overs: "0.0",
    rate: "0.00",
    pair: [0, 1],
    overRuns: 0,
    recent: [],
    done: false,
    batters: squads[side].map((name) => ({
      name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
    })),
    bowlers: squads[1 - side]
      .slice(-5)
      .reverse()
      .map((name) => ({ name, runs: 0, balls: 0, wickets: 0 })),
  };
}
export function nextState(s) {
  if (!s.done) return s;
  if (s.first) return initial(s.round + 1);
  const { first, ...score } = s;
  return initial(s.round, score);
}
export function market(s) {
  const t = nextState(s);
  const over = Math.floor(t.legal / 6) + (t.recent.length ? 2 : 1);
  if (over > 20) return null;
  return { round: t.round, innings: t.innings, over };
}
export function randomDelivery() {
  const n = Math.random();
  return n < 0.035
    ? "Wd"
    : n < 0.045
      ? "Nb"
      : n < 0.091
        ? "W"
        : n < 0.39
          ? 0
          : n < 0.726
            ? 1
            : n < 0.816
              ? 2
              : n < 0.825
                ? 3
                : n < 0.948
                  ? 4
                  : 6;
}
export function deliver(previous, seq, result = randomDelivery()) {
  const s = structuredClone(nextState(previous));
  const { round, innings, pair } = s;
  const over = Math.floor(s.legal / 6) + 1,
    ball = (s.legal % 6) + 1;
  const a = s.batters[pair[0]],
    b = s.bowlers[(over - 1) % 5];
  const legal = result !== "Wd" && result !== "Nb",
    wicket = result === "W";
  const runs = legal ? (wicket ? 0 : result) : 1;
  s.runs += runs;
  s.overRuns += runs;
  b.runs += runs;
  s.recent.push(result);
  if (legal) {
    s.legal++;
    a.balls++;
    b.balls++;
    a.runs += runs;
    if (runs === 4) a.fours++;
    if (runs === 6) a.sixes++;
    if (wicket) {
      a.out = true;
      b.wickets++;
      s.wickets++;
      if (s.wickets < 10) pair[0] = s.wickets + 1;
    }
    if (runs % 2) pair.reverse();
  } else s.extras++;
  s.overs = overs(s.legal);
  s.rate = (s.legal ? (s.runs * 6) / s.legal : 0).toFixed(2);
  s.done =
    s.legal === 120 ||
    s.wickets === 10 ||
    Boolean(s.first && s.runs > s.first.runs);
  const endOver = legal && s.legal % 6 === 0;
  const event = {
    type: "ball",
    seq,
    round,
    innings,
    over,
    ball,
    legal,
    wicket,
    runs,
    result,
    batter: a.name,
    bowler: b.name,
    overRuns: s.overRuns,
    endOver,
    at: Date.now(),
    score: s,
  };
  if (endOver) {
    pair.reverse();
    s.recent = [];
    s.overRuns = 0;
  }
  return event;
}
