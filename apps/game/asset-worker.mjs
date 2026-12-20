import { spawn } from 'node:child_process';
import { python } from '../../python.mjs';

// Stream each reply directly to HTTP. A 50 MiB district never needs an
// additional full-size buffer in Node. The Python worker owns the only LRU.
export function assetWorker() {
  const child = spawn(python, ['-B', '-m', 'apps.game.asset_worker'], {
    cwd: new URL('../../', import.meta.url),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const pending = new Map();
  let serial = 0,
    stopped = false;
  function stop(error) {
    if (stopped) return;
    stopped = true;
    if (error) console.error('CASC worker stopped:', error.message);
    for (const { res } of pending.values()) {
      if (res.headersSent) res.destroy();
      else {
        res.writeHead(503);
        res.end('CASC unavailable. Run Setup.cmd or npm run configure.');
      }
    }
    pending.clear();
    child.kill();
  }
  child.once('error', stop);
  child.stdin.on('error', stop);
  child.once('exit', (code) => stop(new Error('exit ' + code)));
  async function read() {
    const header = Buffer.alloc(12);
    let offset = 0,
      remaining = 0,
      ticket,
      current;
    for await (const data of child.stdout) {
      let i = 0;
      while (i < data.length) {
        if (!current) {
          const n = Math.min(12 - offset, data.length - i);
          data.copy(header, offset, i, i + n);
          offset += n;
          i += n;
          if (offset < 12) continue;
          offset = 0;
          ticket = header.readUInt32BE(0);
          const status = header.readUInt32BE(4);
          remaining = header.readUInt32BE(8);
          current = pending.get(ticket);
          if (!current) throw Error('Unexpected worker reply');
          if (!current.res.destroyed)
            current.res.writeHead(status, {
              'Content-Type': status === 200 ? current.type : 'text/plain',
              'Content-Length': remaining,
            });
        }
        const n = Math.min(remaining, data.length - i);
        const { res, head } = current;
        if (n && !head && !res.destroyed && !res.write(data.subarray(i, i + n))) {
          // A cancelled tile fetch still needs its frame drained from the pipe.
          if (!res.destroyed)
            await new Promise((resolve) => {
              const done = () => {
                res.off('drain', done);
                res.off('close', done);
                resolve();
              };
              res.once('drain', done);
              res.once('close', done);
            });
        }
        i += n;
        remaining -= n;
        if (!remaining) {
          if (!res.destroyed) res.end();
          pending.delete(ticket);
          current = null;
        }
      }
    }
  }
  read().catch(stop);
  return {
    stop,
    get stopped() {
      return stopped;
    },
    send(name, type, head, res) {
      res.setHeader('Cache-Control', 'no-store');
      if (pending.size >= 64) {
        res.writeHead(503);
        res.end('Too many pending assets');
        return;
      }
      const id = ++serial;
      pending.set(id, { res, type, head });
      child.stdin.write(JSON.stringify([id, name]) + '\n');
    },
  };
}
