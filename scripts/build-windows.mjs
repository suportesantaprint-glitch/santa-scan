import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
if (process.platform !== 'win32') throw new Error('Gere o instalador em uma máquina Windows.');
const shell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const result = spawnSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'desktop/build.ps1'], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
