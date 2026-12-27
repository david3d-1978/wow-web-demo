import * as T from '/three/three.module.js';
import { classes, raceName } from './classes.js';
import { rewardFor, sets, statLabels } from './class-gear.js';
import { townPath } from './elwynn.js';
import { commissions, family, chain, matches } from './kobold-quests.js';
import { caveTargets } from './kobolds.js';
import { mapPoint } from './world.js';
import { sunder } from './might.js';
import { vendors } from './trade.js';
import { createWestfall } from './westfall.js';
import { createCity } from './stormwind.js';
import { regionFor } from './atlas.js';
import { horses, speedText } from './mount-data.js';

const $ = (id) => document.getElementById(id);
const jobs = [
  {
    kind: 'farmer',
    name: '农夫奥伦',
    x: -20,
    y: 3,
    heading: -1.8,
    h: 2.05,
    title: '被拱翻的菜畦',
    story:
      '天还没亮，两头野猪就把我的菜畦拱了个遍。它们循着粮车的味道，一路跑到了镇口。帮我赶在下一车萝卜送到前解决它们吧！',
    thanks: '这下能安心把萝卜送进旅店了。收下这面盾吧，我年轻时就靠它守住了农场。',
    target: 'boar',
    objective: '击杀野猪',
    total: 2,
    xp: 80,
    gold: 2,
    item: 'keeper',
  },
  {
    kind: 'captain',
    name: '治安官杜汉',
    x: -5,
    y: 14,
    heading: 2.6,
    h: 2.12,
    title: '石板路上的狼影',
    story:
      '夜巡时，我们在北面的石板路上发现了狼爪印。两匹森林狼已经摸到了镇子边上。趁它们还没伤人，把这条路清理干净。',
    thanks: '北路又安全了。这柄长剑是为守护闪金镇的人打造的，你配得上它。',
    target: 'wolf',
    objective: '击杀森林狼',
    total: 2,
    xp: 100,
    gold: 3,
    item: 'sentinel',
  },
  {
    kind: 'merchant',
    name: '商人莉娅',
    x: -35,
    y: 10,
    heading: 2.2,
    h: 1.92,
    title: '一封迟到的口信',
    story:
      '运货的马车在林子里掉了个轮子，今晚才能赶到。请替我告诉治安官杜汉，让他给车队留一盏灯。办妥后记得回来找我。',
    thanks: '卫队已经点亮了路灯。天黑以后林子里冷得很，披上这件斗篷吧。',
    target: 'captain',
    objective: '向治安官杜汉传话',
    total: 1,
    xp: 60,
    gold: 1,
    item: 'leaf',
  },
  {
    kind: 'warden',
    name: '守剑人薇拉',
    x: -15,
    y: -16,
    heading: 2.25,
    h: 1.97,
    level: 5,
    title: '霜痕之下',
    story:
      '昨夜，运剑的马车在林间翻了。循着冰蓝色的爪印，我找到了那把剑。可狼群还在追赶车夫。替我守住这条路，勇士。',
    thanks:
      '车夫已经平安回到旅店。剑鞘上的冰化了，符文却还亮着。带走霜之哀伤吧，别让它替你决定该向谁拔剑。',
    target: 'wolf',
    objective: '击败追赶车夫的森林狼',
    total: 3,
    xp: 180,
    gold: 2,
    item: 'frostmourne',
  },
  {
    kind: 'marshal',
    name: '巡查官莱娜',
    x: -18,
    y: 9,
    heading: -2.65,
    h: 1.97,
    level: 6,
    title: '悬赏：霍格',
    story:
      '河爪豺狼人的首领霍格出没在西泉要塞南侧的营地。它举爪蓄力时，记得举盾！带回胜利的消息，我将授予你一整套力量战甲。',
    thanks: '北路畅通了！这是卫队珍藏的力量套装。八件战甲都归你了，勇士。',
    target: 'hogger',
    objective: '击败河爪首领霍格',
    total: 1,
    xp: 260,
    gold: 3,
    set: true,
  },
  {
    kind: 'stable',
    name: '马厩管理员艾登',
    x: -28,
    y: -3,
    heading: 1.8,
    h: 2.06,
    level: 7,
    title: '东路试骑',
    story:
      '带棕色马跑一趟东边的大路。按 J 召唤坐骑，沿湖向东，骑进金色路标再回来。要是你能稳稳地坐在鞍上，我就把马厩里最好的战马交给你。',
    thanks: '蹄声隔着半片林子都听得清！这匹披甲白马跟过镇上的斥候，往后就由你牵着它的缰绳了。',
    target: 'trail',
    objective: '骑马抵达东路试骑点',
    total: 1,
    xp: 300,
    gold: 3,
    mount: 'swiftHorse',
  },
  {
    kind: 'falconer',
    name: '驯鹰师艾拉',
    x: -29,
    y: 4.5,
    heading: -0.7,
    h: 1.96,
    level: 8,
    title: '展翅高飞',
    story:
      '第一次上天，先跟着熟悉航线的狮鹫走一趟。找狮鹫管理员，花 1 金币搭乘闪金镇和暴风城之间的任一单程。安全落地后回闪金镇找我。',
    thanks:
      '这只金色狮鹫已经认得你的声音了。从今天起，飞往何方由你决定。按 J 召唤，空格起飞，按住 X 降落。',
    target: 'airway',
    objective: '完成一次狮鹫航程',
    total: 1,
    xp: 400,
    gold: 2,
    mount: 'gryphon',
  },
];
const trail = new T.Vector3(-117, -240, 0);
const xpByKind = {
  blackguard: 35,
  miner: 32,
  pirate: 42,
  ogre: 85,
  shredder: 95,
  edwin: 170,
  defias: 30,
  harvest: 35,
  riverpaw: 40,
  hogger: 65,
  boar: 12,
  wolf: 16,
  rabbit: 4,
  deer: 9,
  sheep: 6,
};
const required = (level) => 100 + (level - 1) * 50;
const icon = { offer: 132049, progress: 365195, turnin: 132048 };
const distance = (a, b) => a.mesh.position.distanceTo(b.mesh.position);

export function createQuests({
  mounts,
  elwynn,
  createMob,
  removeMob,
  guide,
  world,
  scene,
  renderer,
  cam,
  combat,
  equipment,
  training,
  human,
  animals,
  feet,
  mouseDown,
  select,
  hudNotice,
  directions,
  flights,
  stopMoving,
}) {
  const { state, apply, persist, reward } = equipment;
  const setName = sets[human.role].title,
    pieces = world.equipment.sets[human.role];
  const rewardId = (job) => rewardFor(human.role, job.item, world.equipment.items);
  const { journal } = state,
    audio = combat.audio,
    dialog = $('quest');
  let current = null,
    destination = null,
    blocked = 0,
    toastTimer,
    levelTimer;
  const npcs = [];
  const beacon = new T.Mesh(
    new T.CylinderGeometry(3.6, 3.6, 1.3, 48, 1, true),
    new T.MeshBasicMaterial({
      color: 0xffd44b,
      side: T.DoubleSide,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    }),
  );
  beacon.rotation.x = Math.PI / 2;
  beacon.visible = false;
  scene.add(beacon);
  const destinationLabel = $('trailMarker');
  function updateTrail() {
    const active = journal.stable?.count === 0 && !journal.stable.done;
    const p = human.mesh.position;
    const distance = Math.hypot(p.x - trail.x, p.y - trail.y);
    destinationLabel.hidden = !active;
    beacon.visible = active && distance < 155 && !!world.stream.at(trail.x, trail.y);
    if (!active) return;
    if (beacon.visible) beacon.position.set(trail.x, trail.y, world.height(trail.x, trail.y) + 0.5);
    if (distance <= 5 && mounts.current && combat.alive) {
      journal.stable.count = 1;
      beacon.visible = false;
      destinationLabel.hidden = true;
      refresh();
      persist();
      audio.play('objective');
      message('试骑完成　返回艾登处领取千金马 · Home 回镇');
      return;
    }
    const angle = Math.atan2(trail.y - p.y, trail.x - p.x) - human.mesh.rotation.z;
    const direction = Math.round((angle * 4) / Math.PI) % 8;
    const arrow = ['↑', '↖', '←', '↙', '↓', '↘', '→', '↗'][(direction + 8) % 8];
    destinationLabel.textContent =
      (mounts.current ? arrow + ' ' : '按 J 骑马 · ') + '东路试骑点　' + Math.round(distance) + ' 码';
  }
  // Render the actual NPC faces once into portrait canvases.
  const stage = new T.Scene(),
    portraitCam = new T.PerspectiveCamera(32, 1, 0.05, 6);
  portraitCam.up.set(0, 0, 1);
  portraitCam.aspect = renderer.domElement.width / renderer.domElement.height;
  portraitCam.updateProjectionMatrix();
  const keyLight = new T.DirectionalLight(0xffe6b7, 2);
  keyLight.position.set(2, 1, 3);
  stage.add(keyLight, new T.AmbientLight(0xfff2dd, 2));
  const portraits = new Map();
  function portrait(npc, job) {
    const key = job.model ?? job.kind;
    if (portraits.has(key)) return portraits.get(key);
    stage.add(npc.mesh);
    portraitCam.position.set(1.05, -0.32, job.h - 0.12);
    portraitCam.lookAt(0, 0, job.h - 0.23);
    renderer.render(stage, portraitCam);
    const photo = document.createElement('canvas');
    photo.width = photo.height = 144;
    const surface = renderer.domElement,
      side = Math.min(surface.width, surface.height);
    photo
      .getContext('2d')
      .drawImage(
        surface,
        (surface.width - side) / 2,
        (surface.height - side) / 2,
        side,
        side,
        0,
        0,
        144,
        144,
      );
    portraits.set(key, photo);
    return photo;
  }
  function create(job, rig) {
    const npc = Object.assign(rig, {
      job,
      kind: job.kind,
      isNPC: true,
      h: job.h,
      name: job.name,
      gesture: 0,
      waved: false,
    });
    // Streamed residents have many faces. Render only on conversation and
    // keep their portraits out of the permanent service directory.
    if (!job.database) npc.photo = portrait(npc, job);
    scene.add(npc.mesh);
    npc.mesh.position.set(job.x, job.y, job.floor ?? world.height(job.x, job.y));
    npc.mesh.rotation.z = job.heading;
    feet(npc, 1.35);
    npc.shadow.position.copy(npc.mesh.position);
    npc.shadow.position.z += 0.04;
    npc.label = document.createElement('button');
    npc.label.className = 'npcLabel';
    npc.label.textContent = job.name;
    npc.label.dataset.kind = job.kind;
    npc.label.oncontextmenu = (e) => e.preventDefault();
    npc.label.onmousedown = (e) => mouseDown(e, npc);
    $('npcNames').append(npc.label);
    npc.marks = {};
    const firstVisitor = !job.database ? npcs.findIndex((n) => n.job.database) : -1;
    if (firstVisitor < 0) npcs.push(npc);
    else npcs.splice(firstVisitor, 0, npc);
    if (job.flight) {
      npc.status = 'flight';
      npc.label.classList.add('pilot');
      const title = document.createElement('small');
      title.textContent = '〈狮鹫管理员〉';
      npc.label.append(title);
      return npc;
    }
    if (job.city && !job.title) {
      // Enclose the full stride and attached weapons without recomputing
      // skinned bounds for every pass.
      npc.mesh.boundingSphere = new T.Sphere(new T.Vector3(0, 0, 1.2), 2.2);
      npc.mesh.frustumCulled = true;
      npc.status = job.stock ? 'vendor' : job.service === 'trainer' ? 'trainer' : 'resident';
      if (job.service) npc.label.classList.add(job.stock ? 'seller' : 'coach');
      if (job.role) {
        const title = document.createElement('small');
        title.textContent = '〈' + job.role + '〉';
        npc.label.append(title);
      }
      npc.label.hidden = true;
      return npc;
    }
    if (job === training.job) {
      // The city map needs a portrait before the city population pack loads.
      portraits.set('trainer', npc.photo);
      npc.label.classList.add('coach');
      $('findTrainer').onclick = () => visit(npc);
    } else if (job.stock) {
      npc.label.classList.add('seller');
      const button = document.createElement('button');
      button.textContent = job.name.startsWith('旅店') ? '旅店老板' : job.name.slice(0, 3);
      button.title = '前往' + job.name;
      button.dataset.shop = job.kind;
      button.onclick = () => visit(npc);
      $('vendors').append(button);
    }
    for (const type of job.stock || job === training.job ? [] : ['offer', 'progress', 'turnin']) {
      const mark = world.actor(type);
      mark.mesh.visible = false;
      mark.mesh.castShadow = false;
      mark.mesh.receiveShadow = false;
      npc.marks[type] = mark;
    }
    if (job.title) npc.status = phase(job);
    return npc;
  }
  for (const job of [...jobs, ...commissions, ...vendors, training.job])
    create(job, world.actor(job.model ?? job.kind));
  const contacts = family.map((job) => create(job, world.actor(job.model)));
  const [gx, gy] = world.airways[582].position;
  const bartlett = create(
    { kind: 'bartlett', name: '巴特莱特', flight: 582, x: gx, y: gy, h: 2.05, heading: -2.7 },
    world.actor('farmer'),
  );
  $('findFlight').onclick = () => visit(bartlett);
  const options = {
    world,
    human,
    create,
    portraits,
    engaged: (npc) => npc === current || npc === destination,
    remove(npc) {
      if (current === npc || destination === npc) cancel();
      for (const mark of Object.values(npc.marks)) {
        mark.mesh.removeFromParent();
        mark.mesh.geometry.dispose();
        mark.mesh.skeleton.dispose();
      }
      npcs.splice(npcs.indexOf(npc), 1);
    },
  };
  const city = createCity(options);
  const west = createWestfall({ ...options, createMob, removeMob, audio, phase });
  const westQuests = west.directory.filter((n) => n.job.title);
  const allJobs = [...jobs, ...commissions, ...chain, ...westQuests.map((n) => n.job)];
  let showingWest = false;
  function inWest() {
    if (world.stream.instance) return true;
    const { x, y } = human.mesh.position;
    return regionFor(world.atlas.areas, world.stream.area(x, y)) === 52;
  }
  function visit(local) {
    const { x, y } = human.mesh.position;
    const area = inWest() ? west : city;
    if (area === city && !city.loaded && regionFor(world.atlas.areas, world.stream.area(x, y)) !== 84)
      return talk(local);
    const entry = area.directory.find((n) => n.job.service === (local.job.flight ? 'flight' : local.kind));
    if (!entry) return;
    const nearby = area.live.get(entry.job);
    if (nearby && distance(nearby, human) < 25) return talk(nearby);
    directions(entry.kind, area === west ? 52 : 84);
  }
  // Before class rewards every completed bounty paid out Might. Leave those items intact.
  function replacement(job) {
    const entry = journal[job.kind];
    return job.set && human.role !== 'warrior' && entry?.done && !entry.setId;
  }
  function phase(job) {
    if (job.requires && !journal[job.requires]?.done) return 'locked';
    if (state.level < (job.level ?? 1)) return 'locked';
    if (replacement(job)) return 'turnin';
    const entry = journal[job.kind];
    return !entry ? 'offer' : entry.done ? 'finished' : entry.count >= job.total ? 'turnin' : 'progress';
  }
  function gesture(npc, id) {
    npc.play(id, true);
    npc.gesture = npc.duration(id);
  }
  function message(text) {
    const el = $('xpToast');
    el.hidden = false;
    el.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 3100);
  }
  function gain(amount) {
    state.xp += amount;
    const previous = state.level;
    while (state.xp >= required(state.level)) {
      state.xp -= required(state.level);
      state.level++;
    }
    if (previous !== state.level) {
      apply();
      human.hp = human.maxHp;
      world.spell('level', human, 1.85, 0, true);
      audio.play('level');
      const gained = training.levelChanged(previous);
      const banner = $('levelToast');
      banner.hidden = false;
      banner.innerHTML =
        '<strong>升到 ' +
        state.level +
        ' 级！</strong><small>生命值 +12　攻击力 +2　护甲 +3' +
        (gained ? '　天赋点 +' + gained + ' (N)' : '') +
        (human.role === 'warrior' && previous < sunder.level && state.level >= sunder.level
          ? '</small><small>新技能「破甲攻击」　按 G 施放'
          : '') +
        allJobs
          .filter((j) => !j.requires && j.level > previous && j.level <= state.level)
          .map((j) => '</small><small>新任务「' + j.title + '」　寻找' + (j.name ?? family[j.from].name))
          .join('') +
        '</small>';
      clearTimeout(levelTimer);
      levelTimer = setTimeout(() => (banner.hidden = true), 3900);
    }
    refresh();
    persist();
  }
  function refresh() {
    const { level, xp } = state,
      cap = required(level),
      bar = $('xpBar');
    bar.style.setProperty('--xp', (xp / cap) * 100 + '%');
    bar.querySelector('span').textContent = '经验　' + xp + ' / ' + cap;
    bar.setAttribute('aria-valuemax', cap);
    bar.setAttribute('aria-valuenow', xp);
    bar.title = '距离 ' + (level + 1) + ' 级还需 ' + (cap - xp) + ' 经验';
    $('level').textContent = level;
    $('sheetLevel').textContent =
      '等级 ' + level + '　' + raceName(human.profile.data.appearance) + classes[human.role].title;
    const list = $('questList');
    list.replaceChildren();
    const stage = chain.find((j) => !journal[j.kind]?.done);
    for (const [i, n] of contacts.entries()) {
      const assigned = stage && i === (phase(stage) === 'turnin' ? stage.to : stage.from);
      n.job = assigned ? { ...family[i], ...stage } : family[i];
      n.status = assigned ? phase(stage) : state.level < 5 ? 'locked' : 'resident';
    }
    $('findTrainer').hidden = showingWest;
    for (const npc of [...npcs.filter((n) => !n.job.city), ...westQuests]) {
      if (npc.job.farm && !npc.job.title) continue;
      if (npc.job.flight) continue;
      if (npc.job.stock || npc.job === training.job) {
        npc.status = npc.job === training.job ? 'trainer' : 'vendor';
        continue;
      }
      const j = npc.job,
        s = phase(j),
        entry = journal[j.kind];
      npc.status = s;
      const live = j.west ? west.live.get(j) : npc;
      if (live) {
        live.status = s;
        live.mesh.visible = live.shadow.visible = s !== 'locked';
        if (s === 'locked') live.label.hidden = true;
      }
      if (s === 'locked' || s === 'finished') continue;

      if (!!j.west !== showingWest) continue;
      const row = document.createElement('button');
      row.className = 'job ' + s;
      row.dataset.kind = j.kind;
      if (j.set) row.classList.add('bounty');
      const task =
        j.target === 'edwin' && s === 'progress'
          ? '月溪镇 · 谷仓上楼下井'
          : j.target === 'airway' && s === 'progress'
            ? '找狮鹫管理员 · 完成单程'
            : j.target === 'airway' && s === 'turnin' && distance(npc, human) > 100
              ? '按 Home 回镇 · 交给艾拉'
              : s === 'progress' && j.mount
                ? '按 J 骑马 · 沿大路向东'
                : s === 'progress' && j.set
                  ? '西泉要塞南侧 · 点击追踪'
                  : s === 'progress'
                    ? j.objective + '　' + entry.count + ' / ' + j.total
                    : (s === 'offer' ? '接取 · ' : '交付 · ') + j.name;
      row.innerHTML =
        '<img src="/data/ui' +
        icon[s] +
        '.webp"><strong>' +
        j.title +
        '</strong><small>' +
        task +
        '</small>';
      row.title = s === 'progress' && j.target !== 'captain' ? '选中最近的任务目标' : '前往对话';
      if (j.mount && s === 'progress')
        row.title = j.target === 'airway' ? '寻找狮鹫管理员' : '打开坐骑藏品';
      row.onclick = () => {
        if ((j.farm || j.collect) && s !== 'progress' && distance(npc, human) > 32)
          return guide({ label: npc.name, position: npc.mesh.position });
        if (j.west && s !== 'progress') {
          const real = west.live.get(j);
          if (real && distance(real, human) < 30) talk(real);
          else guide({ label: npc.name, position: npc.mesh.position });
          return;
        }
        if (j.target === 'airway' && s === 'progress') return visit(bartlett);
        if (j.target === 'airway' && distance(npc, human) > 100)
          return hudNotice('按 Home 返回闪金镇寻找驯鹰师艾拉');
        if (j.mount && s === 'progress') {
          mounts.toggle();
          return;
        }
        if (s === 'progress' && j.target !== 'captain') {
          const target = animals
            .filter(
              (a) => matches(j, a) && !a.dead && !a.rising && (!j.collect || combat.lineClear(human, a)),
            )
            .sort((a, b) => distance(a, human) - distance(b, human))[0];
          if (
            (j.west || elwynn.targets(j.target).length) &&
            (!target || distance(target, human) > (j.west ? 32 : 45))
          ) {
            const point = targets(j).sort(
              (a, b) =>
                a.position.distanceTo(human.mesh.position) - b.position.distanceTo(human.mesh.position),
            )[0];
            if (point)
              return guide({
                label: point.name,
                position: point.position,
                parent: j.kind,
                route: point.route,
              });
          }
          if (target) {
            cancel();
            select(target);
            hudNotice('已选中' + target.name + '，按 F 接近攻击或使用冲锋');
          } else hudNotice('附近的目标正在复活');
        } else talk(s === 'progress' ? npcs.find((n) => n.kind === 'captain') : npc);
      };
      if (j.set || j.mount || ((j.collect || j.farm) && s !== 'offer')) list.prepend(row);
      else list.append(row);
    }
    if (!list.children.length)
      list.textContent = showingWest
        ? state.level < 9
          ? '哨兵岭的委托从 9 级开始'
          : state.level < 10
            ? '10 级可找丹努文队长'
            : '哨兵岭的委托已全部完成'
        : '闪金镇的委托已全部完成';
    for (const a of animals) a.objective = objective(a.kind, a);
  }
  function objective(kind, a = { kind }) {
    return allJobs.some((j) => matches(j, a) && phase(j) === 'progress');
  }
  function loot(a) {
    const claims = allJobs.filter((j) => j.collect && matches(j, a) && phase(j) === 'progress');
    if (!claims.length) return;
    return {
      names: claims.map((j) => j.collect),
      take() {
        const result = [];
        for (const j of claims) {
          if (phase(j) !== 'progress') continue;
          const count = ++journal[j.kind].count;
          result.push({ name: j.collect, icon: j.icon, count, total: j.total });
        }
        if (result.length) {
          audio.play('objective');
          refresh();
          persist();
        }
        return result;
      },
    };
  }
  function kill(a) {
    const xp = a.mineSite?.elite
      ? 60
      : (xpByKind[a.kind] ?? (a.forest ? 8 + a.level * 3 : null) ?? (a.dungeon ? (a.boss ? 60 : 14) : 0));
    let text = a.name + '　+' + xp + ' 经验';
    for (const job of allJobs) {
      if (job.collect || job.target !== a.kind || phase(job) !== 'progress') continue;
      const count = ++journal[job.kind].count;
      text += '　' + job.objective + ' ' + count + '/' + job.total;
      audio.play('objective');
    }
    gain(xp);
    message(text);
  }
  function arrived() {
    const entry = journal.falconer;
    if (!entry || entry.done || entry.count) return;
    entry.count = 1;
    refresh();
    persist();
    audio.play('objective');
    message('展翅高飞　1 / 1　返回闪金镇向艾拉交付');
  }
  function cancel() {
    const was = !!(current || destination);
    if (current) world.spatial?.cue(current,'bye');
    current = destination = null;
    dialog.hidden = true;
    equipment.trade.hide();
    training.hide();
    flights.close();
    return was;
  }
  function show(npc) {
    current = npc;
    dialog.classList.toggle('mining', !!(npc.job.farm || npc.job.collect));
    dialog.querySelector('article').scrollTop = 0;
    destination = null;
    training.closeWindows();
    if (npc.job.flight) {
      if (!$('sheet').hidden) equipment.key('KeyC');
      if (!$('bag').hidden) equipment.key('KeyB');
      $('controls').hidden = true;
      gesture(npc, 60);
      flights.open(npc);
      return;
    }
    if (npc.status === 'resident') {
      dialog.hidden = false;
      dialog.classList.add('gossip');
      if (npc.job.database && !npc.photo) {
        const preview = npc.job.preview();
        npc.photo = portrait(preview, npc.job);
        portraits.delete(npc.kind);
        preview.mesh.removeFromParent();
        preview.mesh.skeleton.dispose();
      }
      $('npcPortrait').getContext('2d').drawImage(npc.photo, 0, 0);
      $('npcTitle').textContent = npc.job.shortName ?? npc.name;
      $('questTitle').textContent =
        npc.job.regionName ?? npc.job.farm ?? (npc.job.model === 'guard' ? '为联盟效力' : '暴风城见闻');
      $('questText').textContent = npc.job.text;
      $('questAction').hidden = true;
      $('questLater').textContent = '再见';
      const options = $('questReward');
      options.replaceChildren();
      if (npc.job.model === 'guard')
        for (const { job } of (npc.job.west ? west : city).directory) {
          if (!job.service) continue;
          const option = document.createElement('button');
          option.textContent = '◆　' + job.role + '　·　' + job.name;
          option.onclick = () => directions(job.kind, job.west ? 52 : 84);
          options.append(option);
        }
      world.spatial?.cue(npc,'greet',npc.job.voice);
      if (npc.duration(60)) gesture(npc, 60);
      return;
    }
    dialog.classList.remove('gossip');
    if (npc.job.stock || npc.status === 'trainer') {
      if (!$('sheet').hidden) equipment.key('KeyC');
      $('controls').hidden = true;
      hudNotice('');
      world.spatial?.cue(npc,'greet',npc.job.voice ?? npc.kind);
      gesture(npc, 60);
      if (npc.status === 'trainer') training.open(npc);
      else equipment.trade.open(npc, cancel);
      return;
    }
    const j = npc.job,
      s = phase(j),
      entry = journal[j.kind],
      mount = j.mount && horses.find((h) => h.id === j.mount),
      item = j.token
        ? { title: j.token, quality: 1, icon: j.icon }
        : j.mount
          ? { title: mount.label, quality: 4 }
          : j.set
            ? { title: setName + ' · ' + classes[human.role].title + ' T1', quality: 4 }
            : world.equipment.items[rewardId(j)];
    hudNotice('');
    world.spatial?.cue(npc,'greet',j.voice ?? j.kind);
    if (npc.duration(60)) gesture(npc, 60);
    let intro = '';
    if (j.kind === 'captain' && phase(jobs[2]) === 'progress') {
      journal.merchant.count = 1;
      intro = '莉娅的口信收到了，我会让哨兵留灯。';
      refresh();
      persist();
      audio.play('objective');
      message('口信已送达，返回商人莉娅处交付');
    }
    if (!$('sheet').hidden) equipment.key('KeyC');
    $('controls').hidden = true;
    dialog.hidden = false;
    $('npcPortrait').getContext('2d').drawImage(npc.photo, 0, 0);
    $('npcTitle').textContent = j.shortName ?? npc.name;
    $('questTitle').textContent = j.title;
    const done = s === 'turnin' || s === 'finished';
    let story = done ? j.thanks : j.story;
    if (human.role !== 'warrior') {
      if (j.set)
        story = done
          ? '北路畅通了！这套' + setName + '的八件装备都归你了。'
          : '霍格在西泉要塞南侧徘徊。别让它逼近，趁它蓄力时拉开距离。带回胜利的消息，我将授予你整套' +
            setName +
            '。';
      else if (done && j.item !== rewardId(j))
        story = '你完成了委托。收下这件「' + item.title + '」，愿它助你在下一场战斗中凯旋。';
    }
    const reissue = replacement(j);
    $('questText').textContent = reissue
      ? '你已击败霍格，可以补领本职业套装。原有装备保留，经验和金币已发放。'
      : intro + story;
    $('questGoal').textContent =
      s === 'finished'
        ? '已完成'
        : s === 'turnin'
          ? '目标已达成，可以领取奖励。'
          : j.objective + '　' + (entry?.count || 0) + ' / ' + j.total;
    if (j.farm && !done && !j.delivery)
      $('questGoal').textContent += '\n交给' + (family[j.to].shortName ?? family[j.to].name);
    const stats = j.token
      ? '后续任务　' + chain.find((next) => next.requires === j.kind).title
      : j.mount
        ? speedText(mount)
        : statLabels
            .filter(([key]) => item[key])
            .map(([key, title]) => title + ' +' + item[key])
            .join('　');
    const rewardItem = j.mount
      ? '<div class="rewardItem"><img src="/data/' +
        j.mount +
        '.webp" alt=""><div><strong>' +
        mount.label +
        '</strong><small>' +
        stats +
        '</small></div></div>'
      : j.set
        ? '<div class="mightReward"><strong>' +
          item.title +
          '（8 件）</strong><div>' +
          pieces
            .map((id) => {
              const piece = world.equipment.items[id];
              return (
                '<img alt="' +
                piece.title +
                '" title="' +
                piece.title +
                ' · ' +
                piece.itemId +
                '" src="/data/ui' +
                piece.icon +
                '.webp">'
              );
            })
            .join('') +
          '</div></div>'
        : '<div class="rewardItem"><img src="/data/ui' +
          item.icon +
          '.webp"><div><strong>' +
          item.title +
          '</strong><small>' +
          stats +
          '</small></div></div>';
    $('questReward').innerHTML =
      '<h3>' +
      (s === 'finished' ? '已领取奖励' : '任务奖励') +
      '</h3>' +
      rewardItem +
      (reissue
        ? ''
        : '<div class="payment">' +
          j.xp +
          ' 经验' +
          (j.gold ? '　' + j.gold + ' <i class="coin"></i>' : '') +
          '</div>');
    $('questReward').classList.toggle('epic', item.quality === 4);
    const action = $('questAction');
    action.hidden = s === 'finished' || s === 'progress';
    action.textContent = reissue ? '补领套装' : s === 'turnin' ? '完成任务' : '接受任务';
    $('questLater').textContent = s === 'offer' ? '暂不接受' : '再见';
  }
  function talk(npc) {
    if (human.flying) return;
    if (human.airborne) return hudNotice('请先降落再交谈');
    if (!npcs.includes(npc)) return;
    if (npc.status === 'locked') return;
    if (!combat.alive || combat.charging) return;
    if (animals.some((a) => a.hostile)) {
      hudNotice('战斗结束后再来交谈');
      return;
    }
    cancel();
    mounts.close();
    training.closeWindows();
    stopMoving();
    select(null);
    combat.stop();
    destination = npc;
    path = townPath(world, human.mesh.position, npc.mesh.position);
    blocked = 0;
  }
  let path = [];
  function steer(dt, manual, grounded) {
    if (current && (manual || !grounded || distance(current, human) > 5)) cancel();
    if (current) {
      const q = current.mesh.position,
        p = human.mesh.position;
      return { yaw: Math.atan2(q.y - p.y, q.x - p.x), running: false, talking: true };
    }
    if (!destination) return null;
    if (manual || !grounded || combat.enemy || animals.some((a) => a.hostile)) {
      cancel();
      return null;
    }
    const q = destination.mesh.position,
      p = human.mesh.position;
    while (path.length && Math.hypot(path[0].x - p.x, path[0].y - p.y) < 0.04) path.shift();
    const waypoint = path[0] ?? q;
    const yaw = Math.atan2(waypoint.y - p.y, waypoint.x - p.x),
      before = Math.hypot(waypoint.x - p.x, waypoint.y - p.y);
    if (!path.length && before <= 3.2) {
      const line = q.clone().sub(p);
      if (world.hit(p.clone().setZ(p.z + 1.25), line.normalize(), before)) {
        cancel();
        hudNotice('请靠近对方再交谈');
        return null;
      }
      show(destination);
      return { yaw, running: false, talking: true };
    }
    const step = Math.min(before, 6.94 * mounts.speed * dt);
    for (const angle of [yaw, yaw + 0.63, yaw - 0.63]) {
      if (world.move(p, Math.cos(angle) * step, Math.sin(angle) * step)) break;
    }
    blocked = Math.hypot(waypoint.x - p.x, waypoint.y - p.y) >= before - dt ? blocked + dt : 0;
    if (blocked > 0.8) {
      cancel();
      hudNotice('前方有障碍，请靠近后再对话');
      return null;
    }
    return { yaw, running: true };
  }
  $('questAction').onclick = () => {
    if (!current || !combat.alive || distance(current, human) > 5) return;
    const npc = current,
      j = npc.job,
      s = phase(j);
    if (s === 'offer') {
      journal[j.kind] = { count: j.delivery ? j.total : 0, done: false };
      audio.play('accept');
      gesture(npc, 67);
      message('已接受任务　' + j.title);
      refresh();
      persist();
    } else if (s === 'turnin') {
      const reissue = replacement(j);
      if (!reward(j.mount || j.token ? [] : j.set ? pieces : rewardId(j), reissue ? 0 : j.gold)) {
        hudNotice(
          j.set ? '领取整套' + setName + '需要 8 个空格，任务进度已保留' : '背包已满，请腾出一格再领取',
        );
        return;
      }
      hudNotice('');
      journal[j.kind].done = true;
      if (j.set) journal[j.kind].setId = sets[human.role].id;
      if (j.mount) combat.bar.sync();
      gesture(npc, 66);
      audio.play('complete');
      gain(reissue ? 0 : j.xp);
      message(
        reissue
          ? '已补领' + setName + '，按 C 一键穿戴'
          : '获得 ' +
              (j.token ??
                (j.mount
                  ? horses.find((h) => h.id === j.mount).label + '，按 J 查看坐骑藏品'
                  : j.set
                    ? setName + ' 8 件，按 C 一键穿戴'
                    : world.equipment.items[rewardId(j)].title)) +
              (j.gold ? '　+' + j.gold + ' 金' : '') +
              '　+' +
              j.xp +
              ' 经验',
      );
    }
    cancel();
  };
  $('questClose').onclick = $('questLater').onclick = cancel;
  $('toggleTracker').onclick = () => {
    const list = $('questList');
    list.hidden = !list.hidden;
    $('toggleTracker').querySelector('span').textContent = list.hidden ? '+' : '−';
    audio.play(list.hidden ? 'journalClose' : 'journalOpen');
  };
  function update(dt) {
    updateTrail();
    if (!combat.alive || combat.enemy || animals.some((a) => a.hostile)) cancel();
    city.update(dt);
    west.update(dt);
    if (showingWest !== inWest()) {
      showingWest = !showingWest;
      refresh();
    }
    const labels = [];
    for (const npc of npcs) {
      if (npc.status === 'locked') {
        npc.mesh.visible = npc.shadow.visible = false;
        npc.label.hidden = true;
        continue;
      }
      const q = npc.mesh.position,
        p = human.mesh.position;
      if (npc.job.farm && world.stream.at(q.x, q.y)) {
        q.z = world.height(q.x, q.y);
        npc.shadow.position.copy(q);
        npc.shadow.position.z += 0.04;
      }
      const d = p.distanceTo(q);
      if (npc.job.city) {
        if (!npc.mesh.visible) continue;
        const busy = current === npc || destination === npc;
        const angle = busy || (!npc.moving && d < 5) ? Math.atan2(p.y - q.y, p.x - q.x) : npc.job.heading;
        const delta = angle - npc.mesh.rotation.z;
        npc.mesh.rotation.z += Math.atan2(Math.sin(delta), Math.cos(delta)) * Math.min(1, dt * 7);
        npc.shadow.visible = d < 32;
        const shadows = d < 42;
        if (npc.mesh.castShadow !== shadows)
          npc.mesh.traverse((child) => {
            if (child.isMesh) child.castShadow = shadows;
          });
        if (!busy && !npc.moving && d < 5 && !npc.waved && npc.duration(67)) {
          gesture(npc, 67);
          npc.waved = true;
        } else if (!busy && !npc.job.legs && npc.status === 'resident' && npc.duration(60) && d < 27) {
          npc.chat = (npc.chat ?? 2 + Math.random() * 6) - dt;
          if (npc.chat <= 0 && !npc.gesture) {
            gesture(npc, 60);
            npc.chat = 7 + Math.random() * 9;
          }
        }
        if (d > 10) npc.waved = false;
        npc.gesture = Math.max(0, npc.gesture - dt);
        if (!npc.gesture) npc.play(npc.moving ? 4 : 0);
        npc.elapsed = (npc.elapsed ?? 0) + dt;
        if (d < 27 || npc.elapsed > (d < 52 ? 0.08 : 0.18)) {
          npc.mixer.update(npc.elapsed * (npc.moving ? npc.job.speed / 2.5 : 1));
          npc.elapsed = 0;
        }
        if (d > (npc.job.service || npc.job.title ? 44 : 26)) {
          for (const mark of Object.values(npc.marks)) mark.mesh.visible = false;
          npc.label.hidden = true;
          continue;
        }
      } else {
        npc.mesh.visible = npc.shadow.visible = d < 210;
        if (d > 60) {
          npc.label.hidden = true;
          for (const mark of Object.values(npc.marks)) mark.mesh.visible = false;
          continue;
        }
        if (d < 6 && !npc.waved && current !== npc && !npc.gesture) {
          gesture(npc, 67);
          npc.waved = true;
        }
        if (d > 9) npc.waved = false;
        const angle = d < 7 ? Math.atan2(p.y - q.y, p.x - q.x) : npc.job.heading;
        const delta = angle - npc.mesh.rotation.z;
        npc.mesh.rotation.z += Math.atan2(Math.sin(delta), Math.cos(delta)) * Math.min(1, dt * 6);
        npc.gesture = Math.max(0, npc.gesture - dt);
        if (!npc.gesture) npc.play(0);
        npc.mixer.update(dt);
      }
      const screen = q.clone();
      screen.z += npc.h + 0.16;
      const line = screen.clone().sub(cam.position),
        depth = line.length();
      screen.project(cam);
      let hidden =
        screen.z < 0 || screen.z > 1 || Math.abs(screen.x) > 1.05 || Math.abs(screen.y) > 1.1 || d > 44;
      if (!hidden) {
        npc.visibilityTimer = (npc.visibilityTimer ?? 0) - dt;
        if (!npc.job.city || npc.visibilityTimer <= 0) {
          npc.occluded = !!world.hit(cam.position, line.normalize(), depth);
          npc.visibilityTimer = 0.1;
        }
        hidden = npc.occluded;
      }
      if (npc.job.city && !hidden) {
        const x = (screen.x * innerWidth) / 2,
          y = (screen.y * innerHeight) / 2;
        hidden = labels.some(
          (l) => Math.abs(l.x - x) < 116 && Math.abs(l.y - y) < (l.service || npc.job.service ? 40 : 21),
        );
        if (!hidden) labels.push({ x, y, service: npc.job.service });
      }
      npc.label.hidden = hidden;
      npc.label.style.left = (screen.x + 1) * 50 + '%';
      npc.label.style.top = (1 - screen.y) * 50 + '%';
      if (!hidden) {
        for (const a of animals) {
          if (a.label.hidden || a.hostile || a.objective) continue;
          const dx = (Math.abs(parseFloat(a.label.style.left) - (screen.x + 1) * 50) * innerWidth) / 100;
          const dy = ((parseFloat(a.label.style.top) - (1 - screen.y) * 50) * innerHeight) / 100;
          if (npc.job.title && dx < 68 && dy > -60 && dy < 24) a.label.hidden = true;
          if (npc.job === training.job && dx < 75 && Math.abs(dy) < 18) a.label.hidden = true;
        }
      }
      for (const [s, mark] of Object.entries(npc.marks)) {
        const mesh = mark.mesh;
        mesh.visible = !hidden && s === npc.status;
        if (!mesh.visible) continue;
        mark.mixer.update(dt);
        mesh.position.copy(q);
        mesh.position.z += npc.h + 0.25 + depth * 0.027;
        mesh.rotation.z = Math.atan2(cam.position.y - q.y, cam.position.x - q.x);
        mesh.scale.setScalar(Math.min(depth * 0.115, Math.max(0.78, depth * 0.065)));
      }
    }
  }
  function pick(ray, max) {
    let target = null;
    for (const npc of npcs) {
      if (!npc.mesh.visible || (npc.label.hidden && !npc.job.city)) continue;
      const p = npc.mesh.position;
      for (const h of [0.45, 1.15, 1.78, npc.h + 0.6 + cam.position.distanceTo(p) * 0.038]) {
        const at = ray.intersectSphere(new T.Sphere(p.clone().setZ(p.z + h), 0.54), new T.Vector3());
        if (
          at &&
          at.distanceTo(cam.position) < max &&
          (!npc.job.city || !world.hit(cam.position, ray.direction, at.distanceTo(cam.position)))
        ) {
          max = at.distanceTo(cam.position);
          target = npc;
        }
      }
    }
    return target;
  }
  const flightIcon = new Image();
  flightIcon.src = '/data/flight-there.webp';
  function minimap(map, cx, cy) {
    map.save();
    map.textAlign = 'center';
    if (journal.stable?.count === 0 && !journal.stable.done) {
      const [x, y] = mapPoint(trail);
      const dx = 3 * (x - cx),
        dy = 3 * (y - cy);
      const scale = Math.min(1, 133 / Math.hypot(dx, dy));
      map.font = 'bold 30px Georgia';
      map.fillStyle = '#ffda40';
      map.strokeStyle = '#432100';
      map.lineWidth = 5;
      map.strokeText('◆', 160 + dx * scale, 169 + dy * scale);
      map.fillText('◆', 160 + dx * scale, 169 + dy * scale);
    }
    map.lineWidth = 5;
    map.strokeStyle = '#21150a';
    map.font = 'bold 34px Georgia';
    for (const npc of npcs) {
      if (npc.status === 'locked' || npc.status === 'resident') continue;
      const [x, y] = mapPoint(npc.mesh.position),
        dx = 3 * (x - cx),
        dy = 3 * (y - cy);
      if (Math.hypot(dx, dy) > 142) continue;
      if (npc.job.flight) {
        if (flightIcon.naturalWidth) map.drawImage(flightIcon, 143 + dx, 143 + dy, 34, 34);
        continue;
      }
      if (npc.job.stock || npc.status === 'trainer') {
        map.fillStyle = npc.status === 'trainer' ? '#7bdfff' : '#e7b05d';
        map.font = 'bold 22px Georgia';
        map.strokeText('◆', 160 + dx, 166 + dy);
        map.fillText('◆', 160 + dx, 166 + dy);
        continue;
      }
      const ch = npc.status === 'offer' ? '!' : npc.status === 'finished' ? '·' : '?';
      map.fillStyle =
        npc.status === 'progress' ? '#ddd' : npc.status === 'finished' ? '#89ef82' : '#ffdf34';
      map.strokeText(ch, 160 + dx, 169 + dy);
      map.fillText(ch, 160 + dx, 169 + dy);
    }
    map.restore();
  }
  refresh();
  // Unlike ordinary kill objectives, the letter and the riding trial target
  // a specific NPC and a point on the road. Use the same positions as gameplay.
  function targets(job) {
    if (job.collect && job.target === 'kobold') return caveTargets(job, world, human);
    if (job.west) return west.targets(job);
    if (job.target === 'airway') return [{ name: bartlett.name, position: bartlett.mesh.position }];
    if (job.target === 'trail') return [{ name: '东路试骑点', position: trail }];
    if (job.target === 'captain') {
      const recipient = npcs.find((n) => n.kind === 'captain');
      return [{ name: recipient.name, position: recipient.mesh.position }];
    }
    const sites = elwynn.targets(job.target);
    if (sites.length) return sites;
    return animals
      .filter((a) => a.kind === job.target && !a.dead && !a.rising)
      .map((a) => ({ id: a.mesh.id, name: a.name, position: a.mesh.position }));
  }
  return {
    npcs,
    residents: { create, remove: options.remove, engaged: options.engaged },
    city,
    west,
    talk,
    cancel,
    kill,
    loot,
    steer,
    update,
    pick,
    minimap,
    targets,
    objective,
    gain,
    arrived,
  };
}
