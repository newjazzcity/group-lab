// Acceptance harness for job 002 (offer-check). Protected path: pull requests may not change it (LAB-RULES.md 3.3).
//
// The grader never shares a container or a process namespace with the graded tool (SECURITY.md, boundary 3). This harness
// runs on the CI host; each case runs tools/offer-check/cli.mjs alone in a fresh sandbox (lab/sandbox.mjs) with only its
// own folder mounted, feeds it one JSON object on stdin, and compares its stdout here. The tool can't see the fixtures, the
// seed or the grader. Submitted output is never printed raw: it is JSON-escaped and cut short, so it can't inject log lines.
//
// Cases: the fixed fixtures in fixtures/cases.json plus cases generated from JOB.md's table, from a random seed made here
// at start and printed at the end (LAB_SEED reproduces a run). Each generated case's answer is known from how it was built.
//
// Usage: node jobs/002-offer-check/acceptance/run.mjs     exit 0 = every case matched
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runSandboxed} from '../../../lab/sandbox.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.LAB_TOOL_ROOT ? resolve(process.env.LAB_TOOL_ROOT) : resolve(HERE, '../../..');
const TOOL = join(ROOT, 'tools/offer-check/cli.mjs');
const SEED = String(process.env.LAB_SEED || randomBytes(16).toString('hex'));
const GENERATED = 40, TIME_MS = 5000, OUT_MAX = 64 * 1024;

// ---- the table from JOB.md ----
const NETS = [
  {caip: 'eip155:4663', spell: ['robinhood', 'eip155:4663'], evm: true, asset: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', name: 'Global Dollar'},
  {caip: 'eip155:8453', spell: ['base', 'eip155:8453'], evm: true, asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', name: 'USD Coin'},
  {caip: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', spell: ['solana', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'], evm: false, asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'},
];
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz', HEX = '0123456789abcdefABCDEF';

// ---- seeded generator (sha256 counter mode) ----
let ctr = 0;
const bytes = n => { const out = []; while (out.length < n) out.push(...createHash('sha256').update(`${SEED}:${ctr++}`).digest()); return out.slice(0, n); };
const int = (lo, hi) => { const [a, b, c, d] = bytes(4); return lo + ((((a << 24) | (b << 16) | (c << 8) | d) >>> 0) % (hi - lo + 1)); };
const pick = a => a[int(0, a.length - 1)];
const str = (alphabet, n) => Array.from({length: n}, () => pick([...alphabet])).join('');
const evmAddr = () => '0x' + str(HEX, 40);
const solAddr = () => pick(['5', 'D', 'k', '9']) + str(B58, int(31, 43));
const amount = () => String(int(1, 9)) + str('0123456789', int(0, 12));

function validOption(net) {
  const o = {scheme: 'exact', network: pick(net.spell), asset: pick([net.asset, net.asset.toLowerCase(), ...(net.evm ? [net.asset.toUpperCase().replace('0X', '0x')] : [])]),
    payTo: net.evm ? evmAddr() : solAddr(), maxTimeoutSeconds: int(1, 3600), extra: net.evm ? {name: net.name, version: pick(['1', '2'])} : {feePayer: solAddr()}};
  if (!net.evm) o.asset = net.asset; // Solana addresses match exactly
  const a = amount(), shape = int(0, 2);
  if (shape === 0) o.maxAmountRequired = a; else if (shape === 1) o.amount = a; else { o.amount = a; o.maxAmountRequired = a; }
  return o;
}
const amountOf = o => ('amount' in o ? o.amount : o.maxAmountRequired);
// One mutation per option, each with the code it must produce.
const MUTATIONS = [
  {code: 'UNKNOWN_SCHEME', apply: o => { o.scheme = pick(['upto', 'Exact', 'stream', '']); }},
  {code: 'UNKNOWN_NETWORK', apply: o => { o.network = pick(['ethereum', 'eip155:1', 'Robinhood', 'BASE', 'eip155:46630', 'solana-devnet', 'arbitrum']); }},
  {code: 'FAKE_ASSET', apply: (o, net) => { o.asset = net.evm ? pick([evmAddr(), NETS.find(n => n.evm && n !== net).asset]) : pick([solAddr(), net.asset.toLowerCase()]); }},
  {code: 'NAME_MISMATCH', evmOnly: true, apply: o => { if (int(0, 3) === 0) delete o.extra; else o.extra = {...o.extra, name: pick(['USDG', 'Global dollar', 'USDC', 'USD coin', ''])}; }},
  {code: 'BAD_PAYTO', apply: (o, net) => { o.payTo = net.evm ? pick(['0x' + str(HEX, 39), '0x' + str(HEX, 41), str(HEX, 40), '0x' + str(HEX, 38) + 'zz']) : pick([str(B58, 31), str(B58, 45), str(B58, 20) + '0' + str(B58, 15), str(B58, 20) + 'l' + str(B58, 15)]); }},
  {code: 'ZERO_PAYTO', evmOnly: true, apply: o => { o.payTo = '0x' + '0'.repeat(40); }},
  {code: 'BAD_AMOUNT', apply: o => { delete o.amount; delete o.maxAmountRequired; const k = int(0, 6);
    if (k === 0) return; if (k === 1) o.amount = '0'; else if (k === 2) o.maxAmountRequired = '00' + amount(); else if (k === 3) o.amount = Number(amount().slice(0, 9));
    else if (k === 4) o.amount = amount() + '.5'; else if (k === 5) { o.amount = amount(); o.maxAmountRequired = o.amount + '1'; } else o.amount = '1' + '0'.repeat(78); }},
  {code: 'BAD_TIMEOUT', apply: o => { o.maxTimeoutSeconds = pick([0, 3601, '300', 1.5, -5, null]); }},
];

function generated(n) {
  const cases = [];
  for (let k = 0; k < n; k++) {
    const count = int(1, 4), opts = [], codes = [];
    for (let i = 0; i < count; i++) {
      const net = pick(NETS), o = validOption(net), mine = new Set();
      if (int(0, 2) > 0) {
        const m = pick(MUTATIONS.filter(x => net.evm || !x.evmOnly));
        m.apply(o, net); mine.add(m.code);
      }
      opts.push({o, net, mine}); codes.push(mine);
    }
    // A policy, sometimes: a cap and/or an allowed-network list. Its codes follow from each option as built.
    const policy = {};
    if (int(0, 2) === 0) policy.maxAmount = amount();
    if (int(0, 3) === 0) policy.networks = NETS.filter(() => int(0, 1)).map(x => x.caip);
    opts.forEach(({o, net, mine}) => {
      if (policy.networks && !mine.has('UNKNOWN_NETWORK') && !policy.networks.includes(net.caip)) mine.add('NETWORK_NOT_ALLOWED');
      if (policy.maxAmount && !mine.has('BAD_AMOUNT') && BigInt(amountOf(o)) > BigInt(policy.maxAmount)) mine.add('OVER_CAP');
    });
    const offer = {x402Version: pick([1, 2]), error: 'Payment required', accepts: opts.map(x => x.o)};
    const first = opts.findIndex(x => x.mine.size === 0);
    const expect = {ok: first >= 0, pick: first >= 0 ? {index: first, network: opts[first].net.caip, asset: opts[first].o.asset, payTo: opts[first].o.payTo, amount: amountOf(opts[first].o), scheme: 'exact'} : null,
      problems: opts.flatMap((x, i) => [...x.mine].map(code => ({code, at: i})))};
    const input = int(0, 4) === 0 ? {header: Buffer.from(JSON.stringify(offer)).toString('base64'), policy} : {offer, policy};
    cases.push({name: `generated-${k}`, input, expect});
  }
  return cases;
}

// ---- run and compare ----
const key = p => `${p?.code}@${p?.at === null ? 'null' : p?.at}`;
const show = v => { const s = JSON.stringify(v) ?? String(v); return s.length > 300 ? s.slice(0, 300) + '…' : s; };
function compare(got, want) {
  if (!got || typeof got !== 'object' || Array.isArray(got)) return 'output is not a JSON object';
  if (got.ok !== want.ok) return `ok: want ${want.ok}, got ${show(got.ok)}`;
  if (want.pick === null ? got.pick !== null : !got.pick || typeof got.pick !== 'object') return `pick: want ${show(want.pick)}, got ${show(got.pick)}`;
  if (want.pick) for (const f of ['index', 'network', 'asset', 'payTo', 'amount', 'scheme']) if (got.pick[f] !== want.pick[f]) return `pick.${f}: want ${show(want.pick[f])}, got ${show(got.pick[f])}`;
  if (!Array.isArray(got.problems)) return 'problems is not a list';
  const g = new Set(got.problems.map(key)), w = new Set(want.problems.map(key));
  const missing = [...w].filter(x => !g.has(x)), extra = [...g].filter(x => !w.has(x));
  if (missing.length || extra.length) return `problems: missing ${show(missing)}, unexpected ${show(extra)}`;
  return null;
}
function runCase(c) {
  const stdin = typeof c.raw === 'string' ? c.raw : JSON.stringify(c.input);
  const r = runSandboxed({toolDir: join(ROOT, 'tools/offer-check'), entry: 'cli.mjs', input: stdin, timeoutMs: TIME_MS, maxBuffer: OUT_MAX});
  if (r.error) return `did not finish: ${r.error.code || r.error.message}`;
  if (r.status !== 0) return `exit status ${r.status ?? r.signal}`;
  let got; try { got = JSON.parse(String(r.stdout).trim()); } catch { return `stdout is not one JSON object: ${show(String(r.stdout).slice(0, 120))}`; }
  return compare(got, c.expect);
}

if (!existsSync(TOOL)) { console.log('FAIL tools/offer-check/cli.mjs is missing'); process.exit(1); }
const fixed = JSON.parse(readFileSync(join(HERE, 'fixtures/cases.json'), 'utf8'));
const cases = [...fixed, ...generated(GENERATED)];
let failed = 0;
for (const c of cases) {
  const why = runCase(c);
  if (why) { failed++; if (failed <= 15) console.log(`FAIL ${c.name}: ${why}`); }
}
console.log(`offer-check: ${cases.length - failed}/${cases.length} cases matched (${fixed.length} fixed, ${GENERATED} generated, seed ${SEED})`);
process.exit(failed ? 1 : 0);
