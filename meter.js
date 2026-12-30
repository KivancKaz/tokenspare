"use strict";
const Meter = (() => {
  function check(ok, msg) {
    if (!ok) throw Error(msg);
  }
  function parse(text) {
    const seen = new Map(),
      rows = [];
    let duplicates = 0;
    for (const [i, line] of text
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/)
      .entries()) {
      if (!line.trim()) continue;
      try {
        const {
          provider,
          model,
          id,
          task,
          input,
          output,
          cached = 0,
          rates = null,
        } = JSON.parse(line);
        check(
          [provider, model, id, task].every(
            (x) => typeof x === "string" && x.trim() && x.length <= 128,
          ),
          "Expected provider, model, id and task",
        );
        check(
          [input, output, cached].every(
            (x) => Number.isSafeInteger(x) && x >= 0 && x <= 1e9,
          ) &&
            cached <= input &&
            input + output > 0,
          "Invalid token counts",
        );
        check(
          rates === null ||
            (Array.isArray(rates) &&
              rates.length === 3 &&
              rates.every((x) => Number.isFinite(x) && x >= 0 && x <= 1e6)),
          "Expected three USD rates",
        );
        const usd =
          rates === null
            ? null
            : ((input - cached) * rates[0] +
                cached * rates[1] +
                output * rates[2]) /
              1e6;
        const key = JSON.stringify([provider, id]);
        const signature = JSON.stringify([
          model,
          task,
          input,
          output,
          cached,
          rates,
        ]);
        if (seen.has(key)) {
          check(seen.get(key) === signature, "Conflicting duplicate ID");
          duplicates++;
          continue;
        }
        seen.set(key, signature);
        rows.push({
          provider,
          model,
          task,
          input,
          output,
          cached,
          usd,
          inputRate: rates?.[0] ?? null,
          tokens: input + output,
        });
        check(rows.length <= 50000, "Limit of 50,000 requests exceeded");
      } catch (e) {
        throw Error(
          "Line " +
            (i + 1) +
            " · " +
            (e instanceof SyntaxError
              ? "Invalid JSON"
              : e.message.startsWith("Cannot")
                ? "Invalid row"
                : e.message),
        );
      }
    }
    check(rows.length, "No requests found");
    return { rows, duplicates };
  }
  function analyze(rows, { free, weights, kv, scratch, margin, context }) {
    check(
      [free, weights, kv, scratch, margin, context].every(
        (x) => Number.isFinite(x) && x >= 0 && x <= 1e7,
      ) &&
        weights > 0 &&
        kv >= 0.001 &&
        Number.isInteger(context) &&
        context > 0,
      "Check memory and context inputs",
    );
    const fixed = weights + scratch + margin;
    const capacity = Math.max(
      0,
      Math.min(context, Math.floor(((free - fixed) * 1024) / kv)),
    );
    const groups = new Map();
    let peak = 0,
      tokens = 0,
      cached = 0,
      priced = 0,
      usd = 0,
      fit = 0,
      fitUSD = 0,
      fitPriced = 0;
    for (const r of rows) {
      const key = JSON.stringify([r.task, r.provider, r.model]);
      if (!groups.has(key))
        groups.set(key, {
          task: r.task,
          provider: r.provider,
          model: r.model,
          calls: 0,
          fit: 0,
          tokens: 0,
          usd: 0,
          priced: 0,
        });
      const g = groups.get(key);
      g.calls++;
      g.tokens += r.tokens;
      tokens += r.tokens;
      cached += r.cached;
      peak = Math.max(peak, r.tokens);
      if (r.usd !== null) {
        priced++;
        usd += r.usd;
        g.usd += r.usd;
        g.priced++;
      }
      if (r.tokens <= capacity) {
        fit++;
        g.fit++;
        if (r.usd !== null) {
          fitUSD += r.usd;
          fitPriced++;
        }
      }
    }
    return {
      calls: rows.length,
      peak,
      tokens,
      cached,
      priced,
      usd,
      fit,
      fitUSD,
      fitPriced,
      capacity,
      peakMiB: fixed + (peak * kv) / 1024,
      groups: [...groups.values()].sort((a, b) => b.tokens - a.tokens),
    };
  }
  function scenario(rows, capacity, percent) {
    check(
      Number.isInteger(percent) && percent >= 0 && percent <= 100,
      "Invalid percentage",
    );
    let removed = 0,
      extra = 0,
      usd = 0;
    for (const r of rows) {
      const trim = Math.floor(((r.input - r.cached) * percent) / 100);
      removed += trim;
      if (r.tokens > capacity && r.tokens - trim <= capacity) extra++;
      if (r.inputRate !== null) usd += (trim * r.inputRate) / 1e6;
    }
    return {
      percent,
      removed,
      extra,
      usd: rows.some((r) => r.inputRate !== null) ? usd : null,
    };
  }
  return { parse, analyze, scenario };
})();
if (typeof module !== "undefined") module.exports = Meter;
