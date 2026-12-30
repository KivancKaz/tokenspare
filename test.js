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
