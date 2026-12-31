# TokenSpare + LocalLens

**Availability ladder** · Choose Try example under GPULook. For each target from 25% to 100%, see how many calls individually fit often enough before and after uniform trim. A high average across all pairs can hide calls that never fit. The selected row is highlighted. JSON exports include replay.levels. These are historical estimates and do not establish continuous availability.

See which AI tasks use the most tokens and how many requests might fit on one local GPU. Changing the model or available memory recalculates the fit **for each recorded request**. No API key, server or build step.

![TokenSpare demo showing a workload breakdown and LocalLens memory controls](preview.jpg)

## Try it in a minute

1. [Download the project ZIP](https://github.com/KivancKaz/tokenspare/archive/refs/heads/main.zip) and extract it.
2. Open **index.html** in a modern browser. Keep all three JavaScript files beside it.
3. Choose **Import JSONL** and open **example.jsonl**. Two of three calls fit the initial profile. One of those two has a known price.
4. Switch to the small profile. Its 8,192-token context excludes the 8,500-token code review. Smaller weights alone do not guarantee better coverage.
5. Export a JSON summary or click **Load demo** to restore the 32 synthetic calls.

## Replay a GPU availability profile

Open **LocalLens → GPULook replay → Try example**. Move the trim slider or change the model. The replay checks the selected calls against a range of available memory values while the main LocalLens panel uses one fixed Free VRAM value.

To use your own measurements, run this in [GPULook](https://github.com/KivancKaz/gpulook) 0.8.0 or later, before loading the candidate model.

    python -m gpu_sentinel profile --samples 60 --interval 5 --grace 30 --output availability.json

Choose **Import profile** and select the new file. Both `gpulook.v1` and legacy `queueglide.v1` JSON up to 128 KiB is accepted. The selected profile stays active across log imports until **Clear**, **Load demo** or page reload. The exported summary includes combined counts and flags example profiles. It omits the original histogram.

**How to read coverage.** Three requests and five samples produce 15 pairs. If four pairs meet the policy, memory and context limits, coverage is 4/15 (26.7%). Blocked, waiting and unknown samples remain in the denominator. Eligible free memory is rounded down in 256 MiB steps. Context misses are counted first so a pair can only fail once. Requests are compared independently without matching timestamps, modeling concurrency or predicting future availability. The result gives no guarantee about throughput, output quality or financial savings.

No prompt text is needed for replay. For minimal input use the normalized counters format below. Native JSONL files can include conversation text and are parsed locally. Review task labels before sharing summaries.

## Simulate shorter inputs

Move the slider to reduce uncached input by 0–60% per request. TokenSpare rounds down the removed tokens for each call, holds output, cache reads and cache writes fixed and recalculates how many additional calls could fit. Dollar changes use only priced calls. This scenario leaves your logs and prompts unchanged. Quality and actual output length may change if you edit a real prompt.

LocalLens compares the largest original request with the largest simulated request on a shared scale. The peak can move to a different request as you adjust the slider. Memory overflows and model context limits are flagged separately. Set the slider to zero to reproduce the baseline.

## Explore daily usage

Start with **Load demo** and click a day in the eight-day chart. Check which workloads account for that day's tokens, then change the local model to see which requests fit. Click the same day again or choose **All days** to clear the date filter.

- **Tokens** separates standard input, output and cache reads plus writes. Hover over a bar for exact counts. **Calls** shows request volume. **API cost** shows the priced subtotal. A striped bar or asterisk indicates partial pricing. **Unpriced** means no price is available.
- Select a provider to narrow the chart. The selected provider and day apply to the summary, workload breakdown, trim simulation, LocalLens and JSON export. File, skip and duplicate counts describe the whole import. Rate edits apply across the import.
- Dates default to UTC. Choose your browser's time zone to regroup calls around local midnight. Changing provider or time zone clears the day selection. Only recorded dates appear and days can be incomplete.
- Add an optional ISO 8601 `timestamp` such as `"2026-12-01T22:15:00Z"` or `"2026-12-02T01:15:00+03:00"` to each normalized record. These examples represent the same instant. Missing, invalid or offset-free times appear under **Undated**, including the bundled example.

## Import coding sessions

Select **Import JSONL** and choose up to 100 files together (10 MiB combined, 50,000 unique calls). Use one format per file. Different files can use different formats. Each import replaces the current dataset. The parser works in your browser. Keep raw logs private because they can contain prompts, source code and tool output.

| Source | Typical location | How requests are counted |
| --- | --- | --- |
| Claude Code | `~/.claude/projects/` | Assistant usage records keyed by message ID with request ID as fallback. The last snapshot wins. Input includes ordinary tokens, cache writes and cache reads. |
| Codex CLI | `~/.codex/sessions/` | Token count events with last_token_usage. Repeated consecutive cumulative totals are counted once. Reasoning tokens are already included in output. |

Overlapping files are checked within each format using provider and request ID for normalized logs, message ID (or request ID fallback) for Claude Code, and session ID plus cumulative counters for Codex CLI. Matching records count once. Conflicts across files reject the batch and retain the previous dataset. Multi-file Codex imports require `session_meta.id` and cumulative counters. Avoid importing the same activity in both native and normalized formats.

Native sessions start as **Unpriced**. Use the rate editor for known models. Native logs group by tool and model. The parser ignores transcript content, skips events without supported usage and cannot reconstruct missing calls. Codex events without cumulative counters may repeat. These adapters are experimental and tested on synthetic fixtures. They do not track website subscriptions.

## Estimate API costs

Open **Estimate unpriced calls** after importing a file. Choose the exact provider and model, then enter USD per million tokens for standard input, cache reads, output and cache writes. For Claude logs with a duration breakdown, price 5-minute and 1-hour writes independently. Use the unknown-duration field only for the remaining writes. Editing a prompt prefix may invalidate cache hits and increase actual cost.

- Blank means unknown. Enter zero only for a free category. A call counts toward the subtotal only when every category it uses has a rate.
- Rates apply to unpriced rows for the chosen model within this import. The editor preserves explicit row prices. Unknown models remain unpriced.
- The export records the overrides. Clear one model with **Clear model rates**. Loading another file resets all overrides.
- This is an API-equivalent estimate. Subscriptions, tiered rates and tool fees need separate accounting.

## Use your own logs

Supply one completed request per line. The dashboard accepts normalized JSONL up to 10 MiB and 50,000 unique calls. It cannot read subscription counters or automatically inspect other apps.

~~~json
{"provider":"Example","model":"A","task":"Review","id":"req-1","input":8000,"cached":2000,"output":500,"rates":[3,0.3,15]}
~~~

- Input **includes** cache reads (`cached`) and writes (`written`). Both default to zero. Output is the generated token count.
- Rates are illustrative USD per million tokens in the order **standard input, cache read, output**. Append a fourth rate for cache writes when `written` is positive. Supply prices applicable at request time. Omit rates for unknown prices. Totals cover priced rows only.
- Matching provider and request ID pairs are counted once. Conflicting duplicates reject the entire file. Use a distinct provider namespace per account if IDs overlap.
- Exported summaries include task, provider and model labels. Use short aliases and check the export before sharing. Do not import secrets. Closing the tab discards the dashboard state.

### Optional Python collector

For a completed Chat Completions-style response dictionary, add the following after the API call in your own app. Use a single writer per file.

~~~python
from collect import record
record(response, provider="my-api", task="Review", rates=[3, 0.3, 15])
~~~

Import the resulting **usage.jsonl**. The helper appends only labels, request ID, model, usage counters and optional rates. If cached usage is unavailable and cache rates differ, omit rates. Keep private logs outside public repositories.

## Availability target

Load the sample GPULook profile or import a v1 histogram. Select a percentage to see the largest single-call token count supported by at least that fraction of recorded samples. Busy, warming and unknown observations stay in the denominator. The result uses the current model settings, including reserve and context limit. It measures historical availability separately from the share of calls that fit. It does not forecast uninterrupted runtime. Export includes replay.capacity.

## Selective trim

Suppose two calls exceed capacity by 12 and 500 tokens. If only one more call must fit, removing 12 tokens from the first may be sufficient. Set the desired share, use the slider as a per-call ceiling and choose a minimum amount of uncached input to keep. The minimum applies only to the selective plan. A shorter input is left intact.

The planner sorts feasible calls by token deficit and selects only enough to meet the target. Equal deficits use the current row order. When the target is unreachable, the planner maximizes the number that fit. It minimizes removed tokens for equally weighted calls and assumes token counts can be reduced exactly. No prompts are read or modified. The simulation does not evaluate answer quality.

The card compares against trimming every call to the same protected limit. The JSON summary includes task totals and estimated price reduction for selected calls with known input rates. Avoid sharing sensitive task labels. The original uniform slider estimate stays separate.

## Fit target advisor

Open index.html, load the demo and select a share of calls in **Find a fit target**. The advisor finds the smallest whole percentage from 0 through 60 that meets your goal. **Apply to simulation** changes the slider without touching any logs. If the target is unreachable, inspect the counts that need greater reductions and the calls blocked by fixed tokens alone.

At the current slider position, the memory estimate uses the smallest token capacity that covers the target, rounded up to whole MiB after adding the model, reserve and scratch space. The context warning is independent of memory. More VRAM alone cannot resolve an insufficient context window.

The exported summary adds advisor and targetMemory. The curve lists thresholds where the count changes plus the endpoints. Pricing coverage counts calls with a known standard input rate, including a zero rate. Savings only include priced calls. A reduction is hypothetical and may affect quality.

## LocalLens assumptions

Enter **free** GPU memory before loading the candidate model. Optionally run `python gpu.py` on an NVIDIA system with nvidia-smi and copy the free MiB for one card. The three profiles are hypothetical starting points. Replace weights, KV cache cost per token, context ceiling and scratch space with values for your model, quantization and runtime.

~~~text
available MiB = free − weights − scratch − reserve
capacity = min(model context, floor(max(0, available MiB) × 1024 / KV KiB per token))
~~~

A request fits when input plus output stays within capacity. The default 512 MiB reserve is adjustable. This assumes one sequence at a time, full GPU residency and linear KV growth. Different tokenizers, allocations, multimodal input or concurrent work can change results. Test quality and throughput before switching. The price shown for matching calls is their estimated API cost. Local power and hardware costs remain outside this calculation.

## Contribute

Run `node --test test.js test_rounds.js test_selective.js test_capacity.js test_ui.js` with Node 20+ to test the accounting engine. Useful first contributions include a synthetic streaming fixture that counts final usage once, or a measured model profile with runtime version and reproducible settings. Use synthetic inputs only.

[MIT license](LICENSE)
