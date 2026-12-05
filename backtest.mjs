// Local replay backtest on the kit practice dataset (288 steps, ETH/SOL/RAY vs BTC).
// Usage: node backtest.mjs [path-to-kit-dataset-candles-dir]
// Replicates the harness exactly: fills at next candle open, 0.3% fee, buy/sell pct of
// total holdings E, final liquidation at latest close with fee, score = F x (1 - worst DD).
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2] || join(here, '..', 'u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4-kit', 'dataset', 'candles');
const load = (s) => gunzipSync(readFileSync(join(dir, `${s}.ndjson.gz`))).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
const btc = load('BTC');
const ASSETS = ['ETH', 'SOL', 'RAY'];
const data = Object.fromEntries(ASSETS.map((a) => [a, load(a)]));
const conv = (x, y) => (BigInt(x) * 10n ** 12n) / BigInt(y);
const steps = btc.map((b, i) => {
  const step = {};
  for (const a of ASSETS) {
    const r = data[a][i];
    const open = conv(r.o, b.o);
    const close = conv(r.c, b.c);
    const high = [conv(r.h, b.l), open, close].reduce((m, v) => (v > m ? v : m));
    const low = [conv(r.l, b.h), open, close].reduce((m, v) => (v < m ? v : m));
    step[a] = { asset: a, t: r.t, open, high, low, close };
  }
  return step;
});

// decisionAt(stepIndex, asset, candle) -> {action, pct?}
function simulate(decisionAt) {
  let cash = 10n ** 12n;
  const pos = Object.fromEntries(ASSETS.map((a) => [a, 0n]));
  const latest = {};
  let pending = [];
  let trades = 0;
  const equity = [cash];
  const value = (q, p) => (q * p) / 10n ** 12n;
  steps.forEach((step, i) => {
    for (const o of pending) {
      const open = step[o.asset].open;
      if (o.action === 'buy') {
        const spend = (o.E * BigInt(o.pct)) / 100n;
        if (spend > cash) continue;
        const qty = ((spend * 9970n) / 10000n) * 10n ** 12n / open;
        if (qty === 0n) continue;
        cash -= spend;
        pos[o.asset] += qty;
        trades++;
      } else {
        const amt = ((o.E * BigInt(o.pct)) / 100n) * 10n ** 12n / o.latestClose;
        const qty = amt < pos[o.asset] ? amt : pos[o.asset];
        if (qty === 0n) continue;
        cash += (value(qty, open) * 9970n) / 10000n;
        pos[o.asset] -= qty;
        trades++;
      }
    }
    pending = [];
    for (const a of ASSETS) {
      const c = step[a];
      latest[a] = c.close;
      const E = cash + ASSETS.reduce((sum, x) => sum + (latest[x] ? value(pos[x], latest[x]) : 0n), 0n);
      const d = decisionAt(i, a, c);
      if (d.action !== 'buy' && d.action !== 'sell') continue;
      if (i === steps.length - 1) continue;
      if (d.action === 'buy') {
        const spend = (E * BigInt(d.pct)) / 100n;
        const reserved = pending.filter((p) => p.action === 'buy').reduce((sum, p) => sum + (p.E * BigInt(p.pct)) / 100n, 0n);
        if (spend > cash - reserved) continue;
      } else {
        const amt = ((E * BigInt(d.pct)) / 100n) * 10n ** 12n / c.close;
        if ((amt < pos[a] ? amt : pos[a]) === 0n) continue;
      }
      pending.push({ asset: a, action: d.action, pct: d.pct, E, latestClose: c.close });
    }
    equity.push(cash + ASSETS.reduce((sum, x) => sum + value(pos[x], latest[x]), 0n));
  });
  let F = cash;
  for (const a of ASSETS) if (pos[a] > 0n) F += (value(pos[a], latest[a]) * 9970n) / 10000n;
  equity.push(F);
  let peak = 0n;
  let worstNum = 1n;
  let worstDen = 1n;
  for (const e of equity) {
    if (e > peak) peak = e;
    if (e * worstDen < worstNum * peak) { worstNum = e; worstDen = peak; }
  }
  const score = (F * worstNum) / worstDen;
  return {
    final: Number(F) / 1e12,
    score: Number(score) / 1e12,
    dd: 1 - Number(worstNum) / Number(worstDen),
    trades,
  };
}

// Bot decisions: run main.ts over the exact protocol lines.
const lines = [];
for (const step of steps) for (const a of ASSETS) {
  const c = step[a];
  lines.push(JSON.stringify({ asset: a, t: c.t, open: String(c.open), high: String(c.high), low: String(c.low), close: String(c.close), volume: '0' }));
}
const bot = spawnSync('node', [join(here, 'main.ts')], { input: lines.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 24 });
if (bot.status !== 0) { console.error(bot.stderr); process.exit(1); }
const answers = bot.stdout.trim().split('\n').map((l) => JSON.parse(l));
if (answers.length !== lines.length) { console.error(`bot answered ${answers.length}/${lines.length}`); process.exit(1); }
let cursor = 0;
const botResult = simulate(() => answers[cursor++]);

const holdResult = simulate(() => ({ action: 'hold' }));

// Kit momentum baseline: buy 20 on up candle when flat, sell 100 on down candle when held.
const held = {};
const pend = {};
const momResult = simulate((i, a, c) => {
  if (pend[a] === i) held[a] = pend[a + ':side'] === 'buy';
  delete pend[a];
  if (c.close > c.open && !held[a]) { pend[a] = i + 1; pend[a + ':side'] = 'buy'; return { action: 'buy', pct: 20 }; }
  if (c.close < c.open && held[a]) { pend[a] = i + 1; pend[a + ':side'] = 'sell'; return { action: 'sell', pct: 100 }; }
  return { action: 'hold' };
});

const fmt = (name, r) => `${name.padEnd(18)} score ${r.score.toFixed(6)}  final ${r.final.toFixed(6)} BTC  maxDD ${(r.dd * 100).toFixed(2)}%  trades ${r.trades}`;
console.log(fmt('bot (main.ts)', botResult));
console.log(fmt('hold-cash', holdResult));
console.log(fmt('momentum baseline', momResult));
