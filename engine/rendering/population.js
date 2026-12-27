import { request } from './stream.js';

// A diameter below one cell keeps the read window bounded to four cells.
const cellSize = 128;
export const radius = 60;
export const retirement = 78;
export const altitude = 55;
export const interval = 0.32;

export function populationCells(url) {
  const cells = new Map();
  function update(player, enabled) {
    const wanted = new Set();
    if (enabled)
      for (
        let i = Math.floor((player.x - radius) / cellSize);
        i <= Math.floor((player.x + radius) / cellSize);
        i++
      )
        for (
          let j = Math.floor((player.y - radius) / cellSize);
          j <= Math.floor((player.y + radius) / cellSize);
          j++
        ) {
          const key = i + '-' + j;
          wanted.add(key);
          if (cells.has(key) && !(cells.get(key).retry <= performance.now())) continue;
          const cell = { rows: null, controller: new AbortController() };
          cells.set(key, cell);
          request(url(i, j), 'json', cell.controller.signal)
            .then((rows) => {
              cell.rows = rows;
            })
            .catch(() => {
              cell.rows = [];
              cell.retry = performance.now() + 15000;
            });
        }
    for (const [key, cell] of cells)
      if (!wanted.has(key)) {
        cell.controller.abort();
        cells.delete(key);
      }
  }

  return { cells, update, clear: () => update(null, false) };
}
