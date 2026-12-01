// Token Launch Radar — the valuation model and farm-plan generator.
//
// One sealed DefiLlama snapshot in, one ranked board out. The board covers every slug on the
// snapshot's watchlist (the floor, never the ceiling) and adds the strongest pre-token protocols
// below the floor: the early rows a radar exists to find. A protocol is pre-token when its record
// carries no token (no market cap, no CoinGecko id, no symbol). Protocols whose token already
// trades are never ranked here: they are set aside as the live set, and their market caps are the
// yardstick the model is built from.
//
// THE MODEL — implied value is what the market already pays for the same kind of thing.
//
//   implied = TVL x peer_multiple x growth_mult x maturity_mult x breadth_mult x wrapper_discount
//
//   peer_multiple    the median market-cap / TVL ratio of the snapshot's own already-tokened
//                    protocols in the same DefiLlama category, shrunk toward the global median
//                    (0.255 on this snapshot) by the peer count, then clamped to [0.03, 1.5]. A
//                    lending market is priced like lending markets actually trade, not like a DEX.
//                    Only credible peers count (TVL >= $25M and market cap >= $10M: below that a
//                    ratio is noise, and a few snapshot records pin a whole chain's token value
//                    on a small bridge), and ratios are winsorised at 3x before the median.
//   growth_mult      1 + clamp(change_7d, -50, +100) / 100 x 0.6: one week of TVL momentum,
//                    damped, so a hot week lifts a value by at most 1.6x and a bad one cuts it
//                    to 0.7x. Momentum is evidence, not the story.
//   maturity_mult    0.72 + 0.48 x min(age_days, 1460) / 1460: a protocol that has held real TVL
//                    for years with no token is a likelier, larger launch than a three-week-old
//                    pool. Age is counted from listed_at to the snapshot's as_of. Unknown age
//                    scores a neutral 0.90.
//   breadth_mult     1 + 0.025 x min(chains - 1, 6): multi-chain distribution is worth a small
//                    premium, capped at 1.15.
//   wrapper_discount 0.55 for categories whose value mostly accrues to an underlying asset that
//                    already has a token (bridges, liquid staking/restaking, BTC and stablecoin
//                    wrappers); 1 otherwise.
//
// No protocol name is ever special-cased: the same function scores every row, and every row of
// board.json carries its own inputs so a reader can recompute the number by hand.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, stated in the dashboard so the page can recompute every row. */
export interface ModelConstants {
  shrink_k: number;
  multiple_floor: number;
  multiple_cap: number;
  peer_min_tvl_usd: number;
  peer_min_mcap_usd: number;
  ratio_winsor_cap: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_base: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_mult: number;
  breadth_step: number;
  breadth_max_extra_chains: number;
  wrapper_discount: number;
}

export const MODEL: ModelConstants = {
  shrink_k: 6,
  multiple_floor: 0.03,
  multiple_cap: 1.5,
  peer_min_tvl_usd: 25_000_000,
  peer_min_mcap_usd: 10_000_000,
  ratio_winsor_cap: 3,
  growth_weight: 0.6,
  growth_floor: -50,
  growth_cap: 100,
  maturity_base: 0.72,
  maturity_range: 0.48,
  maturity_days: 1460,
  unknown_age_mult: 0.9,
  breadth_step: 0.025,
  breadth_max_extra_chains: 6,
  wrapper_discount: 0.55,
};

/** The model's version label, named in the dashboard and the README. */
export const MODEL_VERSION = 'peer-multiple-1';

/** Early rows: rankable pre-token protocols below the watchlist floor at or above this TVL. */
export const EARLY_MIN_TVL = 10_000_000;

/** How many already-tokened protocols the dashboard's live view carries, by market cap. */
export const LIVE_ROWS = 24;

/** Categories whose economics mostly belong to an underlying, already-tokened asset. */
export const WRAPPER_CATEGORIES: ReadonlySet<string> = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'Stablecoin Wrapper',
]);

/** The per-row model breakdown board.json carries, so every number can be recomputed. */
export interface ModelBreakdown {
  peer_multiple: number;
  peer_count: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  wrapper_discount: number;
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  token_status: 'pre-token';
  implied_value_usd: number;
  model: ModelBreakdown;
  farm_steps: string[];
}

/** The dashboard's compact view of one board row (farm plan included: the detail view shows it). */
export interface RadarRow extends BoardRow {}

/** An already-tokened protocol, set aside: the market's own value, never a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
}

/** Everything the dashboard renders. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  global_peer_multiple: number;
  stats: {
    protocols: number;
    pre_token: number;
    already_trading: number;
    watchlist: number;
    board_rows: number;
    early_rows: number;
  };
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Whole days from listed_at to as_of, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/**
 * Whether a pre-token protocol may be ranked as an early row: the watchlist's own hygiene,
 * minus the TVL floor. Exchange front-ends, versioned pools of another protocol and products
 * whose name says they wrap or stake someone else's asset are left out; the watchlist itself
 * is always covered in full regardless (see buildBoard).
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    p.category !== 'CEX' &&
    !VERSIONED.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name) &&
    !WRAPPED_WORD.test(p.name)
  );
}

function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Market-cap / TVL ratios of the snapshot's tokened protocols, overall and per category. */
export interface PeerStats {
  globalMultiple: number;
  byCategory: Map<string, { multiple: number; count: number }>;
}

export function peerStats(snapshot: Snapshot, model: ModelConstants = MODEL): PeerStats {
  const global: number[] = [];
  const perCat = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    // Credible peers only: a ratio means something only when both sides of it are real size.
    if (p.tvl_usd < model.peer_min_tvl_usd || p.mcap_usd < model.peer_min_mcap_usd) continue;
    const ratio = Math.min(model.ratio_winsor_cap, p.mcap_usd / p.tvl_usd);
    global.push(ratio);
    const key = p.category ?? '';
    const arr = perCat.get(key);
    if (arr) arr.push(ratio);
    else perCat.set(key, [ratio]);
  }
  global.sort((a, b) => a - b);
  const globalMultiple = median(global);
  const byCategory = new Map<string, { multiple: number; count: number }>();
  for (const [key, arr] of perCat) {
    arr.sort((a, b) => a - b);
    const catMedian = median(arr);
    const shrunk = (arr.length * catMedian + model.shrink_k * globalMultiple) / (arr.length + model.shrink_k);
    byCategory.set(key, {
      multiple: Math.min(model.multiple_cap, Math.max(model.multiple_floor, shrunk)),
      count: arr.length,
    });
  }
  return { globalMultiple, byCategory };
}

/** The peer multiple one protocol is priced with, and how many tokened peers stand behind it. */
function peerMultipleFor(p: SnapshotProtocol, peers: PeerStats, model: ModelConstants): { multiple: number; count: number } {
  const hit = peers.byCategory.get(p.category ?? '');
  if (hit) return hit;
  return {
    multiple: Math.min(model.multiple_cap, Math.max(model.multiple_floor, peers.globalMultiple)),
    count: 0,
  };
}

/** One protocol's implied value and the multipliers that produced it. */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  peers: PeerStats,
  model: ModelConstants = MODEL,
): { implied: number; age: number | null; breakdown: ModelBreakdown } {
  const age = ageDays(asOf, p.listed_at);
  const { multiple, count } = peerMultipleFor(p, peers, model);
  const rawGrowth = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0;
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const maturityMult =
    age === null
      ? model.unknown_age_mult
      : model.maturity_base + (Math.min(age, model.maturity_days) / model.maturity_days) * model.maturity_range;
  const breadthMult = 1 + model.breadth_step * Math.min(Math.max(p.chains.length - 1, 0), model.breadth_max_extra_chains);
  const discount = p.category !== null && WRAPPER_CATEGORIES.has(p.category) ? model.wrapper_discount : 1;
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * maturityMult * breadthMult * discount));
  return {
    implied,
    age,
    breakdown: {
      peer_multiple: round4(multiple),
      peer_count: count,
      growth_pct: growthPct,
      growth_multiplier: round4(growthMult),
      maturity_multiplier: round4(maturityMult),
      breadth_multiplier: round4(breadthMult),
      wrapper_discount: discount,
    },
  };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const peers = peerStats(snapshot, model);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, covered in full, whatever the hygiene filter says.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: rankable pre-token protocols below the floor, down to EARLY_MIN_TVL.
  for (const p of snapshot.protocols) {
    if (chosen.has(p.slug)) continue;
    if (p.tvl_usd >= snapshot.floor_usd) continue;
    if (p.tvl_usd < EARLY_MIN_TVL) continue;
    if (!isRankable(p)) continue;
    chosen.set(p.slug, p);
  }
  const watchlist = new Set(snapshot.watchlist);
  const scored = [...chosen.values()].map((p) => {
    const { implied, age, breakdown } = impliedValue(p, snapshot.as_of, peers, model);
    return { p, implied, age, breakdown };
  });
  scored.sort(
    (a, b) =>
      b.implied - a.implied ||
      b.p.tvl_usd - a.p.tvl_usd ||
      (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.age,
    on_watchlist: watchlist.has(s.p.slug),
    token_status: 'pre-token' as const,
    implied_value_usd: s.implied,
    model: s.breakdown,
    farm_steps: farmSteps(s.p, s.age),
  }));
}

// ---------------------------------------------------------------- farm plans
//
// Every plan is generated from the protocol's own record — its category's playbook, its first
// chains, a capital tier from its TVL, a hold window from its age — so two protocols never get
// the same plan unless their records genuinely call for the same actions. Each step states the
// action, what it costs and how long it takes. Wording variants are picked by a stable hash of
// the slug, so the program writes the same bytes on every run.

/** A stable 32-bit hash of a slug, for deterministic wording choices. */
function slugHash(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

interface ChainClass {
  wallet: string;
  gas: string;
  kind: 'evm' | 'solana' | 'other';
}

const L2_CHAINS = new Set([
  'Arbitrum', 'Base', 'Optimism', 'Polygon', 'zkSync Era', 'Linea', 'Scroll', 'Mantle', 'Blast',
  'Mode', 'Ink', 'Soneium', 'Unichain', 'Berachain', 'Monad', 'Sonic', 'Avalanche', 'BSC', 'Binance',
  'Gnosis', 'Celo', 'Fantom', 'opBNB', 'Taiko', 'Zircuit', 'World Chain', 'Abstract', 'Corn',
  'Plume Mainnet', 'Robinhood Chain', 'Pharos', 'Flare', 'Stellar',
]);

function chainClass(chain: string): ChainClass {
  if (chain === 'Solana') return { wallet: 'a Solana wallet such as Phantom', gas: 'under $0.05', kind: 'solana' };
  if (chain === 'Ethereum') return { wallet: 'an EVM wallet such as Rabby or MetaMask', gas: '$6-15 on Ethereum mainnet', kind: 'evm' };
  if (chain === 'Tron') return { wallet: 'a Tron wallet such as TronLink', gas: '$1-3 in TRX', kind: 'other' };
  if (chain === 'Bitcoin') return { wallet: 'a Bitcoin wallet such as Xverse', gas: '$1-5', kind: 'other' };
  if (L2_CHAINS.has(chain)) return { wallet: 'an EVM wallet such as Rabby or MetaMask', gas: '$0.05-1 on this chain', kind: 'evm' };
  return { wallet: 'the wallet the protocol\u2019s own app supports', gas: '$0.50-3', kind: 'other' };
}

/** How much capital one qualifying position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 500;
  if (p.tvl_usd >= 250_000_000) return 250;
  if (p.tvl_usd >= 50_000_000) return 150;
  if (p.tvl_usd >= 10_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols earn a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 540) return 45;
  return 30;
}

interface Playbook {
  core: (p: SnapshotProtocol, cap: number, chain: string) => string;
  deepen: (p: SnapshotProtocol, cap: number, chain: string) => string;
  risk: string;
}

const usd = (n: number): string => `$${n.toLocaleString('en-US')}`;

const PLAYBOOKS: { match: (c: string) => boolean; book: Playbook }[] = [
  {
    match: (c) => c === 'uncollateralized lending',
    book: {
      core: (p, cap, chain) => `Apply for a borrower or lender slot in one of ${p.name}'s credit pools on ${chain} and fund it with ${usd(cap)} of USDC once approved.`,
      deepen: (p, cap) => `Keep the loan book position through one full credit cycle and roll it once instead of withdrawing at the first maturity.`,
      risk: 'Uncollateralised credit can default in full: size this as money you can lose and read the pool\u2019s underwriter notes first.',
    },
  },
  {
    match: (c) => c.includes('lend'),
    book: {
      core: (p, cap, chain) => `Supply ${usd(cap)} of USDC (or the chain's native stable) to ${p.name}'s main lending market on ${chain} and leave the supply position open.`,
      deepen: (p, cap) => `Borrow no more than 30% against the supply, hold the borrowed stable for a week, then repay in full so the wallet shows both sides of the market.`,
      risk: 'Watch the health factor weekly: keep it above 2.0 so a volatile week cannot liquidate the position.',
    },
  },
  {
    match: (c) => c.includes('cdp') || c.includes('dual-token') || c.includes('algo-stable') || c.includes('stablecoin issuer'),
    book: {
      core: (p, cap, chain) => `Deposit ${usd(cap)} of collateral (ETH or a liquid staking token) into a ${p.name} vault on ${chain} and mint its stablecoin at a conservative 200%+ collateral ratio.`,
      deepen: (p) => `Put half the minted stablecoin into the protocol's own stability or liquidity pool and keep the vault open through two weekly checks.`,
      risk: 'Liquidation is the whole game here: keep the collateral ratio above 200% and top up after any 10% drop in the collateral asset.',
    },
  },
  {
    match: (c) => c.includes('dex'),
    book: {
      core: (p, cap, chain) => `Provide ${usd(cap)} of liquidity to ${p.name}'s busiest pool on ${chain} (a stable pair if one exists, otherwise the main ETH pair) and keep the LP position open.`,
      deepen: (p) => `Claim and re-deposit the trading fees once, and make two small swaps through the same pool in different weeks so the wallet is a user, not just a vault.`,
      risk: 'Impermanent loss is real in volatile pairs: prefer the stable pair, and rebalance if the position drifts more than 20% from its entry mix.',
    },
  },
  {
    match: (c) => c.includes('bridge'),
    book: {
      core: (p, cap, chain) => `Bridge ${usd(cap)} of USDC through ${p.name} to ${chain}, then use the bridged funds in one app on the far side instead of bridging straight back.`,
      deepen: (p) => `Repeat the crossing in the opposite direction two weeks later and vary the amount, so the wallet builds a history of real transfers, not one round trip.`,
      risk: 'Bridge contracts are a top exploit target: split any larger amount into two transfers a day apart and verify the destination address on the official page.',
    },
  },
  {
    match: (c) => c.includes('liquid staking') || c.includes('staking pool'),
    book: {
      core: (p, cap, chain) => `Stake ${usd(cap)} of the native asset through ${p.name} on ${chain} and hold the liquid staking receipt token in the same wallet.`,
      deepen: (p) => `Put half the receipt token to work in a lending market or DEX pool that the protocol itself lists, keeping the other half unstaked-in-wallet as proof of holding.`,
      risk: 'The receipt token can trade at a discount in stress: never borrow aggressively against it and keep the unstake queue time in mind before you need the funds.',
    },
  },
  {
    match: (c) => c.includes('restak') || c.includes('collateral markets'),
    book: {
      core: (p, cap, chain) => `Deposit ${usd(cap)} of ETH or a major liquid staking token into ${p.name} on ${chain} and hold the restaked position through the current points season.`,
      deepen: (p) => `Opt the position into one additional operator or service the protocol offers, and restake any receipt token it issues instead of selling it.`,
      risk: 'Restaking adds slashing risk on top of the base asset: read which operators secure the position and avoid the highest-yield, least-known ones.',
    },
  },
  {
    match: (c) => c.includes('risk curator') || c.includes('capital allocator'),
    book: {
      core: (p, cap, chain) => `Deposit ${usd(cap)} of USDC into one of ${p.name}'s curated vaults on ${chain}, choosing the vault with the longest track record rather than the highest APY.`,
      deepen: (p) => `Split a second, smaller deposit into a vault on a different chain the curator runs, so the wallet shows up in more than one of its markets.`,
      risk: 'A curator vault is only as good as its risk calls: check the vault\u2019s market list and caps before depositing, and avoid vaults concentrated in one illiquid market.',
    },
  },
  {
    match: (c) => c.includes('derivative') || c.includes('perpetual'),
    book: {
      core: (p, cap, chain) => `Deposit ${usd(cap)} of USDC as margin on ${p.name} (${chain}) and open one small position hedged against a spot holding, so the account trades without directional gambling.`,
      deepen: (p) => `Trade on three separate days in small size and leave a resting limit order overnight once: consistent flow is what these programs count.`,
      risk: 'Leverage liquidates fast: keep leverage at 2x or under and the margin ratio comfortably above the maintenance line at all times.',
    },
  },
  {
    match: (c) => c.includes('option'),
    book: {
      core: (p, cap, chain) => `Deposit ${usd(cap)} into one of ${p.name}'s option vaults on ${chain} at the start of a weekly epoch and let the epoch run to expiry.`,
      deepen: (p) => `Roll the deposit into a second epoch in a different vault (a call and a put side across the month) instead of withdrawing after one week.`,
      risk: 'Option vaults can lose principal in trending weeks: treat the deposit as risk capital and never roll a losing vault up in size to chase it back.',
    },
  },
  {
    match: (c) => c.includes('prediction'),
    book: {
      core: (p, cap, chain) => `Fund a ${p.name} account on ${chain} with ${usd(cap)} and place small positions in three different markets you can actually follow.`,
      deepen: (p) => `Trade in at least three separate weeks and settle one position to completion, so the account shows a full cycle of use.`,
      risk: 'Prediction positions can go to zero: keep each market under a fifth of the funded amount.',
    },
  },
  {
    match: (c) => c.includes('rwa'),
    book: {
      core: (p, cap, chain) => `Complete ${p.name}'s onboarding or KYC if it asks, then subscribe ${usd(cap)} to its flagship tokenised asset on ${chain} and hold it.`,
      deepen: (p) => `Use the asset where the protocol allows — as collateral or in its secondary pool — once, and keep the position through one full yield or coupon period.`,
      risk: 'Redemption windows and issuer risk rule here: read the exit terms before subscribing and never deposit money you may need inside the lock period.',
    },
  },
  {
    match: (c) => c.includes('basis'),
    book: {
      core: (p, cap, chain) => `Deposit ${usd(cap)} of USDC into ${p.name}'s basis-trade vault on ${chain} and hold the vault share through a full funding cycle.`,
      deepen: (p) => `Add a second smaller deposit after a negative-funding week instead of withdrawing: staying in through the bad weeks is the behaviour these vaults reward.`,
      risk: 'Funding can stay negative longer than a month: check the vault\u2019s recent APY trend, not just its headline number, before adding.',
    },
  },
  {
    match: (c) => c.includes('leveraged farm') || c === 'farm',
    book: {
      core: (p, cap, chain) => `Open a ${usd(cap)} leveraged farming position on ${p.name} (${chain}) at the lowest leverage tier, in the pool with the deepest liquidity.`,
      deepen: (p) => `Harvest and re-compound the rewards twice, two weeks apart, and keep the position\u2019s debt ratio in the safest third of its range.`,
      risk: 'Leveraged farms liquidate on price moves, not just time: set a calendar check twice a week and close early if the debt ratio climbs.',
    },
  },
  {
    match: (c) => c.includes('yield'),
    book: {
      core: (p, cap, chain) => `Deposit ${usd(cap)} of USDC into ${p.name}'s main vault on ${chain} and keep the vault shares in the wallet.`,
      deepen: (p) => `After two weeks, move a third of the position into a second vault with a different strategy so the wallet is active across the product set.`,
      risk: 'Vault APY is a strategy, not a promise: read what the vault actually holds and avoid any vault whose yield source is not explained on its page.',
    },
  },
  {
    match: (c) => c.includes('index'),
    book: {
      core: (p, cap, chain) => `Buy and hold ${usd(cap)} of ${p.name}'s flagship index token on ${chain}.`,
      deepen: (p) => `Add a small second purchase a month later and vote or delegate once if the index carries governance, so the wallet is a holder with a history.`,
      risk: 'An index is its components: skim the current composition before buying and avoid indexes concentrated in one illiquid token.',
    },
  },
  {
    match: (c) => c.includes('launchpad'),
    book: {
      core: (p, cap, chain) => `Hold the qualifying balance ${p.name} asks for on ${chain} (about ${usd(cap)} of value) and register for the next sale window it opens.`,
      deepen: (p) => `Take part in one sale at a small size and hold the allocation instead of flipping it on day one.`,
      risk: 'Launchpad allocations are illiquid and often locked: only commit money that can sit through the vesting schedule.',
    },
  },
  {
    match: (c) => c.includes('insurance'),
    book: {
      core: (p, cap, chain) => `Buy ${usd(cap)} of cover from ${p.name} on ${chain} against a position you actually hold, or stake into its cover pool if you prefer the underwriting side.`,
      deepen: (p) => `Renew or extend the cover once so the wallet shows a second term, and keep the policy NFT or receipt in the wallet.`,
      risk: 'Read the exclusions before paying: cover that excludes the failure you fear is worth nothing.',
    },
  },
  {
    match: (c) => c.includes('payment') || c.includes('card'),
    book: {
      core: (p, cap) => `Open a ${p.name} account, complete its verification, fund it with ${usd(cap)} and make one real payment or card purchase.`,
      deepen: (p) => `Use it for two or three ordinary payments across different weeks, the pattern of a genuine user rather than a one-off signup.`,
      risk: 'Keep balances small on any custodial payment app and withdraw anything you do not plan to spend.',
    },
  },
  {
    match: (c) => c.includes('privacy'),
    book: {
      core: (p, cap, chain) => `Make one shielded deposit of about ${usd(cap)} into ${p.name} on ${chain} from your farming wallet.`,
      deepen: (p) => `Withdraw to a fresh address after at least a week, in a different amount pattern than the deposit, and then use the funds normally.`,
      risk: 'Privacy pools carry regulatory and counterparty risk that varies by jurisdiction: check it is lawful for you before depositing anything.',
    },
  },
  {
    match: (c) => c === 'chain',
    book: {
      core: (p, cap, chain) => `Bridge ${usd(cap)} to ${p.name}'s chain and use two or three of its native apps (a DEX swap and a lending deposit cover most programs) in the first week.`,
      deepen: (p) => `Keep a small gas balance and make one transaction a week for a month: chain-level programs count active weeks, not one busy day.`,
      risk: 'New chains have thin bridges and thinner liquidity: move a test amount first and keep most funds on established chains.',
    },
  },
  {
    match: (c) => c.includes('ai'),
    book: {
      core: (p, cap, chain) => `Deposit ${usd(cap)} into ${p.name}'s main agent vault or staking program on ${chain} and hold the position.`,
      deepen: (p) => `Interact with one of the protocol's agents or models directly (a task, a query or a trade it routes) so the wallet is a user of the product, not only a depositor.`,
      risk: 'AI-labelled vaults vary wildly in substance: check what the strategy actually does before depositing more than the starter amount.',
    },
  },
  {
    match: (c) => c.includes('locker'),
    book: {
      core: (p, cap, chain) => `Lock a small position (about ${usd(cap)} of value) through ${p.name} on ${chain} for a mid-length term rather than the maximum.`,
      deepen: (p) => `Renew or extend the lock once before it expires so the wallet shows an ongoing relationship with the locker.`,
      risk: 'Locked means locked: never lock funds with a deadline of their own, and double-check the unlock date before confirming.',
    },
  },
  {
    match: (c) => c.includes('synthetic') || c.includes('reserve'),
    book: {
      core: (p, cap, chain) => `Deposit ${usd(cap)} of collateral with ${p.name} on ${chain} and mint or stake into its synthetic or reserve asset at a conservative ratio.`,
      deepen: (p) => `Hold through one rebase or funding period and add a small top-up afterwards rather than exiting at the first wobble.`,
      risk: 'Synthetic and reserve designs can depeg violently: keep the position small and watch the peg daily while it is open.',
    },
  },
];

const FALLBACK: Playbook = {
  core: (p, cap, chain) => `Deposit ${usd(cap)} of USDC into ${p.name}'s main product on ${chain} and keep the position open.`,
  deepen: (p) => `Make one more deposit or product action in a later week so the wallet shows repeat use, not a single visit.`,
  risk: 'Start at the smallest size that counts and read the protocol\u2019s own docs page before adding: unaudited or brand-new contracts are the main way farmers lose money.',
};

function playbookFor(p: SnapshotProtocol): Playbook {
  const c = (p.category ?? '').toLowerCase();
  for (const entry of PLAYBOOKS) if (entry.match(c)) return entry.book;
  return FALLBACK;
}

/**
 * One protocol's farm plan: six steps, each an action with its cost and its time, generated from
 * the protocol's own category, chains, TVL and age.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const book = playbookFor(p);
  const cap = capitalFor(p);
  const hold = holdDaysFor(age);
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const cc = chainClass(chain);
  const h = slugHash(p.slug);
  const setupVariants = [
    `Set up one fresh wallet for this farm (${cc.wallet}), fund it from your main wallet, and keep its seed phrase offline. Cost: ${cc.gas} for the funding transaction. Time: 10 minutes.`,
    `Use a dedicated farming wallet (${cc.wallet}) that holds only what this position needs, and save the address in your farm log. Cost: ${cc.gas} to fund it. Time: 10 minutes.`,
  ];
  const steps = [
    setupVariants[h % setupVariants.length]!,
    `${book.core(p, cap, chain)} Cost: ${usd(cap)} of capital plus ${cc.gas} in fees. Time: 15-20 minutes to set up.`,
    `${book.deepen(p, cap, chain)} Cost: ${cc.gas} in fees. Time: 15 minutes.`,
    `Return once a week for one qualifying action — a deposit top-up, a claim, a vote or a small trade — in at least four separate weeks. Cost: about ${cc.gas} per visit. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days so it appears in several weekly snapshots, then check the protocol's official site and announcements for a points or rewards page and register the same wallet if one exists. Cost: the ${usd(cap)} stays in the position; never pay anyone to 'activate' a claim. Time: ${hold} days, plus 10 minutes to check.`,
    `Risk note for ${p.name}: ${book.risk} Cost: nothing to read, everything if you skip it. Time: 5 minutes now, 5 minutes at each weekly check.`,
    `Log every transaction hash, date and amount in a farm log, and unwind the position the same way you entered it once the program ends or the thesis changes. Cost: ${cc.gas} to exit. Time: 15 minutes.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

/** The already-tokened protocols, by market cap, for the dashboard's live view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      symbol: p.symbol,
    }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const peers = peerStats(snapshot, model);
  const live = liveRows(snapshot);
  const preToken = snapshot.protocols.filter(isPreToken).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_peer_multiple: round4(peers.globalMultiple),
    stats: {
      protocols: snapshot.protocols.length,
      pre_token: preToken,
      already_trading: snapshot.protocols.length - preToken,
      watchlist: snapshot.watchlist.length,
      board_rows: board.length,
      early_rows: board.filter((r) => !r.on_watchlist).length,
    },
    rows: board,
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, farm steps, values. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'the board repeats a slug';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) {
    if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `rank ${i + 1} outvalues rank ${i}`;
  }
  if (board.length >= 2 && byRank[0]!.implied_value_usd === byRank[byRank.length - 1]!.implied_value_usd) {
    return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
