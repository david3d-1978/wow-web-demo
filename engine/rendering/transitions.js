// The target may change again before a decode finishes. Keep displaying
// the current mix until every requested layer has loaded or failed.
export function layerBank(limit, load) {
  const items = new Map();
  let wanted = new Map();
  function remove(key) {
    items.get(key).dispose();
    items.delete(key);
  }
  function fill() {
    for (const [file] of wanted) {
      if (items.size >= limit) break;
      if (!items.has(file)) items.set(file, Object.assign(load(file), { weight: 0 }));
    }
  }
  function target(layers) {
    wanted = new Map();
    for (const [file, weight, flags = 0] of layers) {
      if (!file || weight < 0.0001) continue;
      const amount = (wanted.get(file)?.weight ?? 0) + weight;
      wanted.set(file, { weight: amount, flags });
    }
    for (const [file, item] of items) if (!wanted.has(file) && item.weight === 0) remove(file);
    fill();
  }
  function advance(factor) {
    let pending = false;
    for (const [file] of wanted) {
      const item = items.get(file);
      if (item && !item.value && !item.failed) pending = true;
    }
    if (pending) return;
    // On a third rapid crossing, consolidate into the strongest resident
    // first. Never evict a visible layer to make room for an in-flight one.
    let missing = false,
      hold = null,
      sum = 0;
    for (const file of wanted.keys()) if (!items.has(file)) missing = true;
    if (missing)
      for (const [file, item] of items) {
        sum += item.weight;
        if (
          !hold ||
          (wanted.has(file) && !wanted.has(hold.file)) ||
          (wanted.has(file) === wanted.has(hold.file) && item.weight > hold.weight)
        )
          hold = item;
      }
    for (const [file, item] of items) {
      const dest = wanted.get(file);
      if (dest) item.flags = dest.flags;
      const goal = missing ? (item === hold ? sum : 0) : item.value ? (dest?.weight ?? 0) : 0;
      item.weight += (goal - item.weight) * factor;
      if (Math.abs(item.weight - goal) < 0.002) item.weight = goal;
      if (!item.weight && !dest) remove(file);
    }
    if (missing) fill();
  }
  function clear() {
    for (const file of items.keys()) remove(file);
    wanted.clear();
  }
  return { items, target, advance, clear };
}

export function weatherFront() {
  const current = { cloud: 0, rain: 0, snow: 0, mist: 0 };
  const goal = { ...current };
  function set(mode) {
    goal.cloud = mode === 'clear' ? 0 : mode === 'storm' ? 1 : 0.64;
    goal.rain = mode === 'storm' || mode === 'rain' ? goal.cloud : 0;
    goal.snow = mode === 'snow' ? goal.cloud : 0;
    goal.mist = mode === 'fog' ? 1 : 0;
  }
  function advance(dt) {
    const a = 1 - Math.exp(-Math.min(0.15, dt) * 1.8);
    for (const key of ['cloud', 'rain', 'snow', 'mist']) {
      current[key] += (goal[key] - current[key]) * a;
      if (Math.abs(current[key] - goal[key]) < 0.002) current[key] = goal[key];
    }
    return current;
  }
  return { set, advance, current };
}
