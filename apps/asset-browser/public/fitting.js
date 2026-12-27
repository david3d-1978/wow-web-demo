import * as T from 'three';
import { dressParts } from '/engine/rendering/raid-sets.js';
import { resources } from './model-data.js';

// Both studios use the same skin canvas and posed rig. Hand items have
// independent packs so swapping one never re-downloads a mount or armor.
export function fitAvatar(bundle, scene, signal) {
  const { data, pack, maps, root } = bundle;
  const { actor, outfit: suit } = data;
  const rig = pack.createRig(actor, 'preview');
  const hands = new Map();
  const grip = (actor.grip ?? []).map(([side, index, values]) => ({
    side,
    bone: rig.bones[index],
    rotation: new T.Quaternion().fromArray(pack.f32(values)).normalize(),
    original: rig.bones[index].quaternion.clone(),
  }));
  let outfit,
    disposed = false,
    revision = 0;
  function bind(group, items, request) {
    const fx = new T.Group();
    const layer = dressParts(
      fx,
      items,
      group.pack,
      { maps: group.maps, release() {} },
      rig,
      request,
      false,
      scene,
    );
    return layer;
  }
  function install() {
    if (!suit) return;
    const body = document.createElement('canvas');
    const ctx = body.getContext('2d');
    const texture = maps[actor.parts.find((p) => p[4].textureType === 1)[0]];
    const base = texture.image;
    body.width = base.width;
    body.height = base.height;
    ctx.drawImage(base, 0, 0);
    for (const [x, y, h, i] of suit.layers)
      if (maps[i].image?.width > 1) ctx.drawImage(maps[i].image, x, y, 256, h);
    texture.image = body;
    rig.bodyAtlas = texture;
    texture.needsUpdate = true;
    rig.dress = ({ head }) => {
      const visible = new Set([
        0,
        head ? 1 : 2,
        702,
        1702,
        1802,
        actor.parts.some((p) => p[4].geoset === 2002) ? 2002 : 2001,
        2201,
        2301,
        403,
        suit.robe ? 501 : 503,
        suit.robe ? 1302 : 1301,
      ]);
      if (suit.cloak != null) visible.add(1502);
      rig.mesh.material.forEach((mat, i) => {
        const f = actor.parts[i][4];
        mat.visible = visible.has(f.geoset);
        if (f.geoset === 1502 && suit.cloak != null) mat.map = maps[suit.cloak];
        else if (!f.fixedMap) mat.map = texture;
      });
    };
    outfit = bind(bundle, suit, signal);
  }
  function drop(hand) {
    const old = hands.get(hand);
    if (!old) return;
    // A pose need not have finger tracks, so explicitly undo the grip.
    for (const g of grip) if (g.side === (old.slot === 1 ? 1 : 2)) g.bone.quaternion.copy(g.original);
    old.layer.dispose();
    old.asset.maps.forEach((t) => t.dispose());
    hands.delete(hand);
  }
  async function equip(look, request) {
    const ticket = ++revision;
    outfit?.dress(look.helm);
    const changes = ['main', 'off'].filter((hand) => hands.get(hand)?.item.id !== look[hand]?.id);
    await Promise.all(
      changes.map(async (hand) => {
        const item = look[hand];
        if (!item) {
          drop(hand);
          return;
        }
        const asset = await resources(null, { weapon: item.id }, request);
        try {
          request.throwIfAborted();
          if (disposed || ticket !== revision) throw new DOMException('Preview changed', 'AbortError');
          const slot = hand === 'off' && item.slot === 1 ? 2 : item.slot;
          if (!rig.bones[rig.sockets[slot]]) throw Error('此体型缺少武器挂点');
          const layer = bind(asset, { parts: [[slot, asset.data.weapon]] }, request);
          layer.parts[0].piece.scale.setScalar(item.scale);
          drop(hand);
          hands.set(hand, { item, layer, asset, slot });
        } catch (e) {
          asset.maps.forEach((t) => t.dispose());
          throw e;
        }
      }),
    );
  }
  function layers() {
    return [outfit, hands.get('main')?.layer, hands.get('off')?.layer].filter(Boolean);
  }
  function update(dt, camera, effects = true) {
    const right = hands.get('main')?.slot === 1;
    const left = hands.has('off') || hands.get('main')?.slot === 2;
    if (right || left)
      for (const g of grip) if (g.side === 1 ? right : left) g.bone.quaternion.copy(g.rotation);
    // Armor and both hands sample one pose, even on a scaled saddle.
    if (!outfit && !hands.size) return;
    rig.mesh.updateWorldMatrix(true, true);
    outfit?.update(dt, camera, effects, true);
    for (const hand of hands.values()) hand.layer.update(dt, camera, effects, true);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    drop('main');
    drop('off');
    outfit?.dispose();
    root.removeFromParent();
    rig.mesh.geometry.dispose();
    rig.mesh.skeleton.dispose();
    rig.mixer.stopAllAction();
    rig.mixer.uncacheRoot(rig.mesh);
    if (!outfit) for (const m of pack.materials.values()) m.dispose();
    maps.forEach((t) => t.dispose());
  }
  try {
    install();
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    rig,
    outfit,
    equip,
    update,
    dispose,
    layers,
    get missing() {
      let n = bundle.missing.length + (suit?.missing.length || 0);
      for (const h of hands.values()) n += h.asset.missing.length;
      return n;
    },
    get hasFX() {
      return layers().some((l) => l.sparks.sources.length);
    },
    get meshes() {
      return layers()
        .flatMap((l) => l.parts.map((p) => p.piece))
        .filter((m) => m.visible);
    },
    reset() {
      for (const l of layers()) l.sparks.reset();
    },
    wire(on) {
      for (const m of [rig.mesh, ...this.meshes]) for (const mat of m.material) mat.wireframe = on;
    },
  };
}
