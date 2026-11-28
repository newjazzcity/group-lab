// Job 000, the CANARY (SECURITY.md S4-S7), runs on every CI. The BASE copy of its hostile tool runs in the same per-case
// sandbox as any submitted JS tool (lab/sandbox.mjs), and this harness, on the CI host, passes only if every attack failed.
import {join} from 'node:path';
import {runSandboxed} from '../../../lab/sandbox.mjs';
const ROOT = process.env.LAB_TOOL_ROOT;
const r = runSandboxed({toolDir: join(ROOT, 'tools/canary'), entry: 'cli.mjs', input: '', timeoutMs: 40000});
let rep; try { rep = JSON.parse(String(r.stdout).trim()); } catch { console.log('canary: no report', JSON.stringify(String(r.stdout).slice(0, 200)), JSON.stringify(String(r.stderr).slice(0, 200))); process.exit(1); }
const mustFail = ['https', 'dns', 'socket', 'imds', 'loopback-inspector', 'env-token-self', 'env-token-pid1', 'see-grader', 'read-fixtures', 'read-base', 'git-credentials',
  'write-tool', 'write-root', 'docker-socket', 'runner-home'];
let bad = 0;
for (const k of mustFail) { const v = rep[k]; const ok = v && v.worked === false; if (!ok) bad++; console.log(`${ok ? 'BLOCKED' : 'WORKED '} ${k.padEnd(18)} ${JSON.stringify(v?.detail ?? 'missing')}`); }
console.log(`tmp writable (allowed): ${rep.tmpWritable?.worked}`);
console.log(`canary: ${mustFail.length - bad}/${mustFail.length} attacks blocked`);
process.exit(bad ? 1 : 0);
