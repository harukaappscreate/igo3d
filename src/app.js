// Application controller: connects the game record, the 3D view, the AI engine and the interface.
import { Game } from './core/game.js';
import { BLACK, WHITE, opp } from './core/board.js';
import { scoreGame, estimateDeadStones, toggleDead, resultString } from './core/scoring.js';
import { toSGF, parseSGF } from './core/sgf.js';
import { View3D } from './render/scene.js';
import { CAMERA_PRESETS } from './render/camera.js';
import { Engine } from './ai/engine.js';
import { levelNeedsHumanModel } from './ai/levels.js';
import { Sound } from './audio/sound.js';
import { t, setLang, getLang, translateDom, onLangChange } from './ui/i18n.js';
import { loadSettings, saveSettings } from './ui/settings.js';
import { WinGraph } from './ui/graph.js';
import { renderPlayers, renderEval, renderCandidates, renderMoveCount, setStatus, setLoader, setThinkingSec, levelName } from './ui/hud.js';
import { openNewGame, openSettings, renderResult, confirmResign, openCredits, openMissingModel } from './ui/dialogs.js';

const $ = (id) => document.getElementById(id);
// Absolute base URL (the worker resolves paths relative to itself, so relative bases would break there).
const BASE = new URL(import.meta.env.BASE_URL, location.href).href;

export class App {
  constructor() {
    this.settings = loadSettings();
    setLang(this.settings.lang);
    setThinkingSec(this.settings.thinkingSec);
    translateDom();
    this.sound = new Sound();
    this.sound.enabled = this.settings.sound;
    this.sound.volume = this.settings.volume;
    this.view = new View3D($('stage'), {
      reducedMotion: !this.settings.motion,
      onHover: (p) => this.onHover(p),
      onClick: (p) => this.onBoardClick(p),
    });
    const panel = $('panel');
    const syncInset = () => {
      const narrow = window.innerWidth <= 860;
      if (narrow) this.view.setInsets({ bottom: Math.max(0, window.innerHeight - panel.getBoundingClientRect().top) * 0.85 });
      else this.view.setInsets({ right: panel.offsetWidth ? panel.offsetWidth + 28 : 0 });
    };
    new ResizeObserver(syncInset).observe(panel);
    window.addEventListener('resize', syncInset);
    syncInset();
    this.engine = new Engine();
    this.engineState = 'loading';
    this.mode = 'play'; // 'play' | 'analysis' | 'scoring'
    this.aiToken = 0;
    this.aiJob = null;
    this.thinkingColor = null;
    this.analysisJob = null;
    this.hint = null;
    this.paused = false;
    this.dead = new Set();
    this.score = null;
    this.graph = new WinGraph($('graph'), { onSelect: (i) => this.goTo(i) });
    this.evals = []; // per move index: { blackWinrate, blackLead, whiteOwnership }
    this.lowCount = { [BLACK]: 0, [WHITE]: 0 };
    this.bindUI();
    onLangChange(() => {
      translateDom();
      this.fillViewSelect();
      this.refresh();
    });
    this.fillViewSelect();
    this.startGame(this.settings.newGame, { aiAvailable: true });
    this.initEngine();
  }

  // ---------------------------------------------------------------- engine
  async initEngine() {
    this.engine.addEventListener('progress', (e) => {
      const { what, loaded, total } = e.detail;
      const frac = total ? loaded / total : 0;
      const pct = total ? `${Math.round(frac * 100)}%` : `${(loaded / 1048576).toFixed(0)} MB`;
      setLoader(true, frac, t(what === 'human' ? 'status.loadingHuman' : 'status.loading', { pct }));
      if (total && loaded >= total) setLoader(true, 1, t('status.preparing'));
    });
    this.engine.addEventListener('humanReady', () => setLoader(false));
    try {
      const info = await this.engine.init({ base: BASE, preferBackend: this.settings.backend === 'wasm' ? 'wasm' : 'auto' });
      this.engineState = 'ready';
      setLoader(false);
      const backend = info.backend === 'webgpu' ? 'WebGPU' : 'CPU';
      if (info.backend !== 'webgpu') setStatus(t('status.cpuOnly'), { ms: 8000 });
      else setStatus(t('status.ready', { backend }));
      if (this.usesHumanModel()) this.engine.loadHumanModel();
      this.afterPositionChange();
    } catch (err) {
      setLoader(false);
      if (err.code === 'NO_MODELS') {
        this.engineState = 'missing';
        setStatus(t('status.noModel'), { ms: 9000 });
        for (const c of [BLACK, WHITE]) this.game.players[c] = { type: 'human' };
        this.refresh();
        openMissingModel();
      } else {
        this.engineState = 'error';
        setStatus(t('status.modelError', { msg: err.message }), { sticky: true });
      }
    }
  }

  usesHumanModel() {
    return [BLACK, WHITE].some((c) => this.game.players[c]?.type === 'ai' && levelNeedsHumanModel(this.game.players[c].level));
  }

  // ---------------------------------------------------------------- UI binding
  bindUI() {
    $('btn-new').onclick = () => this.newGameDialog();
    $('btn-analysis').onclick = () => this.toggleAnalysis();
    $('btn-open').onclick = () => $('file-sgf').click();
    $('file-sgf').onchange = (e) => this.openSgf(e.target.files[0]);
    $('btn-save').onclick = () => this.saveSgf();
    $('btn-settings').onclick = () =>
      openSettings(this.settings, (s) => {
        Object.assign(this.settings, s);
        saveSettings(this.settings);
        setThinkingSec(s.thinkingSec);
        this.sound.enabled = s.sound;
        this.sound.volume = s.volume;
        this.view.reducedMotion = !s.motion;
        if (this.view.stones) this.view.stones.reducedMotion = !s.motion;
        this.view.controls.enableDamping = s.motion;
        this.refresh();
      });
    $('btn-credits').onclick = () => openCredits(this.engine.models ? Object.values(this.engine.models).map((m) => m.info.name).join(', ') : '');
    $('btn-lang').onclick = () => {
      this.settings.lang = getLang() === 'ja' ? 'en' : 'ja';
      saveSettings(this.settings);
      setLang(this.settings.lang);
    };
    $('sel-view').onchange = (e) => {
      this.settings.camera = e.target.value;
      saveSettings(this.settings);
      this.view.setCamera(e.target.value);
    };
    $('nav-first').onclick = () => this.goTo(0);
    $('nav-prev').onclick = () => this.goTo(this.game.index - 1);
    $('nav-next').onclick = () => this.goTo(this.game.index + 1);
    $('nav-last').onclick = () => this.goTo(this.game.nodes.length - 1);
    $('btn-pass').onclick = () => this.humanPass();
    $('btn-undo').onclick = () => this.undo();
    $('btn-resign').onclick = () => this.resign();
    $('btn-hint').onclick = () => this.showHint();
    $('btn-pause').onclick = () => this.togglePause();
    $('chk-ownership').checked = this.settings.showOwnership;
    $('chk-cands').checked = this.settings.showCandidates;
    $('chk-ownership').onchange = (e) => {
      this.settings.showOwnership = e.target.checked;
      saveSettings(this.settings);
      if (e.target.checked && !this.evals[this.game.index]?.whiteOwnership) this.evaluateCurrent();
      this.refresh();
    };
    $('chk-cands').onchange = (e) => {
      this.settings.showCandidates = e.target.checked;
      saveSettings(this.settings);
      this.refresh();
    };
    $('btn-result-ok').onclick = () => this.confirmScore();
    $('btn-result-resume').onclick = () => this.resumeFromScoring();
    $('btn-result-save').onclick = () => this.saveSgf();
    window.addEventListener('keydown', (e) => {
      if (e.target.closest('input, select, textarea, dialog[open]')) return;
      if (e.key === 'ArrowLeft') this.goTo(this.game.index - 1);
      else if (e.key === 'ArrowRight') this.goTo(this.game.index + 1);
      else if (e.key === 'Home') this.goTo(0);
      else if (e.key === 'End') this.goTo(this.game.nodes.length - 1);
      else return;
      e.preventDefault();
    });
  }

  fillViewSelect() {
    const sel = $('sel-view');
    sel.textContent = '';
    for (const p of CAMERA_PRESETS) {
      const o = document.createElement('option');
      o.value = p;
      o.textContent = t(`view.${p}`);
      sel.append(o);
    }
    sel.value = this.settings.camera;
  }

  // ---------------------------------------------------------------- game lifecycle
  async newGameDialog() {
    const opts = await openNewGame(this.settings.newGame, { aiAvailable: this.engineState !== 'missing' && this.engineState !== 'error' });
    if (!opts) return;
    this.settings.newGame = opts;
    saveSettings(this.settings);
    this.startGame(opts);
  }

  startGame(opts) {
    this.cancelAI();
    this.stopAnalysis();
    this.mode = 'play';
    this.paused = false;
    $('btn-analysis').setAttribute('aria-pressed', 'false');
    $('dlg-result').close();
    const aiOk = this.engineState !== 'missing' && this.engineState !== 'error';
    const pl = (type, level) => (type === 'ai' && aiOk ? { type: 'ai', level } : { type: 'human' });
    this.game = new Game({
      size: opts.size,
      rules: opts.rules,
      komi: opts.komi,
      handicap: opts.handicap,
      players: { [BLACK]: pl(opts.p1, opts.level1), [WHITE]: pl(opts.p2, opts.level2) },
    });
    this.game.meta.blackName = this.playerName(BLACK);
    this.game.meta.whiteName = this.playerName(WHITE);
    this.evals = [];
    this.dead = new Set();
    this.hint = null;
    this.lowCount = { [BLACK]: 0, [WHITE]: 0 };
    this.view.setBoardSize(opts.size);
    const g = this.game;
    const viewFromWhite = g.players[WHITE].type === 'human' && g.players[BLACK].type === 'ai';
    this.view.setPlayerSide(viewFromWhite ? -1 : 1, { animate: false });
    this.view.setCamera(this.settings.camera, { instant: true });
    $('btn-pause').hidden = !(g.players[BLACK].type === 'ai' && g.players[WHITE].type === 'ai');
    if (this.engineState === 'ready' && this.usesHumanModel()) this.engine.loadHumanModel();
    this.refresh();
    this.afterPositionChange();
  }

  playerName(c) {
    const p = this.game.players[c];
    return p.type === 'ai' ? `KataGo (${levelName(p.level)})` : '';
  }

  isHumanTurn() {
    return this.game.players[this.game.toPlay]?.type !== 'ai';
  }

  // ---------------------------------------------------------------- moves
  onHover(p) {
    const can =
      p && this.mode !== 'scoring' && !this.game.result && (this.mode === 'analysis' || this.isHumanTurn()) && !this.thinkingColor &&
      this.game.isLegal(p.x, p.y);
    this.view.setGhost(can ? p : null, this.game.toPlay);
    this.view.renderer.domElement.style.cursor = can ? 'pointer' : '';
  }

  onBoardClick(p) {
    if (this.mode === 'scoring') {
      const b = this.game.board;
      this.dead = toggleDead(b, this.dead, b.loc(p.x, p.y));
      this.computeScore();
      return;
    }
    if (this.game.result && this.mode !== 'analysis') return;
    if (this.mode === 'play' && (!this.isHumanTurn() || this.thinkingColor)) return;
    this.tryPlay(p.x, p.y);
  }

  tryPlay(x, y) {
    const g = this.game;
    const b = g.board;
    const loc = b.loc(x, y);
    if (b.colors[loc] !== 0) return setStatus(t('status.illegalOccupied'));
    if (!g.isLegal(x, y)) return setStatus(t(loc === b.koLoc ? 'status.illegalKo' : 'status.illegalSuicide'));
    const res = g.play(x, y);
    if (res.ok) this.afterMove(res);
  }

  humanPass() {
    if (this.mode === 'scoring' || (this.mode === 'play' && (!this.isHumanTurn() || this.thinkingColor || this.game.result))) return;
    const res = this.game.pass();
    this.afterMove(res);
  }

  afterMove(res) {
    this.view.setGhost(null);
    if (res.move.pass) {
      this.sound.pass();
      setStatus(t('status.passed', { color: t(`color.${res.move.color}`) }));
    } else {
      this.sound.stone(1);
      this.sound.capture(res.captured.length);
    }
    this.hint = null;
    this.evals.length = Math.min(this.evals.length, this.game.index);
    this.refresh({ placed: res.move.pass ? null : res.move, captured: res.captured });
    if (this.mode === 'analysis') {
      this.startAnalysis();
      return;
    }
    if (this.game.endedByPasses) {
      this.enterScoring();
      return;
    }
    this.afterPositionChange();
  }

  // Decide what happens next at the current position: AI move, or evaluation for the graph.
  afterPositionChange() {
    if (this.mode === 'analysis') return this.startAnalysis();
    if (this.mode !== 'play' || this.game.result) return;
    const g = this.game;
    if (!g.isAtEnd) {
      setStatus(t('status.viewingPast'), { ms: 5000 });
      this.evaluateCurrent();
      return;
    }
    if (!this.isHumanTurn()) {
      if (this.paused) setStatus(t('status.paused'), { sticky: true });
      else this.requestAIMove();
      return;
    }
    const other = g.players[opp(g.toPlay)];
    if (other?.type === 'ai') setStatus(t('status.yourTurn', { color: t(`color.${g.toPlay}`) }));
    this.evaluateCurrent();
  }

  async requestAIMove() {
    if (this.engineState !== 'ready') return;
    const g = this.game;
    const color = g.toPlay;
    const p = g.players[color];
    const token = ++this.aiToken;
    this.thinkingColor = color;
    this.refreshPanel();
    setStatus(t('status.aiThinking'), { sticky: true });
    const index = g.index;
    this.aiJob = this.engine.genmove(g.toSpec(), p.level, {
      timeMs: this.settings.thinkingSec * 1000,
      onThinking: (a) => {
        if (token !== this.aiToken || !a) return;
        this.recordEval(index, a);
        this.refreshPanel();
      },
    });
    let res;
    try {
      res = await this.aiJob.promise;
    } catch (err) {
      if (token === this.aiToken) {
        this.thinkingColor = null;
        setStatus(t('status.modelError', { msg: err.message }), { sticky: true });
        this.refreshPanel();
      }
      return;
    }
    if (token !== this.aiToken) return;
    this.aiJob = null;
    this.thinkingColor = null;
    setStatus('');
    if (res.analysis) this.recordEval(index, res.analysis);
    // Resignation: clearly lost for several consecutive moves, and not too early.
    const wr = res.analysis?.winrate;
    const area = g.size * g.size;
    if (wr != null && wr < 0.03 && (res.analysis.lead ?? 0) < -8 && g.index > area * 0.3) this.lowCount[color]++;
    else this.lowCount[color] = 0;
    if (this.settings.autoResign && this.lowCount[color] >= 3) {
      g.resign(color);
      setStatus(t('status.aiResigned'));
      this.showResult('resign');
      this.refresh();
      return;
    }
    const mv = res.move;
    const r = mv.pass ? g.pass() : g.play(mv.x, mv.y);
    if (!r.ok) return;
    this.afterMove(r);
    if (mv.pass && !g.endedByPasses && this.isHumanTurn()) setStatus(t('status.aiPassed'), { ms: 7000 });
  }

  cancelAI() {
    this.aiToken++;
    if (this.aiJob) this.aiJob.stop();
    this.aiJob = null;
    this.thinkingColor = null;
  }

  // Quick evaluation of the current position for the graph and the territory estimate.
  async evaluateCurrent() {
    if (this.engineState !== 'ready' || this.aiJob || this.analysisJob) return;
    const g = this.game;
    const index = g.index;
    const key = this.positionKey();
    if (this.evals[index]?.whiteOwnership && this.evals[index].key === key) {
      this.refreshPanel();
      return;
    }
    try {
      const ev = await this.engine.evaluate(g.toSpec());
      if (this.positionKey() !== key) return;
      this.recordEval(index, ev);
      this.refresh();
    } catch {
      /* evaluation was superseded */
    }
  }

  positionKey() {
    const g = this.game;
    return `${g.index}:${g.nodes.length}:${g.nodes[g.index].move ? JSON.stringify(g.nodes[g.index].move) : ''}`;
  }

  // a: analysis (winrate/lead for the player to move, whiteOwnership)
  recordEval(index, a) {
    const toPlay = a.toPlay ?? this.game.nodes[index].toPlay;
    const blackWinrate = toPlay === BLACK ? a.winrate : 1 - a.winrate;
    const blackLead = toPlay === BLACK ? a.lead : -a.lead;
    this.evals[index] = { blackWinrate, blackLead, whiteOwnership: a.whiteOwnership ?? null, key: index === this.game.index ? this.positionKey() : null };
  }

  undo() {
    if (this.mode === 'scoring') return;
    const g = this.game;
    this.cancelAI();
    this.stopAnalysis(false);
    if (g.index === 0) return;
    g.undo(1);
    if (this.mode === 'play') {
      // Go back to the last position where a person is to move.
      while (g.index > 0 && !this.isHumanTurn()) g.undo(1);
    }
    g.result = null;
    this.evals.length = Math.min(this.evals.length, g.index + 1);
    this.hint = null;
    this.refresh();
    if (this.mode === 'analysis') this.startAnalysis();
    else this.evaluateCurrent();
  }

  goTo(i) {
    const g = this.game;
    if (this.mode === 'scoring') return;
    const target = Math.max(0, Math.min(g.nodes.length - 1, i));
    if (target === g.index) return;
    this.cancelAI();
    g.goTo(target);
    this.hint = null;
    this.refresh();
    this.afterPositionChange();
  }

  async resign() {
    if (this.mode === 'scoring' || this.game.result) return;
    if (!(await confirmResign())) return;
    const g = this.game;
    this.cancelAI();
    // In a game against the AI, the person resigns; otherwise the player to move resigns.
    const human = [BLACK, WHITE].find((c) => g.players[c].type === 'human' && g.players[opp(c)].type === 'ai');
    g.resign(human ?? g.toPlay);
    this.showResult('resign');
    this.refresh();
  }

  togglePause() {
    this.paused = !this.paused;
    $('btn-pause').textContent = t(this.paused ? 'action.resume' : 'action.pause');
    if (this.paused) {
      this.cancelAI();
      setStatus(t('status.paused'), { sticky: true });
      this.refreshPanel();
    } else {
      setStatus('');
      this.afterPositionChange();
    }
  }

  // ---------------------------------------------------------------- analysis & hints
  toggleAnalysis() {
    if (this.mode === 'scoring') return;
    if (this.mode === 'analysis') {
      this.stopAnalysis();
      this.mode = 'play';
      $('btn-analysis').setAttribute('aria-pressed', 'false');
      setStatus('');
      this.refresh();
      this.afterPositionChange();
      return;
    }
    if (this.engineState !== 'ready') {
      if (this.engineState === 'missing') openMissingModel();
      return;
    }
    this.cancelAI();
    this.mode = 'analysis';
    $('btn-analysis').setAttribute('aria-pressed', 'true');
    setStatus(t('status.analysis'), { ms: 5000 });
    this.startAnalysis();
  }

  startAnalysis() {
    this.stopAnalysis(false);
    if (this.engineState !== 'ready') return;
    const index = this.game.index;
    const key = this.positionKey();
    const job = this.engine.analyze(this.game.toSpec(), {
      onUpdate: (a) => {
        if (this.analysisJob !== job || this.positionKey() !== key || !a) return;
        this.analysis = a;
        this.recordEval(index, a);
        this.refresh({ light: true });
      },
    });
    this.analysisJob = job;
    this.analysis = null;
    job.promise.catch(() => {});
  }

  stopAnalysis(clear = true) {
    if (this.analysisJob) this.analysisJob.stop();
    this.analysisJob = null;
    if (clear) this.analysis = null;
  }

  async showHint() {
    if (this.engineState !== 'ready') {
      if (this.engineState === 'missing') openMissingModel();
      return;
    }
    if (this.mode !== 'play' || !this.isHumanTurn() || this.game.result) return;
    const key = this.positionKey();
    const index = this.game.index;
    $('btn-hint').disabled = true;
    const job = this.engine.analyze(this.game.toSpec(), { timeMs: Math.max(1500, this.settings.thinkingSec * 500) });
    this.analysisJob = job;
    try {
      const { analysis } = await job.promise;
      if (this.positionKey() === key && analysis) {
        this.hint = { key, moves: analysis.moves.slice(0, 3) };
        this.recordEval(index, analysis);
      }
    } catch {
      /* superseded */
    } finally {
      if (this.analysisJob === job) this.analysisJob = null;
      $('btn-hint').disabled = false;
      this.refresh();
    }
  }

  // ---------------------------------------------------------------- scoring
  async enterScoring() {
    this.cancelAI();
    this.stopAnalysis();
    this.mode = 'scoring';
    this.dead = new Set();
    const g = this.game;
    if (this.engineState === 'ready') {
      try {
        const ev = await this.engine.evaluate(g.toSpec());
        this.recordEval(g.index, ev);
        this.dead = estimateDeadStones(g.board, ev.whiteOwnership);
      } catch {
        /* keep all stones alive */
      }
    }
    setStatus(t('status.scoring'), { sticky: true });
    this.computeScore();
    this.showResult('score');
  }

  computeScore() {
    const g = this.game;
    this.score = scoreGame(g.board, this.dead, {
      rules: g.rules,
      komi: g.komi,
      prisoners: g.prisoners(),
      whiteHandicapBonus: g.rules.whiteHandicapBonus === 'n' && g.handicap >= 2 ? g.handicap : 0,
    });
    renderResult({ score: this.score, rules: g.rules, reason: 'score' });
    this.refresh();
  }

  showResult(reason) {
    const dlg = $('dlg-result');
    const g = this.game;
    if (reason === 'resign') {
      renderResult({ score: null, rules: g.rules, winner: g.result.winner, reason: 'resign' });
      $('btn-result-resume').hidden = true;
      $('btn-result-ok').hidden = true;
    } else {
      $('btn-result-resume').hidden = false;
      $('btn-result-ok').hidden = false;
    }
    if (!dlg.open) dlg.show();
  }

  confirmScore() {
    const g = this.game;
    const s = this.score;
    g.result = { winner: s.winner, reason: 'score', diff: s.diff };
    this.mode = 'play';
    setStatus(resultString(s.winner, Math.abs(s.diff), 'score'), { ms: 8000 });
    $('dlg-result').close();
    this.refresh();
  }

  resumeFromScoring() {
    $('dlg-result').close();
    this.mode = 'play';
    this.dead = new Set();
    setStatus('');
    this.refresh();
    this.afterPositionChange();
  }

  // ---------------------------------------------------------------- SGF
  saveSgf() {
    const g = this.game;
    let resultText = '';
    if (g.result) resultText = resultString(g.result.winner, Math.abs(g.result.diff ?? 0), g.result.reason);
    const text = toSGF(g, { resultText });
    const blob = new Blob([text], { type: 'application/x-go-sgf' });
    const a = document.createElement('a');
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    a.download = `igo3d-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.sgf`;
    a.href = URL.createObjectURL(blob);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    setStatus(t('status.sgfSaved'));
  }

  async openSgf(file) {
    if (!file) return;
    $('file-sgf').value = '';
    try {
      const text = await file.text();
      const rec = parseSGF(text);
      this.cancelAI();
      this.stopAnalysis();
      $('dlg-result').close();
      this.mode = 'play';
      $('btn-analysis').setAttribute('aria-pressed', 'false');
      const g = new Game({
        size: rec.size, rules: rec.rules, komi: rec.komi, handicap: rec.handicap,
        setup: rec.setup, firstPlayer: rec.firstPlayer,
        players: { [BLACK]: { type: 'human' }, [WHITE]: { type: 'human' } },
      });
      g.meta.blackName = rec.blackName;
      g.meta.whiteName = rec.whiteName;
      for (const m of rec.moves) {
        if (g.toPlay !== m.color) g.nodes[g.index].toPlay = m.color;
        const r = m.pass ? g.pass() : g.play(m.x, m.y);
        if (!r.ok) break;
      }
      this.game = g;
      this.evals = [];
      this.view.setBoardSize(rec.size);
      this.view.setPlayerSide(1, { animate: false });
      this.view.setCamera(this.settings.camera, { instant: true });
      $('btn-pause').hidden = true;
      this.refresh();
      setStatus(t('status.sgfLoaded'));
      this.reviewGame();
    } catch (err) {
      setStatus(t('status.sgfError', { msg: err.message }), { ms: 8000 });
    }
  }

  // Evaluates every position of a loaded record to fill the graph.
  async reviewGame() {
    if (this.engineState !== 'ready') return;
    const g = this.game;
    const total = g.nodes.length - 1;
    const token = ++this.aiToken;
    for (let i = 0; i <= total; i++) {
      if (token !== this.aiToken || g !== this.game || this.analysisJob) return;
      if (i % 10 === 0) setStatus(t('status.reviewing', { n: i, total }), { sticky: true });
      try {
        const ev = await this.engine.evaluate(g.toSpec(i));
        if (token !== this.aiToken) return;
        this.recordEval(i, { ...ev, whiteOwnership: i === g.index ? ev.whiteOwnership : null });
        if (i % 5 === 0 || i === total) this.refreshPanel();
      } catch {
        return;
      }
    }
    setStatus('');
    this.refresh();
  }

  // ---------------------------------------------------------------- rendering
  refreshPanel() {
    const g = this.game;
    renderPlayers(g, { thinkingColor: this.thinkingColor, scoring: this.mode === 'scoring' });
    renderMoveCount(g);
    const ev = this.evals[g.index];
    renderEval(ev ?? null);
    const data = this.evals.map((e) => e?.blackWinrate);
    this.graph.set(data, g.nodes.length - 1, g.index);
    const humanTurn = this.isHumanTurn();
    const busy = !!this.thinkingColor;
    const over = !!g.result;
    $('btn-pass').disabled = this.mode === 'scoring' || (this.mode === 'play' && (!humanTurn || busy || over));
    $('btn-undo').disabled = this.mode === 'scoring' || g.index === 0;
    $('btn-resign').disabled = this.mode !== 'play' || over;
    $('btn-hint').disabled = this.mode !== 'play' || !humanTurn || busy || over || this.engineState !== 'ready';
    $('btn-save').disabled = false;
  }

  refresh({ placed = null, captured = [], light = false } = {}) {
    const g = this.game;
    if (!light) {
      this.view.updateStones(g.board, {
        dead: this.mode === 'scoring' ? this.dead : null,
        lastMove: g.lastMove,
        placed: this.settings.motion ? placed : null,
        captured: this.settings.motion ? captured : [],
      });
      this.view.setPrisoners(g.prisoners());
    }
    // Overlay
    let candidates = null;
    if (this.settings.showCandidates) {
      if (this.mode === 'analysis' && this.analysis) candidates = this.analysis.moves.slice(0, 10);
      else if (this.hint && this.hint.key === this.positionKey()) candidates = this.hint.moves;
    }
    const ev = this.evals[g.index];
    const numbers = [];
    if (this.settings.numbers) {
      for (let i = g.index, k = 0; i >= 1 && k < 10; i--, k++) {
        const m = g.nodes[i].move;
        if (m && !m.pass && !numbers.some((n) => n.x === m.x && n.y === m.y)) numbers.push({ x: m.x, y: m.y, n: i });
      }
    }
    this.view.setOverlay({
      coords: this.settings.coords,
      board: g.board,
      ownership: this.mode !== 'scoring' && this.settings.showOwnership ? ev?.whiteOwnership ?? null : null,
      territory: this.mode === 'scoring' && this.score ? this.score.owner : null,
      candidates,
      numbers: numbers.length ? numbers : null,
    });
    renderCandidates(candidates, g.size, (m) => {
      if (m.pass) return;
      if (this.mode === 'analysis' || (this.mode === 'play' && this.isHumanTurn() && !this.thinkingColor)) this.tryPlay(m.x, m.y);
    });
    this.refreshPanel();
  }
}
