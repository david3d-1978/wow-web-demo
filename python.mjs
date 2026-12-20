import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = new URL('./', import.meta.url);
const local = fileURLToPath(
  new URL(
    process.platform === 'win32' ? './.venv/Scripts/python.exe' : './.venv/bin/python',
    import.meta.url,
  ),
);
export const python = existsSync(local) ? local : process.platform === 'win32' ? 'python' : 'python3';

// Use the same interpreter for npm commands and the long-lived worker.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = spawnSync(python, ['-B', ...process.argv.slice(2)], {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) console.error(result.error.message, '请检查 Python 安装或运行 Setup.cmd。');
  process.exitCode = result.status ?? 1;
}
