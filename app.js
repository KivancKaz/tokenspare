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
let state, summary, pricedRows;
const prices = new Map();
const rateInputs = [
  "Standard input",
  "Cache read",
  "Output",
  "Write · duration unknown",
  "Write · 5 min",
  "Write · 1 hour",
].map((name, i) => {
  const label = document.createElement("label"),
    input = document.createElement("input");
  label.textContent = name;
  input.type = "number";
  input.min = 0;
  input.max = 1000000;
  input.step = "any";
  input.placeholder = "Unknown";
  input.id = "rate" + i;
  input.oninput = () => {
    prices.set(
      $("rateModel").value,
      rateInputs.map((el) =>
        el.validity.valid && el.value !== "" ? el.valueAsNumber : null,
      ),
    );
    render();
  };
  label.append(input);
  $("rates").append(label);
  return input;
});
function showRates() {
  const current = prices.get($("rateModel").value) || [];
  rateInputs.forEach((el, i) => (el.value = current[i] ?? ""));
}
let selectedDay = "";
const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
if (localZone && localZone !== "UTC")
  $("zone").add(new Option(localZone, localZone));
$("provider").onchange =
  $("zone").onchange =
  $("allDays").onclick =
    () => {
      selectedDay = "";
      render();
    };
$("metric").onchange = () => render();
function timeline(all) {
  if ($("provider").value)
    all = all.filter((r) => r.provider === $("provider").value);
  const days = Meter.daily(all, $("zone").value);
  const metric = $("metric").value;
  $("legend").hidden = metric !== "tokens";
  const max = days.reduce((m, d) => Math.max(m, d[metric] ?? 0), 0);
  const container = $("days"),
    scroll = container.scrollLeft;
  const active = document.activeElement?.dataset?.day;
  const fragment = document.createDocumentFragment();
  let current;
  for (const d of days) {
    if (d.day === selectedDay) current = d;
    const b = document.createElement("button"),
      bar = document.createElement("i"),
      caption = document.createElement("span");
    const partial = metric === "usd" && d.priced < d.calls;
    caption.textContent =
      metric === "usd"
        ? cash(d.usd, d.priced) + (partial && d.priced ? "*" : "")
        : num(d[metric]);
    bar.style.height =
      (d[metric] && max ? Math.max(3, (48 * d[metric]) / max) : 0) + "px";
    if (metric === "tokens" && d.tokens) {
      const x = (d.standard * 100) / d.tokens + "%",
        y = ((d.standard + d.output) * 100) / d.tokens + "%";
      bar.style.background =
        "linear-gradient(to top,#6852d7 0 " +
        x +
        ",#008879 " +
        x +
        " " +
        y +
        ",#eda336 " +
        y +
        " 100%)";
    }
    if (partial) bar.className = "partial";
    b.title =
      d.day +
      " · " +
      d.calls +
      " calls · " +
      d.priced +
      " priced · " +
      num(d.tokens) +
      " tokens · " +
      num(d.standard) +
      " standard input · " +
      num(d.output) +
      " output · " +
      num(d.cache) +
      " cache";
    b.setAttribute("aria-label", b.title + " · " + caption.textContent);
    b.dataset.day = d.day;
    b.setAttribute("aria-pressed", selectedDay === d.day);
    b.append(caption, bar, d.day);
    b.onclick = () => {
      selectedDay = selectedDay === d.day ? "" : d.day;
      render();
    };
    fragment.append(b);
  }
  container.replaceChildren(fragment);
  container.scrollLeft = scroll;
  if (active)
    Array.from(container.children)
      .find((b) => b.dataset.day === active)
      ?.focus({ preventScroll: true });
  $("allDays").disabled = !current;
  const missing = current
    ? current.unpricedTokens
    : days.reduce((n, d) => n + d.unpricedTokens, 0);
  put(
    "dayInfo",
    (current
      ? current.day + " · Summary and export filtered."
      : "Select a day to filter.") +
      " Imported days may be incomplete." +
      (missing ? " " + num(missing) + " unpriced tokens in selection." : "") +
      (metric === "usd" && days.some((d) => d.priced && d.priced < d.calls)
        ? " * Priced subtotal only."
        : ""),
  );
  return current?.rows ?? all;
}
function resetRates() {
  selectedDay = "";
  $("days").scrollLeft = 0;
  $("provider").replaceChildren(
    new Option("All providers", ""),
    ...Array.from(
      new Set(state.rows.map((r) => r.provider)),
      (v) => new Option(v, v),
    ),
  );
  prices.clear();
  const models = new Map();
  for (const r of state.rows)
    if (r.usd === null && r.model !== "Unknown")
      models.set(Meter.rateKey(r), r.provider + " / " + r.model);
  $("rateModel").replaceChildren(
    ...Array.from(models, ([key, name]) => new Option(name, key)),
  );
  $("pricing").hidden = !models.size;
  $("pricing").open = false;
  showRates();
}
$("rateModel").onchange = () => {
  showRates();
  render();
};
$("clearRates").onclick = () => {
  prices.delete($("rateModel").value);
  showRates();
  render();
};
let gpuProfile = null;
const sampleProfile =
  '{"schema":"gpulook.v1","samples":12,"unknown":1,"blocked":2,"warming":1,"bins":[[7168,2],[8448,4],[12288,2]]}';
function showReplay() {
  $("replayResult").hidden = !gpuProfile || $("save").disabled;
  $("clearGpu").hidden = !gpuProfile;
  if (!gpuProfile || $("save").disabled) return;
  const calc = (p) =>
    Meter.replay(pricedRows, gpuProfile.data, summary.settings, p);
  const base = calc(0),
    trimmed = calc(Number($("trim").value));
  const capacity = Meter.profileCapacity(gpuProfile.data, summary.settings,
    Number($("sampleTarget").value));
  put("sampleCapacity", capacity.capacity === null
    ? "Availability target missed by " + num(capacity.shortfall) + " samples."
    : "Up to " + num(capacity.capacity) + " tokens per call at " +
      num(capacity.target) + "% availability (" + num(capacity.freeMiB) + " MiB threshold).");
  const levels = Meter.serviceLevels(pricedRows, gpuProfile.data, summary.settings,
    Number($("trim").value));
  const body = $("serviceLevels");
  body.replaceChildren();
  for (const level of levels) {
    const tr = document.createElement("tr");
    if (level.target === capacity.target) tr.className = "chosen";
    for (const label of [level.target + "%", level.capacity === null ? "—" : num(level.capacity),
        num(level.before), num(level.simulated)]) {
      const td = document.createElement("td");
      td.textContent = label;
      tr.append(td);
    }
    body.append(tr);
  }
  put("levelLabel", num(pricedRows.length) + " calls · before and after uniform trim");
  summary.replay = {
    levels,
    capacity,
    example: gpuProfile.example,
    original: base,
    simulated: trimmed,
  };
  const pct = (n) => ((100 * n) / base.pairs).toFixed(1) + "%";
  put("pairRate", pct(base.fits) + " → " + pct(trimmed.fits));
  put(
    "pairStats",
    (gpuProfile.example ? "Example profile" : "Imported profile") +
      " · " +
      num(base.fits) +
      " of " +
      num(base.pairs) +
      " request/sample pairs fit before trimming. " +
      num(trimmed.fits - base.fits) +
      " more fit after trimming.",
  );
  put(
    "sampleStats",
    base.eligible +
      " eligible · " +
      base.blocked +
      " blocked · " +
      base.warming +
      " waiting · " +
      base.unknown +
      " unknown",
  );
  put(
    "missStats",
    base.eligible
      ? num(base.contextMisses) +
          " pairs exceeded context and " +
          num(base.memoryMisses) +
          " more exceeded memory among eligible samples."
      : "No eligible samples. Check policy and sensor availability.",
  );
  $("pairBar").value = base.fits / base.pairs;
}
function setGpu(data, example = false) {
  gpuProfile = data ? { data, example } : null;
  put("gpuError", "");
  render();
}
$("sampleTarget").onchange = showReplay;
$("sampleGpu").onclick = () => setGpu(Meter.readProfile(sampleProfile), true);
$("clearGpu").onclick = () => setGpu(null);
$("openGpu").onclick = () => $("gpuFile").click();
$("gpuFile").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    if (file.size > 131072) throw Error();
    setGpu(Meter.readProfile(await file.text()));
  } catch {
    put(
      "gpuError",
      "Cannot read this profile. Use GPULook v1 JSON up to 128 KiB. Current selection unchanged.",
    );
  }
};
function simulate() {
  showReplay();
  const percent = Number($("trim").value);
  put("pct", percent + "%");
  if ($("save").disabled) {
    $("comparison").hidden = true;
    put("impact", "—");
    for (const id of ["advice", "thresholds", "fitCoverage", "targetMemory"]) put(id, "—");
    for (const id of ["selectResult", "selectDetail", "selectTasks"]) put(id, "—");
    $("selectProgress").value = 0;
    $("applyTrim").disabled = true;
    return;
  }
  const s = Meter.scenario(pricedRows, summary.capacity, percent);
  const { weights, kv, scratch, margin, context, free } = summary.settings;
  s.peakMiB = weights + scratch + margin + (s.trimmedPeak * kv) / 1024;
  s.headroomMiB = free - s.peakMiB;
  s.contextExceeded = s.trimmedPeak > context;
  $("comparison").hidden = false;
  put("budget", "Peak memory · " + num(free) + " MiB available");
  for (const [id, memory, tokens] of [
    ["before", summary.peakMiB, summary.peak],
    ["after", s.peakMiB, s.trimmedPeak],
  ]) {
    const bar = $(id);
    bar.max = Math.max(1, free, summary.peakMiB);
    bar.value = memory;
    bar.style.accentColor = memory > free ? "#b63b2d" : "#4e42bb";
    put(
      id + "Text",
      num(Math.ceil(memory)) +
        " MiB · " +
        (memory > free
          ? num(Math.ceil(memory - free)) + " over"
          : num(Math.floor(free - memory)) + " free") +
        (tokens > context ? " · context exceeded" : ""),
    );
  }
  summary.scenario = s;
  const a = Meter.advise(pricedRows, summary.capacity, Number($("fitTarget").value));
  summary.advisor = a;
  const plan = Meter.selective(pricedRows, summary.capacity, a.target, percent,
    Number($("protect").value ?? 0));
  summary.selective = plan;
  $("selectProgress").max = Math.max(1, pricedRows.length);
  $("selectProgress").value = plan.fit;
  put("selectResult", num(plan.fit) + " of " + num(pricedRows.length) + " fit · " +
    (plan.shortfall ? num(plan.shortfall) + " short of target" : "Target met"));
  put("selectDetail", "Cut " + num(plan.removed) + " tokens across " + num(plan.changed) +
    " calls. Keep " + num(plan.preserved) + " more tokens than trimming every call to its limit. " +
    num(plan.protectedOut) + " calls blocked by the minimum.");
  put("selectTasks", plan.tasks.slice(0, 8).map(g => g.task + ": " + num(g.calls) +
    " calls, " + num(g.tokens) + " tokens").join(" · ") +
    (plan.tasks.length > 8 ? " · More in JSON export" : "") || "No edits needed or possible.");
  const m = Meter.memoryTarget(pricedRows, summary.settings, percent, a.target);
  summary.targetMemory = m;
  put("targetMemory", m ? "At " + percent + "% trim: " + num(m.minimumMiB) +
    " MiB free required (" + num(m.extraMiB) + " MiB short). " +
    (m.contextShortfall ? "Model context also needs " + num(m.contextShortfall) +
      " more tokens." : "Model context is sufficient.") : "No calls selected.");
  const headline = a.minimum === null
    ? "Target out of reach at 60% trim."
    : "Minimum trim: " + a.minimum + "% for at least " + num(a.required) + " calls.";
  put("advice", headline + " At 60%, " + num(a.best) + " of " + num(a.total) +
    " fit. " + num(a.locked) + " exceed capacity even without uncached input.");
  $("applyTrim").disabled = a.minimum === null || percent === a.minimum;
  put("fitCoverage", num(a.priced) + " of " + num(a.total) + " calls priced. " +
    num(a.beyondCeiling) + " would need more than 60% trim. Peak fixed tokens: " + num(a.peakFloor) + ".");
  put("thresholds", a.curve.map(x => x.percent + "% → " + num(x.fit)).join(" · "));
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
$("fitTarget").onchange = simulate;
$("protect").onchange = simulate;
$("applyTrim").onclick = () => {
  if ($("applyTrim").disabled) return;
  $("trim").value = summary.advisor.minimum;
  simulate();
};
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
  let r, all;
  try {
    all = Meter.priceRows(state.rows, prices);
    pricedRows = timeline(all);
    r = Meter.analyze(pricedRows, settings);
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
  const selectedModels = new Set(pricedRows.map(Meter.rateKey));
  summary = {
    scope: {
      provider: $("provider").value || null,
      day: selectedDay || null,
      timeZone: $("zone").value,
      files: state.files || 1,
    },
    source: state.source || "Normalized JSONL",
    skipped: state.skipped || 0,
    demo: state.demo,
    duplicates: state.duplicates,
    settings,
    overrides: Array.from(prices, ([key, rates]) => ({
      modelKey: JSON.parse(key),
      usdPerMillion: rates,
    })).filter((o) => selectedModels.has(JSON.stringify(o.modelKey))),
    ...r,
  };
  simulate();
  const eligible = all.filter(
    (row, i) =>
      state.rows[i].usd === null && Meter.rateKey(row) === $("rateModel").value,
  );
  put(
    "coverage",
    rateInputs.some((el) => !el.validity.valid)
      ? "Invalid rate. Use 0 to 1,000,000."
      : eligible.filter((row) => row.usd !== null).length +
          " of " +
          eligible.length +
          " previously unpriced calls covered for this model.",
  );
  put("mode", state.demo ? "Demo data" : state.source || "Imported data");
  put(
    "meta",
    num(r.calls) +
      " selected calls · " +
      num(r.peak) +
      " tokens in the largest selected request · " +
      state.duplicates +
      " duplicates skipped on import" +
      (state.source
        ? " · " + state.skipped + " incomplete or empty events skipped"
        : ""),
  );
  put("tokens", num(r.tokens));
  put("cached", num(r.cached) + " cache reads · " + num(r.written) + " writes");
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
      timestamp: new Date(Date.UTC(2026, 11, 1 + (i % 8), 12)).toISOString(),
      task: tasks[i % 5],
      provider: "Example",
      model: "Cloud A",
      input: [42000, 18000, 9000, 6000, 1200][i % 5] + i * 17,
      output: 500 + i * 50,
      cached: i % 3 ? 0 : [20000, 8000, 5000, 2400, 1000][i % 5],
      rates: [3, 0.3, 15],
    }),
  );
  state = { ...Meter.parse(lines.join("\n")), demo: true };
  resetRates();
  render();
}
$("open").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const files = Array.from(e.target.files);
  e.target.value = "";
  if (!files.length) return;
  try {
    if (
      files.length > 100 ||
      files.reduce((sum, f) => sum + f.size, 0) > 10485760
    )
      throw Error("Limit of 100 files and 10 MiB combined");
    const parsed = readSession.batch(
      await Promise.all(files.map((f) => f.text())),
      Meter,
    );
    if (!$("save").disabled) {
      state = { ...parsed, files: files.length, demo: false };
      resetRates();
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
  gpuProfile = null;
  put("gpuError", "");
  for (const [id, [, v]] of Object.entries(fields)) $(id).value = v;
  $("protect").value = "0";
  $("sampleTarget").value = "50";
  $("fitTarget").value = "95";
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
