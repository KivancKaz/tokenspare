"""Append only metering fields from a completed chat response to a private log."""
import json
from pathlib import Path


def record(response, *, provider, task, rates=None, path="usage.jsonl"):
    """Accept a dictionary with Chat Completions-style usage counters."""
    usage = response["usage"]
    row = dict(provider=provider, task=task, id=response["id"], model=response["model"],
               input=usage["prompt_tokens"], output=usage["completion_tokens"])
    details = usage.get("prompt_tokens_details") or {}
    if details.get("cached_tokens") is not None:
        row["cached"] = details["cached_tokens"]
    elif rates is not None and rates[0] != rates[1]:
        raise ValueError("Cache count required when input and cached rates differ")
    if rates is not None:
        row["rates"] = rates
    line = json.dumps(row, allow_nan=False)
    with Path(path).open("a", encoding="utf-8") as stream:
        stream.write(line + "\n")
