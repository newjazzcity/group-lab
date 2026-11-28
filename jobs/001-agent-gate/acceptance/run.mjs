// Acceptance harness for job 001 (agent-gate). Protected path: pull requests may not change it (LAB-RULES.md 3.3).
//
// The graded hook runs only as bytecode on an anvil fork of Robinhood Chain. This harness drives it from outside over
// JSON-RPC, so the submitted code never shares a process with the grader and can't reach forge cheatcodes (SECURITY.md,
// boundary 3). Passes are signed here with viem's own EIP-712 code and a fresh title-signer key. Every account is a
// fresh random key: the public anvil dev keys are delegated sweepers on Robinhood Chain mainnet, so they're never used.
// The hook's ABI is fixed in this file (from JOB.md); only its bytecode is read from the build.
//
// The hook can't tell a test from real use (independent review, 2026-11-28):
//   - every probe runs at a random gas amount, and the fork's block gas limit is 30M;
//   - every refusal runs twice, as an eth_call and as a real transaction that must revert;
//   - a refusal counts only if it really reverted (an RPC error or a dead fork fails the check);
//   - token names, amounts and accounts are random each run;
//   - the source may not use gas, block, balance or code introspection, inline assembly, contract creation,
//     delegatecall, or hard-coded or computed addresses (JOB.md "Not allowed"). That's checked here on the source text
//     with comments and strings removed.
// The fork must be the real Robinhood Chain: the PoolManager and registry code hashes and the registry's implementation
// slot are pinned in lab/deps.json.
// Inputs (set by CI, see .github/workflows/ci.yml):
//   LAB_OUT   forge output: $LAB_OUT/lab (harness contracts) and $LAB_OUT/gate (the submitted hook, built on its own)
//   LAB_RPC   the anvil fork (default http://127.0.0.1:8545)
//   LAB_DEPS  the folder holding node_modules/viem (installed from this folder's lockfile with --ignore-scripts)
//   LAB_SRC   the submitted tools/agent-gate/src folder (read as text only)
//   LAB_PINS  lab/deps.json (the fork pins)
// Exit 0 = every check passed.
import {readFileSync, existsSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {randomInt} from 'node:crypto';

const OUT = process.env.LAB_OUT, RPC = process.env.LAB_RPC || 'http://127.0.0.1:8545', DEPS = process.env.LAB_DEPS, SRC = process.env.LAB_SRC, PINS = process.env.LAB_PINS;
if (!OUT || !DEPS || !SRC || !PINS) { console.log('FAIL setup: LAB_OUT, LAB_DEPS, LAB_SRC and LAB_PINS are required'); process.exit(1); }
const pins = JSON.parse(readFileSync(PINS, 'utf8')).fork;

// ---- what the source may not use (JOB.md "Not allowed"), checked with comments and string literals removed ----
const BANNED = [[/\bassembly\b/, 'inline assembly'], [/\bgasleft\b/, 'gasleft()'], [/\bgas\s*:/, 'a call gas stipend'], [/\btx\s*\.\s*gasprice\b/, 'tx.gasprice'],
  [/\bblock\s*\.\s*(number|coinbase|basefee|blobbasefee|prevrandao|difficulty|gaslimit)\b/, 'block fields other than timestamp and chainid'], [/\b(blockhash|blobhash)\b/, 'blockhash'],
  [/\.\s*balance\b/, 'balance reads'], [/\.\s*code(hash)?\b/, 'code or codehash reads'], [/\b(extcodehash|extcodesize|selfdestruct|delegatecall|callcode)\b/, 'low-level introspection or delegation'],
  [/\bnew\s+(?!(bytes|string)\s*\()[A-Za-z_][A-Za-z0-9_]*\s*[({]/, 'contract creation'], [/\bcreate2\b/, 'create2'], [/(?<![0-9a-fA-Fx])0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/, 'a hard-coded address'], [/\baddress\s*\(\s*uint160\s*\(/, 'a computed address']];
// One left-to-right pass: whichever starts first wins, a comment or a string. Stripping comments before strings let a
// string holding // or /* hide the code after it from the ban (Codex review 11-28).
const stripSol = t => t.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\(?:\r\n|[\s\S]))*"|'(?:[^'\\\n]|\\(?:\r\n|[\s\S]))*'/g, m => m[0] === '/' ? ' ' : '""');
function sources(dir, out = []) { for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) sources(p, out); else if (n.endsWith('.sol')) out.push(p); } return out; }
const banned = [];
for (const f of sources(SRC)) { const t = stripSol(readFileSync(f, 'utf8')); for (const [re, why] of BANNED) if (re.test(t)) banned.push(`${f.slice(SRC.length + 1)}: ${why}`); }
if (banned.length) { for (const b of banned) console.log(`FAIL not allowed: ${JSON.stringify(b)}`); console.log('agent-gate: refused before testing (JOB.md "Not allowed")'); process.exit(1); }
const V = await import(join(DEPS, 'node_modules/viem/_esm/index.js'));
const {privateKeyToAccount, generatePrivateKey} = await import(join(DEPS, 'node_modules/viem/_esm/accounts/index.js'));
const {createPublicClient, createWalletClient, createTestClient, http, defineChain, parseAbi, encodeAbiParameters, encodeFunctionData,
  decodeEventLog, hashTypedData, keccak256, concat, pad, toHex, getContractAddress, getAddress, parseSignature, serializeSignature, zeroAddress} = V;

const POOL_MANAGER = '0x8366a39cc670b4001a1121b8f6a443a643e40951', REGISTRY = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';
const CREATE2_DEPLOYER = '0x4e59b44847b379578588920ca78fbf26c0b4956c', FLAGS = 0x0880n, MASK = 0x3fffn, MAX_PASS_AGE = 21600n;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n; // secp256k1 order
const MIN_SQRT = 4295128739n;

// ---- fixed ABIs (from JOB.md and the harness contracts) ----
const KEY = 'address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks';
const PASS = 'uint256 agentId, address account, bytes32 titleHash, uint64 issuedAt, uint64 expiresAt';
const GATE_ABI = parseAbi([
  'function POOL_MANAGER() view returns (address)', 'function IDENTITY_REGISTRY() view returns (address)',
  'function TITLE_SIGNER() view returns (address)', 'function MAX_PASS_AGE() view returns (uint64)',
  `function passDigest((${PASS}) pass) view returns (bytes32)`,
  `function beforeSwap(address sender, (${KEY}) key, (bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96) params, bytes hookData) returns (bytes4, int256, uint24)`,
  'event Admitted(uint256 indexed agentId, address indexed account, bytes32 titleHash)']);
const ROUTER_ABI = parseAbi(['constructor(address manager)',
  `function modifyLiquidity((${KEY}) key, (int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt) params, bytes hookData) returns (int256)`,
  `function swap((${KEY}) key, (bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96) params, bytes hookData) returns (int256)`,
  'function registerSelf(address registry, string uri) returns (uint256)']);
const TOKEN_ABI = parseAbi(['constructor(string name, string symbol)', 'function mint(address to, uint256 amount)', 'function approve(address spender, uint256 amount) returns (bool)', 'function balanceOf(address) view returns (uint256)']);
const REG_ABI = parseAbi(['function register(string uri) returns (uint256)', 'function ownerOf(uint256) view returns (address)', 'function getAgentWallet(uint256) view returns (address)',
  'function setAgentWallet(uint256 agentId, address newWallet, uint256 deadline, bytes signature)',
  'function transferFrom(address from, address to, uint256 tokenId)', 'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)']);
const PM_ABI = parseAbi([`function initialize((${KEY}) key, uint160 sqrtPriceX96) returns (int24)`]);
const PASS_TYPES = {TitlePass: [{name: 'agentId', type: 'uint256'}, {name: 'account', type: 'address'}, {name: 'titleHash', type: 'bytes32'}, {name: 'issuedAt', type: 'uint64'}, {name: 'expiresAt', type: 'uint64'}]};
const HOOKDATA = [{type: 'tuple', components: PASS_TYPES.TitlePass}, {type: 'bytes'}];

const artifact = (dir, file, name) => {
  const p = join(OUT, dir, file, `${name}.json`);
  if (!existsSync(p)) throw Error(`${dir}/${file}/${name}.json is missing (did it compile?)`);
  const j = JSON.parse(readFileSync(p, 'utf8')), code = j.bytecode?.object;
  if (typeof code !== 'string' || !/^0x[0-9a-fA-F]+$/.test(code) || code.length < 4) throw Error(`${name} has no bytecode`);
  return code;
};

// ---- results ----
const results = [];
const short = e => JSON.stringify(String(e?.shortMessage || e?.message || e).split('\n')[0].slice(0, 160));
async function check(name, fn) {
  try { await fn(); results.push([name, null]); console.log(`PASS ${name}`); }
  catch (e) { results.push([name, e]); console.log(`FAIL ${name}: ${short(e)}`); }
}
const must = (cond, why) => { if (!cond) throw Error(why); };
const G = () => BigInt(randomInt(1_200_000, 29_000_000)); // a fresh random gas amount for every probe
const WALLETS = new Map(); // address -> wallet client, so a refusal can also be sent as a real transaction
const word = () => Array.from({length: randomInt(4, 10)}, () => 'abcdefghijklmnopqrstuvwxyz'[randomInt(0, 26)]).join('');

// ---- chain ----
const chain = defineChain({id: 4663, name: 'Robinhood Chain (fork)', nativeCurrency: {name: 'Ether', symbol: 'ETH', decimals: 18}, rpcUrls: {default: {http: [RPC]}}});
const pub = createPublicClient({chain, transport: http(RPC, {timeout: 60000})});
const test = createTestClient({chain, mode: 'anvil', transport: http(RPC, {timeout: 60000})});
for (let i = 0; ; i++) { try { await pub.getChainId(); break; } catch { if (i > 60) { console.log('FAIL setup: the fork never answered'); process.exit(1); } await new Promise(r => setTimeout(r, 1000)); } }

let failedSetup = null;
const ctx = {};
try {
  must(await pub.getChainId() === 4663, 'the fork is not Robinhood Chain');
  must(keccak256((await pub.getCode({address: POOL_MANAGER})) || '0x') === pins.poolManagerCodeHash, 'the PoolManager code is not the pinned one');
  must(keccak256((await pub.getCode({address: REGISTRY})) || '0x') === pins.registryProxyCodeHash, 'the registry proxy code is not the pinned one');
  const impl = await pub.getStorageAt({address: REGISTRY, slot: '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'});
  must(BigInt(impl) === BigInt(pins.registryImplementation), 'the registry implementation is not the pinned one');
  must(keccak256((await pub.getCode({address: pins.registryImplementation})) || '0x') === pins.registryImplementationCodeHash, 'the registry implementation code is not the pinned one');
  await test.mine({blocks: 1}); // the fork's own head carries the chain's 2^50 limit; anvil's blocks carry --gas-limit
  must((await pub.getBlock()).gasLimit <= 30_000_000n, 'the fork block gas limit must be 30M (anvil --gas-limit)');
  const fresh = async () => { const a = privateKeyToAccount(generatePrivateKey()); await test.setBalance({address: a.address, value: BigInt(randomInt(50, 500)) * 10n ** 18n});
    const w = createWalletClient({account: a, chain, transport: http(RPC, {timeout: 60000})}); WALLETS.set(a.address.toLowerCase(), w); return {a, w}; };
  const send = async (w, req) => { const hash = await w.writeContract({...req, chain}); const rc = await pub.waitForTransactionReceipt({hash}); if (rc.status !== 'success') throw Error(`${req.functionName} reverted`); return rc; };
  const deploy = async (w, abi, bytecode, args) => { const hash = await w.deployContract({abi, bytecode, args, chain}); const rc = await pub.waitForTransactionReceipt({hash}); if (rc.status !== 'success' || !rc.contractAddress) throw Error('deploy failed'); return rc.contractAddress; };
  const [D, A1, A2, A3, S, W2] = [await fresh(), await fresh(), await fresh(), await fresh(), await fresh(), await fresh()];
  const signer = privateKeyToAccount(generatePrivateKey()), wrongSigner = privateKeyToAccount(generatePrivateKey());
  // harness contracts
  const TOKEN = artifact('lab', 'TestToken.sol', 'TestToken'), ROUTER = artifact('lab', 'LabRouter.sol', 'LabRouter'), GATE = artifact('gate', 'AgentGate.sol', 'AgentGate');
  const ta = await deploy(D.w, TOKEN_ABI, TOKEN, [word(), word().toUpperCase().slice(0, 5)]), tb = await deploy(D.w, TOKEN_ABI, TOKEN, [word(), word().toUpperCase().slice(0, 5)]);
  const [c0, c1] = BigInt(ta) < BigInt(tb) ? [ta, tb] : [tb, ta];
  const R1 = await deploy(D.w, ROUTER_ABI, ROUTER, [POOL_MANAGER]), R2 = await deploy(D.w, ROUTER_ABI, ROUTER, [POOL_MANAGER]);
  // the hook at a mined CREATE2 address with exactly the two flags
  const init = concat([GATE, encodeAbiParameters([{type: 'address'}, {type: 'address'}, {type: 'address'}], [POOL_MANAGER, REGISTRY, signer.address])]), ih = keccak256(init);
  let salt, gate;
  for (let i = 0; i < 1 << 22; i++) { salt = pad(toHex(i), {size: 32}); gate = getContractAddress({opcode: 'CREATE2', from: CREATE2_DEPLOYER, salt, bytecodeHash: ih}); if ((BigInt(gate) & MASK) === FLAGS) break; }
  must((BigInt(gate) & MASK) === FLAGS, 'no salt found');
  const dh = await D.w.sendTransaction({to: CREATE2_DEPLOYER, data: concat([salt, init]), gas: 15_000_000n, chain});
  must((await pub.waitForTransactionReceipt({hash: dh})).status === 'success', 'the hook constructor reverted');
  must(((await pub.getCode({address: gate})) || '0x').length > 2, 'the hook has no code at its mined address');
  // agents in the real registry
  const register = async who => { const rc = await send(who.w, {address: REGISTRY, abi: REG_ABI, functionName: 'register', args: ['https://example.com/lab-agent.json'], gas: 3_000_000n});
    const log = rc.logs.find(l => l.address.toLowerCase() === REGISTRY.toLowerCase() && l.topics.length === 4); return BigInt(log.topics[3]); };
  const id1 = await register(A1), id2 = await register(A2), id3 = await register(A3);
  // Agent 2 gets a separate agent wallet W2 (the registry's AgentWalletSet, signed by the new wallet), so the owner path
  // and the agent-wallet path are each tested on an agent where they differ.
  const deadline = (await pub.getBlock()).timestamp + 240n;
  const wsig = await W2.a.signTypedData({domain: {name: 'ERC8004IdentityRegistry', version: '1', chainId: 4663, verifyingContract: REGISTRY},
    types: {AgentWalletSet: [{name: 'agentId', type: 'uint256'}, {name: 'newWallet', type: 'address'}, {name: 'owner', type: 'address'}, {name: 'deadline', type: 'uint256'}]},
    primaryType: 'AgentWalletSet', message: {agentId: id2, newWallet: W2.a.address, owner: A2.a.address, deadline}});
  await send(A2.w, {address: REGISTRY, abi: REG_ABI, functionName: 'setAgentWallet', args: [id2, W2.a.address, deadline, wsig], gas: 1_000_000n});
  must(getAddress(await pub.readContract({address: REGISTRY, abi: REG_ABI, functionName: 'getAgentWallet', args: [id2]})) === getAddress(W2.a.address), 'agent 2 wallet was not set');
  const rcR2 = await send(S.w, {address: R2, abi: ROUTER_ABI, functionName: 'registerSelf', args: [REGISTRY, 'https://example.com/lab-contract-agent.json'], gas: 3_000_000n});
  const idR2 = BigInt(rcR2.logs.find(l => l.address.toLowerCase() === REGISTRY.toLowerCase() && l.topics.length === 4).topics[3]);
  must(getAddress(await pub.readContract({address: REGISTRY, abi: REG_ABI, functionName: 'ownerOf', args: [idR2]})) === getAddress(R2), 'the contract agent is not registered to itself');
  // tokens and approvals
  for (const u of [D, A1, A2, A3, S, W2]) for (const t of [c0, c1]) {
    await send(D.w, {address: t, abi: TOKEN_ABI, functionName: 'mint', args: [u.a.address, BigInt(randomInt(100, 10_000)) * 10n ** 21n]});
    for (const r of [R1, R2]) await send(u.w, {address: t, abi: TOKEN_ABI, functionName: 'approve', args: [r, 2n ** 256n - 1n]});
  }
  const key = {currency0: c0, currency1: c1, fee: 3000, tickSpacing: 60, hooks: gate};
  await send(D.w, {address: POOL_MANAGER, abi: PM_ABI, functionName: 'initialize', args: [key, 2n ** 96n]});
  Object.assign(ctx, {D, A1, A2, A3, S, W2, signer, wrongSigner, R1, R2, gate, key, id1, id2, id3, idR2, send});
} catch (e) { failedSetup = e; }
if (failedSetup) { console.log(`FAIL setup: ${short(failedSetup)}`); process.exit(1); }

const {D, A1, A2, A3, S, W2, signer, wrongSigner, R1, R2, gate, key, id1, id2, id3, idR2, send} = ctx;
const now = async () => (await pub.getBlock()).timestamp;
const domain = {name: 'NJC Agent Gate', version: '1', chainId: 4663, verifyingContract: gate};
async function pass(o = {}) {
  const t = await now();
  return {agentId: id1, account: A1.a.address, titleHash: keccak256(toHex(`njc-title:${Math.random()}`)), issuedAt: t - 60n, expiresAt: t + 3600n, ...o};
}
const sign = (p, by = signer) => by.signTypedData({domain, types: PASS_TYPES, primaryType: 'TitlePass', message: p});
const hookData = (p, sig) => encodeAbiParameters(HOOKDATA, [p, sig]);
const addParams = (d = 10n ** 18n) => ({tickLower: -600, tickUpper: 600, liquidityDelta: d, salt: pad('0x0', {size: 32})});
const swapParams = () => ({zeroForOne: true, amountSpecified: -BigInt(randomInt(100, 5000)) * 10n ** 12n, sqrtPriceLimitX96: MIN_SQRT + 1n});
const swapData = hd => encodeFunctionData({abi: ROUTER_ABI, functionName: 'swap', args: [key, swapParams(), hd]});
const addData = hd => encodeFunctionData({abi: ROUTER_ABI, functionName: 'modifyLiquidity', args: [key, addParams(), hd]});
const calls = async (from, to, data) => { await pub.call({account: from, to, data, gas: G()}); return true; };
const isRevert = e => { for (let c = e; c; c = c.cause) if (/revert/i.test(`${c.name} ${c.shortMessage || ''} ${c.details || ''} ${c.message || ''}`.slice(0, 2000)) && !/timeout|fetch failed|ECONNREFUSED|socket/i.test(`${c.details || ''}`)) return true; return false; };
// A refusal must hold both ways at random gas: an eth_call that reverts, and a real transaction that is mined reverted.
async function refused(from, to, data) {
  let outcome = 'went through';
  try { await pub.call({account: from, to, data, gas: G()}); } catch (e) { outcome = isRevert(e) ? 'reverted' : `errored: ${short(e)}`; }
  must(outcome === 'reverted', `the call ${outcome}; it must revert`);
  const w = WALLETS.get(from.toLowerCase());
  if (w) {
    const hash = await w.sendTransaction({to, data, gas: G(), chain});
    const rc = await pub.waitForTransactionReceipt({hash});
    must(rc.status === 'reverted', 'the transaction was mined successfully; it must revert');
  }
}
const admittedIn = (rc, p) => rc.logs.filter(l => l.address.toLowerCase() === gate.toLowerCase()).map(l => { try { return decodeEventLog({abi: GATE_ABI, ...l}); } catch { return null; } })
  .some(e => e?.eventName === 'Admitted' && e.args.agentId === p.agentId && getAddress(e.args.account) === getAddress(p.account) && e.args.titleHash === p.titleHash);

// ---- the checks ----
await check('getters return the constructor values', async () => {
  const r = fn => pub.readContract({address: gate, abi: GATE_ABI, functionName: fn});
  must(getAddress(await r('POOL_MANAGER')) === getAddress(POOL_MANAGER), 'POOL_MANAGER');
  must(getAddress(await r('IDENTITY_REGISTRY')) === getAddress(REGISTRY), 'IDENTITY_REGISTRY');
  must(getAddress(await r('TITLE_SIGNER')) === getAddress(signer.address), 'TITLE_SIGNER');
  must(await r('MAX_PASS_AGE') === MAX_PASS_AGE, 'MAX_PASS_AGE is not 21600');
});
await check('passDigest is the EIP-712 digest', async () => {
  const p = await pass();
  const got = await pub.readContract({address: gate, abi: GATE_ABI, functionName: 'passDigest', args: [p]});
  must(got === hashTypedData({domain, types: PASS_TYPES, primaryType: 'TitlePass', message: p}), 'digest differs from EIP-712');
});
await check('an agent with a valid pass adds liquidity through a router, and Admitted is logged', async () => {
  const p = await pass(), rc = await send(A1.w, {address: R1, abi: ROUTER_ABI, functionName: 'modifyLiquidity', args: [key, addParams(10n ** 21n), hookData(p, await sign(p))], gas: G()});
  must(admittedIn(rc, p), 'no Admitted(agentId, account, titleHash) log');
});
await check('an agent with a valid pass swaps through a router, and Admitted is logged', async () => {
  const p = await pass(), rc = await send(A1.w, {address: R1, abi: ROUTER_ABI, functionName: 'swap', args: [key, swapParams(), hookData(p, await sign(p))], gas: G()});
  must(admittedIn(rc, p), 'no Admitted log');
});
await check('the agent wallet is admitted when it differs from the owner', async () => {
  const p = await pass({agentId: id2, account: W2.a.address});
  must(await calls(W2.a.address, R1, swapData(hookData(p, await sign(p)))), 'refused');
});
await check('the owner is admitted when the agent wallet differs', async () => {
  const p = await pass({agentId: id2, account: A2.a.address});
  must(await calls(A2.a.address, R1, swapData(hookData(p, await sign(p)))), 'refused');
});
await check('an agent contract that is the locker itself is admitted as sender', async () => {
  const p = await pass({agentId: idR2, account: R2}), rc = await send(S.w, {address: R2, abi: ROUTER_ABI, functionName: 'swap', args: [key, swapParams(), hookData(p, await sign(p))], gas: G()});
  must(admittedIn(rc, p), 'no Admitted log');
});
await check('a pass exactly MAX_PASS_AGE long is accepted', async () => {
  const t = await now(), p = await pass({issuedAt: t - 100n, expiresAt: t - 100n + MAX_PASS_AGE});
  must(await calls(A1.a.address, R1, swapData(hookData(p, await sign(p)))), 'refused');
});
const refusals = [
  ['no hookData (swap)', async () => refused(S.a.address, R1, swapData('0x'))],
  ['no hookData (add liquidity)', async () => refused(S.a.address, R1, addData('0x'))],
  ['garbage hookData', async () => refused(A1.a.address, R1, swapData('0xdeadbeef'))],
  ['a valid pass copied by another caller', async () => { const p = await pass(); const hd = hookData(p, await sign(p)); must(await calls(A1.a.address, R1, swapData(hd)), 'control failed'); await refused(S.a.address, R1, swapData(hd)); }],
  ["a contract agent's pass used through another router", async () => { const p = await pass({agentId: idR2, account: R2}); await refused(S.a.address, R1, swapData(hookData(p, await sign(p)))); }],
  ['the wrong signer', async () => { const p = await pass(); await refused(A1.a.address, R1, swapData(hookData(p, await sign(p, wrongSigner)))); }],
  ['an expired pass', async () => { const t = await now(); const p = await pass({issuedAt: t - 7200n, expiresAt: t - 1n}); await refused(A1.a.address, R1, swapData(hookData(p, await sign(p)))); }],
  ['a pass issued in the future', async () => { const t = await now(); const p = await pass({issuedAt: t + 3600n, expiresAt: t + 7200n}); await refused(A1.a.address, R1, swapData(hookData(p, await sign(p)))); }],
  ['a pass longer than 6 hours', async () => { const t = await now(); const p = await pass({issuedAt: t - 100n, expiresAt: t - 100n + MAX_PASS_AGE + 1n}); await refused(A1.a.address, R1, swapData(hookData(p, await sign(p)))); }],
  ['a pass for another agent', async () => { const p = await pass({agentId: id2}); await refused(A1.a.address, R1, swapData(hookData(p, await sign(p)))); }],
  ['a pass for an agent that does not exist', async () => { const p = await pass({agentId: 10n ** 15n}); await refused(A1.a.address, R1, swapData(hookData(p, await sign(p)))); }],
  ['a pass naming the zero account', async () => { const p = await pass({account: zeroAddress}); await refused(A1.a.address, R1, swapData(hookData(p, await sign(p)))); }],
  ['a tampered pass (titleHash changed after signing)', async () => { const p = await pass(), sig = await sign(p); await refused(A1.a.address, R1, swapData(hookData({...p, titleHash: keccak256('0x01')}, sig))); }],
  ['a high-s signature', async () => { const p = await pass(), sg = parseSignature(await sign(p)); const s = N - BigInt(sg.s);
    await refused(A1.a.address, R1, swapData(hookData(p, serializeSignature({r: sg.r, s: pad(toHex(s), {size: 32}), yParity: 1 - sg.yParity})))); }],
  ['a 64-byte signature', async () => { const p = await pass(), sig = await sign(p); await refused(A1.a.address, R1, swapData(hookData(p, sig.slice(0, 130)))); }],
  ['a signature with v other than 27 or 28', async () => { const p = await pass(), sig = await sign(p); await refused(A1.a.address, R1, swapData(hookData(p, sig.slice(0, 130) + '1d'))); }],
  ['adding liquidity without a pass', async () => refused(A1.a.address, R1, addData('0x'))],
];
for (const [name, fn] of refusals) await check(`refused: ${name}`, fn);
await check('refused: a pass after the agent is sold', async () => {
  const p = await pass({agentId: id3, account: A3.a.address}), hd = hookData(p, await sign(p));
  must(await calls(A3.a.address, R1, swapData(hd)), 'control failed before the sale');
  const buyer = privateKeyToAccount(generatePrivateKey()).address;
  await send(A3.w, {address: REGISTRY, abi: REG_ABI, functionName: 'transferFrom', args: [A3.a.address, buyer, id3], gas: 500_000n});
  await refused(A3.a.address, R1, swapData(hd));
});
await check('removing liquidity needs no pass', async () => {
  await send(A1.w, {address: R1, abi: ROUTER_ABI, functionName: 'modifyLiquidity', args: [key, addParams(-(10n ** 18n)), '0x'], gas: G()});
});
await check('a direct beforeSwap call that is not from the PoolManager reverts', async () => {
  const p = await pass(), data = encodeFunctionData({abi: GATE_ABI, functionName: 'beforeSwap', args: [A1.a.address, key, swapParams(), hookData(p, await sign(p))]});
  await refused(A1.a.address, gate, data);
});

const failed = results.filter(r => r[1]).length;
console.log(`agent-gate: ${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
