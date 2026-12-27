// Diagnostic only: which kinds of child process can Node start on this machine?
import cp from 'node:child_process';
console.log('node', process.version, process.execPath);
const sys = process.env.SystemRoot + '\\System32\\';
const tries = [
  ['whoami (no args)', () => cp.spawnSync('whoami.exe', [])],
  ['whoami /upn (args)', () => cp.spawnSync('whoami.exe', ['/upn'])],
  ['hostname.exe', () => cp.spawnSync('hostname.exe', [])],
  ['cmd.exe (no args)', () => cp.spawnSync(sys + 'cmd.exe', [], { input: 'exit\r\n' })],
  ['cmd /c ver (full)', () => cp.spawnSync(sys + 'cmd.exe', ['/c', 'ver'])],
  ['powershell -v', () => cp.spawnSync(sys + 'WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-Command', '1'])],
  ['node -v', () => cp.spawnSync('C:\\Program Files\\nodejs\\node.exe', ['-v'])],
  ['node -v, no stdio', () => cp.spawnSync(process.execPath, ['-v'], { stdio: 'ignore' })],
  ['node -v, inherit', () => cp.spawnSync(process.execPath, ['-v'], { stdio: 'inherit' })],
  ['async spawn node', () => { const c = cp.spawn(process.execPath, ['-v']); return { error: null, stdout: 'spawned pid ' + c.pid }; }],
];
for (const [name, fn] of tries) {
  try { const r = fn(); console.log(name.padEnd(22), r.error ? `FAIL ${r.error.code}` : `ok (${String(r.stdout ?? '').trim().slice(0, 40)})`); }
  catch (e) { console.log(name.padEnd(22), `THROW ${e.code ?? e.message}`); }
}
