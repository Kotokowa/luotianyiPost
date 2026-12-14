import { Runner, RULES } from './engine.js';
import { createResultWriter } from './runner-copy.js';
import { loadCharacter, loadCardPose, drawLandscape, drawTianyi, drawBun, drawObstacle, renderRunner } from './pixels.js';
import { initChatRoom } from './chat.js';
import { initFriendLinks } from './friends.js';

initFriendLinks();

const $ = selector => document.querySelector(selector);
const storage = {
  available: true,
  read(key, fallback) {
    try { const data = localStorage.getItem(key); return data === null ? fallback : JSON.parse(data); }
    catch { this.available = false; return fallback; }
  },
  write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch { this.available = false; return false; }
  }
};
const bestKey = 'luoty.runner.best.v1';
const storedBest = storage.read(bestKey, 0);
let best = Number.isSafeInteger(storedBest) && storedBest >= 0 ? storedBest : 0;
let openedDialog = null;
let lastFocus = null;
let toastTimer;
const gameDialog = $('#game-dialog');
const chatDialog = $('#chat-dialog');
const chatRoom = initChatRoom(chatDialog, { storage });
const paintDialog = $('#paint-dialog');
const lyricsDialog = $('#lyrics-dialog');
const campaignDialog = $('#campaign-dialog');
const dialogsByHash = new Map([['#chat', chatDialog], ['#run', gameDialog], ['#paint', paintDialog], ['#lyrics', lyricsDialog], ['#campaign', campaignDialog]]);
let paintRoom;
const canvas = $('#game-canvas');
const ctx = canvas.getContext('2d');
ctx.imageSmoothingEnabled = false;
const runner = new Runner({ onEvent: handleGameEvent });
const writeResult = createResultWriter();
let result, bestAtStart = best, bunsCaught = 0;
let accumulator = 0;
let lastFrame = 0;
let animationId = 0;
let lastScore = -1;
const duckInputs = new Set();

function releaseControls() {
  duckInputs.clear();
  runner.duck(false);
  $('#slide-game').setAttribute('aria-pressed', 'false');
}

function updateDuck() {
  runner.duck(duckInputs.size > 0);
  $('#slide-game').setAttribute('aria-pressed', String(runner.duckHeld));
}

function refreshGameTheme() {
  $('.game-stage').classList.toggle('night', runner.night >= .5);
}

function number(value) { return String(value).padStart(5, '0'); }
function refreshHUD() {
  if (lastScore !== runner.score) { $('#score').textContent = number(runner.score); lastScore = runner.score; }
  $('#best-score').textContent = number(best);
  $('#hearts').replaceChildren(...Array.from({ length: 3 }, (_, i) => {
    const heart = document.createElement('span');
    heart.className = `heart${i >= runner.lives ? ' empty' : ''}`;
    heart.setAttribute('aria-hidden', 'true');
    return heart;
  }));
  $('#hearts').setAttribute('aria-label', `生命 ${runner.lives} / 3`);
}

function saveBest() {
  if (runner.score > best) { best = runner.score; storage.write(bestKey, best); }
  refreshHUD();
}

function handleGameEvent(event) {
  if (event === 'heal' || event === 'full') {
    bunsCaught++;
    showToast(event === 'heal' ? '热乎乎的，爱心 +1 ♥' : `小笼包 +${RULES.fullBunScore} 分`);
  }
  if (event === 'hurt') showToast('哎呀～拍拍灰，继续跑！');
  if (event === 'over') {
    releaseControls();
    clearTimeout(toastTimer);
    $('#game-toast').classList.remove('visible');
    const record = runner.score > bestAtStart && runner.score >= best;
    saveBest();
    result = writeResult({ record, buns: bunsCaught, saved: storage.available });
    showOverlay('over');
    $('#pause-game').disabled = true;
  }
  if (event !== 'jump' && event !== 'reset') refreshHUD();
}

function showToast(message) {
  clearTimeout(toastTimer);
  $('#game-toast').textContent = message;
  $('#game-toast').classList.add('visible');
  toastTimer = setTimeout(() => $('#game-toast').classList.remove('visible'), 1600);
}

function showOverlay(mode) {
  gameDialog.dataset.state = mode;
  $('#game-overlay').hidden = false;
  const over = mode === 'over';
  const paused = mode === 'paused';
  $('#overlay-icon').textContent = over ? '✧' : paused ? '☁' : '✦';
  $('#overlay-title').textContent = over ? result.title : paused ? '中场休息' : '小洛，预备——';
  $('#overlay-text').textContent = over ? result.text : paused ? '小洛摘下一边耳机，分你听一听。' : `跳过刀叉，滑过低云。\n小笼包补一颗心，满心时加 ${RULES.fullBunScore} 分。`;
  $('#start-game').replaceChildren(document.createTextNode(over ? '再跑一次 ' : paused ? '继续跑 ' : '出发啦 '));
  const arrow = document.createElement('span');arrow.textContent = '→';$('#start-game').append(arrow);
  $('#result-score').hidden = !over;
  $('#result-score').textContent = `${number(runner.score)} 分`;
  $('#storage-note').hidden = !over;
  $('#storage-note').textContent = over ? result.note : '';
  $('#save-record').hidden = !over;
  if (over) $('#start-game').focus({ preventScroll: true });
}

function startGame() {
  releaseControls();
  if (runner.state === 'paused') runner.state = 'running';
  else { runner.reset(); lastScore = -1;bestAtStart = best;bunsCaught = 0; }
  gameDialog.dataset.state = 'running';
  $('#game-overlay').hidden = true;
  $('#game-toast').classList.remove('visible');
  $('#pause-game').disabled = false;
  $('#pause-game').textContent = 'Ⅱ';
  $('#pause-game').setAttribute('aria-label', '暂停游戏');
  accumulator = 0;lastFrame = 0;
  canvas.focus({ preventScroll: true });
  refreshHUD();ensureFrame();
}

function pauseGame() {
  if (runner.state === 'running') {
    releaseControls();
    runner.state = 'paused';
    clearTimeout(toastTimer);
    $('#game-toast').classList.remove('visible');
    saveBest();showOverlay('paused');
    $('#pause-game').textContent = '▷';
    $('#pause-game').setAttribute('aria-label', '继续游戏');
  } else if (runner.state === 'paused') startGame();
}

function sizeGame() {
  const bounds = canvas.getBoundingClientRect();
  if (bounds.width === 0) return;
  canvas.width = Math.max(320, Math.round(bounds.width));
  canvas.height = Math.round(bounds.height);
  ctx.imageSmoothingEnabled = false;
  runner.resize(canvas.width, canvas.height, window.innerWidth);
  renderRunner(ctx, runner, accumulator);
  refreshGameTheme();
}

function frame(timestamp) {
  animationId = 0;
  if (!gameDialog.open) return;
  const elapsed = lastFrame ? Math.min((timestamp - lastFrame) / 1000, .08) : 0;
  lastFrame = timestamp;
  if (runner.state === 'running') {
    accumulator += elapsed;
    while (accumulator >= 1 / 120) { runner.step(1 / 120); accumulator -= 1 / 120; }
    if (lastScore !== runner.score) { $('#score').textContent = number(runner.score); lastScore = runner.score; }
  }
  renderRunner(ctx, runner, accumulator);
  refreshGameTheme();
  if (runner.state === 'running') animationId = requestAnimationFrame(frame);
}

function ensureFrame() { if (!animationId) animationId = requestAnimationFrame(frame); }

$('#start-game').addEventListener('click', startGame);
$('#pause-game').addEventListener('click', pauseGame);
canvas.addEventListener('pointerdown', event => {
  if (event.button > 0) return;
  if (runner.state === 'running') { event.preventDefault(); canvas.focus({ preventScroll: true });runner.jump(); }
});
document.addEventListener('keydown', event => {
  if (!gameDialog.open || /INPUT|TEXTAREA/.test(event.target.tagName)) return;
  if (event.code === 'Space' || event.code === 'ArrowUp') {
    if (runner.state === 'running') { event.preventDefault(); if (!event.repeat) runner.jump(); }
  } else if (['ControlLeft', 'ControlRight', 'ArrowDown'].includes(event.code)) {
    event.preventDefault();duckInputs.add(event.code);updateDuck();
  } else if (event.code === 'KeyP' && !event.repeat) { event.preventDefault();pauseGame(); }
});
document.addEventListener('keyup', event => {
  if (duckInputs.delete(event.code)) { event.preventDefault();updateDuck(); }
});
const slideButton = $('#slide-game');
slideButton.addEventListener('pointerdown', event => {
  if (event.button > 0 || runner.state !== 'running') return;
  event.preventDefault();slideButton.setPointerCapture(event.pointerId);
  duckInputs.add(`pointer-${event.pointerId}`);updateDuck();
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) slideButton.addEventListener(name, event => {
  duckInputs.delete(`pointer-${event.pointerId}`);updateDuck();
});
slideButton.addEventListener('keydown', event => {
  if (['Space', 'Enter'].includes(event.code)) { event.preventDefault();event.stopPropagation();duckInputs.add('slide-button');updateDuck(); }
});
slideButton.addEventListener('keyup', event => {
  if (['Space', 'Enter'].includes(event.code)) { event.preventDefault();event.stopPropagation();duckInputs.delete('slide-button');updateDuck(); }
});
slideButton.addEventListener('blur', () => { duckInputs.delete('slide-button');updateDuck(); });
$('#jump-game').addEventListener('pointerdown', event => {
  if (event.button > 0) return;
  event.preventDefault();runner.jump();
});
$('#jump-game').addEventListener('click', event => { if (event.detail === 0) runner.jump(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && runner.state === 'running' && gameDialog.open) pauseGame(); });
window.addEventListener('blur', () => { releaseControls();if (runner.state === 'running' && gameDialog.open) pauseGame(); });
window.addEventListener('pagehide', saveBest);
new ResizeObserver(sizeGame).observe(canvas);

$('#save-record').addEventListener('click', () => {
  const content = `洛的小天地 · 小洛快跑\n\n本次成绩：${runner.score}\n本机最高分：${best}\n保存时间：${new Date().toLocaleString('zh-CN')}\n\n${result.title}\n${result.text}\nhttps://luoty.vip\n`;
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');link.href = url;link.download = `小洛的跑跑纪录-${best}.txt`;link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

window.addEventListener('storage', event => {
  if (event.key === bestKey) {
    const value = storage.read(bestKey, 0);
    if (Number.isSafeInteger(value) && value > best) { best = value;refreshHUD(); }
  }
});

function openDialog(dialog) {
  if (openedDialog === dialog) return;
  if (openedDialog) closeDialog(false);
  lastFocus = document.activeElement;
  openedDialog = dialog;
  document.documentElement.style.setProperty('--scrollbar', `${window.innerWidth - document.documentElement.clientWidth}px`);
  document.documentElement.classList.add('dialog-open');
  document.body.classList.add('dialog-open');
  dialog.showModal();
  if (dialog === gameDialog) {
    releaseControls();
    sizeGame();refreshHUD();
    if (runner.state === 'running') runner.state = 'paused';
    showOverlay(runner.state === 'over' ? 'over' : runner.state === 'paused' ? 'paused' : 'idle');
    renderRunner(ctx, runner);
    loadCharacter().then(() => {
      $('#start-game').disabled = false;
      if (gameDialog.open) renderRunner(ctx, runner);
    }).catch(error => { $('#overlay-text').textContent = error.message; });
  } else if (dialog === paintDialog) {
    import('./paint.js').then(({ initPaintRoom }) => {
      if (!paintDialog.open) return;
      paintRoom ??= initPaintRoom(paintDialog);
      paintRoom.open();
    }).catch(() => { $('#paint-status').textContent = '加载失败，请重新打开涂色室。'; });
  } else if (dialog === chatDialog) chatRoom.open();
}

function closeDialog(updateHash = true) {
  if (!openedDialog) return;
  if (openedDialog === gameDialog) {
    releaseControls();
    if (runner.state === 'running') runner.state = 'paused';
    saveBest();cancelAnimationFrame(animationId);animationId = 0;lastFrame = 0;
  }
  const dialog = openedDialog;openedDialog = null;dialog.close();
  if (dialog === paintDialog) paintRoom?.close();
  if (dialog === chatDialog) chatRoom.close();
  document.body.classList.remove('dialog-open');
  document.documentElement.classList.remove('dialog-open');
  if (updateHash) history.replaceState(null, '', `${location.pathname}${location.search}#explore`);
  if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
}

function route() {
  const dialog = dialogsByHash.get(location.hash);
  if (dialog) openDialog(dialog);
  else closeDialog(false);
}

for (const button of document.querySelectorAll('.close-dialog')) button.addEventListener('click', () => closeDialog());
for (const dialog of dialogsByHash.values()) {
  dialog.addEventListener('cancel', event => { event.preventDefault();closeDialog(); });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeDialog();
  });
}
for (const link of document.querySelectorAll('a[href^="#"]')) {
  if (!dialogsByHash.has(link.getAttribute('href'))) continue;
  link.addEventListener('click', event => {
    event.preventDefault();const hash = link.getAttribute('href');
    if (location.hash !== hash) history.pushState(null, '', hash);
    route();
  });
}
window.addEventListener('hashchange', route);
window.addEventListener('popstate', route);
function updateNavigation() {
  const scrolled = window.scrollY > 24;
  $('#topbar').classList.toggle('scrolled', scrolled);
  const explored = window.scrollY > window.innerHeight * .5;
  const links = document.querySelectorAll('.nav-link');
  links[0].classList.toggle('active', !explored);links[1].classList.toggle('active', explored);
}
window.addEventListener('scroll', updateNavigation, { passive: true });
updateNavigation();

const card = $('#card-scene');const cardCtx = card.getContext('2d');
cardCtx.imageSmoothingEnabled = false;
function drawCard(sprite) {
  drawLandscape(cardCtx,660,300,95);
  drawTianyi(cardCtx,240,112,{scale:1.4,frame:0,sprite});
  drawBun(cardCtx,425,168,1.35);
  drawObstacle(cardCtx,{x:540,y:190,type:'fork'});
  drawObstacle(cardCtx,{x:385,y:94,type:'cloud'});
}
const cardObserver = new IntersectionObserver(entries => {
  if (!entries.some(entry => entry.isIntersecting)) return;
  cardObserver.disconnect();
  drawCard();
  loadCardPose().then(drawCard).catch(() => loadCharacter().then(() => drawCard()).catch(() => {}));
}, { rootMargin: '160px' });
cardObserver.observe(card);
refreshHUD();route();
