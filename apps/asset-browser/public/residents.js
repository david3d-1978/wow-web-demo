// Positions in local WMO yards, not ADT coordinates. Z is a floor hint.
// Hand-placed routes use the client's doors, counters, paths and stairs.
const roles = {
  host: ['旅店老板法雷', 'Innkeeper Farley', 2, 552187],
  server: ['旅店侍者', 'Inn server', 2, 552133],
  merchant: ['商人', 'Merchant', 1.9, 552146],
  patron: ['旅店客人', 'Patron', 2, 552187],
  traveler: ['旅人', 'Traveler', 1.9, 552141],
  mage: ['法师', 'Mage', 1.95, 552137],
  guard: ['暴风城卫兵', 'Stormwind Guard', 2.2, 552211],
  smith: ['铁匠', 'Blacksmith', 2, 552187],
  cat: ['家猫', 'Cat', 0.75, 545949, 0.63, 1.35],
  rat: ['老鼠', 'Rat', 0.42, 558891, 0.72, 1.9],
  mountaineer: ['铁炉堡卫兵', 'Ironforge Guard', 1.7, 547880],
  dwarf: ['矮人市民', 'Dwarf Citizen', 1.7, 547893],
  gnome: ['侏儒技师', 'Gnome Technician', 1.14, 550438, 1, 1.9],
  ram: ['山羊', 'Ram', 2.3, 558860, 0.86, 1.65],
  guide: ['纳拉雷克斯的信徒', 'Disciple of Naralex', 2.3, 556579],
  goblin: ['地精探险者', 'Goblin Explorer', 1.5, 550805],
  raptor: ['变异迅猛龙', 'Deviate Raptor', 3.1, 558877, 0.71, 2.1],
  ravager: ['变异破坏者', 'Deviate Ravager', 3.1, 558877, 0.76, 2.1],
  viper: ['变异毒蛇', 'Deviate Viper', 2.6, 559973, 0.4, 1.7],
  wind: ['变异风蛇', 'Deviate Wind Serpent', 4.8, 559973, 0.54, 1.95],
  ooze: ['变异软泥怪', 'Deviate Ooze', 2.2, 0, 0.69, 1.2],
  crocolisk: ['变异鳄鱼', 'Deviate Crocolisk', 1.6, 0, 0.61, 1.7],
  miner: ['迪菲亚矿工', 'Defias Miner', 1.55, 0],
  bandit: ['迪菲亚盗贼', 'Defias Rogue', 2, 0],
};
const hostile = new Set(['raptor', 'ravager', 'wind', 'viper', 'ooze', 'crocolisk', 'miner', 'bandit']);
function at(kind, x, y, z, facing, ...path) {
  const [zh, en, height, voice, scale = 1, speed = 2.35] = roles[kind];
  return {
    kind,
    zh,
    en,
    voice,
    scale,
    speed,
    height: height * scale,
    hostile: hostile.has(kind),
    facing,
    path: [[x, y, z], ...path],
  };
}
function inn() {
  return [
    at('host', 7.9, 1.8, 0.45, 1.1),
    at('server', 12, 2.1, 0.45, 1.57, [12, 6.7, 0.45], [7.4, 6.6, 0.45]),
    at('patron', 8.2, 8.3, 0.45, 1.45),
    at('traveler', 11.3, 8.1, 0.45, 1.9),
    at('guard', 2.7, 4.5, -0.2, 0),
    at('merchant', -2.8, 4.4, 0, 0),
    at('patron', 1.4, 0.1, 0, 1.9),
    at('mage', 0.2, 0.65, 0, -0.5),
    at('cat', 13.3, -1.8, 0.45, 1.6, [12.7, 4.6, 0.45]),
    at('traveler', -4, 1.1, 0, 0, [3.2, 1.3, 0]),
    at('server', -2, 9.7, 0, 0),
    at('rat', -8, -2, 0.4, 1.57, [-8, 1.5, 0.4]),
    at('mage', 1, 1, 7.3, 0),
    at('traveler', 6, 2, 7.3, 3.14),
  ];
}

function forge() {
  const jobs = [];
  for (const side of [-1, 1]) {
    const post = (kind, x, y, a, z = -5.1) => jobs.push(at(kind, x, y * side, z, a * side));
    post('mountaineer', 7, 5.5, -0.75, -9.3);
    post('mountaineer', -31, 4.7, -0.48, -9.3);
    post('mountaineer', -49, 15, -1.57);
    post('mountaineer', -79, 54, 0);
    post('dwarf', -66, 65, -1.2);
    post('gnome', -68, 65, -0.3);
    jobs.push(
      at(
        'mountaineer',
        -54,
        18 * side,
        -5,
        1.57 * side,
        [-54, 46 * side, -5],
        [-58, 59 * side, -5],
        [-84, 59 * side, -5],
      ),
    );
    jobs.push(at('dwarf', -95, 60 * side, -5, 0, [-61, 60 * side, -5]));
    post('gnome', -107, 52, 1.5);
    post('dwarf', -105, 51, 2.55);
    post('mountaineer', -115, 50, 0);
    post('ram', -103, 63, -1.45);
    post('dwarf', -141, 59, 3.14);
    post('mountaineer', -150, 7, 1.5);
    for (const [x, y] of [
      [-150, 94],
      [-205, 166],
      [-245, 191],
      [-295, 203],
      [-340, 197],
      [-415, 142],
      side === -1 ? [-425, 135] : [-435, 116],
      [-478, 54],
    ]) {
      // Short patrols follow the tangent of the circular outer road.
      const dx = (x + 300) / 200,
        dy = y / 200;
      const z = x === -295 && side === -1 ? -6.4 : -5;
      jobs.push(at('mountaineer', x, y * side, z, 0, [x - 10 * dy, (y + 10 * dx) * side, z]));
      post('dwarf', x + 4 * dx, y + 4 * dy, 2, z);
      post('gnome', x + 5 * dx - 2 * dy, y + 5 * dy + 2 * dx, -1.2, z);
    }
    post('mountaineer', -494, 12, 0);
    post('dwarf', -285, 82, 0.7);
    post('gnome', -267, 79, 2);
  }
  jobs.push(
    at('dwarf', -12, -2, -9.5, 3.14, [-28, -2, -9.5], [-46, -2, -5.2]),
    at('mountaineer', -46, 2, -5, 0, [-27, 2, -9.4], [3, 2, -9.5]),
    at('gnome', -23, -3.5, -9.4, 0, [-2, -3.5, -9.5]),
    at('dwarf', -303, 0, -4.6, 0),
    at('gnome', -300, 1, -4.5, 3.14),
  );
  return jobs;
}

function caverns(outside) {
  const passage = [
    at('raptor', 125, -132, -78.5, 0, [135, -132, -78]),
    at('wind', 112, -145, -81, 1.57, [113, -133, -81]),
    at('viper', 110, -171, -79.5, 1.57, [110, -154, -80.6]),
    at('ravager', 96, -184, -78, 1.15, [102, -174, -78]),
    at('ooze', 83, -210, -94, 0, [68, -206, -93]),
  ];
  if (outside)
    return [
      at('goblin', 104, 55, -6.5, -1.3),
      at('rat', 105, 50, -6.4, 0.5, [114, 54, -6.6]),
      at('viper', 118, 58, -7, 3.14, [108, 56, -6.6]),
      at('raptor', 128, 55, -7, 3.14, [118, 55, -7]),
      at('wind', 151, 54, -9.5, -1.2, [153, 51, -9.1]),
      at('viper', 160, 27, -12.4, 1.5, [158, 36, -11]),
      at('raptor', 159, 8, -13, 0, [174, 6, -16]),
      at('ravager', 190, 12, -17, 3.14, [180, 8, -16]),
      at('wind', 211, 24, -20, 0, [220, 21, -22]),
      at('viper', 222, -17, -21, 1.4, [223, -15, -20.5]),
      at('crocolisk', 237, 40, -21, 0),
      at('ooze', 277, 63, -26, 3.14),
      at('raptor', 327, 41, -26, 2),
      at('wind', 350, -24, -35, 1),
      at('ooze', 319, -87, -37, 2),
      at('crocolisk', 300, -210, -60.3, 2),
      ...passage,
    ];
  return [
    at('guide', 160, -131, -73.8, -0.62),
    at('viper', 154, -133, -74, 2.6, [148, -133, -76]),
    at('raptor', 143, -130, -77, 0, [152, -131, -75]),
    ...passage,
    at('crocolisk', 46, -207, -96, 0, [58, -206, -94]),
    at('wind', -65, -206, -92, 0, [-51, -206, -92]),
    at('ooze', -96, -213, -94, 1),
    at('viper', 73, -338, -106, 0),
    at('crocolisk', 71, -369, -105, 0.8),
    at('wind', 306, 32, -61, 2),
    at('raptor', 271, -211, -73, 0),
    at('ravager', 174, 88, -68, 1),
    at('ooze', 136, -70, -106, 1),
  ];
}

const caves = [53240, 53241, 53231, 53232];
export function residents(fid) {
  switch (Number(fid)) {
    case 106851:
      return { jobs: inn(), music: [53748, 53749, 53750, 53751, 53737, 53738], ambient: 537422 };
    case 113992:
      return { jobs: forge(), music: [53191, 53192, 53193, 53194, 53195], ambient: 537370 };
    case 109550:
    case 109567:
      return { jobs: caverns(Number(fid) === 109550), music: caves, ambient: 537442 };
    case 331158:
      return {
        jobs: [
          ...[-1, 1].flatMap((s) => [
            at('guard', -253.8 + 5 * s, 489, 43.3, -1.57),
            at('guard', -253.8 + 6 * s, 510, 45.1, -1.57),
          ]),
          at('guard', -256, 494, 43.4, 1.57, [-256, 509, 43.3]),
          at('mage', -250, 502, 45, 3.14),
          at('patron', -251, 503, 45, -0.6),
        ],
        music: [53211, 53205, 53206],
        ambient: 537411,
      };
    case 108483:
      return {
        jobs: [
          at('miner', 275, -130, 31, 2),
          at('rat', 274, -129, 31, 1, [277, -124, 30]),
          at('bandit', 277, -124, 30, -1.57, [277, -116, 28]),
        ],
        music: [53240, 53243, 53244],
        ambient: 539071,
      };
  }
}
