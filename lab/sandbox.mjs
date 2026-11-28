// One sandbox per run of a submitted JS tool (protected). The grader stays on the CI host. The tool runs alone in a fresh
// container: its own process namespace, so the grader isn't even visible to it; no network, not even to a grader's
// debugger; a read-only root; only its own folder mounted, read-only; no environment; small limits. It gets stdin and
// gives back stdout. Independent review, 2026-11-28: a tool sharing a container with its grader could signal the grader's
// Node into opening its inspector and rewrite its exit.
// LAB_SANDBOX=local (local checks only; CI never sets it) runs the tool as a plain child process instead.
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';

export function runSandboxed({toolDir, entry, input, timeoutMs = 5000, maxBuffer = 64 * 1024, image = process.env.LAB_IMAGE}) {
  if (process.env.LAB_SANDBOX === 'local') {
    return spawnSync(process.execPath, [`${toolDir}/${entry}`], {input, timeout: timeoutMs, maxBuffer, encoding: 'utf8', killSignal: 'SIGKILL', env: {PATH: '/usr/bin:/bin', HOME: '/tmp'}, cwd: '/tmp'});
  }
  if (!image) throw Error('LAB_IMAGE is required');
  const name = `lab-case-${randomBytes(6).toString('hex')}`;
  const r = spawnSync('docker', ['run', '--rm', '-i', '--name', name, '--init', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--pids-limit', '64', '--memory', '256m', '--cpus', '1', '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m', '--user', '1000:1000',
    '-v', `${toolDir}:/tool:ro`, '-w', '/tmp', image, 'node', `/tool/${entry}`],
    {input, timeout: timeoutMs + 10000, maxBuffer, encoding: 'utf8', killSignal: 'SIGKILL'}); // + container start-up
  if (r.error || r.status === null) spawnSync('docker', ['rm', '-f', name], {timeout: 30000});
  return r;
}
