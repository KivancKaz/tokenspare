const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const Meter = require("./meter.js");
const html = fs.readFileSync(__dirname + "/index.html", "utf8");
const app = fs.readFileSync(__dirname + "/app.js", "utf8");
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);

test("HTML controls have distinct IDs", () => {
  assert.equal(new Set(ids).size, ids.length);
  assert.match(html, /id="trim"[^>]*step="1"/);
});

test("real simulation handlers apply a 33% recommendation, preserve prices and reset on error", () => {
  const elements = Object.fromEntries(ids.map(id => [id, {style:{}}]));
  const $ = id => elements[id];
  const pricedRows = Meter.parse(JSON.stringify({
    id:"1", task:"Review", provider:"Demo", model:"Demo", input:100, output:33
  })).rows;
  const settings = {weights:1, kv:1, scratch:0, margin:0, context:100, free:5};
  const summary = Meter.analyze(pricedRows, settings);
  summary.settings = settings;
  $("trim").value = 20;
  $("fitTarget").value = "95";
  $("coverage").textContent = "Existing pricing data";
  const ctx = { $, Meter, pricedRows, summary, num:String, cash:String,
    showReplay(){}, put(id, v){$(id).textContent=v;} };
  const start = app.indexOf("function simulate()");
  const end = app.indexOf("};", app.indexOf('$("applyTrim").onclick',start)) + 2;
  vm.runInNewContext(app.slice(start,end),ctx);
  $("fitTarget").onchange();
  assert.equal(summary.advisor.minimum,33);
  $("applyTrim").onclick();
  assert.equal(summary.scenario.percent,33);
  assert.equal($("applyTrim").disabled,true);
  assert.equal($("coverage").textContent,"Existing pricing data");
  assert.match($("fitCoverage").textContent,/0 of 1/);
  assert.equal(summary.selective.removed,33);
  $("protect").value = "256";
  $("protect").onchange();
  assert.equal(summary.selective.shortfall,1);
  assert.equal(summary.selective.protectedOut,1);
  summary.capacity = 0;
  $("trim").oninput();
  assert.equal(summary.advisor.minimum,null);
  assert.equal($("applyTrim").disabled,true);
  $("save").disabled = true;
  $("trim").oninput();
  assert.equal($("advice").textContent,"—");
});
