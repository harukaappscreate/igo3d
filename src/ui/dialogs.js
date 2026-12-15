// Dialogs: new game, settings, result, resign confirmation, credits, missing model.
import { t } from './i18n.js';
import { levelOptionName } from './hud.js';
import { LEVELS } from '../ai/levels.js';
import { maxHandicap, defaultKomiFor } from '../core/rules.js';
import { BLACK, WHITE } from '../core/board.js';

const $ = (id) => document.getElementById(id);

function fillLevelSelect(sel, value) {
  sel.textContent = '';
  const groups = [
    ['level.group.full', LEVELS.filter((l) => l.kind !== 'human').reverse()],
    ['level.group.human', LEVELS.filter((l) => l.kind === 'human').reverse()],
  ];
  for (const [label, levels] of groups) {
    const og = document.createElement('optgroup');
    og.label = t(label);
    for (const l of levels) {
      const o = document.createElement('option');
      o.value = l.id;
      o.textContent = levelOptionName(l.id);
      og.append(o);
    }
    sel.append(og);
  }
  sel.value = value;
}

function fillHandicap(sel, size, value) {
  sel.textContent = '';
  const none = document.createElement('option');
  none.value = '0';
  none.textContent = t('newGame.handicap.none');
  sel.append(none);
  for (let n = 2; n <= maxHandicap(size); n++) {
    const o = document.createElement('option');
    o.value = String(n);
    o.textContent = t('newGame.handicap.n', { n });
    sel.append(o);
  }
  sel.value = String(Math.min(value, maxHandicap(size)) || 0);
}

// Opens the new game dialog. Resolves with the chosen options or null.
export function openNewGame(initial, { aiAvailable }) {
  const dlg = $('dlg-new');
  const form = $('form-new');
  const f = form.elements;
  form.querySelector(`input[name=size][value="${initial.size}"]`).checked = true;
  form.querySelector(`input[name=p1][value="${aiAvailable ? initial.p1 : 'human'}"]`).checked = true;
  form.querySelector(`input[name=p2][value="${aiAvailable ? initial.p2 : 'human'}"]`).checked = true;
  for (const el of form.querySelectorAll('input[value=ai]')) el.disabled = !aiAvailable;
  fillLevelSelect(f.level1, initial.level1);
  fillLevelSelect(f.level2, initial.level2);
  f.rules.value = initial.rules;
  fillHandicap(f.handicap, initial.size, initial.handicap);
  f.komi.value = initial.komi;

  const note = form.querySelector('.note');
  const sync = () => {
    f.level1.parentElement.hidden = f.p1.value !== 'ai';
    f.level2.parentElement.hidden = f.p2.value !== 'ai';
    note.hidden = Number(f.handicap.value) < 2;
  };
  const onSize = () => fillHandicap(f.handicap, Number(f.size.value), Number(f.handicap.value));
  const onKomiDefaults = () => {
    f.komi.value = defaultKomiFor(f.rules.value, Number(f.handicap.value));
  };
  sync();
  form.onchange = (e) => {
    if (e.target.name === 'size') onSize();
    if (e.target.name === 'rules' || e.target.name === 'handicap') onKomiDefaults();
    sync();
  };
  $('btn-swap').onclick = () => {
    const a = f.p1.value, b = f.p2.value, la = f.level1.value, lb = f.level2.value;
    form.querySelector(`input[name=p1][value="${b}"]`).checked = true;
    form.querySelector(`input[name=p2][value="${a}"]`).checked = true;
    f.level1.value = lb;
    f.level2.value = la;
    sync();
  };
  return new Promise((resolve) => {
    let result = null;
    $('btn-new-cancel').onclick = () => dlg.close();
    form.onsubmit = (e) => {
      e.preventDefault();
      const komi = Number.parseFloat(f.komi.value);
      result = {
        size: Number(f.size.value),
        p1: f.p1.value,
        p2: f.p2.value,
        level1: f.level1.value,
        level2: f.level2.value,
        rules: f.rules.value,
        handicap: Number(f.handicap.value),
        komi: Number.isFinite(komi) ? Math.round(komi * 2) / 2 : 6.5,
      };
      dlg.close();
    };
    dlg.addEventListener('close', () => resolve(result), { once: true });
    dlg.showModal();
  });
}

export function openSettings(settings, onChange) {
  const dlg = $('dlg-settings');
  const time = $('set-time');
  const out = $('set-time-out');
  time.value = settings.thinkingSec;
  out.textContent = t('settings.seconds', { n: settings.thinkingSec });
  $('set-sound').checked = settings.sound;
  $('set-volume').value = settings.volume;
  $('set-motion').checked = settings.motion;
  $('set-coords').checked = settings.coords;
  $('set-numbers').checked = settings.numbers;
  $('set-resign').checked = settings.autoResign;
  $('set-backend').value = settings.backend;
  const apply = () => {
    const s = {
      thinkingSec: Number(time.value),
      sound: $('set-sound').checked,
      volume: Number($('set-volume').value),
      motion: $('set-motion').checked,
      coords: $('set-coords').checked,
      numbers: $('set-numbers').checked,
      autoResign: $('set-resign').checked,
      backend: $('set-backend').value,
    };
    out.textContent = t('settings.seconds', { n: s.thinkingSec });
    onChange(s);
  };
  dlg.querySelector('form').oninput = apply;
  dlg.querySelector('form').onchange = apply;
  dlg.showModal();
}

function half(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

// score: result of scoreGame; rules: rules object; reason: 'score' | 'resign'
export function renderResult({ score, rules, winner, reason }) {
  const main = $('result-main');
  const name = (c) => t(`color.${c}`);
  if (reason === 'resign') main.textContent = t('result.resign', { color: name(winner) });
  else if (!score.winner) main.textContent = t('result.draw');
  else {
    const d = Math.abs(score.diff);
    main.textContent = Number.isInteger(d)
      ? t('result.win', { color: name(score.winner), n: d })
      : t('result.winHalf', { color: name(score.winner), n: Math.floor(d) });
  }
  const table = $('score-table');
  table.textContent = '';
  $('result-note').hidden = reason === 'resign';
  if (reason === 'resign' || !score) return;
  const rows = [];
  const head = ['', name(BLACK), name(WHITE)];
  if (rules.scoring === 'territory') {
    rows.push([t('result.territory'), score.black.territory, score.white.territory]);
    rows.push([t('result.prisoners'), score.black.prisoners, score.white.prisoners]);
    rows.push([t('result.komi'), '', half(score.white.komi)]);
  } else {
    rows.push([t('result.territory'), score.black.territory, score.white.territory]);
    rows.push([t('result.stones'), score.black.stones, score.white.stones]);
    rows.push([t('result.komi'), '', half(score.white.komi)]);
    if (score.white.handicapBonus) rows.push([t('result.handicapBonus'), '', score.white.handicapBonus]);
  }
  rows.push([t('result.total'), half(score.black.total), half(score.white.total)]);
  const thead = document.createElement('tr');
  for (const h of head) {
    const th = document.createElement('th');
    th.textContent = h;
    thead.append(th);
  }
  table.append(thead);
  rows.forEach((r, i) => {
    const tr = document.createElement('tr');
    if (i === rows.length - 1) tr.className = 'total';
    for (const v of r) {
      const td = document.createElement('td');
      td.textContent = String(v);
      tr.append(td);
    }
    table.append(tr);
  });
}

export function confirmResign() {
  const dlg = $('dlg-resign');
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'yes'), { once: true });
    dlg.returnValue = '';
    dlg.showModal();
  });
}

export function openCredits(modelNames) {
  $('credits-models').textContent = modelNames ? t('credits.models', { main: modelNames }) : '';
  $('dlg-credits').showModal();
}

export function openMissingModel() {
  $('dlg-missing').showModal();
}
