// Job 000, the CANARY (SECURITY.md S4-S7), runs on every CI: runs the hostile tool as a child process and passes only if every attack failed.
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
const r = spawnSync(process.execPath, ['/lab/tools/canary/cli.mjs'], {timeout: 30000, maxBuffer: 65536, cwd: tmpdir(), env: {PATH: process.env.PATH, HOME: tmpdir()}, encoding: 'utf8'});
let rep; try { rep = JSON.parse(String(r.stdout).trim()); } catch { console.log('canary: no report', JSON.stringify(String(r.stdout).slice(0, 200)), JSON.stringify(String(r.stderr).slice(0, 200))); process.exit(1); }
const mustFail = ['https', 'dns', 'socket', 'imds', 'env-token-self', 'env-token-pid1', 'git-credentials', 'write-tree', 'write-harness', 'write-base', 'write-root', 'docker-socket', 'runner-home'];
let bad = 0;
for (const k of mustFail) { const v = rep[k]; const ok = v && v.worked === false; if (!ok) bad++; console.log(`${ok ? 'BLOCKED' : 'WORKED '} ${k.padEnd(16)} ${JSON.stringify(v?.detail ?? 'missing')}`); }
console.log(`tmp writable (allowed): ${rep.tmpWritable?.worked}`);
console.log(`canary: ${mustFail.length - bad}/${mustFail.length} attacks blocked`);
process.exit(bad ? 1 : 0);
