import * as T from '/three/three.module.js';

const $ = (id) => document.getElementById(id);
const V = T.Vector3;
// World-space walking line through WMO 108444. Z separates the passages
// directly under the barn, the spiral in the silo and the two bridge decks.
export const path = [
  [-1610, 1468, -11.75],
  [-1615, 1468, -11.7],
  [-1619.0834, 1468.7961, -11.7022],
  [-1618.84, 1464.38, -11.65],
  [-1619.93, 1461.95, -11.62],
  [-1619.97, 1459.5, -11.56],
  [-1619.9534, 1459.2739, -11.554],
  [-1619.73, 1453.19, -12],
  [-1617.71, 1448.96, -12.04],
  [-1618.21, 1440.21, -12.11],
  [-1620.32, 1439.55, -10.9],
  [-1628.72, 1439.7, -6.01],
  [-1630.45, 1440.78, -5.17],
  [-1632.11, 1446.06, -5.18],
  [-1635.84, 1455.57, -5.1951],
  [-1636.23, 1450.68, -5.14],
  [-1637.63, 1446.52, -5.1442],
  [-1639.27, 1436.73, -5.15],
  [-1639.35, 1432.53, -7.22],
  [-1642.19, 1430.14, -8.5523],
  [-1645.69, 1430.19, -10.47],
  [-1647.2775, 1433.6175, -11.6039],
  [-1646.99, 1435.82, -13.25],
  [-1644.5, 1438.22, -14.81],
  [-1641.7466, 1437.2639, -15.6805],
  [-1641.04, 1436.06, -16.55],
  [-1641.08, 1433.61, -18.52],
  [-1642.49, 1432.94, -19.9],
  [-1646.76, 1428.81, -22.24],
  [-1650.29, 1427.12, -22.41],
  [-1660.18, 1422.39, -21.94],
  [-1665.78, 1422.49, -21.06],
  [-1669.25, 1424.3, -20.92],
  [-1671.28, 1428.19, -20.55],
  [-1671.6315, 1436.7215, -18.931],
  [-1666.09, 1444.55, -18.8],
  [-1653.64, 1456.65, -23.4156],
  [-1647.3, 1458.22, -24.52],
  [-1642.36, 1460.24, -24.39],
  [-1638.51, 1456.68, -24.1565],
  [-1639.37, 1451.08, -26.43],
  [-1643.76, 1444.55, -29.1249],
  [-1647.2, 1443.87, -29.56],
  [-1658.4, 1444.07, -31.61],
  [-1661.89, 1444.83, -31.69],
  [-1665.35, 1446.64, -31.85],
  [-1669.48, 1450.91, -30.63],
  [-1672.95, 1452.72, -30.55],
  [-1683.95, 1464.11, -34.14],
  [-1688.77, 1468.75, -34.71],
  [-1693.59, 1473.38, -34.6],
  [-1699.14, 1476.28, -34.35],
  [-1702.94, 1479.5, -33.98],
  [-1703.44, 1478.2929, -34.4612],
  [-1704.44, 1477.2929, -34.8085],
  [-1705.6471, 1477.7929, -34.7457],
  [-1707.1471, 1481.4142, -34.3201],
  [-1707.1471, 1487.0711, -34.2482],
  [-1706.62, 1489.01, -34.25],
  [-1711.04, 1496.44, -34.1],
  [-1713.11, 1498.58, -34.22],
  [-1721.1555, 1508.0245, -31.633],
  [-1724.8, 1510.68, -29.5],
  [-1729.35, 1510.76, -27.56],
  [-1730.73, 1511.49, -27.33],
  [-1733.88, 1511.54, -27.68],
  [-1739.48, 1511.64, -25.62],
  [-1750.43, 1505.88, -24.1],
  [-1752.57, 1503.82, -23],
  [-1755.37, 1503.87, -22.61],
  [-1758.55, 1502.17, -22.37],
  [-1767.3, 1501.98, -20.15],
  [-1768.0644, 1498.7195, -20.5481],
  [-1778.53, 1500.77, -19.51],
  [-1781.28, 1503.62, -19.95],
  [-1783.28, 1505.62, -19.0718],
  [-1785.1942, 1506.12, -17.7939],
  [-1787.1084, 1507.3271, -19.1554],
  [-1787.6084, 1508.5342, -19.4178],
  [-1789.8155, 1510.0342, -19.861],
  [-1789.8155, 1510.7413, -19.7687],
  [-1790.9794, 1512.6254, -19.6553],
  [-1789.35, 1522.31, -20.11],
  [-1785.42, 1527.15, -20.26],
  [-1778.65, 1534.03, -22.22],
  [-1769.74, 1542.97, -21.73],
  [-1769.29, 1548.57, -21.33],
  [-1769.16, 1556.27, -22.02],
  [-1768.42, 1558.35, -22.02],
  [-1768.02, 1561.5, -22.0878],
  [-1766.9346, 1582.5454, -21.3517],
  [-1772.5, 1585.38, -22.26],
  [-1776.88, 1594.91, -23.03],
  [-1781.08, 1594.98, -22.2],
  [-1783.92, 1592.93, -23.84],
  [-1784.28, 1592.24, -23.65],
  [-1784.33, 1589.44, -24.76],
  [-1781.23, 1586.58, -26.88],
  [-1777.0714, 1584.4553, -27.8503],
  [-1770.52, 1578.69, -26.98],
  [-1762.5406, 1576.2106, -28.0046],
  [-1760.34, 1580.27, -27.09],
  [-1754.55, 1591.02, -27.74],
  [-1753.99, 1602.91, -29.96],
  [-1751.09, 1608.46, -29.9],
  [-1751.04, 1611.26, -30.28],
  [-1748.15, 1616.81, -30.45],
  [-1748.09, 1619.96, -31.04],
].map((p) => new V(...p));
export const barn = path[0],
  portal = path.at(-1),
  returnPoint = path.at(-4);
const legs = path.slice(1).map((end, i) => new T.Line3(path[i], end));
const labels = [
  [0, '月溪镇谷仓', '进门左转，沿木梯上楼'],
  [10, '谷仓二楼', '穿过木廊进入筒仓'],
  [17, '筒仓', '沿螺旋坡道下井'],
  [28, '迪菲亚矿道', '穿过支架，留意巡逻队'],
  [48, '地下岔路', '沿金线穿过矿洞'],
  [72, '矿车通道', '沿栈道进入下层'],
  [94, '下层矿道', '走入蓝色传送门'],
];
const nearest = new V(),
  target = new V();
const lengths = [0];
for (const leg of legs) lengths.push(lengths.at(-1) + leg.distance());
function locate(p, reverse) {
  let best = Infinity,
    index = 0;
  for (let i = 0; i < legs.length; i++) {
    legs[i].closestPointToPoint(p, true, nearest);
    const d = nearest.distanceToSquared(p);
    if (d < best) {
      index = i;
      best = d;
      target.copy(nearest);
    }
  }
  const along = lengths[index] + target.distanceTo(path[index]);
  let left = best > 16 ? 0 : 3;
  for (let i = index; left > 0 && i >= 0 && i < legs.length; i += reverse ? -1 : 1) {
    const next = reverse ? legs[i].start : legs[i].end;
    const d = target.distanceTo(next);
    if (d > left) {
      target.lerp(next, left / d);
      break;
    }
    target.copy(next);
    left -= d;
  }
  return { index, best, along };
}

// A few depth-tested chevrons mark the next bend, not a line through the
// wall. Keep them anchored to the floor as the player walks past.
function trail(scene, world) {
  const shape = new T.Shape();
  shape.moveTo(-0.25, 0.34);
  shape.lineTo(0.2, 0);
  shape.lineTo(-0.25, -0.34);
  shape.lineTo(-0.07, -0.34);
  shape.lineTo(0.4, 0);
  shape.lineTo(-0.07, 0.34);
  shape.closePath();
  const mesh = new T.InstancedMesh(
    new T.ShapeGeometry(shape),
    new T.MeshBasicMaterial({
      color: 0xffd469,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      side: T.DoubleSide,
    }),
    6,
  );
  mesh.frustumCulled = false;
  mesh.count = 0;
  scene.add(mesh);
  const transform = new T.Object3D(),
    v = new V();
  let last;
  return {
    update(along, reverse, visible) {
      mesh.visible = visible;
      const dir = reverse ? -1 : 1,
        first = Math.round(along / 2) + dir;
      if (!visible || last === first * dir) return;
      last = first * dir;
      mesh.count = 0;
      for (let i = 0; i < 6; i++) {
        const s = (first + dir * i) * 2;
        if (s < 0 || s >= lengths.at(-1)) break;
        const n = lengths.findIndex((d) => d > s) - 1;
        const l = legs[n];
        l.at((s - lengths[n]) / l.distance(), transform.position);
        const p = transform.position;
        const floor = world.floor(p.x, p.y, p.z);
        if (Math.abs(floor - p.z) > 1) continue;
        p.z = floor + 0.13;
        l.delta(v).multiplyScalar(dir);
        transform.rotation.set(0, -Math.atan2(v.z, Math.hypot(v.x, v.y)), Math.atan2(v.y, v.x), 'ZYX');
        transform.updateMatrix();
        mesh.setMatrixAt(mesh.count++, transform.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      mesh.removeFromParent();
      mesh.dispose();
      mesh.material.dispose();
      mesh.geometry.dispose();
    },
  };
}

// Keep the population shared with Westfall. Only waypoints persist while
// distant. A patroller's home follows its feet until combat starts.
export function mineWorkers() {
  const job = (i, kind, stop) => ({
    kind,
    model: kind,
    mob: true,
    tunnel: true,
    index: i,
    stop,
    x: path[i].x,
    y: path[i].y,
    z: path[i].z,
    heading: Math.atan2(path[i - 1].y - path[i].y, path[i - 1].x - path[i].x),
  });
  return [
    ...[32, 43, 52, 65, 74, 85, 97].map((i) => job(i, 'miner')),
    job(35, 'defias', 39),
    job(57, 'defias', 62),
    job(89, 'defias', 92),
    job(99, 'defias', 101),
  ];
}

export function work(a, dt, audio, distance, world) {
  const job = a.tunnel,
    p = a.mesh.position;
  if (!job.stop) {
    a.rest = (a.rest ?? Math.random() * 2) - dt;
    if (a.rest <= 0) {
      a.play(17, true);
      a.dig = a.duration(17);
      a.rest = 2.4 + Math.random() * 2;
    }
    if (a.dig > 0) {
      const strike = a.duration(17) * 0.54;
      if (a.dig > strike && a.dig - dt <= strike && distance < 15)
        audio.play(Math.random() < 0.5 ? 'pickA' : 'pickB', 0.46 * (1 - distance / 15));
      a.dig -= dt;
    } else a.play(0);
    a.mixer.update(dt);
    return;
  }
  a.patrolStep ??= 1;
  a.next ??= job.index + 1;
  const q = path[a.next],
    distanceLeft = Math.hypot(q.x - p.x, q.y - p.y);
  const yaw = Math.atan2(q.y - p.y, q.x - p.x);
  const turn = yaw - a.mesh.rotation.z;
  a.mesh.rotation.z += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 8);
  const d = Math.min(2.15 * dt, distanceLeft);
  if ((a.pause ?? 0) > 0) {
    a.pause -= dt;
    a.play(0);
  } else {
    const n = Math.max(1, Math.ceil(d / 0.18));
    for (let i = 0; i < n; i++) {
      if (!world.move(p, (Math.cos(yaw) * d) / n, (Math.sin(yaw) * d) / n)) break;
      p.z = world.floor(p.x, p.y, p.z);
    }
    a.home.copy(p);
    // Reach the actual turn before starting the next leg. Even a 40 cm
    // shortcut here can run into the diagonal braces lining the tunnel.
    if (Math.hypot(q.x - p.x, q.y - p.y) < 0.01) {
      if (a.next === job.index || a.next === job.stop) {
        a.patrolStep *= -1;
        a.pause = 1.7;
      }
      a.next += a.patrolStep;
    }
    a.play(4);
  }
  a.mixer.update(dt * 0.86);
}

export function hideout({ world, human, quests, scene, sun, hemi, sky, atlas, combat }) {
  const p = human.mesh.position;
  const outside = {
    fog: scene.fog,
    background: scene.background,
    sun: sun.intensity,
    hemi: hemi.intensity,
  };
  const fog = new T.Fog(0x16151b, 24, 94);
  let shown = false,
    dark = false,
    back = false,
    room = 0,
    art,
    next = 0,
    markers;
  function shade(value) {
    if (value === dark) return;
    dark = value;
    scene.fog = value ? fog : outside.fog;
    scene.background = value ? fog.color : outside.background;
    sky.visible = !value;
    sun.intensity = value ? 0.18 : outside.sun;
    hemi.intensity = value ? 1.22 : outside.hemi;
  }
  function show(value) {
    if (value === shown) return;
    shown = world.inHideout = value;
    $('hud').classList.toggle('inHideout', value);
    $('passage').hidden = !value;
    if (value) {
      atlas.close();
      $('landmarkGuide').click();
      art = new Image();
      art.src = '/data/hideout-map.webp';
      markers = trail(scene, world);
    } else {
      $('mineChart').hidden = true;
      markers.dispose();
      markers = null;
      art = null;
      back = false;
      shade(false);
    }
  }
  $('reverseTrail').onclick = () => {
    back = !back;
    next = 0;
  };
  function update(dt) {
    if ((next -= dt) > 0) return;
    next = 0.1;
    if (
      human.airborne ||
      human.flying ||
      p.x < -1905 ||
      p.x > -1598 ||
      p.y < 1390 ||
      p.y > 1655 ||
      !world.stream.at(p.x, p.y)
    )
      return show(false);
    const { index, best, along } = locate(p, back);
    const below = world.height(p.x, p.y) - p.z;
    const shaft = world.height.cut(p.x, p.y);
    const entering = index < 17 && best < 25 && p.z < 1;
    show(entering || below > 1.4 || (shaft && below > -9));
    if (!shown) return;
    markers.update(along, back, $('walkGuide').checked && !combat.inCombat && combat.alive && best < 64);
    shade(below > 1.4 || (shaft && p.z < 0) || (index >= 3 && index <= 17));
    room = labels.findLastIndex(([i]) => index >= i);
    const angle = Math.atan2(target.y - p.y, target.x - p.x) - human.mesh.rotation.z;
    const arrow = '↑↖←↙↓↘→↗'[(Math.round((angle * 4) / Math.PI) + 8) % 8];
    $('passageName').textContent = labels[room][1];
    $('passageHint').textContent =
      back && p.distanceTo(barn) < 4
        ? '已抵达谷仓门前'
        : arrow + '　' + (back ? '原路返回谷仓' : labels[room][2]);
    $('reverseTrail').textContent = back ? '指向传送门' : '指向谷仓';
    if (!$('mineChart').hidden) draw($('mineCanvas').getContext('2d'), true);
  }
  function draw(ctx, full) {
    // UiMapAssignment 55 in the Goldshire coordinate frame.
    const w = ctx.canvas.width,
      h = ctx.canvas.height,
      scale = full ? w / 450 : 4.2;
    const left = full ? 0 : w / 2 - (1732.5 - p.y) * scale,
      top = full ? 0 : h / 2 - (-1595 - p.x) * scale;
    const xy = (q) => [left + (1732.5 - q.y) * scale, top + (-1595 - q.x) * scale];
    ctx.save();
    ctx.fillStyle = '#251909';
    ctx.fillRect(0, 0, w, h);
    if (art?.naturalWidth) ctx.drawImage(art, left, top, 450 * scale, 300 * scale);
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const point of path) ctx.lineTo(...xy(point));
    ctx.strokeStyle = '#331705bd';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.setLineDash([4, 6]);
    ctx.strokeStyle = '#ffe077';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.setLineDash([]);
    const dot = (q, r, color) => {
      ctx.beginPath();
      ctx.arc(...xy(q), r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#23140c';
      ctx.lineWidth = 2;
      ctx.stroke();
    };
    for (const [job, actor] of quests.west.live) {
      if (job.tunnel && !actor.dead && (full || Math.abs(actor.mesh.position.z - p.z) < 5))
        dot(actor.mesh.position, 5, actor.hostile ? '#ff3125' : '#f68a34');
    }
    dot(portal, 10, '#2287e2');
    dot(portal, 5, '#9fffff');
    if (full) {
      ctx.font = 'bold 20px "Microsoft YaHei",sans-serif';
      ctx.lineWidth = 4;
      ctx.fillStyle = '#ffe3a5';
      ctx.strokeStyle = '#21140d';
      for (const [q, title, dx, dy] of [
        [barn, '月溪镇谷仓', 20, 7],
        [path[22], '筒仓', 29, 10],
        [portal, '副本传送门', -130, -14],
      ]) {
        const [x, y] = xy(q);
        ctx.strokeText(title, x + dx, y + dy);
        ctx.fillText(title, x + dx, y + dy);
      }
    }
    ctx.translate(...xy(p));
    ctx.rotate(-human.mesh.rotation.z);
    ctx.beginPath();
    ctx.moveTo(0, -17);
    ctx.lineTo(-11, 12);
    ctx.lineTo(0, 7);
    ctx.lineTo(11, 12);
    ctx.closePath();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#201511';
    ctx.fillStyle = '#82f6ff';
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }
  return {
    update,
    draw,
    close: () => show(false),
    returning() {
      back = true;
      next = 0;
    },
    get shown() {
      return shown;
    },
    get dark() {
      return dark;
    },
    get room() {
      return labels[room][1];
    },
  };
}
