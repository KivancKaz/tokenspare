"use strict";
const Meter = (() => {
  function check(ok, msg) {
    if (!ok) throw Error(msg);
  }
  // Accept explicit offsets only. Never silently assign the host timezone.
  function instant(value) {
    if (
      typeof value !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(
        value,
      )
    )
      return null;
    const ms = Date.parse(value);
    if (
      !Number.isFinite(ms) ||
      new Date(value.slice(0, 10) + "T00:00:00Z").toISOString().slice(0, 10) !==
        value.slice(0, 10)
    )
      return null;
    return ms;
  }
  function daily(rows, zone) {
    const fmt = new Intl.DateTimeFormat("sv-SE", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const buckets = new Map();
    for (const row of rows) {
      const day = row.time == null ? "Undated" : fmt.format(row.time);
      if (!buckets.has(day))
        buckets.set(day, {
          day,
          calls: 0,
          tokens: 0,
          standard: 0,
          cache: 0,
          output: 0,
          unpricedTokens: 0,
          usd: null,
          priced: 0,
          rows: [],
        });
      const b = buckets.get(day);
      b.rows.push(row);
      b.calls++;
      b.tokens += row.tokens;
      b.cache += row.cached + row.written;
      b.standard += row.input - row.cached - row.written;
      b.output += row.output;
      if (row.usd === null) b.unpricedTokens += row.tokens;
      if (row.usd !== null) {
        b.priced++;
        b.usd = (b.usd ?? 0) + row.usd;
      }
    }
    return [...buckets.values()].sort((a, b) => a.day.localeCompare(b.day));
  }
  function parse(text, keys) {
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
          timestamp,
          provider,
          model,
          id,
          task,
          input,
          output,
          cached = 0,
          written = 0,
          write5m = 0,
          write1h = 0,
          rates = null,
        } = JSON.parse(line);
        check(
          [provider, model, id, task].every(
            (x) => typeof x === "string" && x.trim() && x.length <= 128,
          ),
          "Expected provider, model, id and task",
        );
        check(
          [input, output, cached, written, write5m, write1h].every(
            (x) => Number.isSafeInteger(x) && x >= 0 && x <= 1e9,
          ) &&
            write5m + write1h <= written &&
            cached + written <= input &&
            input + output > 0,
          "Invalid token counts",
        );
        check(
          rates === null ||
            (Array.isArray(rates) &&
              (rates.length === 4 || (!written && rates.length === 3)) &&
              rates.every((x) => Number.isFinite(x) && x >= 0 && x <= 1e6)),
          "Expected input, read, output and (for cache writes) write rates",
        );
        const usd =
          rates === null
            ? null
            : ((input - cached - written) * rates[0] +
                written * (rates[3] ?? 0) +
                cached * rates[1] +
                output * rates[2]) /
              1e6;
        const key = JSON.stringify([provider, id]);
        const time = instant(timestamp);
        const signature = JSON.stringify([
          time,
          model,
          task,
          input,
          output,
          cached,
          written,
          write5m,
          write1h,
          rates,
        ]);
        if (seen.has(key)) {
          check(seen.get(key) === signature, "Conflicting duplicate ID");
          duplicates++;
          continue;
        }
        seen.set(key, signature);
        keys?.push({ key, signature });
        rows.push({
          time,
          provider,
          model,
          task,
          input,
          output,
          cached,
          written,
          write5m,
          write1h,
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
      written = 0,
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
      written += r.written;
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
      written,
      priced,
      usd: priced ? usd : null,
      fit,
      fitUSD: fitPriced ? fitUSD : null,
      fitPriced,
      capacity,
      peakMiB: fixed + (peak * kv) / 1024,
      groups: [...groups.values()]
        .map((g) => ({ ...g, usd: g.priced ? g.usd : null }))
        .sort((a, b) => b.tokens - a.tokens),
    };
  }
  function scenario(rows, capacity, percent) {
    check(
      Number.isInteger(percent) && percent >= 0 && percent <= 100,
      "Invalid percentage",
    );
    let trimmedPeak = 0,
      removed = 0,
      extra = 0,
      usd = 0;
    for (const r of rows) {
      const trim = Math.floor(
        ((r.input - r.cached - r.written) * percent) / 100,
      );
      trimmedPeak = Math.max(trimmedPeak, r.tokens - trim);
      removed += trim;
      if (r.tokens > capacity && r.tokens - trim <= capacity) extra++;
      if (r.inputRate !== null) usd += (trim * r.inputRate) / 1e6;
    }
    return {
      percent,
      trimmedPeak,
      removed,
      extra,
      usd: rows.some((r) => r.inputRate !== null) ? usd : null,
    };
  }
  function rateKey(r) {
    return JSON.stringify([r.provider, r.model]);
  }
  // Never replace explicit event prices. A missing required rate keeps the call unpriced.
  function priceRows(rows, prices) {
    return rows.map((r) => {
      const rates = prices.get(rateKey(r));
      if (r.usd !== null || !rates || r.model === "Unknown") return r;
      const quantities = [
        r.input - r.cached - r.written,
        r.cached,
        r.output,
        r.written - r.write5m - r.write1h,
        r.write5m,
        r.write1h,
      ];
      let usd = 0;
      for (const [i, n] of quantities.entries()) {
        if (!n) continue;
        const rate = rates[i];
        if (!Number.isFinite(rate) || rate < 0 || rate > 1e6) return r;
        usd += n * rate;
      }
      return { ...r, usd: usd / 1e6, inputRate: rates[0] ?? 0 };
    });
  }
  function readProfile(raw) {
    const p = JSON.parse(raw.replace(/^\uFEFF/, ""));
    const count = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 3600;
    const error = "Invalid GPULook profile";
    check(
      ["gpulook.v1", "queueglide.v1"].includes(p?.schema) &&
        Object.keys(p).length === 6 &&
        [p.samples, p.unknown, p.blocked, p.warming].every(count) &&
        p.samples > 0 &&
        Array.isArray(p.bins) &&
        p.bins.length <= p.samples,
      error,
    );
    let total = p.unknown + p.blocked + p.warming,
      last = -1;
    for (const b of p.bins) {
      check(
        Array.isArray(b) &&
          b.length === 2 &&
          Number.isSafeInteger(b[0]) &&
          b[0] > last &&
          b[0] <= 1e7 &&
          b[0] % 256 === 0 &&
          count(b[1]) &&
          b[1] > 0,
        error,
      );
      last = b[0];
      total += b[1];
    }
    check(total === p.samples, error);
    return p;
  }
  // Each selected request is paired with every sample, with no time alignment.
  function replay(rows, p, { weights, kv, scratch, margin, context }, percent) {
    const fixed = weights + scratch + margin;
    const calls = rows
      .map(
        (r) =>
          r.tokens -
          Math.floor(((r.input - r.cached - r.written) * percent) / 100),
      )
      .sort((a, b) => a - b);
    let fits = 0,
      eligible = 0,
      i = 0;
    for (const [free, count] of p.bins) {
      const limit = Math.min(context, Math.floor(((free - fixed) * 1024) / kv));
      while (i < calls.length && calls[i] <= limit) i++;
      fits += i * count;
      eligible += count;
    }
    const over = calls.filter((t) => t > context).length;
    return {
      samples: p.samples,
      blocked: p.blocked,
      warming: p.warming,
      unknown: p.unknown,
      eligible,
      pairs: calls.length * p.samples,
      fits,
      contextMisses: over * eligible,
      memoryMisses: (calls.length - over) * eligible - fits,
    };
  }
  return {
    replay,
    readProfile,
    daily,
    parse,
    analyze,
    scenario,
    rateKey,
    priceRows,
  };
})();
if (typeof module !== "undefined") module.exports = Meter;
