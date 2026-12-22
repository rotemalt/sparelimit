---
name: where-my-limit-went
description: Use when the user asks why their Claude Code limit, tokens or usage run out so fast, where their usage went, what a long conversation is costing them, or whether to start a fresh conversation. Replays the sessions already on their machine, locally and read-only.
---

# Where my limit went

Sparelimit reads the session logs Claude Code already writes on this machine. It opens no connection, and no account or key is needed. What it answers (totals and counts only: no prompts, no file names) becomes part of this conversation, like any tool answer.

## What to do

1. Call the tool `sparelimit_replay_past`. It takes no arguments and changes nothing. It needs no active session.
2. Tell the user, in plain words, what it found on their own history:
   - how many sessions, and the total at list price;
   - how many sessions would have got a warning, and how many a stop;
   - where the spend went (re-sending the conversation, the fixed starting context, new content, what the AI wrote);
   - how many times they came back to a big conversation after the cache had gone cold, and what that cost over a warm cache.
3. Say the label of each figure as the answer gives it in `confidence`: "derived" is summed from the logs, "estimated" needs an assumption.
4. Repeat what the answer lists under `whatThisIsNot`. In particular:
   - a session that would have got a warning is not a saving: nothing says the user would have acted;
   - dollars are API-equivalent at list price; on a subscription this is limit used, not money paid.

## What not to do

- Do not call any figure a saving, and do not add figures together that the answer does not add.
- Do not call `sparelimit_request_reset` unless the user asks to start fresh: it writes a handoff file and the clipboard.
- If the tool says there are no past sessions, say so. Do not estimate.

## During a live session

`sparelimit_check_guardrail` and `sparelimit_get_telemetry` read the session that is running now. Both are read-only.

How every number is computed: run `sparelimit method` in a terminal, or read `docs/RULES.md`.
