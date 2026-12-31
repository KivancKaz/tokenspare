const test = require("node:test");
const assert = require("node:assert/strict");
const Meter = require("./meter.js");

for (let seed = 301; seed <= 500; seed++) {
  test("selective " + seed, () => {
    let state = seed;
    function rand(n) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor(state / 2**32 * n);
    }
    const cap = rand(5000), target = [50,75,95,100][seed % 4];
    const ceiling = [0,20,38,60,100][seed % 5];
    const protect = [0,256,1024,4096][Math.floor(seed / 5) % 4];
    const calls = Array.from({length: 5 + rand(6)}, (_,i) => {
      const input = rand(6000), cached = rand(input+1), written = rand(input-cached+1);
      return JSON.stringify({ input, cached, written, output:1+rand(500), task:"group"+i%3,
        id:String(i), provider:"Demo", model:"M", rates:i%2 ? [2,1,3,1] : null });
    });
    const {rows} = Meter.parse(calls.join("\n"));
    const plan = Meter.selective(rows, cap, target, ceiling, protect);
    // Exhaustive subset oracle, independent of the production greedy ordering.
    let best = -1, cost = Infinity;
    const required = Math.ceil(rows.length * target / 100);
    for (let mask = 0; mask < 2**rows.length; mask++) {
      let fit = 0, removed = 0;
      for (const [i,r] of rows.entries()) {
        if (r.tokens <= cap) { fit++; continue; }
        if (!(mask & (1 << i))) continue;
        const diff = r.tokens - cap;
        const editable = r.input - r.written - r.cached;
        if (100*diff <= editable*ceiling && editable-diff >= protect) {
          fit++;
          removed += diff;
        }
      }
      const score = Math.min(required,fit);
      if (score > best || (score === best && removed < cost)) {
        best = score;
        cost = removed;
      }
    }
    assert.equal(plan.removed,cost);
    assert.equal(plan.shortfall,required-best);
    assert.equal(plan.fit,Math.max(best,plan.current));
    assert.equal(plan.tasks.reduce((s,t)=>s+t.tokens,0),cost);
    assert.equal(plan.tasks.reduce((s,t)=>s+t.calls,0),plan.changed);
    assert.ok(plan.preserved>=0);
  });
}
