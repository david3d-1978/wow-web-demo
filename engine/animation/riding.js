import * as T from '/three/three.module.js';

export function saddlePosition(rig, out) {
  const seat = rig.mountInfo?.seat;
  if (!seat) return rig.seat.getWorldPosition(out);
  return rig.seat.localToWorld(out.fromArray(seat.offset));
}

export function configureRide(h, rig, human) {
  const info = rig.mountInfo;
  if (!info) return;
  const { actions, seat } = info;
  const size = 1 / info.scale;
  const relative =
    !seat || seat.height < 0.6 ? size : T.MathUtils.clamp(size, seat.height / 2.05, seat.height / 1.28);
  h.scale = 1 / T.MathUtils.clamp(relative, 0.38, 4);
  h.actions = actions;
  const pose = info.pose ?? 91;
  h.posture = human.duration(pose) ? pose : 91;
  if (h.airSpeed) {
    const hover = actions.hover ?? actions.fly ?? actions.stand;
    const fly = actions.fly ?? actions.hover ?? actions.run;
    h.flight = [hover, fly, actions.left ?? fly, actions.right ?? fly];
  }
}

export function releaseRig(rig) {
  if (!rig) return;
  rig.mesh.removeFromParent();
  rig.mixer.stopAllAction();
  rig.mixer.uncacheRoot(rig.mesh);
  rig.mesh.skeleton.dispose();
}

const groundActions = {
  0: 'stand',
  4: 'walk',
  5: 'run',
  13: 'back',
  37: 'jumpStart',
  38: 'jump',
  39: 'jumpEnd',
};

export function groundMotion(rig, mount, base, landing) {
  const actions = mount.actions;
  const motion = actions?.[groundActions[base]];
  return landing ? actions.land : (motion ?? (rig.duration(base) ? base : (actions?.stand ?? 0)));
}

export function summon(rig, mount) {
  const id = mount.actions?.summon;
  const duration = rig.duration(id);
  if (duration) rig.play(id, true);
  return duration;
}
