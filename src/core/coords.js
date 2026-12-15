// Human-readable board coordinates: columns A-T without I, rows numbered from the bottom.

const COLS = 'ABCDEFGHJKLMNOPQRST';

export function colLabel(x) {
  return COLS[x];
}
export function rowLabel(y, size) {
  return String(size - y);
}
export function moveLabel(move, size) {
  if (!move) return '';
  if (move.pass) return 'pass';
  return `${COLS[move.x]}${size - move.y}`;
}
