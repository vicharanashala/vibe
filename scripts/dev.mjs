import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function resolvePnpmCommand() {
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const cachedPnpm = path.join(
      process.env.LOCALAPPDATA,
      'node',
      'corepack',
      'v1',
      'pnpm',
      '10.12.1',
      'bin',
      'pnpm.cjs',
    );
    if (fs.existsSync(cachedPnpm)) {
      return { cmd: process.execPath, baseArgs: [cachedPnpm] };
    }
  }
  return { cmd: process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', baseArgs: [] };
}

const { cmd, baseArgs } = resolvePnpmCommand();

const services = [
  { name: 'backend', cwd: path.join(rootDir, 'backend'), color: '\x1b[36m' },
  { name: 'frontend', cwd: path.join(rootDir, 'frontend'), color: '\x1b[35m' },
];

const reset = '\x1b[0m';
const children = [];

function prefixStream(stream, label, color) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length > 0) {
        process.stdout.write(`${color}[${label}]${reset} ${line}\n`);
      }
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) {
      process.stdout.write(`${color}[${label}]${reset} ${buffer}\n`);
    }
  });
}

function killTree(child) {
  if (!child || child.killed || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    // Process already exited
  }
}

let shuttingDown = false;
function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\nStopping backend and frontend...');
  for (const child of children) {
    killTree(child);
  }
  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log('Starting ViBe (backend + frontend)... Press Ctrl+C to stop.\n');

for (const service of services) {
  const child = spawn(cmd, [...baseArgs, 'dev'], {
    cwd: service.cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32' && cmd.endsWith('.cmd'),
  });

  children.push(child);
  prefixStream(child.stdout, service.name, service.color);
  prefixStream(child.stderr, service.name, service.color);

  child.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`${service.color}[${service.name}]${reset} exited with code ${code ?? 0}`);
      shutdown(code ?? 1);
    }
  });
}
