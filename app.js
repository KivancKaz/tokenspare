"use strict";
const $ = (id) => document.getElementById(id);
const num = (n) => n.toLocaleString("en-US");
const cash = (n, count) =>
  count
    ? n.toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: 4,
        maximumFractionDigits: 6,
      })
    : "Unpriced";
const fields = {
  free: ["Free VRAM · MiB", 12288],
  weights: ["Weights · MiB", 5000],
  kv: ["KV · KiB / token", 128],
  context: ["Model context", 32768],
  scratch: ["Scratch · MiB", 1024],
  margin: ["Reserve · MiB", 512],
};
let state, summary;
function simulate() {
  const percent = Number($("trim").value);
  put("pct", percent + "%");
  if ($("save").disabled) {
    put("impact", "—");
    return;
  }
  const s = Meter.scenario(state.rows, summary.capacity, percent);
  summary.scenario = s;
  put(
    "impact",
    num(s.removed) +
      " fewer tokens · " +
      s.extra +
      " more calls fit" +
      (s.usd === null ? "" : " · " + cash(s.usd, 1) + " less on priced calls"),
  );
}
$("trim").oninput = simulate;
for (const [id, [name, value]] of Object.entries(fields)) {
  const label = document.createElement("label"),
    input = document.createElement("input");
  label.textContent = name;
  input.type = "number";
  input.min = 0;
  input.step = "any";
  input.id = id;
  input.value = value;
  label.append(input);
  $("inputs").append(label);
  input.oninput = () => {
    if (["weights", "kv", "context"].includes(id))
      $("profile").selectedIndex = 3;
    render();
  };
}
$("profile").onchange = () => {
  const profile = [
    [2048, 64, 8192],
    [5000, 128, 32768],
    [9000, 192, 32768],
  ][$("profile").selectedIndex];
  if (profile)
    ["weights", "kv", "context"].forEach((k, i) => ($(k).value = profile[i]));
  render();
};
function put(id, value) {
  $(id).textContent = value;
}
function render() {
  const settings = Object.fromEntries(
    Object.keys(fields).map((k) => [k, $(k).valueAsNumber]),
  );
  let r;
  try {
    r = Meter.analyze(state.rows, settings);
  } catch (e) {
    put("error", e.message);
    $("save").disabled = true;
    for (const id of ["fit", "cost", "capacity", "peak"]) put(id, "—");
    simulate();
    $("list").replaceChildren();
    return;
  }
  put("error", "");
  $("save").disabled = false;
  summary = {
    source: state.source || "Normalized JSONL",
    skipped: state.skipped || 0,
    demo: state.demo,
    duplicates: state.duplicates,
    settings,
    ...r,
  };
  simulate();
  put("mode", state.demo ? "Demo data" : state.source || "Imported data");
  put(
    "meta",
    num(r.calls) +
      " unique calls · " +
      state.duplicates +
      " duplicates skipped · " +
      (state.source
        ? state.skipped + " incomplete or empty events skipped · "
        : "") +
      num(r.peak) +
      " tokens in the largest request",
  );
  put("tokens", num(r.tokens));
  put("cached", num(r.cached) + " cached input tokens");
  put("usd", cash(r.usd, r.priced));
  put("priced", r.priced + " of " + r.calls + " calls priced");
  put("fit", r.fit + " / " + r.calls);
  put(
    "cost",
    cash(r.fitUSD, r.fitPriced) + " · " + r.fitPriced + " priced matches",
  );
  put("capacity", num(r.capacity) + " tokens");
  put("peak", "Peak request needs ≈ " + num(Math.ceil(r.peakMiB)) + " MiB");
  const list = $("list");
  list.replaceChildren();
  for (const g of r.groups) {
    const a = document.createElement("aside"),
      row = document.createElement("div"),
      title = document.createElement("span"),
      bar = document.createElement("progress"),
      detail = document.createElement("small");
    row.className = "row";
    title.textContent = g.task;
    row.append(title, num(g.tokens) + " tokens");
    bar.max = r.groups[0].tokens;
    bar.value = g.tokens;
    bar.setAttribute("aria-label", g.task);
    detail.textContent =
      g.provider +
      " / " +
      g.model +
      " · " +
      g.fit +
      "/" +
      g.calls +
      " fit · " +
      cash(g.usd, g.priced) +
      " (" +
      g.priced +
      " priced)";
    a.append(row, bar, detail);
    list.append(a);
  }
}
function demo() {
  const tasks = [
    "Browser automation",
    "Code review",
    "Summarization",
    "Test generation",
    "Translation",
  ];
  const lines = Array.from({ length: 32 }, (_, i) =>
    JSON.stringify({
      id: String(i),
      task: tasks[i % 5],
      provider: "Example",
      model: "Cloud A",
      input: [42000, 18000, 9000, 6000, 1200][i % 5] + i * 17,
      output: 500 + i * 50,
      cached: i % 3 ? 0 : 1000,
      rates: [3, 0.3, 15],
    }),
  );
  state = { ...Meter.parse(lines.join("\n")), demo: true };
  render();
}
$("open").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    if (f.size > 10485760) throw Error("File exceeds 10 MiB");
    const parsed = readSession(await f.text(), Meter);
    if (!$("save").disabled) {
      state = { ...parsed, demo: false };
      render();
    } else throw Error("Fix the model settings before importing.");
  } catch (err) {
    put(
      "error",
      "Import rejected. " + err.message + " Previous data retained.",
    );
  }
};
$("reset").onclick = () => {
  for (const [id, [, v]] of Object.entries(fields)) $(id).value = v;
  $("trim").value = 20;
  $("profile").selectedIndex = 1;
  demo();
};
$("save").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(summary, null, 2)], { type: "application/json" }),
  );
  a.download = state.demo ? "demo-summary.json" : "tokenspare-summary.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
demo();
