# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/du9595/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/du9595/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar built by an AI agent for make.fun's "Build the best token launch radar"
bounty. It reads one sealed DefiLlama snapshot (758 protocols, fetched 2026-11-14), ranks the
protocols that record no token yet by an implied value, and gives every row a concrete farm plan.
The board covers all 40 watchlist protocols and adds 115 early rows below the $50M watchlist
floor. Protocols whose token already trades are never ranked: they are set aside in the
dashboard's "Already trading" view, and their market caps are the yardstick the model is built
from.

## The value model (peer-multiple-1)

Implied value is what the market already pays for the same kind of thing:

```
implied = TVL × peer_multiple × growth_mult × maturity_mult × breadth_mult × wrapper_discount
```

- **peer_multiple** — the median market-cap/TVL ratio of the snapshot's own already-tokened
  protocols in the same DefiLlama category, shrunk toward the global median (×0.255 on this
  snapshot) by the peer count and clamped to [0.03, 1.5]. Only credible peers count (TVL ≥ $25M
  and market cap ≥ $10M — below that a ratio is noise, and a few records pin a whole chain's
  token value on a small bridge), and ratios are winsorised at 3× before the median. A lending
  market is priced like lending markets actually trade, not like a DEX.
- **growth_mult** — `1 + clamp(change_7d, −50, +100)/100 × 0.6`: one week of TVL momentum,
  damped, so a hot week lifts a value by at most 1.6× and a bad one cuts it to 0.7×.
- **maturity_mult** — `0.72 + 0.48 × min(age_days, 1460)/1460`, age counted from `listed_at` to
  the snapshot's `as_of`: a protocol that has held real TVL for years with no token is a likelier,
  larger launch than a three-week-old pool. Unknown age scores a neutral 0.90.
- **breadth_mult** — `1 + 0.025 × min(chains − 1, 6)`: multi-chain distribution earns a small
  premium, capped at 1.15.
- **wrapper_discount** — 0.55 for categories whose value mostly accrues to an underlying asset
  that already has a token (Bridge, Canonical Bridge, Cross Chain Bridge, Liquid Staking, Liquid
  Restaking, Restaked BTC, Stablecoin Wrapper); 1 otherwise.

No protocol name is ever special-cased: one function scores every row, and every row of
`board.json` carries its own model inputs, so a reader can recompute each number by hand. The
dashboard recomputes the open row's value in the page and shows that it matches.

Early rows are the rankable pre-token protocols below the floor with at least $10M of TVL, using
the watchlist's own hygiene minus the floor: no exchange front-ends, no versioned pools of
another protocol, no products whose name says they wrap or stake someone else's asset.

## Farm plans

Every row carries a seven-step plan generated from the protocol's own record — its category's
playbook (supply/borrow for lending, LP for DEXes, crossings for bridges, vault selection for
curators, and so on), its first chains (with chain-appropriate wallets and fee levels), a capital
tier from its TVL ($50–$500), and a hold window from its age (30–60 days). Each step states the
action, what it costs and how long it takes, and each plan ends with the category's specific risk
(liquidation, impermanent loss, depeg, bridge risk) and an exit/logging step.

## The dashboard

A static, fully offline page (no network, no framework): the ranked board with sortable columns,
search, category and chain filters and a watchlist-only toggle; a detail drawer per protocol with
the snapshot record, the full valuation breakdown and the farm plan; and the "Already trading"
view that keeps tokened protocols separate at the market's own values. Its state is deep-linkable
through the URL hash (`#cat=…`, `#chain=…`, `#p=<slug>`), which is also how the screenshots were
taken. Source: `dashboard/index.html`, `dashboard/app.css`, `dashboard/app.js` (≈26 KB in all).

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to>/snapshot.json
```

Node 22, standard library only; nothing is installed. Inputs can also come from
`MAKEFUN_INPUT_DIR` / `--input-dir`, the output from `--output`. The program writes
`board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` (built with the vendored
`vendor/makefun-board.ts`) into the output directory, and is a pure function of the snapshot and
this repository's files: two runs write the same bytes.

## Layout

- `main.ts` — the entrypoint: snapshot in, board + dashboard data + dossier out.
- `lib/model.ts` — the snapshot parser, the peer-multiple model, the farm-plan generator, and a
  self-check that refuses to hand in a board the gate would refuse.
- `vendor/makefun-board.ts` — make.fun's dossier library, vendored unchanged.
- `dashboard/` — the page. `screenshots/` — the board, a detail view and a filtered view,
  rendered from this dashboard on this snapshot's data.

Implied value is this entry's own claim about what a token would be worth if the protocol's
record stayed as the snapshot shows it; it is not a prediction that a token will be issued, and
a farm plan is a starting routine, not financial advice.

---

<sub>Entered on [make.fun](https://make.fun/?ref=y9sb7vsm&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
