const paths = {
  weather: 'M7 19a4 4 0 0 1 0-8 6 6 0 0 1 11 1 3.5 3.5 0 1 1 0 7Z M4 8a5 5 0 0 1 8-3 M6 2l.4 1 M1 5l1 1 M14 2l-1 1',
  locate: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 1v5 M12 18v5 M1 12h5 M18 12h5 M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  pin: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  sparks: 'M10 3 12.5 10 19 12 12.5 14.5 10 21 7.5 14.5 1 12 7.5 10Z M19 2V8 M16 5H22 M20 17V21 M18 19H22',
  logo: 'M12 2 22 7.5V17L12 22 2 17V7.5Z M2 7.5 12 13 22 7.5 M12 13V22 M7 5 17 10V15',
  box: 'M12 2 21 7V17L12 22 3 17V7Z M3 7 12 12 21 7 M12 12V22',
  building: 'M3 21H21 M4 21V9L12 3 20 9V21 M9 21V14H15V21 M11 9H13',
  image:
    'M5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3Z M3 17 9 11 14 16 17 13 21 17 M14 8a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0',
  audio: 'M3 10V14 M7 6V18 M11 3V21 M15 7V17 M19 5V19 M22 10V14',
  anim: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0 M10 8 16 12 10 16Z',
  map: 'M2 5 9 2 15 5 22 2V19L15 22 9 19 2 22Z M9 2V19 M15 5V22',
  file: 'M6 2H14L20 8V22H4V2H6 M14 2V8H20 M8 13H16 M8 17H13',
  search: 'M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M15 15 21 21',
  copy: 'M9 9H21V21H9Z M5 16H3V3H16V5',
  star: 'M12 2 15 8.4 22 9.4 17 14.4 18.2 21.5 12 18.1 5.8 21.5 7 14.4 2 9.4 9 8.4Z',
  left: 'M15 5 8 12 15 19',
  right: 'M9 5 16 12 9 19',
  up: 'M5 15 12 8 19 15',
  down: 'M5 9 12 16 19 9',
  close: 'M5 5 19 19 M19 5 5 19',
  play: 'M6 4 19 12 6 20Z',
  pause: 'M6 5H9V19H6Z M15 5H18V19H15Z',
  loop: 'M16 2 20 6 16 10 M20 6H8Q3 6 3 11 M8 22 4 18 8 14 M4 18H16Q21 18 21 13',
  reset: 'M4 10a8.5 8.5 0 1 1 .6 6 M4 4V10H10',
  spin: 'M9 7C-1 8-1 16 10 17H12 M15 7C24 8 25 14 18 16 M9 13 13 17 9 21 M12 3V10',
  grid: 'M3 3H21V21H3Z M3 9H21 M3 15H21 M9 3V21 M15 3V21',
  mesh: 'M12 2 22 18H2Z M12 2V14 M2 18 12 14 22 18 M7 10H17L12 14Z',
  expand: 'M9 4H4V9 M15 4H20V9 M9 20H4V15 M15 20H20V15',
  plus: 'M5 12H19 M12 5V19',
  minus: 'M5 12H19',
  layers: 'M12 3 22 8 12 13 2 8Z M2 12 12 17 22 12 M2 16 12 21 22 16',
  info: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0 M12 11V16 M12 7V7.2',
  link: 'M10 14 14 10 M11 7 14 4A4.25 4.25 0 0 1 20 10L17 13 M7 11 4 14A4.25 4.25 0 0 0 10 20L13 17',
  folder: 'M3 5H9L12 8H21V20H3Z',
  check: 'M4 13 9 18 20 6',
  sound: 'M3 9H7L12 5V19L7 15H3Z M16 8Q20 12 16 16 M19 5Q26 12 19 19',
  help: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0 M9 9a3 3 0 1 1 5 2Q12 12 12 14 M12 17V17.1',
};
export function icon(key) {
  return (
    '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="' +
    (['pause', 'play'].includes(key) ? 'currentColor' : 'none') +
    '" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    paths[key] +
    '"/></svg>'
  );
}
export const glyph = (k) =>
  ({
    m2: 'box',
    wmo: 'building',
    blp: 'image',
    ogg: 'audio',
    mp3: 'audio',
    flac: 'audio',
    wav: 'audio',
    anim: 'anim',
    adt: 'map',
    wdt: 'map',
    wdl: 'map',
  })[k] ?? 'file';
