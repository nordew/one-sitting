import { MAX_MINUTES, formatClock, parseClock, dayKey, timeOfDay, minutes, groupByDay, toMarkdown } from './core.js';
import { decodeBackup, encodeBackup, historyChanges, mergeHistory, obsidianLink, overlayHistory, presetLink, readPreset, validSessionId, weeklyMarkdown } from './worklog.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const time = $('time'), label = $('label'), scale = $('scale'), primary = $('primary');
const message = $('message'), cancel = $('cancel'), note = $('note'), sheet = $('sessions');
const finishEarly = $('finish-early'), repeat = $('repeat');
const context = $('context'), continueLast = $('continue-last'), wrapUp = $('wrap-up');
const themeColor = document.querySelector('meta[name=theme-color]');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// Storage

const KEY = 'one-sitting:';

const STORAGE_ERROR = 'Not saved. This browser is blocking storage, or it is full.';
const isTime = Number.isFinite;
const isList = Array.isArray;
const isHistory = (h) => isList(h?.sessions) && isList(h.notes);
const isActive = (a) => validSessionId(a?.id) && isTime(a.start) && isTime(a.duration) && (isTime(a.endsAt) || isTime(a.left));
let canStore = true;

function load(name, fallback, valid) {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY + name);
    if (raw === null) return fallback;
    const value = JSON.parse(raw);
    if (valid(value)) return value;
  } catch {}
  // Unreadable data is set aside, so the next save cannot overwrite it.
  if (raw !== null) save(`${name}-unreadable`, raw);
  return fallback;
}

function save(name, value) {
  try {
    if (value === null) localStorage.removeItem(KEY + name);
    else localStorage.setItem(KEY + name, JSON.stringify(value));
    canStore = true;
  } catch {
    canStore = false;
  }
  return canStore;
}

const legacyHistory = () => ({
  sessions: load('sessions', [], isList),
  notes: load('notes', [], isList),
});
function loadHistory(legacy = legacyHistory()) {
  const changes = load('history', null, isHistory);
  return changes ? overlayHistory(legacy, changes) : { sessions: [...legacy.sessions], notes: [...legacy.notes] };
}
const loadActive = () => load('active', null, isActive);

function saveHistory(history, legacy) {
  // Older tabs can still write legacy entries, and copying them would consume the same storage quota twice.
  return save('history', historyChanges(legacy, history));
}

function withHistoryLock(update) {
  return navigator.locks?.request(KEY + 'history', update) ?? update();
}

// State. A running session is stored as the moment it ends, so a reload or a sleeping tab cannot make it drift.

let view = 'set';
let duration = load('duration', 25 * 60000, (d) => isTime(d) && d >= 1000);
let active = loadActive(); // { id, start, duration, label, endsAt } or, while paused, { ..., endsAt: null, left, pausedAt }
let finished = null;
let finishing = false;
let preset = readPreset(new URL(location.href));
let lastSession = null;

const left = (now = Date.now()) => (active.endsAt ? Math.max(0, active.endsAt - now) : active.left);

function setView(next, { animate = true, notice } = {}) {
  view = next;
  worker.postMessage(next === 'run');
  keepAwake();

  const paint = () => {
    root.dataset.view = view;
    const setting = view === 'set';
    time.readOnly = !setting;
    time.tabIndex = scale.tabIndex = setting ? 0 : -1;
    scale.setAttribute('aria-disabled', !setting);
    $('action').textContent = { set: 'Start', run: 'Pause', paused: 'Resume', done: 'Set another' }[view];
    finishEarly.hidden = cancel.hidden = view !== 'run' && view !== 'paused';
    repeat.hidden = $('open-wrap-up').hidden = view !== 'done';
    renderContext();
    if (sheet.open) renderHistory();
    themeColor.content = getComputedStyle(root).getPropertyValue('--bg');
    renderTime();
    if (notice) say(notice);
    else showStatus();
    draw(performance.now());
  };
  if (animate && document.startViewTransition && !document.hidden && !reducedMotion.matches) document.startViewTransition(paint);
  else paint();
}

function start(startedWith = '') {
  if (view === 'set' && syncTabs()) return;
  if (!commitTime()) return;
  time.blur();
  settle();
  const now = Date.now();
  preset = null;
  finished = null;
  active = { id: crypto.randomUUID?.() ?? now, start: now, duration, label: label.value.trim(), endsAt: now + duration, startedWith };
  const notice = save('active', active) ? undefined : STORAGE_ERROR;
  tween({ zoom: 1, value: duration / 60000 }, 1100);
  setView('run', { notice });
  announce(`Started, ${formatClock(duration)}`);
}

function pause() {
  const now = Date.now();
  const remaining = left(now);
  if (!remaining) return finish();
  active = { ...active, left: remaining, endsAt: null, pausedAt: now };
  save('active', active);
  setView('paused', { animate: false });
}

function resume() {
  active = { ...active, endsAt: Date.now() + active.left };
  save('active', active);
  setView('run', { animate: false });
}

function reset(notice) {
  const from = active ? left() / 60000 : 0;
  active = finished = null;
  save('active', null);
  label.value = '';
  state.value = from;
  tween({ zoom: 0, value: duration / 60000 }, 1000);
  setView('set', { notice });
}

async function finish({ restored = false, end = active.endsAt, focusedMs = active.duration, cancelled = false } = {}) {
  if (finishing) return;
  finishing = true;
  try {
    await withHistoryLock(() => {
      if (!active || syncTabs()) return;
      finished = { id: active.id, start: active.start, end, duration: active.duration, focusedMs, label: active.label ?? '' };
      if (active.startedWith) finished.startedWith = active.startedWith;
      if (cancelled) finished.cancelled = true;
      const saved = saveSession(finished);
      if (cancelled) reset(saved ? `Cancelled. ${minutes(focusedMs)} min saved.` : STORAGE_ERROR);
      else {
        if (saved) save('active', null);
        showFinished(restored);
      }
    });
  } finally {
    finishing = false;
  }
}

function showFinished(restored) {
  active = null;
  if (!restored && Date.now() - finished.end < 120000) chime();
  state.doneAt = restored ? 0 : performance.now();
  setView('done', { animate: !restored });
  announce(canStore ? `Done. ${minutes(finished.focusedMs)} minutes saved.` : `Done. ${STORAGE_ERROR}`);
}

function saveSession(entry, changes) {
  const legacy = legacyHistory();
  const history = loadHistory(legacy);
  const index = history.sessions.findIndex((s) => s.id === entry.id);
  if (index === -1) history.sessions.push({ ...entry, ...changes });
  else if (changes) history.sessions[index] = { ...history.sessions[index], ...changes };
  else return true;
  return saveHistory(history, legacy);
}

function endSession(cancelled) {
  if (finishing || (view !== 'run' && view !== 'paused') || syncTabs()) return;
  const now = Date.now();
  const remaining = left(now);
  if (active.endsAt && remaining === 0) return finish();
  const end = active.endsAt ? now : active.pausedAt ?? now;
  const focusedMs = Math.max(0, active.duration - remaining);
  finish({ end, focusedMs, cancelled });
}

// Another tab may have paused, cancelled or finished this session while this one was suspended.
// Returns true when this tab had to change.
function syncTabs() {
  if (!canStore) return false;
  const stored = loadActive();
  if (!stored && !active) return false;
  if (stored) {
    if (!(document.hasFocus() && document.activeElement === label)) label.value = stored.label ?? '';
    const same = stored.id === active?.id && stored.endsAt === active.endsAt;
    active = stored;
    if (same) return false;
    finished = null;
    Object.assign(state, { zoom: 1, tween: null, moving: false });
    setView(stored.endsAt ? 'run' : 'paused');
    return true;
  }
  finished = loadHistory().sessions.find((s) => s.id === active.id) ?? null;
  if (finished && !finished.cancelled) {
    finished.duration ??= active.duration;
    showFinished(false);
  } else reset();
  return true;
}

function tick() {
  if (view !== 'run' || finishing) return;
  if (left() > 0) renderTime();
  else if (!syncTabs()) finish();
}

const worker = new Worker('tick.js');
worker.onmessage = tick;

// Keeps focus in the time field, so a mistyped time stops Start instead of being dropped on blur.
primary.onmousedown = (e) => view === 'set' && e.preventDefault();
primary.onclick = () => {
  if (!finishing) ({ set: start, run: pause, paused: resume, done: reset })[view]();
};
cancel.onclick = () => {
  endSession(true);
  primary.focus();
};
finishEarly.onclick = () => {
  endSession(false);
  primary.focus();
};
repeat.onclick = async () => {
  if (view !== 'done' || syncTabs()) return;
  const session = finished;
  if (!canStore && !await withHistoryLock(() => saveSession(session))) return say(STORAGE_ERROR);
  if (finished?.id !== session.id) return;
  label.value = finished.label;
  setDuration(finished.duration);
  start();
  primary.focus();
};

function renderContext() {
  lastSession = null;
  if (view === 'set' && !preset) {
    const latest = loadHistory().sessions.reduce((last, s) => (
      !s.cancelled && (!last || s.end > last.end) ? s : last
    ), null);
    if (latest?.nextStep) lastSession = latest;
  }
  if (view === 'done') {
    const latest = loadHistory().sessions.find((s) => s.id === finished.id) ?? finished;
    if (latest.nextStep) lastSession = latest;
  }
  continueLast.hidden = !lastSession;
  continueLast.textContent = view === 'done' ? 'Continue' : 'Continue last session';
  const work = lastSession ?? active;
  const next = lastSession ? work.nextStep : work?.startedWith;
  context.textContent = next ? `${lastSession && work.label ? `${work.label} / ` : ''}Next: ${next}` : '';
  context.hidden = !next;
}

async function continueSession(session) {
  if (view !== 'set' && view !== 'done') return;
  if (syncTabs()) return;
  if (view === 'done' && !canStore) {
    const previous = finished;
    if (!await withHistoryLock(() => saveSession(previous))) return say(STORAGE_ERROR);
    if (finished?.id !== previous.id) return;
  }
  sheet.close();
  label.value = session.label;
  delete time.dataset.editing;
  settle();
  setDuration(session.duration ?? duration);
  start(session.nextStep);
  primary.focus();
}

continueLast.onclick = () => {
  if (lastSession) continueSession(lastSession);
};

label.oninput = async () => {
  if (active) save('active', (active = { ...active, label: label.value.trim() }));
  if (finished) {
    const session = finished;
    const value = label.value.trim();
    session.label = value;
    if (!await withHistoryLock(() => saveSession(session, { label: value }))) say(STORAGE_ERROR);
    else if (view === 'done' && finished?.id === session.id) renderContext();
  }
};
label.onkeydown = (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  label.blur();
  if (view === 'set') start();
};

addEventListener('storage', (e) => {
  if (e.key === KEY + 'active') syncTabs();
  if (['history', 'sessions', 'notes'].some((key) => e.key === KEY + key)) {
    if (view === 'set' || view === 'done') renderContext();
    if (sheet.open) renderHistory();
  }
});
addEventListener('pageshow', (e) => e.persisted && syncTabs());

document.addEventListener('visibilitychange', () => {
  tick();
  keepAwake();
});

// Text

function renderTime() {
  if (document.activeElement === time && view === 'set' && time.dataset.editing) return;
  let text = 'Done';
  if (view === 'set') text = formatClock(state.moving || (state.tween && duration % 60000 === 0) ? Math.round(state.value) * 60000 : duration);
  else if (active) text = formatClock(left());
  if (time.value !== text) {
    time.value = text;
    time.classList.toggle('long', text.length > 5);
  }
  // The Mac menu bar parses these titles, see macos/SessionStatus.swift.
  const title = { set: 'One Sitting', run: `${text} One Sitting`, paused: `Paused ${text}`, done: 'Done. One Sitting' }[view];
  if (document.title !== title) document.title = title;
}

const press = () => (matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click');
let sayTimer;
function showStatus() {
  clearTimeout(sayTimer);
  if (view === 'set') message.textContent = `Drag the scale, or ${press().toLowerCase()} the time to type`;
  if (view === 'run' && active) message.textContent = muted() || soundReady() ? `Ends at ${timeOfDay(active.endsAt)}` : `${press()} anywhere to turn on sound`;
  if (view === 'paused' && active) message.textContent = `Paused, ${formatClock(active.left)} left`;
  if (view === 'done') message.textContent = !canStore ? STORAGE_ERROR : `${minutes(finished.focusedMs)} min saved, ${timeOfDay(finished.start)} to ${timeOfDay(finished.end)}`;
}
function say(text) {
  showStatus();
  message.textContent = text;
  announce(text);
  sayTimer = setTimeout(showStatus, 5000);
}
function announce(text) {
  $('live').textContent = text;
}

// Typing a time

time.onfocus = () => {
  if (view !== 'set') return;
  settle();
  time.dataset.editing = '1';
  requestAnimationFrame(() => time.select());
};
time.onblur = () => commitTime();
time.onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault(); // or the same keypress would also click Start
    if (commitTime()) primary.focus();
  }
  if (e.key === 'Escape') {
    time.value = formatClock(duration);
    time.blur();
  }
};

function commitTime() {
  if (!time.dataset.editing) return true;
  const ms = parseClock(time.value);
  if (ms === null) {
    time.value = formatClock(duration);
    time.select();
    say(`Type minutes, like 25, or minutes and seconds, like 1:30. Up to ${MAX_MINUTES} minutes.`);
    return false;
  }
  delete time.dataset.editing;
  setDuration(ms);
  tween({ value: ms / 60000 }, 600);
  renderTime();
  return true;
}

function setDuration(ms) {
  duration = ms;
  save('duration', ms);
  describeScale(ms);
}
const presets = $('presets').querySelectorAll('button');
for (const button of presets) {
  button.onclick = () => {
    if (view !== 'set') return;
    settle();
    glideTo(Number(button.value));
    showStatus();
  };
}

function describeScale(ms) {
  for (const button of presets) {
    button.setAttribute('aria-pressed', ms === Number(button.value) * 60000);
  }
  scale.setAttribute('aria-valuenow', minutes(ms));
  scale.setAttribute('aria-valuetext', `${formatClock(ms)} minutes`);
}

// Dragging the scale

const clampMinutes = (v) => Math.min(MAX_MINUTES, Math.max(1, v));
const settingPpm = () => (scale.clientWidth < 500 ? 14 : 26); // pixels per minute
let drag = null;

function settle() {
  if (!state.moving && !state.tween) return;
  if (state.moving) setDuration(Math.round(clampMinutes(state.value)) * 60000);
  Object.assign(state, { moving: false, velocity: 0, tween: null, value: duration / 60000, zoom: 0 });
}

scale.onpointerdown = (e) => {
  if (view !== 'set' || e.button) return;
  if (document.activeElement === time) time.blur();
  Object.assign(state, { tween: null, zoom: 0, moving: true, velocity: 0 });
  drag = { x: e.clientX, t: e.timeStamp };
  scale.setPointerCapture(e.pointerId);
};
scale.onpointermove = (e) => {
  if (!drag) return;
  const delta = (drag.x - e.clientX) / settingPpm();
  const dt = Math.max(1, e.timeStamp - drag.t);
  state.value = clampMinutes(state.value + delta);
  state.velocity = state.velocity * 0.6 + (delta / dt) * 0.4;
  drag = { x: e.clientX, t: e.timeStamp };
};
scale.onpointerup = scale.onpointercancel = (e) => {
  if (!drag) return;
  if (reducedMotion.matches || e.timeStamp - drag.t > 80) state.velocity = 0;
  drag = null;
  const target = Math.round(clampMinutes(state.value + state.velocity * 260));
  glideTo(target);
};
scale.addEventListener('wheel', (e) => {
  if (view !== 'set') return;
  e.preventDefault();
  const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : -e.deltaY;
  Object.assign(state, { tween: null, zoom: 0, moving: true, value: clampMinutes(state.value + delta / settingPpm() / 2) });
  clearTimeout(scale.wheelTimer);
  scale.wheelTimer = setTimeout(() => state.moving && view === 'set' && !drag && glideTo(Math.round(state.value)), 120);
}, { passive: false });
scale.onkeydown = (e) => {
  const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5 }[e.key];
  if (!step || view !== 'set') return;
  e.preventDefault();
  glideTo(Math.round(clampMinutes(duration / 60000 + step)));
};

function glideTo(target) {
  state.moving = false;
  setDuration(target * 60000);
  tween({ value: target }, 300);
  renderTime();
}

// Drawing. One camera covers every view: while setting it is centered on the chosen minute,
// while running it zooms until the whole session fits the screen.

const state = { value: 0, zoom: 0, tween: null, moving: false, velocity: 0, doneAt: 0 };
let markerX = 0;
const ctx = scale.getContext('2d');
const TICKS = [1, 5, 10, 60, 300, 900, 3600]; // seconds, each a multiple of the one before
const NUMBERS = [60, 300, 600, 1800, 3600, 7200];
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (v) => ((v = clamp01(v)), v * v * (3 - 2 * v));
const lerp = (a, b, t) => a + (b - a) * t;

function tween(to, ms) {
  if (reducedMotion.matches) {
    Object.assign(state, to, { tween: null });
    return;
  }
  const { value, zoom } = state;
  state.tween = { from: { value, zoom }, to: { value, zoom, ...to }, t0: performance.now(), ms };
}

const coarsest = (levels, n) => {
  let i = levels.length - 1;
  while (n % levels[i]) i--;
  return levels[i];
};

function draw(now) {
  const W = scale.clientWidth, H = scale.clientHeight, dpr = devicePixelRatio || 1;
  if (scale.width !== Math.round(W * dpr) || scale.height !== Math.round(H * dpr)) {
    scale.width = Math.round(W * dpr);
    scale.height = Math.round(H * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  const style = getComputedStyle(scale);
  const margin = Math.max(20, Math.min(40, W * 0.03));
  const total = (active?.duration ?? finished?.duration ?? duration) / 60000;
  const remaining = view === 'set' ? state.value : view === 'done' ? 0 : left() / 60000;
  const fitPpm = (W - 2 * margin) / total;
  const zoom = state.zoom;
  const ppm = settingPpm() ** (1 - zoom) * fitPpm ** zoom;
  markerX = lerp(W / 2, margin + remaining * fitPpm, zoom);
  const zeroX = markerX - remaining * ppm;

  const floor = H - 26, tall = floor - 6;
  const sinceDone = view === 'done' ? (state.doneAt && !reducedMotion.matches ? (now - state.doneAt) / 1300 : 9) : -1;
  const front = sinceDone * (W + 300) - 60;
  const pps = ppm / 60;

  ctx.lineCap = 'round';
  ctx.lineWidth = 2;
  ctx.strokeStyle = ctx.fillStyle = style.color;
  const step = view === 'set' ? 30 : TICKS.find((s) => s * pps > 3.5) ?? 3600;
  const first = Math.max(0, Math.ceil(-zeroX / pps / step) * step);
  const last = Math.min(MAX_MINUTES * 60, (W - zeroX) / pps);
  for (let s = first; s <= last; s += step) {
    const x = zeroX + s * pps;
    const spacing = coarsest(TICKS, s || 3600) * pps;
    const beyond = x > zeroX + total * ppm + 1 ? 1 - zoom : 1;
    const behind = smooth((markerX - x) / 26 + 0.5);
    let full = behind * (view === 'done' ? 0 : 1);
    let swell = Math.exp(-(((x - markerX) / 34) ** 2)) * (view === 'run' || view === 'set' ? 0.22 : 0);
    if (sinceDone >= 0) {
      full = smooth((front - x) / 120);
      swell = Math.exp(-(((x - front) / 90) ** 2)) * 0.5;
    }
    if (view === 'set') {
      ctx.strokeStyle = x <= markerX ? style.borderTopColor : style.color;
    }
    const size = lerp(0.46, 0.7, clamp01((spacing - 30) / 50));
    const h = view === 'set' ? (s % 300 === 0 ? 38 : s % 60 === 0 ? 23 : 12) : tall * Math.min(1, lerp(0.13, size, full) + swell * lerp(0.4, 1, full));
    ctx.globalAlpha = view === 'set' ? (x <= markerX ? 0.95 : 0.58) : clamp01((spacing - 3.5) / 4) * beyond * lerp(0.4, view === 'paused' ? 0.5 : 0.95, full);
    ctx.beginPath();
    ctx.moveTo(x, floor);
    ctx.lineTo(x, floor - h);
    ctx.stroke();
  }

  ctx.font = '400 13px Geologica, system-ui, sans-serif';
  ctx.textAlign = 'center';
  const numberStep = NUMBERS.find((s) => s * pps > 34) ?? 7200;
  for (let s = Math.ceil(first / numberStep) * numberStep; s <= last; s += numberStep) {
    const x = zeroX + s * pps;
    const beyond = x > zeroX + total * ppm + 1 ? 1 - zoom : 1;
    ctx.globalAlpha = 0.8 * beyond * clamp01((coarsest(NUMBERS, s || 7200) * pps - 34) / 12);
    if (view === 'set' && Math.abs(x - markerX) < 1) {
      ctx.fillStyle = style.borderTopColor;
      ctx.globalAlpha = 1;
    } else ctx.fillStyle = style.color;
    ctx.fillText(s / 60, x, H - 4);
  }

  if (view !== 'done') {
    ctx.globalAlpha = 1;
    ctx.strokeStyle = style.borderTopColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(markerX, floor);
    ctx.lineTo(markerX, 4);
    ctx.stroke();
  }
}

let lastDraw = 0, changedAt = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (state.tween) {
    const { from, to, t0, ms } = state.tween;
    const p = clamp01((now - t0) / ms);
    const e = 1 - (1 - p) ** 4;
    state.value = lerp(from.value, to.value, e);
    state.zoom = lerp(from.zoom, to.zoom, smooth(p));
    if (p === 1) state.tween = null;
    if (view === 'set') renderTime();
    changedAt = now;
  }
  if (state.moving) {
    renderTime();
    describeScale(Math.round(state.value) * 60000);
    changedAt = now;
  }
  // A 25 minute session moves the marker under 1px a second, so full frame rate is wasted on it.
  const busy = now - changedAt < 600 || (view === 'run' && active.duration < 180000);
  if (!busy && now - lastDraw < (view === 'run' ? 100 : 500)) return;
  if (view === 'run') tick();
  lastDraw = now;
  draw(now);
}
new MutationObserver(() => (changedAt = performance.now() + 1500)).observe(root, { attributeFilter: ['data-view'] });
addEventListener('resize', () => (changedAt = performance.now()));

// Sound. Synthesized, so there is no audio file to fetch when the tab is in the background.

let audio;
const sound = $('sound');
function setChime(enabled) {
  sound.setAttribute('aria-pressed', enabled);
  sound.title = enabled ? 'Mute end chime' : 'Enable end chime';
  if (view === 'run') showStatus();
}
setChime(load('chime', true, (v) => typeof v === 'boolean'));
sound.onclick = () => {
  const enabled = sound.getAttribute('aria-pressed') !== 'true';
  setChime(enabled);
  save('chime', enabled);
};
const muted = () => sound.getAttribute('aria-pressed') === 'false';
const soundReady = () => audio?.state === 'running';

function unlockSound() {
  if (!audio) {
    audio = new AudioContext();
    audio.onstatechange = () => view === 'run' && showStatus();
  }
  if (audio.state !== 'running') audio.resume();
}
// On release, not on press: the status line changes, and nothing may move under a press.
addEventListener('pointerup', unlockSound);
addEventListener('keydown', unlockSound);

function chime() {
  if (!audio || muted()) return;
  const strike = (at, pitch) => {
    for (const [ratio, gain, decay] of [[1, 0.3, 2.4], [2, 0.1, 1.5], [2.99, 0.06, 0.8], [5.4, 0.02, 0.3]]) {
      const osc = audio.createOscillator(), amp = audio.createGain();
      osc.frequency.value = pitch * ratio;
      amp.gain.setValueAtTime(0, at);
      amp.gain.linearRampToValueAtTime(gain, at + 0.006);
      amp.gain.exponentialRampToValueAtTime(0.0001, at + decay);
      osc.connect(amp).connect(audio.destination);
      osc.start(at);
      osc.stop(at + decay);
    }
  };
  const t = audio.currentTime + 0.05;
  [0, 1.5, 3].forEach((d) => {
    strike(t + d, 587.33);
    strike(t + d + 0.22, 880);
  });
}

// Phones suspend a locked page, which would silence the end sound, so keep the screen on while running.
let lock;
async function keepAwake() {
  const want = view === 'run' && !document.hidden;
  if (!want) {
    lock?.release();
    lock = null;
  } else if (!lock || lock.released) {
    // Refused in low power mode. The timer is still correct without it.
    lock = await navigator.wakeLock?.request('screen').catch(() => null);
    if (view !== 'run') lock?.release();
  }
}

// Notes

let noteTimer;
let savingNote = false;
$('note-form').onsubmit = async (e) => {
  e.preventDefault();
  if (savingNote) return;
  const text = note.value.trim();
  if (!text) return;
  const at = Date.now();
  savingNote = true;
  try {
    const saved = await withHistoryLock(() => {
      const legacy = legacyHistory();
      const history = loadHistory(legacy);
      history.notes.push({ at, text });
      return saveHistory(history, legacy);
    });
    if (!saved) return say(STORAGE_ERROR);
  } finally {
    savingNote = false;
  }
  if (note.value.trim() === text) note.value = '';
  note.placeholder = `Saved at ${timeOfDay(at)}`;
  announce('Note saved');
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => (note.placeholder = 'Jot a quick note'), 2500);
};

// Days and export

function days() {
  const { sessions, notes } = loadHistory();
  return groupByDay(sessions, notes);
}

function download(text, type, filename) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function exportDay(day, button) {
  download(toMarkdown(day), 'text/markdown', `focus-${day.key}.md`);
  const name = (button.dataset.name ??= button.textContent);
  button.textContent = 'Exported';
  setTimeout(() => (button.textContent = name), 1800);
}

const withToday = (action) => (e) => {
  const today = days().find((d) => d.key === dayKey(Date.now()));
  if (today) action(today, e.currentTarget);
  else sheetMessage.textContent = 'Finish a session or save a note first.';
};

$('export-today').onclick = withToday(exportDay);
$('copy-today').onclick = withToday((day) => copyFromSheet(toMarkdown(day), 'Copied today as Markdown.'));

const sheetMessage = $('sheet-message');
async function copyFromSheet(text, success) {
  try {
    await navigator.clipboard.writeText(text);
    sheetMessage.textContent = success;
  } catch {
    sheetMessage.textContent = 'Could not access the clipboard.';
  }
}

$('copy-week').onclick = () => {
  const report = weeklyMarkdown(loadHistory().sessions);
  if (report) copyFromSheet(report, 'Copied this week as Markdown.');
  else sheetMessage.textContent = 'No sessions this week.';
};

$('save-backup').onclick = () => {
  download(encodeBackup(loadHistory()), 'application/json', `one-sitting-${dayKey(Date.now())}.json`);
};

const restoreInput = $('restore-backup');
$('open-backup').onclick = () => restoreInput.click();
restoreInput.onchange = async () => {
  const file = restoreInput.files[0];
  restoreInput.value = '';
  if (!file) return;
  let incoming;
  try {
    incoming = decodeBackup(await file.text());
  } catch {
    sheetMessage.textContent = 'Could not read this One Sitting backup.';
    return;
  }
  await withHistoryLock(() => {
    const legacy = legacyHistory();
    const current = loadHistory(legacy);
    const merged = mergeHistory(current, incoming);
    const added = merged.sessions.length + merged.notes.length - current.sessions.length - current.notes.length;
    const updated = current.sessions.filter((session, i) => merged.sessions[i] !== session).length;
    const count = added + updated;
    if (!count) {
      sheetMessage.textContent = 'No new sessions or notes found.';
      return;
    }
    if (!saveHistory(merged, legacy)) {
      sheetMessage.textContent = STORAGE_ERROR;
      return;
    }
    renderHistory();
    if (view === 'set' || view === 'done') renderContext();
    sheetMessage.textContent = `Restored ${count} ${count === 1 ? 'entry' : 'entries'}.`;
  });
};

$('copy-preset').onclick = () => {
  const shareLabel = $('share-label').checked ? label.value.trim() : '';
  const link = presetLink(new URL(location.href), active?.duration ?? finished?.duration ?? duration, shareLabel);
  copyFromSheet(link, 'Copied timer link.');
};

const vaultInput = $('obsidian-vault');
vaultInput.value = load('obsidian-vault', '', (value) => typeof value === 'string');
$('obsidian-form').onsubmit = async (event) => {
  event.preventDefault();
  const today = days().find((d) => d.key === dayKey(Date.now()));
  if (!today) {
    sheetMessage.textContent = 'Nothing to append today.';
    return;
  }
  const vault = vaultInput.value.trim();
  save('obsidian-vault', vault);
  const markdown = toMarkdown(today);
  let link = obsidianLink(markdown, vault);
  if (link.length > 8000) {
    try {
      await navigator.clipboard.writeText(markdown);
    } catch {
      sheetMessage.textContent = 'Could not copy this worklog. Use Export today to download it.';
      return;
    }
    link = obsidianLink(markdown, vault, { clipboard: true });
  }
  location.href = link;
};

const outcome = $('outcome'), nextStep = $('next-step'), wrapUpMessage = $('wrap-up-message');
let wrapUpSession = null;

$('open-wrap-up').onclick = () => {
  if (view !== 'done') return;
  wrapUpSession = loadHistory().sessions.find((s) => s.id === finished.id) ?? finished;
  outcome.value = wrapUpSession.outcome ?? '';
  nextStep.value = wrapUpSession.nextStep ?? '';
  wrapUpMessage.textContent = '';
  wrapUp.showModal();
};

$('close-wrap-up').onclick = () => wrapUp.close();
$('wrap-up-form').onsubmit = async (event) => {
  event.preventDefault();
  if (!wrapUpSession) return;
  const session = wrapUpSession;
  const fields = {
    outcome: outcome.value.trim(),
    nextStep: nextStep.value.trim(),
  };
  const changes = Object.fromEntries(Object.entries(fields).filter(([key, value]) => (session[key] ?? '') !== value));
  const saved = await withHistoryLock(() => {
    if (!saveSession(session, Object.keys(changes).length ? changes : undefined)) return false;
    if (loadActive()?.id === session.id) save('active', null);
    return true;
  });
  if (!saved) {
    wrapUpMessage.textContent = STORAGE_ERROR;
    return;
  }
  if (wrapUpSession === session) {
    wrapUp.close();
    say('Wrap-up saved.');
  }
  if (view === 'done' && finished?.id === session.id) renderContext();
};

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function dayName(key) {
  const now = new Date();
  if (key === dayKey(now)) return 'Today';
  if (key === dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return 'Yesterday';
  const [y, m, d] = key.split('-').map(Number);
  const year = y === now.getFullYear() ? undefined : 'numeric';
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year });
}

function renderHistory() {
  const list = days();
  $('days').replaceChildren(
    ...(list.length ? list.map(renderDay) : [el('p', 'Nothing here yet. Sessions are saved when the timer reaches zero or you cancel.')]),
  );
}

$('open-sessions').onclick = () => {
  sheetMessage.textContent = '';
  $('share-label').checked = false;
  renderHistory();
  sheet.showModal();
};

function renderDay(day) {
  const section = el('section', undefined, 'day'), head = el('div', undefined, 'day-head'), list = el('ul');
  const button = el('button', 'Export .md');
  button.type = 'button';
  button.setAttribute('aria-label', `Export ${dayName(day.key)} as Markdown`);
  button.onclick = () => exportDay(day, button);
  head.append(el('h3', dayName(day.key)), button);
  for (const s of day.sessions) {
    const row = el('li');
    const title = el('div', s.label);
    if (s.outcome) title.append(el('p', `Outcome: ${s.outcome}`, 'session-detail'));
    if (s.nextStep) {
      title.append(el('p', `Next: ${s.nextStep}`, 'session-detail'));
      if (view === 'set' || view === 'done') {
        const next = el('button', 'Continue');
        next.type = 'button';
        next.setAttribute('aria-label', s.label ? `Continue ${s.label}` : 'Continue this session');
        next.onclick = () => continueSession(s);
        title.append(next);
      }
    }
    row.append(el('span', `${timeOfDay(s.start)} to ${timeOfDay(s.end)}`), title, el('span', `${minutes(s.focusedMs)} min${s.cancelled ? ', cancelled' : ''}`));
    list.append(row);
  }
  for (const n of day.notes) {
    const row = el('li', undefined, 'note');
    row.append(el('span', timeOfDay(n.at)), el('span', n.text));
    list.append(row);
  }
  section.append(head, list);
  return section;
}

$('close-sessions').onclick = () => sheet.close();
sheet.onclick = (e) => e.target === sheet && e.clientX < sheet.getBoundingClientRect().left + 1 && sheet.close();

// Start up

function applyPreset() {
  if (!preset) return;
  duration = preset.duration;
  label.value = preset.label;
  describeScale(duration);
  tween({ value: duration / 60000 }, 600);
}

addEventListener('hashchange', () => {
  if (view !== 'set') return;
  preset = readPreset(new URL(location.href));
  if (preset) {
    settle();
    delete time.dataset.editing;
    applyPreset();
    renderTime();
  }
  renderContext();
});

if (active) {
  preset = null;
  describeScale(duration);
  label.value = active.label ?? '';
  state.zoom = 1;
  if (active.endsAt && left() <= 0) finish({ restored: true });
  else setView(active.endsAt ? 'run' : 'paused', { animate: false });
} else {
  applyPreset();
  describeScale(duration);
  state.value = duration / 60000;
  setView('set', { animate: false });
}
document.fonts.ready.then(() => (changedAt = performance.now()));
requestAnimationFrame(frame);
