// Independent exhaustive search, one scenario per seed.
const test = require("node:test");
const assert = require("node:assert/strict");
const meter = require("./meter.js");

for (let seed = 1; seed <= 300; seed++) {
  test("advisor " + seed, () => {
    let state = seed;
    function rand(n) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state % n;
    }
    const capacity = seed % 17 === 0 ? 0 : rand(2500);
    const target = [1, 50, 75, 90, 95, 99, 100][seed % 7];
    const ceiling = [0, 1, 25, 60, 100][Math.floor(seed / 7) % 5];
    const calls = Array.from({ length: 1 + rand(50) }, (_, i) => {
      const input = rand(2400), output = 1 + rand(500);
      const cached = rand(input + 1), written = rand(input - cached + 1);
      return JSON.stringify({ id:String(i), task:"Synthetic", provider:"mock", model:"m",
        input, output, cached, written, rates:rand(2) ? [3, 1, 4, 6] : null });
    });
    const {rows} = meter.parse(calls.join("\n"));
    const a = meter.advise(rows, capacity, target, ceiling);
    const fits = p => rows.filter(r =>
      r.input + r.output - Math.floor((r.input-r.cached-r.written)*p/100) <= capacity).length;
    const all = Array.from({length:101}, (_, p) => fits(p));
    const first = all.findIndex((fit,p) => p <= ceiling && fit*100 >= target*rows.length);
    assert.equal(a.minimum, first < 0 ? null : first);
    assert.equal(a.locked, rows.length-all[100]);
    assert.equal(a.current, all[0]);
    assert.equal(a.best, all[ceiling]);
    assert.equal(a.beyondCeiling, all[100]-all[ceiling]);
    assert.equal(a.priced, rows.filter(r => r.usd !== null).length);
    assert.equal(a.peakFloor, Math.max(...rows.map(r => r.output+r.cached+r.written)));
    for (const point of a.curve) assert.equal(point.fit, all[point.percent]);
    if (first >= 0) {
      assert.equal(a.estimate.extra, all[first]-all[0]);
      const trims = rows.map(r => Math.floor((r.input-r.cached-r.written)*first/100));
      assert.equal(a.estimate.removed, trims.reduce((x,y)=>x+y,0));
      const savings = trims.reduce((t,x,i) => t + (rows[i].usd === null ? 0 : x*3),0)/1e6;
      if (a.priced) assert.ok(Math.abs(a.estimate.usd-savings)<1e-9);
      else assert.equal(a.estimate.usd,null);
    } else assert.equal(a.estimate, null);
    const settings = { free: 1300, weights: 1024, scratch: 32, margin: 64, kv: 128, context: capacity };
    const m = meter.memoryTarget(rows, settings, ceiling, target);
    const sizes = rows.map(r => r.tokens - Math.floor((r.input-r.cached-r.written)*ceiling/100));
    assert.ok(sizes.filter(x => x <= m.tokens).length >= a.required);
    assert.ok(sizes.filter(x => x < m.tokens).length < a.required);
    assert.equal(m.contextShortfall, Math.max(0, m.tokens - capacity));
    assert.equal(m.minimumMiB, 1120 + Math.ceil(m.tokens / 8));
    assert.equal(m.extraMiB, Math.max(0, m.minimumMiB - 1300));
    assert.throws(() => meter.advise(rows, capacity, 101));
  });
}
