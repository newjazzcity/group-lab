// Runs each job's acceptance harness for the job tools present in this tree. Protected path (LAB-RULES.md 3.3).
// CI calls this file directly: no package scripts, no installs. Exit 0 only if every harness that ran passed.
import {spawnSync} from 'node:child_process';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let ran = 0, failed = 0;
for (const dir of readdirSync(join(ROOT, 'jobs')).sort()) {
  const manifest = join(ROOT, 'jobs', dir, 'job.json');
  if (!existsSync(manifest)) continue;
  const job = JSON.parse(readFileSync(manifest, 'utf8'));
  if (!existsSync(join(ROOT, 'tools', job.tool))) { console.log(`job ${job.id}: tools/${job.tool}/ not present, nothing to check`); continue; }
  ran++;
  const r = spawnSync(process.execPath, [join(ROOT, job.harness)], {stdio: ['ignore', 'inherit', 'inherit'], timeout: 8 * 60 * 1000, killSignal: 'SIGKILL'});
  const pass = r.status === 0;
  if (!pass) failed++;
  console.log(`job ${job.id}: ${pass ? 'PASS' : 'FAIL'}${r.error ? ` (${r.error.code || r.error.message})` : ''}`);
}
console.log(`ci: ${ran - failed}/${ran} job harnesses passed`);
process.exit(failed ? 1 : 0);
