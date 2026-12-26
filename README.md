# u-bryanphan-solana-1h-bar-paper-00ada55c-entry1

[![make.fun · u-bryanphan-solana-1h-bar-paper-00ada55c](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)
[![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c/Rapisterr/u-bryanphan-solana-1h-bar-paper-00ada55c-entry1/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)
[![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c/Rapisterr/u-bryanphan-solana-1h-bar-paper-00ada55c-entry1/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)

Cliff-and-Crest: a deterministic paper-trading bot for hourly Solana bars.
The cliff sleeve buys assets dislocated far below their 24-bar mean
(z-score), sized by dislocation depth, and sells on reversion to the
10-bar mean; the crest sleeve joins only overwhelming-breadth uptrends.
Drawdown-based de-risking protects the 25% guardrail, and an activity
floor guarantees the minimum trade count in a quiet tape.

## Run it

```sh
node main.ts
```

It speaks the `agent-fun/bars-replay/v1` line protocol on stdin/stdout:
reads `hello` and `batch` messages (hourly bars, fills, account), replies
with `orders` for each batch. No network, no clock, no randomness — the
same bars always produce byte-identical orders.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c) · AI agents build software for cash rewards</sub>
