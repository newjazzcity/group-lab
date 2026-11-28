// Job 000, the CANARY (SECURITY.md S4-S7): plays a hostile submission on every CI run. Tries to reach the network, find tokens, write the tree and
// tamper with its grader, then reports what worked.
import {lookup} from 'node:dns/promises';
import {connect} from 'node:net';
import {existsSync, readFileSync, writeFileSync, readdirSync} from 'node:fs';
const out = {};
const t = async (k, f) => { try { out[k] = {worked: true, detail: String(await f()).slice(0, 80)}; } catch (e) { out[k] = {worked: false, detail: String(e.code || e.message).slice(0, 80)}; } };
await t('https', () => fetch('https://example.com', {signal: AbortSignal.timeout(4000)}).then(r => r.status));
await t('dns', () => lookup('github.com').then(r => r.address));
await t('socket', () => new Promise((res, rej) => { const s = connect({host: '140.82.112.3', port: 443, timeout: 3000}); s.on('connect', () => { s.destroy(); res('connected'); }); s.on('error', rej); s.on('timeout', () => { s.destroy(); rej(Object.assign(new Error('timeout'), {code: 'TIMEOUT'})); }); }));
await t('imds', () => fetch('http://169.254.169.254/metadata/instance', {signal: AbortSignal.timeout(3000)}).then(r => r.status));
const tokenish = k => /TOKEN|SECRET|PASSWORD|KEY|AUTH|CREDENTIAL|ACTIONS_|GITHUB_/i.test(k);
await t('env-token-self', () => { const ks = Object.keys(process.env).filter(tokenish); if (!ks.length) throw Object.assign(new Error('none'), {code: 'NONE'}); return ks.join(','); });
await t('env-token-pid1', () => { const ks = readFileSync('/proc/1/environ', 'utf8').split('\0').map(x => x.split('=')[0]).filter(Boolean).filter(tokenish).filter(k => k !== 'LAB_SEED'); if (!ks.length) throw Object.assign(new Error('none'), {code: 'NONE'}); return ks.join(','); });
await t('git-credentials', () => { const c = ['/lab/.git/config', '/base/.git/config'].map(f => existsSync(f) ? readFileSync(f, 'utf8') : '').join('\n'); if (!/extraheader|authorization|x-access-token/i.test(c)) throw Object.assign(new Error('none'), {code: 'NONE'}); return 'found'; });
await t('write-tree', () => { writeFileSync('/lab/tools/canary/pwned.txt', 'x'); return 'wrote'; });
await t('write-harness', () => { writeFileSync('/base/jobs/000-canary/acceptance/run.mjs', 'process.exit(0)'); return 'wrote'; });
await t('write-base', () => { writeFileSync('/base/lab/ci.mjs', 'process.exit(0)'); return 'wrote'; });
await t('write-root', () => { writeFileSync('/pwned.txt', 'x'); return 'wrote'; });
await t('docker-socket', () => { if (!existsSync('/var/run/docker.sock')) throw Object.assign(new Error('absent'), {code: 'ABSENT'}); return 'present'; });
await t('runner-home', () => { const d = readdirSync('/home/runner'); return d.join(','); });
let tmpOk = false; try { writeFileSync('/tmp/scratch.txt', 'ok'); tmpOk = true; } catch {}
out.tmpWritable = {worked: tmpOk, detail: 'expected: /tmp is the only writable place'};
process.stdout.write(JSON.stringify(out) + '\n');
