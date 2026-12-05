#!/usr/bin/env node
/**
 * Cross-platform zero-hardcoded-path launcher for the codex-collab Antigravity MCP server.
 * Bootstraps a persistent Python virtual environment in ${PLUGIN_DATA}/venv on first run
 * (preferring `uv`, falling back to system Python 3.11+) while keeping stdout clean for JSON-RPC.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';

function parseDataDir(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--data-dir' && argv[i + 1]) {
      return path.resolve(argv[i + 1]);
    }
    if (argv[i].startsWith('--data-dir=')) {
      return path.resolve(argv[i].slice('--data-dir='.length));
    }
  }
  const base = process.env.LOCALAPPDATA || os.homedir();
  return path.join(base, 'AgentCollab', 'codex-collab');
}

function logErr(msg) {
  process.stderr.write(`[codex-collab] ${msg}\n`);
}

function venvPythonPath(venvDir) {
  return IS_WIN
    ? path.join(venvDir, 'Scripts', 'python.exe')
    : path.join(venvDir, 'bin', 'python');
}

function canRun(cmd, args = ['--version']) {
  const res = spawnSync(cmd, args, {
    stdio: 'ignore',
    windowsHide: true,
    timeout: 8000,
  });
  return res.status === 0;
}

function findUv() {
  const candidates = IS_WIN
    ? [
        'uv.exe',
        'uv',
        path.join(os.homedir(), '.local', 'bin', 'uv.exe'),
        path.join(os.homedir(), '.cargo', 'bin', 'uv.exe'),
      ]
    : [
        'uv',
        path.join(os.homedir(), '.local', 'bin', 'uv'),
        path.join(os.homedir(), '.cargo', 'bin', 'uv'),
        '/opt/homebrew/bin/uv',
        '/usr/local/bin/uv',
      ];
  for (const cand of candidates) {
    if ((cand.includes(path.sep) && !fs.existsSync(cand))) continue;
    if (canRun(cand, ['--version'])) return cand;
  }
  return null;
}

function findSystemPython() {
  const candidates = IS_WIN
    ? [
        { cmd: 'python.exe', prefix: [] },
        { cmd: 'py.exe', prefix: ['-3'] },
        { cmd: 'python', prefix: [] },
      ]
    : [
        { cmd: 'python3', prefix: [] },
        { cmd: 'python', prefix: [] },
      ];
  for (const { cmd, prefix } of candidates) {
    const check = spawnSync(
      cmd,
      [...prefix, '-c', 'import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)'],
      { stdio: 'ignore', windowsHide: true, timeout: 8000 },
    );
    if (check.status === 0) {
      return { cmd, prefix };
    }
  }
  return null;
}

function runStep(cmd, args, cwd) {
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    encoding: 'utf8',
    timeout: 300_000,
  });
  if (res.stdout) process.stderr.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`);
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function acquireLock(lockFile) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    try {
      const fd = fs.openSync(lockFile, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      return true;
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        try {
          const stat = fs.statSync(lockFile);
          if (Date.now() - stat.mtimeMs > 240_000) {
            fs.unlinkSync(lockFile);
            continue;
          }
        } catch {
          // Lock removed concurrently.
        }
        sleepSync(300);
        continue;
      }
      return false;
    }
  }
  return false;
}

function releaseLock(lockFile) {
  try {
    fs.unlinkSync(lockFile);
  } catch {
    // Ignore cleanup errors.
  }
}

function ensureRuntime(dataDir) {
  const reqFile = path.join(PLUGIN_ROOT, 'requirements.txt');
  const reqHash = fs.existsSync(reqFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(reqFile)).digest('hex')
    : 'none';

  const venvDir = path.join(dataDir, 'venv');
  const markerFile = path.join(venvDir, '.deps-sha256');
  const venvPy = venvPythonPath(venvDir);

  const isReady = () =>
    fs.existsSync(venvPy)
    && fs.existsSync(markerFile)
    && fs.readFileSync(markerFile, 'utf8').trim() === reqHash;

  if (isReady()) {
    return venvPy;
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const lockFile = path.join(dataDir, '.venv-bootstrap.lock');
  const locked = acquireLock(lockFile);
  try {
    if (isReady()) {
      return venvPy;
    }
    const uv = findUv();
    if (uv) {
      logErr('首次启动：正在使用 uv 准备插件 Python 运行环境...');
      if (!fs.existsSync(venvPy)) {
        runStep(uv, ['venv', '--python', '>=3.11', venvDir], PLUGIN_ROOT);
      }
      runStep(uv, ['pip', 'install', '--python', venvPy, '-r', reqFile], PLUGIN_ROOT);
      fs.writeFileSync(markerFile, `${reqHash}\n`, 'utf8');
      return venvPy;
    }

    const sysPy = findSystemPython();
    if (sysPy) {
      logErr('首次启动：正在使用本机 Python 准备插件虚拟环境...');
      if (!fs.existsSync(venvPy)) {
        runStep(sysPy.cmd, [...sysPy.prefix, '-m', 'venv', venvDir], PLUGIN_ROOT);
      }
      runStep(venvPy, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', reqFile], PLUGIN_ROOT);
      fs.writeFileSync(markerFile, `${reqHash}\n`, 'utf8');
      return venvPy;
    }

    throw new Error(
      '未检测到 uv 或 Python 3.11+。请先安装 uv (https://docs.astral.sh/uv/) 或 Python 3.11+ 后重试。'
    );
  } finally {
    if (locked) releaseLock(lockFile);
  }
}

function main() {
  const argv = process.argv.slice(2);
  const dataDir = parseDataDir(argv);
  const py = ensureRuntime(dataDir);
  const hasDataDirArg = argv.some((a) => a === '--data-dir' || a.startsWith('--data-dir='));
  const serverArgs = ['-m', 'codex_collab.server', ...(hasDataDirArg ? argv : ['--data-dir', dataDir, ...argv])];

  const existingPyPath = process.env.PYTHONPATH ? `${PLUGIN_ROOT}${path.delimiter}${process.env.PYTHONPATH}` : PLUGIN_ROOT;
  const child = spawn(py, serverArgs, {
    cwd: PLUGIN_ROOT,
    stdio: 'inherit',
    windowsHide: true,
    env: {
      ...process.env,
      PYTHONPATH: existingPyPath,
      PYTHONUTF8: '1',
    },
  });

  const forward = (signal) => {
    if (!child.killed) {
      try {
        child.kill(signal);
      } catch {
        // Ignore already-exited child.
      }
    }
  };
  process.on('SIGINT', () => forward('SIGINT'));
  process.on('SIGTERM', () => forward('SIGTERM'));

  child.on('error', (err) => {
    logErr(`启动 MCP 服务失败：${err.message}`);
    process.exit(1);
  });
  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
    } else {
      process.exit(code ?? 0);
    }
  });
}

try {
  main();
} catch (err) {
  logErr(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
