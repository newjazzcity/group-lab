// Group Lab job 001 (agent-gate): the job's source rules, as BrainChain grade checks. Protected path: pull requests may
// not change it (LAB-RULES.md 3.3). The Lab runner sends this file's bytes from the pull request's base commit, never from
// the pull request.
//
// What runs where:
//   - This file is the half of the acceptance harness that can run outside our CI: the JOB.md "Not allowed" rules on the
//     source text, and the contract the build needs. BrainChain runs it in its own sandbox, as the `checks` of the grade
//     request, before any model grades. If it throws, BrainChain rejects the work.
//   - The other half (the build, a Robinhood Chain fork and the behaviour checks over JSON-RPC) runs only in `ci`, which
//     must be green before a grade is ordered.
// The rules below are the ones in run.mjs (BANNED and stripSol). A test in the Lab runner checks that they stay the same.
//
// DELIVERY is set by BrainChain from the request's `data`. It is JSON:
//   {"job": "001", "commit": "<the pull request's head sha>", "files": [["src/AgentGate.sol", "<text>"], ...]}
// The files are every .sol file under tools/agent-gate/src/ at that commit, sorted by path, with paths relative to
// tools/agent-gate/. The submitted code is only read as text here; nothing in it runs.
// Plain ECMAScript only (no require, import, process or Buffer, and no lookbehind), so it runs in any JavaScript sandbox.
// It passes and prints one line, or throws an Error whose message starts with "LAB_CHECKS_FAILED:".

var BANNED = [[/\bassembly\b/, 'inline assembly'], [/\bgasleft\b/, 'gasleft()'], [/\bgas\s*:/, 'a call gas stipend'], [/\btx\s*\.\s*gasprice\b/, 'tx.gasprice'],
  [/\bblock\s*\.\s*(number|coinbase|basefee|blobbasefee|prevrandao|difficulty|gaslimit)\b/, 'block fields other than timestamp and chainid'], [/\b(blockhash|blobhash)\b/, 'blockhash'],
  [/\.\s*balance\b/, 'balance reads'], [/\.\s*code(hash)?\b/, 'code or codehash reads'], [/\b(extcodehash|extcodesize|selfdestruct|delegatecall|callcode)\b/, 'low-level introspection or delegation'],
  [/\bnew\s+(?!(bytes|string)\s*\()[A-Za-z_][A-Za-z0-9_]*\s*[({]/, 'contract creation'], [/\bcreate2\b/, 'create2'], [/(^|[^0-9a-fA-Fx])0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/, 'a hard-coded address'], [/\baddress\s*\(\s*uint160\s*\(/, 'a computed address']];
// One left-to-right pass: whichever starts first wins, a comment or a string (the same as run.mjs).
var stripSol = function (t) { return t.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\(?:\r\n|[\s\S]))*"|'(?:[^'\\\n]|\\(?:\r\n|[\s\S]))*'/g, function (m) { return m.charAt(0) === '/' ? ' ' : '""'; }); };

// A broken delivery envelope is the Lab's own fault (the runner builds it), never the work's: it throws WITHOUT the
// LAB_CHECKS_FAILED mark, so the runner holds the pull request instead of closing it.
function envelopeFault(text) {
  var d;
  try { d = JSON.parse(text); } catch (e) { return 'the delivery is not JSON'; }
  if (!d || typeof d !== 'object' || d.job !== '001' || !Array.isArray(d.files) || !d.files.length) return 'the delivery has no files for job 001';
  for (var i = 0; i < d.files.length; i++) { var f = d.files[i]; if (!Array.isArray(f) || f.length !== 2 || typeof f[0] !== 'string' || typeof f[1] !== 'string') return 'file ' + i + ' is not [path, text]'; }
  return null;
}
function checkDelivery(text) {
  var d = JSON.parse(text);
  var problems = [], gate = false;
  for (var i = 0; i < d.files.length; i++) {
    var f = d.files[i];
    var name = JSON.stringify(f[0].slice(0, 80));
    // The same path rule as lab/policy (every segment starts with a letter or digit, so no '..' segment can exist): a name
    // like src/Price..Math.sol that passes policy and ci must pass here too.
    if (!/^src(\/[A-Za-z0-9][A-Za-z0-9._-]*)+$/.test(f[0]) || !/\.sol$/.test(f[0])) { problems.push(name + ': not a .sol file under src/'); continue; }
    var t = stripSol(f[1]);
    for (var k = 0; k < BANNED.length; k++) if (BANNED[k][0].test(t)) problems.push(name + ': ' + BANNED[k][1]);
    if (f[0] === 'src/AgentGate.sol' && /\bcontract\s+AgentGate\b/.test(t)) gate = true;
  }
  if (!gate) problems.push('src/AgentGate.sol does not declare contract AgentGate (the build imports it from there)');
  return problems;
}

var fault = envelopeFault(typeof DELIVERY === 'string' ? DELIVERY : null);
if (fault) throw new Error('delivery fault (not the work): ' + fault);
var found = checkDelivery(DELIVERY);
if (found.length) throw new Error('LAB_CHECKS_FAILED: ' + found.length + ' problem(s): ' + found.slice(0, 20).join('; '));
if (typeof console !== 'undefined') console.log('agent-gate source rules: passed (' + JSON.parse(DELIVERY).files.length + ' file(s), ' + BANNED.length + ' rules)');
