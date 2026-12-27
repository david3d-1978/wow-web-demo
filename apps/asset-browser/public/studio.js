import { localizedOption } from './language.js';
import { fitAvatar } from './fitting.js';
import * as T from 'three';
import { OrbitControls } from '/three/OrbitControls.js';

export function studio(canvas) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(29, 1, 0.025, 90);
  camera.up.set(0, 0, 1);
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.minDistance = 0.85;
  controls.maxDistance = 14;
  const key = new T.DirectionalLight(0xffedd4, 2.18),
    rim = new T.DirectionalLight(0xabceff, 2.8);
  key.position.set(4, -3, 5);
  rim.position.set(-4, 2, 3);
  scene.add(key, rim, new T.HemisphereLight(0xfffaff, 0xc6ad98, 1.85));
  const platform = new T.Mesh(
    new T.CylinderGeometry(0.86, 0.9, 0.055, 80),
    new T.MeshStandardMaterial({ color: 0x273443, roughness: 0.72 }),
  );
  platform.rotation.x = Math.PI / 2;
  platform.position.z = -0.04;
  scene.add(platform);
  const edge = new T.Mesh(new T.RingGeometry(0.81, 0.817, 80), new T.MeshBasicMaterial({ color: 0xb29b69 }));
  edge.position.z = -0.01;
  scene.add(edge);
  return { scene, camera, renderer, controls, platform, edge };
}

export function studioActor(bundle, scene, signal, action) {
  const avatar = fitAvatar(bundle, scene, signal);
  const rig = avatar.rig,
    previous = action.value;
  action.replaceChildren();
  for (const [id, title] of [
    [0, '站立'],
    [4, '行走'],
    [5, '奔跑'],
    [25, '战斗待机'],
    [26, '单手准备'],
    [27, '双手准备'],
    [28, '长柄准备'],
    [29, '持弓'],
    [17, '单手攻击'],
    [18, '双手攻击'],
    [19, '长柄攻击'],
    [21, '招架'],
    [24, '格挡'],
    [46, '射箭'],
    [53, '施法'],
    [67, '挥手'],
    [91, '骑乘姿势'],
  ]) {
    if (rig.actions[id]) action.add(localizedOption(title, id));
  }
  if ([...action.options].some((opt) => opt.value === previous)) action.value = previous;
  rig.play(Number(action.value));
  rig.mixer.update(0.1);
  scene.add(bundle.root);
  avatar.height = bundle.data.actor.bones[rig.sockets[11]][3] + 0.32;
  return avatar;
}
