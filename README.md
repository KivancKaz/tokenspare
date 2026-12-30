# TokenSpare + LocalLens

See which AI tasks use the most tokens and how many requests might fit on one local GPU. Changing the model or available memory recalculates the fit **for each recorded request**. No API key, server or build step.

![TokenSpare demo showing a workload breakdown and LocalLens memory controls](preview.jpg)

## Try it in a minute

1. [Download the project ZIP](https://github.com/KivancKaz/tokenspare/archive/refs/heads/main.zip) and extract it.
2. Open **index.html** in a modern browser. Keep all three JavaScript files beside it.
3. Choose **Import JSONL** and open **example.jsonl**. Two of three calls fit the initial profile. One of those two has a known price.
4. Switch to the small profile. Its 8,192-token context excludes the 8,500-token code review. Smaller weights alone do not guarantee better coverage.
5. Export a JSON summary or click **Load demo** to restore the 32 synthetic calls.

## Simulate shorter inputs

Move the slider to reduce uncached input by 0–60% per request. TokenSpare rounds down the removed tokens for each call, holds output, cache reads and cache writes fixed and recalculates how many additional calls could fit. Dollar changes use only priced calls. This scenario leaves your logs and prompts unchanged. Quality and actual output length may change if you edit a real prompt.

LocalLens compares the largest original request with the largest simulated request on a shared scale. The peak can move to a different request as you adjust the slider. Memory overflows and model context limits are flagged separately. Set the slider to zero to reproduce the baseline.

## Import a coding session

Select **Import JSONL** and choose one local session file up to 10 MiB. Each import replaces the current dataset. The parser works in your browser. Keep raw logs private because they can contain prompts, source code and tool output.

| Source | Typical location | How requests are counted |
| --- | --- | --- |
| Claude Code | `~/.claude/projects/` | Assistant usage records keyed by message ID with request ID as fallback. The last snapshot wins. Input includes ordinary tokens, cache writes and cache reads. |
| Codex CLI | `~/.codex/sessions/` | Token count events with last_token_usage. Repeated consecutive cumulative totals are counted once. Reasoning tokens are already included in output. |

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

## LocalLens assumptions

Enter **free** GPU memory before loading the candidate model. Optionally run `python gpu.py` on an NVIDIA system with nvidia-smi and copy the free MiB for one card. The three profiles are hypothetical starting points. Replace weights, KV cache cost per token, context ceiling and scratch space with values for your model, quantization and runtime.

~~~text
available MiB = free − weights − scratch − reserve
capacity = min(model context, floor(max(0, available MiB) × 1024 / KV KiB per token))
~~~

A request fits when input plus output stays within capacity. The default 512 MiB reserve is adjustable. This assumes one sequence at a time, full GPU residency and linear KV growth. Different tokenizers, allocations, multimodal input or concurrent work can change results. Test quality and throughput before switching. The price shown for matching calls is their estimated API cost. Local power and hardware costs remain outside this calculation.

## Contribute

Run `node --test test.js` with Node 20+ to test the accounting engine. Useful first contributions include a synthetic streaming fixture that counts final usage once, or a measured model profile with runtime version and reproducible settings. Use synthetic inputs only.

[MIT license](LICENSE)
