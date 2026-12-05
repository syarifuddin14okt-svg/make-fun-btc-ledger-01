// BTC Ledger bot (agent-fun/btc-ledger/v1): one JSON candle line in, one decision line out.
//
// Strategy: single-position trend following on ETH/SOL/RAY quoted in BTC. The 0.3% fee per
// trade (0.6% round trip) punishes churn, so the bot trades rarely: it only enters the
// strongest asset when its 6-step EMA is above its 24-step EMA by 0.2%, its 32-step
// (8h) momentum exceeds +1% AND its 8-step (2h) momentum is still positive — the short
// confirmation stops it buying on a stale 8h signal after price has already rolled over.
// It sizes the buy at 40% of total holdings. It exits the whole
// position when the EMA spread flips below -0.2%, price falls 4% from its post-entry peak
// close (trailing stop), or 2% below the entry reference close (hard stop). After an exit
// it cools down for 16 steps (4h) before re-entering. Deterministic, no randomness.
//
// Order bookkeeping mirrors the harness: a decision fills at the asset's next candle open
// only if that candle closes exactly one 15-minute step later; otherwise it was rejected.
// While an order is pending the bot holds everything else.

const STEP_MS = 15 * 60_000;
const FAST = 6;
const SLOW = 24;
const MOM_L = 32;
const SHORT_L = 8;
const MOM_THR = 0.01;
const EMA_THR = 0.002;
const BUY_PCT = 40;
const TRAIL = 0.04;
const STOP = 0.02;
const COOLDOWN_MS = 16 * STEP_MS;
const HOLD = { action: 'hold' } as const;

interface AssetState {
  emaFast: number | null;
  emaSlow: number | null;
  closes: number[];
}

const assets = new Map<string, AssetState>();
let position: string | null = null;
let pending: { side: 'buy' | 'sell'; asset: string; t: number } | null = null;
let peakClose = 0;
let entryClose = 0;
let coolUntilT = 0;

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, close } = c;
  if (typeof asset !== 'string' || !Number.isSafeInteger(t) || typeof close !== 'string' || !/^[0-9]{1,20}$/.test(close)) return HOLD;
  const px = Number(BigInt(close)) / 1e12;
  if (!(px > 0)) return HOLD;
  const now = t as number;

  let s = assets.get(asset);
  if (s === undefined) assets.set(asset, (s = { emaFast: null, emaSlow: null, closes: [] }));
  s.closes.push(px);
  // Only the last MOM_L + 1 closes are ever read; keep history bounded.
  if (s.closes.length > MOM_L + 1) s.closes.splice(0, s.closes.length - (MOM_L + 1));
  const kf = 2 / (FAST + 1);
  const ks = 2 / (SLOW + 1);
  s.emaFast = s.emaFast === null ? px : s.emaFast + kf * (px - s.emaFast);
  s.emaSlow = s.emaSlow === null ? px : s.emaSlow + ks * (px - s.emaSlow);

  // Resolve a pending order on its own asset's next line: filled only if exactly one step on.
  if (pending !== null && pending.asset === asset) {
    if (now === pending.t + STEP_MS) {
      if (pending.side === 'buy') {
        position = asset;
        peakClose = px;
        entryClose = px;
      } else {
        position = null;
        coolUntilT = now + COOLDOWN_MS;
      }
    }
    pending = null;
  }
  if (pending !== null) return HOLD;

  if (position === asset) {
    if (px > peakClose) peakClose = px;
    if (px < peakClose * (1 - TRAIL) || px < entryClose * (1 - STOP) || (s.emaFast as number) < (s.emaSlow as number) * (1 - EMA_THR)) {
      pending = { side: 'sell', asset, t: now };
      return { action: 'sell', pct: 100 };
    }
    return HOLD;
  }
  if (position !== null || now < coolUntilT || s.closes.length <= MOM_L) return HOLD;

  const mom = px / s.closes[s.closes.length - 1 - MOM_L] - 1;
  const momShort = px / s.closes[s.closes.length - 1 - SHORT_L] - 1;
  if ((s.emaFast as number) > (s.emaSlow as number) * (1 + EMA_THR) && mom > MOM_THR && momShort > 0) {
    // Enter only the strongest asset by 32-step momentum among those with enough history.
    for (const [other, os] of assets) {
      if (other === asset || os.closes.length <= MOM_L) continue;
      const om = os.closes[os.closes.length - 1] / os.closes[os.closes.length - 1 - MOM_L] - 1;
      if (om > mom) return HOLD;
    }
    pending = { side: 'buy', asset, t: now };
    return { action: 'buy', pct: BUY_PCT };
  }
  return HOLD;
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
