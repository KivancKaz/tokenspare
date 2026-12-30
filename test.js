const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  { parse, analyze } = require("./meter");
const data = require("fs").readFileSync(__dirname + "/example.jsonl", "utf8");
const first = data.split("\n")[0];
const { rows } = parse(data);
const model = {
  free: 12288,
  weights: 5000,
  kv: 128,
  context: 32768,
  scratch: 1024,
  margin: 512,
};
test("cached input is counted once", () => {
  assert.equal(rows[0].usd, 0.054);
  assert.equal(rows[0].tokens, 41000);
});
test("unknown rates stay unknown", () => {
  assert.equal(rows[2].usd, null);
  assert.equal(analyze(rows, model).priced, 2);
});
test("repeat request ignored", () =>
  assert.equal(parse(data + first).duplicates, 1));
test("conflicts rejected", () =>
  assert.throws(() => parse(data + first.replace("40000", "41000"))));
test("different providers can reuse IDs", () =>
  assert.equal(parse(data + first.replace("Example", "Other")).rows.length, 4));
test("invalid counts and prices", () => {
  for (const val of ["-1", "0.1", "null", '"3"'])
    assert.throws(() => parse(first.replace("40000", val)));
  assert.throws(() => parse(first.replace("0.3", "-1")));
});
test("fit uses each request, not batch sum", () => {
  const r = analyze(rows, model);
  assert.equal(r.fit, 2);
  assert.equal(r.fitPriced, 1);
  assert.equal(r.fitUSD, 0.0315);
  assert.equal(r.peak, 41000);
});
test("exact VRAM boundary", () => {
  assert.equal(analyze(rows, { ...model, free: 6736 }).fit, 1);
  assert.equal(analyze(rows, { ...model, free: 6735 }).fit, 0);
});
test("context cap and invalid KV", () => {
  assert.equal(analyze(rows, { ...model, context: 1599 }).fit, 0);
  assert.throws(() => analyze(rows, { ...model, kv: 0 }));
});
test("exclude extra prompt fields", () =>
  assert.ok(
    !JSON.stringify(parse(first.replace("{", '{"prompt":"private",'))).includes(
      "private",
    ),
  ));
const readSession = require("./sessions");
const session = (...events) =>
  readSession(
    events.map((e) => JSON.stringify(e)).join("\n"),
    require("./meter"),
  );
const claudeEvent = (n) => ({
  type: "assistant",
  message: {
    content: "secret",
    id: "private-id",
    model: "demo",
    usage: {
      input_tokens: 3,
      cache_creation_input_tokens: 5,
      cache_read_input_tokens: 10,
      output_tokens: n,
    },
  },
});
const codexEvent = (n) => ({
  type: "event_msg",
  payload: {
    type: "token_count",
    info: {
      total_token_usage: { total_tokens: n },
      last_token_usage: {
        input_tokens: 10,
        cached_input_tokens: 3,
        output_tokens: 5,
        reasoning_output_tokens: 2,
      },
    },
  },
});
test("Claude snapshots and cache writes", () => {
  const r = session(claudeEvent(1), claudeEvent(5));
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].tokens, 23);
  assert.equal(r.rows[0].cached, 10);
  assert.doesNotMatch(JSON.stringify(r), /secret|private-id/);
});
test("Codex repeated totals vs equal-sized requests", () => {
  const r = session(
    { type: "turn_context", payload: { model: "demo" } },
    codexEvent(15),
    codexEvent(15),
    codexEvent(30),
  );
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows[0].model, "demo");
  assert.equal(r.rows[0].tokens, 15);
  assert.equal(r.duplicates, 1);
});
test("native usage stays unpriced", () =>
  assert.equal(session(claudeEvent(2)).rows[0].usd, null));
test("reject invalid counters", () =>
  assert.throws(() => session(claudeEvent(-1))));
test("reject mixed formats", () =>
  assert.throws(() => session(claudeEvent(1), codexEvent(1))));
test("normalized import still works", () =>
  assert.deepEqual(readSession(data, require("./meter")).rows, rows));
test("scenario preserves cached input and output", () => {
  const s = require("./meter").scenario(rows, 39000, 20);
  assert.equal(s.removed, 3840);
  assert.equal(s.extra, 1);
  assert.ok(Math.abs(s.usd - 0.0108) < 1e-10);
});
test("unpriced simulation stays unpriced", () =>
  assert.equal(require("./meter").scenario([rows[2]], 100, 10).usd, null));
const { rateKey, priceRows, scenario } = require("./meter");
const native = session(claudeEvent(2)).rows;
const price = (rates) =>
  priceRows(native, new Map([[rateKey(native[0]), rates]]));
test("Claude cache writes use a distinct price", () => {
  const priced = price([2, 1, 5, 3]);
  assert.equal(priced[0].usd, 41 / 1e6);
  assert.equal(scenario(priced, 0, 100).removed, 3);
  assert.equal(scenario(priced, 0, 100).usd, 6 / 1e6);
  assert.equal(native[0].usd, null);
});
test("missing write rate preserves unknown cost", () =>
  assert.equal(price([2, 1, 5])[0].usd, null));
test("zero rates are valid", () => assert.equal(price([0, 0, 0, 0])[0].usd, 0));
test("explicit prices take precedence", () =>
  assert.equal(
    priceRows(rows, new Map([[rateKey(rows[0]), [0, 0, 0, 0]]]))[0].usd,
    rows[0].usd,
  ));
test("unrelated models are not repriced", () =>
  assert.equal(
    priceRows(native, new Map([["other", [1, 2, 3, 4]]]))[0].usd,
    null,
  ));
test("invalid cache breakdown is rejected", () =>
  assert.throws(() => parse(first.replace("{", '{"written":20000,'))));
test("duration prices do not double count total writes", () => {
  const e = claudeEvent(2);
  e.message.usage.cache_creation = {
    ephemeral_5m_input_tokens: 2,
    ephemeral_1h_input_tokens: 3,
  };
  const a = session(e).rows;
  const priced = priceRows(
    a,
    new Map([[rateKey(a[0]), [2, 1, 5, null, 3, 6]]]),
  );
  assert.equal(priced[0].usd, 50 / 1e6);
  assert.equal(analyze(a, model).usd, null);
  assert.equal(analyze(a, model).groups[0].usd, null);
});
test("peak can move after trim and return to baseline", () => {
  const a = [
    {
      input: 100,
      cached: 0,
      written: 0,
      output: 10,
      tokens: 110,
      inputRate: null,
    },
    {
      input: 90,
      cached: 90,
      written: 0,
      output: 5,
      tokens: 95,
      inputRate: null,
    },
  ];
  assert.equal(scenario(a, 100, 60).trimmedPeak, 95);
  assert.equal(scenario(a, 100, 0).trimmedPeak, 110);
  assert.equal(scenario(a.slice(0, 1), 0, 100).trimmedPeak, 10);
});
