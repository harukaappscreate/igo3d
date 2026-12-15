// SGF (Smart Game Format, FF[4]) export and import of the main line.

import { BLACK, WHITE } from './board.js';

const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/]/g, '\\]');
const coord = (x, y) => String.fromCharCode(97 + x) + String.fromCharCode(97 + y);

export function toSGF(game, { resultText = '' } = {}) {
  const rulesName = game.rulesId === 'chinese' ? 'Chinese' : 'Japanese';
  let s = `(;GM[1]FF[4]CA[UTF-8]AP[igo3d:1.0]SZ[${game.size}]KM[${game.komi}]RU[${rulesName}]`;
  s += `DT[${game.meta.date}]`;
  if (game.meta.blackName) s += `PB[${esc(game.meta.blackName)}]`;
  if (game.meta.whiteName) s += `PW[${esc(game.meta.whiteName)}]`;
  if (game.handicap >= 2) s += `HA[${game.handicap}]`;
  const ab = game.setup.filter((p) => p.color === BLACK);
  const aw = game.setup.filter((p) => p.color === WHITE);
  if (ab.length) s += 'AB' + ab.map((p) => `[${coord(p.x, p.y)}]`).join('');
  if (aw.length) s += 'AW' + aw.map((p) => `[${coord(p.x, p.y)}]`).join('');
  if (game.nodes[0].toPlay === WHITE && game.mainLine().length === 0) s += 'PL[W]';
  if (resultText) s += `RE[${esc(resultText)}]`;
  s += '\n';
  let n = 0;
  for (const m of game.mainLine()) {
    const c = m.color === BLACK ? 'B' : 'W';
    s += `;${c}[${m.pass ? '' : coord(m.x, m.y)}]`;
    if (++n % 10 === 0) s += '\n';
  }
  return s + ')\n';
}

// Parses an SGF string and returns { size, komi, rules, handicap, setup, moves, blackName, whiteName, result }.
// Only the main line (first variation at every branch) is read.
export function parseSGF(text) {
  let i = 0;
  const nodes = [];
  let depth = 0;
  let done = false;
  const skipWs = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
  };
  // Walk the first variation only: after the main sequence of a game tree, take its first child tree.
  while (i < text.length && !done) {
    skipWs();
    const ch = text[i];
    if (ch === '(') {
      depth++;
      i++;
    } else if (ch === ')') {
      depth--;
      i++;
      if (depth <= 0) done = true;
      else {
        // End of the first variation: stop reading the main line.
        done = true;
      }
    } else if (ch === ';') {
      i++;
      const props = {};
      for (;;) {
        skipWs();
        const m = /^[A-Za-z]+/.exec(text.slice(i, i + 16));
        if (!m) break;
        const ident = m[0].replace(/[a-z]/g, '');
        i += m[0].length;
        const vals = [];
        for (;;) {
          skipWs();
          if (text[i] !== '[') break;
          i++;
          let v = '';
          while (i < text.length && text[i] !== ']') {
            if (text[i] === '\\') i++;
            v += text[i++];
          }
          i++;
          vals.push(v);
        }
        props[ident] = (props[ident] || []).concat(vals);
      }
      nodes.push(props);
    } else {
      i++;
    }
  }
  if (!nodes.length) throw new Error('Not an SGF file');
  const root = nodes[0];
  const size = Number.parseInt((root.SZ?.[0] || '19').split(':')[0], 10);
  if (![9, 13, 19].includes(size)) throw new Error(`Unsupported board size ${size}`);
  const komi = Number.parseFloat(root.KM?.[0] ?? '6.5') || 0;
  const ru = (root.RU?.[0] || '').toLowerCase();
  const rules = ru.includes('chin') || ru.includes('aga') || ru.includes('tromp') || ru.includes('area') ? 'chinese' : 'japanese';
  const handicap = Number.parseInt(root.HA?.[0] ?? '0', 10) || 0;
  const parsePt = (v) => {
    if (!v || v.length < 2) return null;
    const x = v.charCodeAt(0) - 97, y = v.charCodeAt(1) - 97;
    if (x < 0 || y < 0 || x >= size || y >= size) return null; // "tt" pass on 19x19
    return { x, y };
  };
  const expandList = (vals) => {
    const out = [];
    for (const v of vals || []) {
      if (v.includes(':')) {
        const [a, b] = v.split(':').map(parsePt);
        if (!a || !b) continue;
        for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++)
          for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) out.push({ x, y });
      } else {
        const p = parsePt(v);
        if (p) out.push(p);
      }
    }
    return out;
  };
  const setup = [
    ...expandList(root.AB).map((p) => ({ color: BLACK, ...p })),
    ...expandList(root.AW).map((p) => ({ color: WHITE, ...p })),
  ];
  const moves = [];
  for (const node of nodes) {
    for (const [key, color] of [['B', BLACK], ['W', WHITE]]) {
      if (!node[key]) continue;
      const p = parsePt(node[key][0]);
      moves.push(p ? { color, x: p.x, y: p.y } : { color, pass: true });
    }
  }
  let firstPlayer = moves[0]?.color ?? (root.PL?.[0] === 'W' ? WHITE : (handicap >= 2 ? WHITE : BLACK));
  return {
    size, komi, rules, handicap, setup, moves, firstPlayer,
    blackName: root.PB?.[0] ?? '', whiteName: root.PW?.[0] ?? '', result: root.RE?.[0] ?? '',
  };
}
