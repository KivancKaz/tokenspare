"use strict";
// One file per session. Extract counters only and leave transcripts out of reports.
function readSession(text, meter, keys) {
  const events = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line, i) => {
      if (!line.trim()) return null;
      try {
        const event = JSON.parse(line);
        if (!event || typeof event !== "object" || Array.isArray(event))
          throw Error();
        return event;
      } catch {
        throw Error("Invalid JSON object on line " + (i + 1));
      }
    })
    .filter(Boolean);
  const codex = (e) =>
    e.type === "event_msg" && e.payload?.type === "token_count";
  const claude = (e) => e.type === "assistant" && e.message?.usage;
  const hasCode = events.some(codex),
    hasClaude = events.some(claude);
  if (!hasCode && !hasClaude) return meter.parse(text, keys);
  if (
    (hasCode && hasClaude) ||
    events.some((e) => e.provider && e.task && e.input !== undefined)
  )
    throw Error("Use one session format per file");
  const rows = new Map();
  const sessionId = events.find((e) => e.type === "session_meta")?.payload?.id;
  if (keys && hasCode && (typeof sessionId !== "string" || !sessionId.trim()))
    throw Error("Multi-file Codex imports require session_meta.id");

  let model = "Unknown",
    duplicates = 0,
    skipped = 0,
    previous = null;
  const count = (n) => {
    if (!Number.isSafeInteger(n) || n < 0)
      throw Error("Invalid session counter");
    return n;
  };
  for (const e of events) {
    const p = e.payload;
    if (e.type === "turn_context") model = p?.model || "Unknown";
    if (codex(e)) {
      const u = p.info?.last_token_usage,
        total = p.info?.total_token_usage;
      if (!u) {
        skipped++;
        continue;
      }
      const key =
        total && Number.isSafeInteger(total.total_tokens)
          ? String(total.total_tokens)
          : total &&
              Number.isSafeInteger(total.input_tokens) &&
              Number.isSafeInteger(total.output_tokens)
            ? total.input_tokens + "/" + total.output_tokens
            : null;
      if (key !== null && key === previous) {
        duplicates++;
        continue;
      }
      previous = key;
      const input = count(u.input_tokens),
        output = count(u.output_tokens);
      if (input + output === 0) {
        skipped++;
        continue;
      }
      if (keys && key === null)
        throw Error("Multi-file Codex imports require cumulative totals");
      keys?.push(JSON.stringify(["codex", sessionId, key]));
      rows.set(rows.size, {
        timestamp: e.timestamp,
        provider: "OpenAI",
        model,
        task: "Codex CLI",
        input,
        output,
        cached: u.cached_input_tokens ?? 0,
      });
    }
    if (claude(e)) {
      const m = e.message,
        u = m.usage,
        id = m.id || e.requestId;
      if (!id || typeof id !== "string") {
        skipped++;
        continue;
      }
      const cached = count(u.cache_read_input_tokens ?? 0);
      const write5m = count(u.cache_creation?.ephemeral_5m_input_tokens ?? 0);
      const write1h = count(u.cache_creation?.ephemeral_1h_input_tokens ?? 0);
      const written = count(u.cache_creation_input_tokens ?? write5m + write1h);
      const input = count(u.input_tokens) + cached + written;
      const output = count(u.output_tokens);
      if (!input && !output) {
        skipped++;
        continue;
      }
      if (rows.has(id)) duplicates++;
      rows.set(id, {
        timestamp: e.timestamp,
        provider: "Anthropic",
        task: "Claude Code",
        model: m.model || "Unknown",
        written,
        write5m,
        write1h,
        input,
        output,
        cached,
      });
    }
  }
  if (!rows.size) throw Error("No supported request counters in session");
  if (hasClaude && keys)
    for (const id of rows.keys()) keys.push(JSON.stringify(["claude", id]));
  const normalized = Array.from(rows.values(), (row, i) =>
    JSON.stringify({ ...row, id: String(i) }),
  ).join("\n");
  return {
    ...meter.parse(normalized),
    duplicates,
    skipped,
    source: hasCode ? "Codex CLI" : "Claude Code",
  };
}
function readBatch(files, meter) {
  if (files.length === 1) return readSession(files[0], meter);
  const seen = new Map(),
    rows = [],
    sources = new Set();
  let duplicates = 0,
    skipped = 0;
  files.forEach((text, index) => {
    const keys = [];
    try {
      const part = readSession(text, meter, keys);
      duplicates += part.duplicates;
      skipped += part.skipped || 0;
      sources.add(part.source || "Normalized JSONL");
      part.rows.forEach((row, i) => {
        const id = JSON.stringify([
          part.source || "normalized",
          part.source ? keys[i] : keys[i].key,
        ]);
        const signature = part.source ? JSON.stringify(row) : keys[i].signature;
        if (seen.has(id)) {
          if (seen.get(id) !== signature)
            throw Error("Conflicting overlapping records");
          duplicates++;
          return;
        }
        seen.set(id, signature);
        rows.push(row);
        if (rows.length > 50000)
          throw Error("Limit of 50,000 requests exceeded");
      });
    } catch (err) {
      throw Error("File " + (index + 1) + " · " + err.message);
    }
  });
  if (!rows.length) throw Error("No requests found");
  return { rows, duplicates, skipped, source: [...sources].join(" + ") };
}
readSession.batch = readBatch;
if (typeof module !== "undefined") module.exports = readSession;
