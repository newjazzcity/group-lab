// JS jobs in CI (protected; run from the trusted base checkout). For each base job of kind "js" whose tool folder is in
// the tree under test, run the BASE version of its acceptance harness against that tree. EVM jobs run in lab/ci-evm.sh.
// CI calls this file directly: no package scripts, no installs. Exit 0 only if every harness that ran passed.
// Usage: node <base>/lab/ci.mjs --tree <dir>
import {spawnSync} from 'node:child_process';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const BASE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const at = process.argv.indexOf('--tree'), TREE = resolve(at > 0 ? process.argv[at + 1] : BASE);
let ran = 0, failed = 0;
for (const dir of readdirSync(join(BASE, 'jobs')).sort()) {
  const manifest = join(BASE, 'jobs', dir, 'job.json');
  if (!existsSync(manifest)) continue;
  const job = JSON.parse(readFileSync(manifest, 'utf8'));
  if ((job.kind || 'js') !== 'js') continue;
  if (!existsSync(join(TREE, 'tools', job.tool))) { console.log(`job ${job.id}: tools/${job.tool}/ not present, nothing to check`); continue; }
  ran++;
  const r = spawnSync(process.execPath, [join(BASE, job.harness)], {stdio: ['ignore', 'inherit', 'inherit'], timeout: 8 * 60 * 1000, killSignal: 'SIGKILL',
    env: {PATH: process.env.PATH, HOME: '/tmp', LAB_TOOL_ROOT: TREE, LAB_SEED: process.env.LAB_SEED || ''}});
  const pass = r.status === 0;
  if (!pass) failed++;
  console.log(`job ${job.id}: ${pass ? 'PASS' : 'FAIL'}${r.error ? ` (${r.error.code || r.error.message})` : ''}`);
}
console.log(`ci: ${ran - failed}/${ran} js job harnesses passed`);
process.exit(failed ? 1 : 0);
