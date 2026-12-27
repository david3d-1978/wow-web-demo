import * as T from '/three/three.module.js';
import { effectPool } from '/engine/animation/model-effects.js';
import { instanceMotion, animateRig, hasFX } from './renderer.js';

const variantOrder = ['经典', '联盟', '部落', '随机', '10人', '普通', '25人', '圣化', '英雄', '史诗'];

// Factions are peers, so retain the original Alliance default for T9.
export function preferredVariant(group) {
  return group.find((row) => row.variant === '联盟') ?? group.at(-1);
}

export function tiersFor(journal, role) {
  const mask = 1 << role;
  const entries = new Map();
  for (const row of journal.sets) {
    if (!(row.mask & mask)) continue;
    if (!entries.has(row.tier)) entries.set(row.tier, []);
    entries.get(row.tier).push(row);
  }
  return [...entries.values()]
    .map((list) => list.sort((a, b) => variantOrder.indexOf(a.variant) - variantOrder.indexOf(b.variant)))
    .sort((a, b) => a[0].tier - b[0].tier);
}
export function classLabel(row, role, classes) {
  return row.mask === 1 << role
    ? classes[role]
    : ({ 400: '布甲', 35: '板甲', 4164: '锁甲', 3592: '皮甲' }[row.mask] ?? '同甲种') + '共享';
}
export function dressParts(
  root,
  data,
  pack,
  lease,
  avatar,
  signal,
  open = false,
  effectSpace = avatar.mesh.parent,
) {
  const rigs = [],
    parts = [];
  const sparks = effectPool(root, lease.maps);
  const owned = [];
  let elapsed = 0;
  function dispose() {
    for (const rig of rigs) {
      rig.mixer.stopAllAction();
      rig.mixer.uncacheRoot(rig.mesh);
      rig.mesh.skeleton.dispose();
    }
    for (const { piece } of parts) {
      piece.removeFromParent();
      piece.geometry.dispose();
    }
    root.removeFromParent();
    sparks.dispose();
    for (const mat of owned) mat.dispose();
    for (const mat of pack.materials.values()) mat.dispose();
    lease.release();
  }
  try {
    signal.throwIfAborted();
    for (const [slot, model] of data.parts) {
      const rig = model.bones ? pack.createRig(model, 'tier', true) : null;
      let piece = rig?.mesh;
      if (slot === -1) {
        const [geometry, materials] = pack.geometry(model);
        const skin = new T.InterleavedBuffer(pack.bytes(model.skin), 8);
        geometry.setAttribute('skinIndex', new T.InterleavedBufferAttribute(skin, 4, 4));
        geometry.setAttribute('skinWeight', new T.InterleavedBufferAttribute(skin, 4, 0, true));
        piece = new T.SkinnedMesh(geometry, materials);
        piece.bind(avatar.mesh.skeleton, new T.Matrix4());
        avatar.mesh.add(piece);
      } else {
        piece ??= new T.Mesh(...pack.geometry(model));
        const bone = avatar.bones[avatar.sockets?.[slot] ?? data.sockets?.[slot]];
        if (bone) bone.add(piece);
      }
      const motion = instanceMotion(model, piece, lease.maps, owned);
      if (slot === -1 && avatar.bodyAtlas) {
        model.parts.forEach((part, i) => {
          if (part[4].bodyAtlas) piece.material[i].map = avatar.bodyAtlas;
        });
      }
      parts.push({ slot, piece, motion, rig, period: model.animPeriod });
      if (rig) rigs.push(rig);
      if (hasFX(model)) sparks.add(model, null, rig, piece);
    }
    // Emitters sample world-space bones. Their output must not inherit a saddle transform twice.
    effectSpace.add(root);
    function dress(helm) {
      for (const { slot, piece } of parts) piece.visible = slot !== 11 || helm;

      avatar.dress(
        { head: helm && !open && parts.some((p) => p.slot === 11), hands: true, feet: true },
        { ...data, maps: lease.maps },
      );
    }
    function update(dt, camera, effects = true, poseReady = false) {
      elapsed += dt;
      if (!poseReady) avatar.mesh.updateMatrixWorld(true);
      for (const rig of rigs) if (rig.mesh.visible) animateRig(rig, dt, camera, avatar);
      for (const { piece, rig, motion, period } of parts) {
        if (!piece.visible || !motion) continue;
        const time = rig?.actions[rig.animation]?.time ?? (period ? elapsed % period : elapsed);
        motion(rig?.animation ?? 0, time, dt);
      }
      if (root.visible && !effects) sparks.reset();
      root.visible = effects;
      if (effects) sparks.update(dt, camera);
    }
    return { dress, update, dispose, sparks, parts, data };
  } catch (e) {
    dispose();
    throw e;
  }
}
