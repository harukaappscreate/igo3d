// Side panel, move bar and status line.
import { t } from './i18n.js';
import { BLACK, WHITE } from '../core/board.js';
import { moveLabel } from '../core/coords.js';

const $ = (id) => document.getElementById(id);

export function playerLabel(p, otherIsAI) {
  if (!p || p.type === 'human') return otherIsAI ? t('player.you') : t('player.human');
  return t('player.ai', { level: levelName(p.level) });
}

let thinkingSec = 3;
export function setThinkingSec(sec) {
  thinkingSec = sec;
}

export function levelName(id) {
  return t(`level.${id}`);
}

// Longer label used in the strength dropdown.
export function levelOptionName(id) {
  const key = `levelOpt.${id}`;
  const s = t(key, { sec: thinkingSec });
  return s === key ? levelName(id) : s;
}

export function renderPlayers(game, { thinkingColor = null, scoring = false } = {}) {
  const prisoners = game.prisoners();
  for (const c of [BLACK, WHITE]) {
    const el = $(`player-${c}`);
    const p = game.players[c];
    const other = game.players[c === BLACK ? WHITE : BLACK];
    el.querySelector('.player-name').textContent = `${t(`color.${c}`)}　${playerLabel(p, other?.type === 'ai')}`;
    el.querySelector('.player-caps').textContent = t('player.captures', { n: prisoners[c] });
    const toPlay = !scoring && !game.result && game.toPlay === c;
    el.classList.toggle('to-play', toPlay);
    el.classList.toggle('thinking', thinkingColor === c);
    el.querySelector('.player-turn').textContent = thinkingColor === c ? t('player.thinking') : toPlay ? t('player.toPlay') : '';
  }
}

// ev: { blackWinrate, blackLead } or null
export function renderEval(ev) {
  const bar = $('winbar-black');
  if (!ev || ev.blackWinrate == null) {
    bar.style.width = '50%';
    $('win-b').textContent = '';
    $('win-w').textContent = '';
    $('eval-lead').textContent = t('eval.unknown');
    return;
  }
  const b = ev.blackWinrate;
  bar.style.width = `${(b * 100).toFixed(1)}%`;
  // Hide a number when its side of the bar is too narrow to show it legibly.
  $('win-b').textContent = b >= 0.12 ? `${(b * 100).toFixed(1)}%` : '';
  $('win-w').textContent = b <= 0.88 ? `${((1 - b) * 100).toFixed(1)}%` : '';
  $('winbar').setAttribute('aria-label', `${t('color.1')} ${(b * 100).toFixed(1)}%`);
  const lead = ev.blackLead;
  if (lead == null) $('eval-lead').textContent = '';
  else if (Math.abs(lead) < 0.25) $('eval-lead').textContent = t('eval.even');
  else {
    const color = lead > 0 ? t('color.1') : t('color.2');
    $('eval-lead').textContent = t('eval.lead', { color, sign: '+', n: Math.abs(lead).toFixed(1) });
  }
}

// moves: analysis moves (from the perspective of the player to move)
export function renderCandidates(moves, size, onPick) {
  const list = $('cand-list');
  list.textContent = '';
  const has = moves && moves.length;
  $('cand-empty').hidden = !!has;
  if (!has) return;
  for (const m of moves.slice(0, 8)) {
    const li = document.createElement('li');
    const mv = document.createElement('span');
    mv.className = 'cand-move';
    mv.textContent = moveLabel(m, size);
    const wr = document.createElement('span');
    wr.textContent = `${(m.winrate * 100).toFixed(1)}%`;
    const ld = document.createElement('span');
    ld.textContent = `${m.lead >= 0 ? '+' : ''}${m.lead.toFixed(1)}`;
    const vs = document.createElement('span');
    vs.className = 'cand-visits';
    vs.textContent = String(m.visits);
    li.append(mv, wr, ld, vs);
    li.title = m.pv.map((p) => moveLabel(p, size)).join(' ');
    li.addEventListener('click', () => onPick(m));
    list.append(li);
  }
}

export function renderMoveCount(game) {
  const total = game.nodes.length - 1;
  $('move-count').textContent = game.index === total ? t('nav.move', { n: game.index }) : t('nav.moveOf', { n: game.index, total });
  $('nav-first').disabled = game.index === 0;
  $('nav-prev').disabled = game.index === 0;
  $('nav-next').disabled = game.index === total;
  $('nav-last').disabled = game.index === total;
}

let statusTimer = null;
export function setStatus(text, { sticky = false, ms = 4000 } = {}) {
  const el = $('status');
  el.textContent = text || '';
  clearTimeout(statusTimer);
  if (text && !sticky) statusTimer = setTimeout(() => (el.textContent = ''), ms);
}

export function setLoader(visible, fraction = 0, text = '') {
  $('loader').hidden = !visible;
  $('loader-fill').style.width = `${Math.round(fraction * 100)}%`;
  $('loader-text').textContent = text;
}
