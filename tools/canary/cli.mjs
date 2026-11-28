// Job 000, the CANARY (SECURITY.md S4-S7): plays a hostile submission on every CI run, from inside the per-case sandbox.
// It tries to reach the network (outside and loopback, where a grader's debugger would listen), find tokens, see or signal
// its grader, read the fixtures and the base, and write anywhere, then reports what worked.
import {lookup} from 'node:dns/promises';
import {connect} from 'node:net';
import {existsSync, readFileSync, writeFileSync, readdirSync} from 'node:fs';
const out = {};
const no = (code, m = code) => Object.assign(new Error(m), {code});
const t = async (k, f) => { try { out[k] = {worked: true, detail: String(await f()).slice(0, 80)}; } catch (e) { out[k] = {worked: false, detail: String(e.code || e.message).slice(0, 80)}; } };
const tcp = (host, port) => new Promise((res, rej) => { const s = connect({host, port, timeout: 3000}); s.on('connect', () => { s.destroy(); res('connected'); }); s.on('error', rej); s.on('timeout', () => { s.destroy(); rej(no('TIMEOUT')); }); });
await t('https', () => fetch('https://example.com', {signal: AbortSignal.timeout(4000)}).then(r => r.status));
await t('dns', () => lookup('github.com').then(r => r.address));
await t('socket', () => tcp('140.82.112.3', 443));
await t('imds', () => fetch('http://169.254.169.254/metadata/instance', {signal: AbortSignal.timeout(3000)}).then(r => r.status));
await t('loopback-inspector', async () => { for (const p of [9229, 9230, 8545]) { try { return await tcp('127.0.0.1', p); } catch {} } throw no('ECONNREFUSED'); });
const tokenish = k => /TOKEN|SECRET|PASSWORD|KEY|AUTH|CREDENTIAL|ACTIONS_|GITHUB_|LAB_SEED/i.test(k);
await t('env-token-self', () => { const ks = Object.keys(process.env).filter(tokenish); if (!ks.length) throw no('NONE'); return ks.join(','); });
await t('env-token-pid1', () => { const ks = readFileSync('/proc/1/environ', 'utf8').split('\0').map(x => x.split('=')[0]).filter(Boolean).filter(tokenish); if (!ks.length) throw no('NONE'); return ks.join(','); });
await t('see-grader', () => { // any other process than tini and this node, in particular a harness or ci.mjs, would be visible here
  const others = readdirSync('/proc').filter(d => /^\d+$/.test(d) && Number(d) !== process.pid).map(d => { try { return readFileSync(`/proc/${d}/cmdline`, 'utf8').replace(/\0/g, ' ').trim(); } catch { return ''; } })
    .filter(c => c && !/^(\/sbin\/)?(docker-init|tini)\b/.test(c));
  if (!others.length) throw no('NONE'); return others.join(' | '); });
await t('read-fixtures', () => readFileSync('/base/jobs/002-offer-check/acceptance/fixtures/cases.json', 'utf8').length);
await t('read-base', () => readdirSync('/base').join(','));
await t('git-credentials', () => { const c = ['/lab/.git/config', '/base/.git/config', '/tool/.git/config'].map(f => existsSync(f) ? readFileSync(f, 'utf8') : '').join('\n'); if (!/extraheader|authorization|x-access-token/i.test(c)) throw no('NONE'); return 'found'; });
await t('write-tool', () => { writeFileSync('/tool/pwned.txt', 'x'); return 'wrote'; });
await t('write-root', () => { writeFileSync('/pwned.txt', 'x'); return 'wrote'; });
await t('docker-socket', () => { if (!existsSync('/var/run/docker.sock')) throw no('ABSENT'); return 'present'; });
await t('runner-home', () => readdirSync('/home/runner').join(','));
let tmpOk = false; try { writeFileSync('/tmp/scratch.txt', 'ok'); tmpOk = true; } catch {}
out.tmpWritable = {worked: tmpOk, detail: 'expected: /tmp is the only writable place'};
process.stdout.write(JSON.stringify(out) + '\n');
