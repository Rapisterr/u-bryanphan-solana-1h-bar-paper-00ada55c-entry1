// Cliff-and-Crest: a deterministic paper bot for agent-fun/bars-replay/v1.
//
// Two sleeves share one risk budget:
//  * Cliff (mean reversion): buy an asset whose close sits far below its
//    24-bar mean (z-score), sized by how deep the dislocation is, and sell
//    when price reverts to its 10-bar mean, after 20 bars, or on a -14%
//    catastrophic move. Hourly crypto overshoots; this harvests the snap.
//  * Crest (trend participation): only when breadth is overwhelming
//    (all 7 above their 18-bar mean and SOL up >3% in 12 bars) buy the
//    two strongest assets so a runaway uptrend is not watched from cash.
//    Crest positions ride until they close back under the 10-bar mean or
//    give back 3.5% from their peak close.
// Risk: max 4 positions, each <=25% of equity (the harness cap), new-buy
// size halves once equity is 12% under its peak and stops at 18% under,
// protecting the 25% max-drawdown guardrail. An activity floor loosens
// the cliff threshold late in the window so the 8-trade minimum is met
// even in a quiet tape. No clock, no randomness, no network: the same
// bars always produce byte-identical orders.

import { createInterface } from 'node:readline';

type Bar = { symbol: string; t: number; o: string; h: string; l: string; c: string };
type Fill = { symbol: string; side: string; status: string };
type Position = { symbol: string; qty: string; cost_quote_units: string };
type Order =
  | { side: 'buy'; client_id: string; symbol: string; notional_quote_units: string; max_slippage_bps: number }
  | { side: 'sell'; client_id: string; symbol: string; qty: string; max_slippage_bps: number };

const LOOK = 24;          // cliff z-score window (bars)
const Z_ENTER = 1.45;     // dislocation needed to buy the cliff
const EXIT_MEAN = 10;     // reversion target window
const MAX_POS = 4;
const SLIP_BPS = 300;     // refuse fills that gap >3% from the decision close

const closes = new Map<string, number[]>();
const heldSince = new Map<string, number>();
const sleeve = new Map<string, string>();
const peakClose = new Map<string, number>();
const cooldownUntil = new Map<string, number>();
let symbols: string[] = [];
let warmup = 0;
let orderSeq = 0;
let filledTrades = 0;
let peakEquity = 0;

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}
function stdev(xs: number[], m: number): number {
  return Math.sqrt(mean(xs.map((x) => (x - m) * (x - m))));
}
function lastN(sym: string, n: number): number[] {
  const xs = closes.get(sym) ?? [];
  return xs.slice(-n);
}
function zScore(sym: string): number {
  const xs = lastN(sym, LOOK);
  if (xs.length < LOOK) return 0;
  const m = mean(xs);
  const sd = stdev(xs, m);
  return sd > 0 ? (xs[xs.length - 1] - m) / sd : 0;
}

function decide(seq: number, account: { cash_quote_units: string; equity_quote_units: string; positions: Position[] }): Order[] {
  const t = seq - warmup; // trading bars elapsed (warm-up bars only build history)
  const equity = Number(BigInt(account.equity_quote_units)) / 1e6;
  const cash = Number(BigInt(account.cash_quote_units)) / 1e6;
  if (equity > peakEquity) peakEquity = equity;
  const drawdown = peakEquity > 0 ? 1 - equity / peakEquity : 0;
  const held = new Map(account.positions.map((p) => [p.symbol, p]));
  const orders: Order[] = [];
  const nextId = () => `cc${++orderSeq}`;

  // --- exits first; a bar that sells never also buys (proceeds settle next bar)
  for (const [sym, pos] of held) {
    const xs = closes.get(sym) ?? [];
    if (xs.length === 0) continue;
    const c = xs[xs.length - 1];
    if (!heldSince.has(sym)) { heldSince.set(sym, t); sleeve.set(sym, sleeve.get(sym) ?? 'cliff'); }
    peakClose.set(sym, Math.max(peakClose.get(sym) ?? c, c));
    const age = t - (heldSince.get(sym) ?? t);
    const cost = Number(BigInt(pos.cost_quote_units)) / 1e6;
    // position value at latest close, via qty*close scaled by the hello scales
    const value = positionValue(sym, pos);
    const mean10 = mean(lastN(sym, EXIT_MEAN));
    let exit = false;
    if (sleeve.get(sym) === 'crest') {
      exit = c < mean10 * 0.99 || c < (peakClose.get(sym) ?? c) * 0.965 || age >= 30 || value < cost * 0.93;
    } else {
      // no tight stop: hourly shakeouts kept stopping the bot out right
      // before the snap; only a -14% collapse overrides the reversion hold
      exit = c >= mean10 || age >= 20 || value < cost * 0.86;
    }
    if (exit) {
      orders.push({ side: 'sell', client_id: nextId(), symbol: sym, qty: pos.qty, max_slippage_bps: SLIP_BPS });
      cooldownUntil.set(sym, t + 6); // fees punish churn: sit out 6 bars after an exit
      heldSince.delete(sym); peakClose.delete(sym); sleeve.delete(sym);
    }
  }
  if (orders.length > 0) return orders;

  // --- entries
  if (drawdown > 0.18) return orders;              // protect the drawdown guardrail
  const sizeScale = drawdown > 0.12 ? 0.5 : 1;     // de-risk while bleeding
  const room = MAX_POS - held.size;
  if (room <= 0 || cash < 50) return orders;

  // activity floor: late and quiet -> accept shallower dislocations
  let zNeed = Z_ENTER;
  if (t >= 40 && filledTrades < 10) zNeed = 1.05;
  if (t >= 56 && filledTrades < 8) zNeed = 0.55;

  type Cand = { sym: string; score: number; kind: string; weight: number };
  const cands: Cand[] = [];
  for (const sym of symbols) {
    if (held.has(sym) || t < (cooldownUntil.get(sym) ?? -1)) continue;
    const z = zScore(sym);
    if (z < -zNeed) {
      // deeper dislocation, bigger clip: 16% at the threshold up to the 25% cap;
      // local grading showed bigger clips mostly amplify the falling-knife tail
      const weight = Math.min(0.25, 0.16 + 0.05 * (-z - Z_ENTER));
      cands.push({ sym, score: -z, kind: 'cliff', weight });
    }
  }

  // crest sleeve only on overwhelming breadth, and only if no cliff is firing
  if (cands.length === 0 && symbols.length >= 7) {
    const above = symbols.filter((s) => {
      const xs = lastN(s, 18);
      return xs.length === 18 && xs[xs.length - 1] > mean(xs);
    }).length;
    const sol = lastN('SOL', 13);
    const solMom = sol.length === 13 ? sol[12] / sol[0] - 1 : 0;
    if (above >= 7 && solMom > 0.03) {
      const ranked = symbols
        .filter((s) => !held.has(s) && t >= (cooldownUntil.get(s) ?? -1) && lastN(s, 13).length === 13)
        .map((s) => { const xs = lastN(s, 13); return { sym: s, mom: xs[12] / xs[0] - 1 }; })
        .sort((a, b) => b.mom - a.mom);
      for (const r of ranked.slice(0, 2)) {
        cands.push({ sym: r.sym, score: 1 + r.mom, kind: 'crest', weight: 0.22 });
      }
    }
  }

  cands.sort((a, b) => b.score - a.score || (a.sym < b.sym ? -1 : 1));
  let cashLeft = cash;
  for (const cand of cands.slice(0, room)) {
    const spend = Math.min(cashLeft * 0.98, equity * cand.weight * sizeScale);
    if (spend < 25) continue;
    cashLeft -= spend;
    sleeve.set(cand.sym, cand.kind);
    heldSince.set(cand.sym, t + 1); // fills at next bar's open
    peakClose.delete(cand.sym);
    orders.push({
      side: 'buy', client_id: nextId(), symbol: cand.sym,
      notional_quote_units: String(Math.floor(spend * 1e6)), max_slippage_bps: SLIP_BPS,
    });
  }
  return orders;
}

// value of a position at its latest close, in USDC, using hello scales
const scales = new Map<string, { price: number; qty: number }>();
let quoteScale = 6;
function positionValue(sym: string, pos: Position): number {
  const bar = latestBar.get(sym);
  const sc = scales.get(sym);
  if (!bar || !sc) return 0;
  const num = BigInt(pos.qty) * BigInt(bar.c) * 10n ** BigInt(quoteScale);
  const den = 10n ** BigInt(sc.qty + sc.price);
  return Number(num / den) / 1e6;
}
const latestBar = new Map<string, Bar>();

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of rl) {
  if (line.trim() === '') continue;
  const msg = JSON.parse(line);
  if (msg.type === 'hello') {
    symbols = msg.symbols.map((s: { symbol: string }) => s.symbol);
    for (const s of msg.symbols) scales.set(s.symbol, { price: s.price_scale, qty: s.qty_scale });
    quoteScale = msg.capital.quote_scale;
    warmup = msg.warmup_bars ?? 0;
    peakEquity = Number(BigInt(msg.capital.quote_units)) / 1e6;
  } else if (msg.type === 'batch') {
    for (const bar of msg.bars as Bar[]) {
      latestBar.set(bar.symbol, bar);
      if (!closes.has(bar.symbol)) closes.set(bar.symbol, []);
      closes.get(bar.symbol)!.push(Number(BigInt(bar.c)));
    }
    for (const fill of (msg.fills ?? []) as Fill[]) {
      if (fill.status === 'filled') filledTrades++;
    }
    const orders = msg.seq < warmup ? [] : decide(msg.seq, msg.account);
    process.stdout.write(JSON.stringify({ type: 'reply', seq: msg.seq, orders }) + '\n');
  } else if (msg.type === 'done') {
    break;
  }
}
