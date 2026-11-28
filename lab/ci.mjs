// JS jobs in CI (protected; run on the CI host from the trusted base checkout). Graders run here; every submitted tool runs
// in its own sandbox per case (lab/sandbox.mjs). Only jobs whose tool folder this change touches run (a merged tool never
// runs again in later pull requests). No isolation canary ever runs on GitHub-hosted runners: a job whose status is
// "canary" is skipped here, always. The isolation canary is New Jazz City's own sandbox test, run on its own machine.
// Cutover: CI runs the BASE copy of this file, so while main still has job 000 any CI run (or re-run of an older run) executes
// the old canary. This removal lands by a pull request merged with GitHub Actions OFF and KB's one-time ruleset bypass,
// with the Lab closed or under a public HALT, following the checklist in SECURITY.md ("S4, S5, S6 (moved)").
// CI calls this file directly: no package scripts, no installs. Exit 0 only if every harness that ran passed.
// Usage: node <base>/lab/ci.mjs --tree <dir> --changed "<tool names>"
import {spawnSync} from 'node:child_process';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const BASE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const TREE = resolve(arg('--tree') || BASE), CHANGED = new Set(String(arg('--changed') || '').split(/\s+/).filter(Boolean));
const IMAGE = JSON.parse(readFileSync(join(BASE, 'lab/deps.json'), 'utf8')).nodeImage;
let ran = 0, failed = 0;
for (const dir of readdirSync(join(BASE, 'jobs')).sort()) {
  const manifest = join(BASE, 'jobs', dir, 'job.json');
  if (!existsSync(manifest)) continue;
  const job = JSON.parse(readFileSync(manifest, 'utf8'));
  if ((job.kind || 'js') !== 'js') continue;
  if (job.status === 'canary') { console.log(`job ${job.id}: a canary job never runs on GitHub-hosted runners (skipped)`); continue; }
  if (!CHANGED.has(job.tool)) { console.log(`job ${job.id}: not touched by this change`); continue; }
  const root = TREE;
  if (!existsSync(join(root, 'tools', job.tool))) { console.log(`job ${job.id}: tools/${job.tool}/ not present`); continue; }
  ran++;
  const r = spawnSync(process.execPath, [join(BASE, job.harness)], {stdio: ['ignore', 'inherit', 'inherit'], timeout: 12 * 60 * 1000, killSignal: 'SIGKILL',
    env: {PATH: process.env.PATH, HOME: process.env.HOME || '/tmp', LAB_TOOL_ROOT: root, LAB_IMAGE: IMAGE, ...(process.env.LAB_SANDBOX ? {LAB_SANDBOX: process.env.LAB_SANDBOX} : {})}});
  const pass = r.status === 0;
  if (!pass) failed++;
  console.log(`job ${job.id}: ${pass ? 'PASS' : 'FAIL'}${r.error ? ` (${r.error.code || r.error.message})` : ''}`);
}
console.log(`ci: ${ran - failed}/${ran} js job harnesses passed`);
process.exit(failed ? 1 : 0);
