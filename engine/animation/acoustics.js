import { Vector3 } from '/three/three.module.js';

// Use the resident collision index, never the visible mesh list: portal culling
// and opening a door must not make the other walls disappear acoustically.
const up = new Vector3(0, 0, 1);
const caves = new Set([108444, 108483, 108528, 108538, 109550, 109567]);
export function enclosure(world, point, fid, camera = false) {
  if (!world) return 'outside';
  const room = world.roomAt?.(point);
  const id = Number(fid || room?.id);
  if (room?.inn) return 'inn';
  if (room?.cave || caves.has(id)) return 'mine';
  const ear = point.clone();
  if (!camera) ear.z += 1.35;
  const height = world.acousticCast(ear, up, 84);
  if (!room && !Number.isFinite(height)) return 'outside';
  if (id === 106851 || id === 106747) return 'inn';
  if (id === 113992 || height > 8) return 'hall';
  return 'room';
}

// Fixed taps avoid pitch sweeps on a threshold. Each loop has damping and
// feedback below unity. There is one shared return per listener, no IR assets.
const presets = {
  outside: [0, 0, 0, 0],
  inn: [0.19, 0.46, 0, 2650],
  room: [0.22, 0.54, 0.025, 3300],
  hall: [0.28, 0.72, 0.10, 4900],
  mine: [0.29, 0.67, 0.34, 3100],
};

function reflections(ctx, bus, send) {
  const branches = [0.023, 0.037, 0.061, 0.176].map((time, i) => {
    const delay = ctx.createDelay(0.2),
      filter = ctx.createBiquadFilter(),
      feedback = ctx.createGain(),
      gain = ctx.createGain(),
      pan = ctx.createStereoPanner();
    delay.delayTime.value = time;
    filter.Q.value = -4;
    feedback.gain.value = gain.gain.value = 0;
    pan.pan.value = [-0.58, 0.51, -0.24, 0.23][i];
    send.connect(delay).connect(filter).connect(gain).connect(pan).connect(bus);
    filter.connect(feedback).connect(delay);
    return { delay, filter, feedback, gain, pan };
  });
  return {
    tune(kind) {
      const [amount, decay, echo, high] = presets[kind];
      branches.forEach(({ gain, feedback, filter }, i) => {
        gain.gain.setTargetAtTime(i === 3 ? echo : amount * [0.85, 0.6, 0.45][i], ctx.currentTime, 0.21);
        feedback.gain.setTargetAtTime(i === 3 ? echo * 1.26 : decay, ctx.currentTime, 0.2);
        filter.frequency.setTargetAtTime(high || 2600, ctx.currentTime, 0.18);
      });
    },
    close() {
      send.disconnect();
      for (const line of branches) for (const node of Object.values(line)) node.disconnect();
    },
  };
}

export function acoustics(ctx, bus) {
  const send = ctx.createGain(),
    ear = new Vector3(),
    dir = new Vector3();
  let tail, world, kind = 'outside', mix = 0, last = ctx.currentTime, release = 0, budget = 0;
  function listen(type, space, p, camera) {
    const t = ctx.currentTime;
    world = space;
    budget = 3;
    ear.copy(p).z += camera ? 0 : 1.35;
    if (type !== kind) {
      kind = type;
      if (kind !== 'outside') tail ??= reflections(ctx, bus, send);
      tail?.tune(kind);
      release = t + 1.6;
    }
    if (tail && kind === 'outside' && t > release) {
      tail.close();
      tail = null;
    }
    mix += (Number(kind !== 'outside') - mix) * (1 - Math.exp(-Math.min(0.25, t - last) / 0.36));
    if (Math.abs(Number(kind !== 'outside') - mix) < 0.001) mix = Number(kind !== 'outside');
    last = t;
  }
  function sample(node, fresh = false) {
    const t = ctx.currentTime;
    if (world && budget && t >= (node.probe ?? 0) && node.event !== 'wind' && node.event !== 'foot') {
      const height = node.key || node.event === 'bird' ? 0 : node.event === 'step' ? 0.18 : 1.22;
      dir.copy(node.at).z += height;
      dir.sub(ear);
      const len = dir.length();
      node.blocked = len > 0.65 && world.acousticCast(ear, dir.normalize(), len - 0.24) < len - 0.24;
      node.probe = t + (node.key ? 0.33 : 0.19);
      budget--;
    }
    const outside = ['wind', 'water', 'bird', 'town'].includes(node.event);
    const damp = outside ? mix : 0;
    const level = node.volume * (node.blocked ? 0.26 : 1) * (1 - damp * 0.9);
    const high = node.blocked ? 1150 : 19800 - damp * 17700;
    if (fresh && !node.key) node.gain.gain.value = level;
    else if (level !== node.level) node.gain.gain.setTargetAtTime(level, t, node.key ? 0.16 : 0.065);
    if (fresh) node.filter.frequency.value = high;
    else if (high !== node.high) node.filter.frequency.setTargetAtTime(high, t, 0.085);
    node.high = high;
    node.level = level;
  }
  return {
    send, listen, sample,
    close() { tail?.close(); },
    get mix() { return mix; },
    get kind() { return kind; },
    get wet() { return !!tail; },
  };
}
