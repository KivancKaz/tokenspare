const test = require("node:test");
const assert = require("node:assert/strict");
const Meter = require("./meter.js");

for (let seed = 501; seed <= 650; seed++) {
  test("availability " + seed, () => {
    let state = seed;
    const rand = n => {
      state = (Math.imul(state,1664525)+1013904223) >>> 0;
      return Math.floor(state/2**32*n);
    };
    const buckets = Array.from({length:10+rand(90)},()=>rand(70)-10);
    const bins = new Map();
    for (const v of buckets) if (v>=0) bins.set(v*256,(bins.get(v*256)||0)+1);
    const profile = Meter.readProfile(JSON.stringify({
      samples:buckets.length, schema:"gpulook.v1", blocked:buckets.filter(x=>x<0).length,
      unknown:0, warming:0, bins:[...bins].sort((a,b)=>a[0]-b[0])
    }));
    const target = [25,50,75,90,100][seed%5];
    const settings = {weights:1000+rand(6000), scratch:512, margin:rand(1024),
      kv:[32,64,128,256][seed%4], context:4096+rand(50000)};
    const a = Meter.profileCapacity(profile,settings,target);
    const count = tokens => buckets.filter(v => tokens <= settings.context &&
      v*256 >= settings.weights+settings.scratch+settings.margin+tokens*settings.kv/1024).length;
    const threshold = Math.ceil(buckets.length*target/100);
    if (a.capacity===null) {
      assert.ok(count(1)<threshold);
      assert.equal(a.shortfall,threshold-count(1));
    } else {
      assert.ok(count(a.capacity)>=threshold);
      assert.ok(count(a.capacity+1)<threshold);
    }
  });
}

test("availability ladder counts calls against each individual sample", () => {
  const profile = {samples:10,bins:[[4096,3],[8192,5]],unknown:1,blocked:1,warming:0};
  const settings = {weights:2048,scratch:512,margin:512,kv:128,context:32768};
  const rows = [8192,8193,32000,40000,100000].map(input =>
    ({input, tokens:input, cached:0, written:0}));
  for (let percent=0;percent<=60;percent++) {
    const levels = Meter.serviceLevels(rows, profile, settings, percent);
    for (const level of levels) {
      const slots = [4096,4096,4096,8192,8192,8192,8192,8192,0,0];
      const count = p => rows.filter(r => {
        const size = r.tokens - Math.floor(r.input*p/100);
        return size <= 32768 && slots.filter(m => m >= 3072+size/8).length*10 >= level.target;
      }).length;
      assert.equal(level.before,count(0));
      assert.equal(level.simulated,count(percent));
    }
  }
});

test("protected inputs cannot create false gains", () => {
  const profile = {samples:1,bins:[[1024,1]]};
  const s = {weights:512,scratch:0,margin:0,kv:1024,context:2048};
  const rows = [{input:513, tokens:513, cached:400, written:113}];
  for (const row of Meter.serviceLevels(rows,profile,s,60)) {
    assert.equal(row.simulated,0);
    assert.equal(row.gained,0);
  }
});
