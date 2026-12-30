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
const meter = require("./meter");
const dated = (time) =>
  JSON.stringify({ ...JSON.parse(first), timestamp: time });
test("explicit zone shifts midnight boundary", () => {
  const a = parse(dated("2026-03-01T22:00:00Z")).rows;
  assert.equal(meter.daily(a, "UTC")[0].day, "2026-03-01");
  assert.equal(meter.daily(a, "Europe/Istanbul")[0].day, "2026-03-02");
});
test("invalid or ambiguous times remain undated", () => {
  for (const value of ["2026-01-01T09:00:00", "2026-02-30T00:00:00Z", null, 17])
    assert.equal(
      meter.daily(parse(dated(value)).rows, "UTC")[0].day,
      "Undated",
    );
});
test("unknown cost does not imply free", () => {
  assert.equal(meter.daily([rows[2]], "UTC")[0].usd, null);
  const d = meter.daily(rows, "UTC")[0];
  assert.equal(d.priced, 2);
  assert.equal(d.calls, 3);
});
test("deduplicate across normalized files without IDs in results", () => {
  const result = readSession.batch([data, data], meter);
  assert.equal(result.duplicates, 3);
  assert.equal(result.rows.length, 3);
  assert.equal(result.rows[0].id, undefined);
});
test("deduplicate Claude snapshots across files and reject conflicts", () => {
  const c = JSON.stringify(claudeEvent(10));
  assert.equal(readSession.batch([c, c], meter).rows.length, 1);
  assert.throws(() =>
    readSession.batch([c, JSON.stringify(claudeEvent(20))], meter),
  );
});
test("distinct Codex sessions keep equal totals", () => {
  const make = (id) =>
    [
      JSON.stringify({ type: "session_meta", payload: { id } }),
      JSON.stringify(codexEvent(15)),
    ].join("\n");
  assert.equal(
    readSession.batch([make("a"), make("b"), make("a")], meter).rows.length,
    2,
  );
  assert.throws(() =>
    readSession.batch([make("a"), JSON.stringify(codexEvent(15))], meter),
  );
});
test("daily token breakdown reconciles with total including writes", () => {
  const [d] = meter.daily(rows, "UTC");
  assert.equal(d.unpricedTokens, 1600);
  assert.equal(d.cache, 30000);
  assert.equal(d.standard + d.output + d.cache, d.tokens);
  const [c] = meter.daily([{ ...rows[0], written: 200 }], "UTC");
  assert.equal(c.cache, 30200);
  assert.equal(c.standard, 9800);
});
test("different rates conflict even when cached usage is zero", () => {
  const a = JSON.parse(data.split("\n")[1]);
  const b = { ...a, rates: [3, 100, 15] };
  assert.throws(
    () =>
      readSession.batch(
        [a, b].map((r) => JSON.stringify(r)),
        meter,
      ),
    /Conflicting/,
  );
});
const profileText =
  '{"schema":"gpulook.v1","samples":6,"unknown":1,"blocked":1,"warming":1,"bins":[[256,1],[512,2]]}';
const replaySettings = {
  weights: 128,
  kv: 1024,
  scratch: 0,
  margin: 0,
  context: 350,
};
test("pair replay partitions exclusions and respects context, cache and exact fit", () => {
  const p = meter.readProfile(profileText);
  const calls = [128, 200, 400].map((tokens) => ({
    tokens,
    input: tokens,
    output: 0,
    cached: tokens === 400 ? 400 : 0,
    written: 0,
  }));
  const r = meter.replay(calls, p, replaySettings, 0);
  assert.deepEqual(r, {
    samples: 6,
    eligible: 3,
    unknown: 1,
    blocked: 1,
    warming: 1,
    pairs: 18,
    fits: 5,
    contextMisses: 3,
    memoryMisses: 1,
  });
  assert.equal(meter.replay(calls, p, replaySettings, 50).fits, 6);
});
test("profile rejects unknown fields, malformed totals and unsorted bins", () => {
  for (const bad of [
    { name: "private" },
    { blocked: 0 },
    { unknown: -1 },
    {
      bins: [
        [256, 2],
        [256, 1],
      ],
    },
    { bins: [[257, 3]] },
    { schema: "other" },
    { samples: 3601 },
  ]) {
    assert.throws(() =>
      meter.readProfile(JSON.stringify({ ...JSON.parse(profileText), ...bad })),
    );
  }
});
test("fully unknown profiles stay unavailable", () => {
  const p = meter.readProfile(
    '{"schema":"gpulook.v1","samples":1,"unknown":1,"blocked":0,"warming":0,"bins":[]}',
  );
  assert.equal(meter.replay(rows, p, replaySettings, 0).fits, 0);
});
test("GPULook imports earlier QueueGlide profiles", () => {
  const legacy = profileText.replace("gpulook.v1", "queueglide.v1");
  assert.deepEqual(meter.readProfile(legacy).bins, meter.readProfile(profileText).bins);
});
