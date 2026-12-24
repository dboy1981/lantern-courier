// 自动玩家：看 window.__GAME__.state() 找路，只用键盘，从头玩到尾。
import { buildMap } from '../src/tiles.js';

const { solid } = buildMap();
const cell = ({ x, y }) => [Math.floor(x / 16), Math.floor(y / 16)];
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const open = (x, y) => !solid[y]?.[x];

// 从 from 走到 to 的格子，一步一格；沿途离影子近的格子绕着走
function route(from, to, shadows) {
  const [sx, sy] = cell(from);
  const [tx, ty] = cell(to);
  const key = (x, y) => y * 1000 + x;
  const cost = new Map([[key(sx, sy), 0]]);
  const back = new Map();
  const queue = [[0, sx, sy]];
  while (queue.length) {
    queue.sort((a, b) => a[0] - b[0]);
    const [spent, x, y] = queue.shift();
    if (x === tx && y === ty) break;
    if (spent > cost.get(key(x, y))) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const [nx, ny] = [x + dx, y + dy];
      if (!open(nx, ny)) continue;
      const near = Math.min(99, ...shadows.map(shadow => gap(shadow, { x: nx * 16 + 8, y: ny * 16 + 8 })));
      const total = spent + 1 + (near < 40 ? 12 : near < 72 ? 4 : 0);
      if (total >= (cost.get(key(nx, ny)) ?? Infinity)) continue;
      cost.set(key(nx, ny), total);
      back.set(key(nx, ny), [x, y]);
      queue.push([total, nx, ny]);
    }
  }
  const path = [];
  for (let at = [tx, ty]; at && !(at[0] === sx && at[1] === sy); at = back.get(key(...at))) path.unshift(at);
  return path;
}

export function play() {
  const held = new Set();
  const send = (type, code) => dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
  const hold = codes => {
    for (const code of [...held]) if (!codes.includes(code)) { held.delete(code); send('keyup', code); }
    for (const code of codes) if (!held.has(code)) { held.add(code); send('keydown', code); }
  };
  const timer = setInterval(() => {
    const state = window.__GAME__.state();
    if (state.done) { hold([]); clearInterval(timer); return; }
    if (state.phase !== 'playing') return;
    const { player, lamps, shadows, letters, post } = state;
    const goal = letters ? [...lamps].sort((a, b) => gap(a, player) - gap(b, player))[0] : post;
    const [next] = route(player, goal, shadows);
    const to = next ? { x: next[0] * 16 + 8, y: next[1] * 16 + 8 } : goal;
    const [dx, dy] = [to.x - player.x, to.y - player.y];
    const codes = [];
    if (Math.abs(dx) > 2) codes.push(dx > 0 ? 'ArrowRight' : 'ArrowLeft');
    if (Math.abs(dy) > 2) codes.push(dy > 0 ? 'ArrowDown' : 'ArrowUp');
    hold(codes);
    if (shadows.some(shadow => gap(shadow, player) < 26)) { send('keydown', 'Space'); send('keyup', 'Space'); }
  }, 50);
}
