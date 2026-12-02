# A finding: where one person's AI coding limit went

**Read on 2026-12-02 from 330 Claude Code sessions on one machine, one person, one account.** Every figure comes from a command you can run on your own logs. Yours will differ, and these will change as the author keeps working. Dollars are API-equivalent at list price: on a subscription they show size and share of the limit, not an invoice.

## What was found

| Finding | Number | Label | Command |
| :--- | :--- | :--- | :--- |
| Total spend, all sessions | $7,258.87 | derived | `sparelimit replay --all` |
| Spend that was re-sending the conversation on every message | 54% ($3,927.81) | derived | `sparelimit replay --all` |
| Of that, the fixed starting context (system prompt, tools, memory) | 10% of all spend ($722.31) | derived | `sparelimit replay --all` |
| Adding new content to the conversation | 31% ($2,229.85) | derived | `sparelimit replay --all` |
| What the AI writes | 15% ($1,097.07) | derived | `sparelimit replay --all` |
| Coming back to a big conversation after the cache had gone cold | 259 times, $933.86 more than a warm cache would have cost | derived | `sparelimit replay --all` |
| Saving if every long session (243 of them) had been reset at 60% of the window | about 10% of spend (range $527.61 to $807.97) | **estimated** | `sparelimit replay --all` |
| Saving if each cold return had been a fresh start with a short handoff | about 10.3% of spend ($749.87) | **estimated** | `sparelimit replay --all` |

In one sentence: most of what the limit was spent on was not new work but the same conversation being read again, and a large part of that was after the cache had expired.

## How to check it on your own logs

```bash
git clone https://github.com/rotemalt/sparelimit.git
cd sparelimit
node sparelimit.mjs replay --all
```

Nothing is sent anywhere. If you have no Claude Code logs, it says so and says what to do next. How each figure is computed, and what the three labels mean: `node sparelimit.mjs method`. The rules are in [RULES.md](RULES.md) (rules version 1).

## What is weak

- **One machine, one person, one account type.** Nothing here says what your numbers are. It is a way to look at your own.
- **The two savings are models, not results.** They assume you would have acted on the warning, that the fresh start would have been clean, and about 25,000 tokens read again afterwards (the 10% and the 10.3% are different models of the same spend: they overlap and must not be added).
- **The 10% has a wide range** ($527.61 to $807.97), because it depends on how much has to be re-read after each reset. That assumption is measured on real shrinks by `sparelimit rebuild`, and is not yet supported by enough of them (see the methodology page).
- **Cold-cache cost is derived, but "cold" depends on a cache lifetime** the logs show only indirectly. All 259 returns in this run were more than an hour after the previous message.
- **List price is not what was billed.** On a subscription, the dollars are a measure of size, not of money paid.
- **It was re-run on a growing set, and the prices changed once.** A run on 2026-11-26 read 250 sessions and gave $5,941.99 and 221 cold returns. The newer sessions are part of the difference; the rest is the price list, refreshed on 2026-12-02, which now has a model that was priced at the default model's rates before. Figures from different days are not comparable without saying so.
- **Spent after the first stop** ($1,532.17 in this run) is money spent later in those sessions. It is not a saving, and the tool says so.

## What this does not show

It does not show that any tool, this one included, would have saved this money. It shows where the limit went in one person's logs, and how to look at your own.
