'use strict';
const $ = (id) => document.getElementById(id);
const call = window.browser.call;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let hot = '#ff5a14';
let hasPassword = true;
let shownFor = '';
let tabsShown = '';
let openedAt = 0;
let blockedCount = 0;
let lockedAgain = false;

// ---------- look ----------

const ACCENTS = { orange: '#ff5a14', ice: '#7fd4ff', violet: '#a98bff', green: '#5fe39a', white: '#ffffff' };
let lookShown = '';
function applyLook({ accent, animation }) {
  const key = accent + animation;
  if (key === lookShown) return;
  lookShown = key;
  hot = ACCENTS[accent] || ACCENTS.orange;
  document.documentElement.style.setProperty('--hot', hot);
  document.body.classList.toggle('calm', !animation);
  window.scene?.look?.(hot, !animation);
}

let linksShown = '';
function renderLinks(links) {
  const key = JSON.stringify(links);
  if (key === linksShown) return;
  linksShown = key;
  $('links').replaceChildren(...links.map(({ name, url }) => {
    const link = document.createElement('button');
    link.textContent = name;
    link.title = url;
    link.addEventListener('click', () => call('go', url));
    return link;
  }));
}

// ---------- password screen ----------

$('lock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!hasPassword && $('password').value !== $('confirm').value) {
    $('lock-error').textContent = 'The two passwords do not match.';
    return;
  }
  const result = await call('unlock', $('password').value);
  $('password').value = '';
  $('confirm').value = '';
  $('lock-error').textContent = result.ok ? '' : result.message;
  if (!result.ok) $('password').focus();
});

// ---------- controls ----------

$('address-form').addEventListener('submit', (e) => { e.preventDefault(); call('go', $('address').value); });
$('address').addEventListener('focus', () => $('address').select());
$('start-form').addEventListener('submit', (e) => { e.preventDefault(); call('go', $('start').value); });
$('new').addEventListener('click', () => call('new-tab'));
for (const id of ['back', 'forward', 'reload', 'panic']) $(id).addEventListener('click', () => call(id));
$('vpn').addEventListener('click', () => call('toggle-vpn'));
$('vpn-connect').addEventListener('click', () => call('toggle-vpn'));
$('vpn-skip').addEventListener('click', () => call('vpn-off'));
$('vpn-find').addEventListener('click', () => call('find-psiphon'));
$('vpn-get').addEventListener('click', () => call('get-psiphon'));
$('update').addEventListener('click', () => call('get-update'));
window.browser.onFocusAddress(() => {
  const field = $('main').hidden || $('start-form').hidden || $('address').value ? $('address') : $('start');
  field.focus();
  field.select();
});
addEventListener('mousemove', (e) => {
  $('pointer-x').textContent = 'X: ' + e.clientX;
  $('pointer-y').textContent = 'Y: ' + e.clientY;
});

// ---------- readout ----------

// Text settles out of random characters when its value changes.
const running = new WeakMap();
function decode(el, text) {
  if (el.dataset.value === text) return;
  el.dataset.value = text;
  clearInterval(running.get(el));
  if (calm.matches) { el.textContent = text; return; }
  const noise = '#%&<>*+=?01';
  let step = 0;
  const timer = setInterval(() => {
    step++;
    const done = Math.floor(text.length * step / 14);
    const rest = Array.from(text.slice(done), (c) => (c === ' ' ? ' ' : noise[Math.floor(Math.random() * noise.length)]));
    el.textContent = text.slice(0, done) + rest.join('');
    if (done >= text.length) { clearInterval(timer); el.textContent = text; }
  }, 32);
  running.set(el, timer);
}

function showTime() {
  $('time').textContent = new Date().toLocaleTimeString('en-GB');
  const s = openedAt ? Math.floor((Date.now() - openedAt) / 1000) : 0;
  $('session').textContent = [s / 3600, s / 60 % 60, s % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
}
showTime();
setInterval(showTime, 1000);

// ---------- strip: one orange line for every blocked request ----------

const strip = (() => {
  const canvas = $('strip'), ctx = canvas.getContext('2d'), GAP = 5, HEIGHT = 30, BARS = 44;
  const heat = new Float32Array(BARS);
  let loading = false, frame = 0, last = 0;
  canvas.width = BARS * GAP * 2; canvas.height = HEIGHT * 2;
  ctx.scale(2, 2);
  function paint(t) {
    frame = 0;
    if (t - last < 40) { frame = requestAnimationFrame(paint); return; }
    last = t;
    let busy = loading;
    ctx.clearRect(0, 0, BARS * GAP, HEIGHT);
    for (let i = 0; i < BARS; i++) {
      heat[i] *= 0.95;
      const lit = heat[i] > 0.02;
      if (lit) busy = true;
      const wave = loading && !calm.matches ? 0.5 + 0.5 * Math.sin(i * 0.55 - t / 130) : 1;
      const h = HEIGHT * (lit ? 1 : 0.4 + 0.6 * wave);
      ctx.globalAlpha = lit ? 0.3 + 0.7 * heat[i] : 0.3;
      ctx.fillStyle = lit ? hot : '#dddddd';
      ctx.fillRect(i * GAP, HEIGHT - h, 1, h);
    }
    if (busy) frame = requestAnimationFrame(paint);
  }
  const wake = () => { if (!frame) frame = requestAnimationFrame(paint); };
  wake();
  return {
    hit(n) { for (let i = 0; i < Math.min(n, BARS); i++) heat[Math.floor(Math.random() * BARS)] = 1; wake(); },
    load(on) { if (on !== loading) { loading = on; wake(); } },
  };
})();

// ---------- settings ----------

const SWITCHES = ['adBlocker', 'autoVpn', 'animation'];
const CHOICES = ['lockAfter', 'panicKey', 'search', 'accent'];
let settingsShown = false;

function linkRow({ name = '', url = '' } = {}) {
  const row = document.createElement('div');
  row.className = 'link';
  const nameBox = document.createElement('input');
  nameBox.value = name; nameBox.placeholder = 'Name'; nameBox.maxLength = 30; nameBox.setAttribute('aria-label', 'Link name');
  const urlBox = document.createElement('input');
  urlBox.value = url; urlBox.placeholder = 'example.com'; urlBox.spellcheck = false; urlBox.setAttribute('aria-label', 'Link address');
  const remove = document.createElement('button');
  remove.textContent = '×'; remove.setAttribute('aria-label', 'Remove link');
  remove.addEventListener('click', () => row.remove());
  row.append(nameBox, urlBox, remove);
  return row;
}

function fillPrefs(prefs) {
  for (const key of SWITCHES) $('set-' + key).checked = prefs[key];
  for (const key of CHOICES) $('set-' + key).value = String(prefs[key]);
}

function showSettings(state) {
  $('settings').hidden = !state.settingsOpen;
  $('settings-open').setAttribute('aria-pressed', String(state.settingsOpen));
  $('start').placeholder = 'Search ' + state.prefs.search + ' or type an address';
  $('panic').title = 'Close and wipe everything (' + state.prefs.panicKey + ', works from any app)';
  $('psiphon-path').textContent = state.psiphon || 'Not found. The VPN needs this free program.';
  $('about').textContent = 'Void ' + state.version;
  if (state.settingsOpen && !settingsShown) {
    fillPrefs(state.prefs);
    $('link-list').replaceChildren(...state.prefs.links.map(linkRow));
    $('password-form').reset();
    for (const id of ['pw-note', 'link-note', 'settings-note']) $(id).textContent = '';
    $('settings').scrollTop = 0;
  }
  settingsShown = state.settingsOpen;
  lastPrefs = state.prefs;
}
let lastPrefs = null;

async function savePref(key, value) {
  const result = await call('set-pref', { key, value });
  $('settings-note').textContent = result.ok ? '' : result.message;
  if (!result.ok) fillPrefs(lastPrefs);
}
for (const key of SWITCHES) $('set-' + key).addEventListener('change', (e) => savePref(key, e.target.checked));
for (const key of CHOICES) $('set-' + key).addEventListener('change', (e) => savePref(key, key === 'lockAfter' ? Number(e.target.value) : e.target.value));

$('settings-open').addEventListener('click', () => call('open-settings', !settingsShown));
$('settings-close').addEventListener('click', () => call('open-settings', false));
addEventListener('keydown', (e) => { if (e.key === 'Escape' && settingsShown) call('open-settings', false); });
$('lock-now').addEventListener('click', () => call('lock'));
$('psiphon-pick').addEventListener('click', () => call('pick-psiphon'));
$('link-add').addEventListener('click', () => {
  const row = linkRow();
  $('link-list').append(row);
  row.firstChild.focus();
});
$('link-save').addEventListener('click', async () => {
  const links = Array.from($('link-list').children, (row) => ({ name: row.children[0].value, url: row.children[1].value }));
  const result = await call('set-pref', { key: 'links', value: links });
  $('link-note').textContent = result.ok ? 'Links saved.' : links.length > 12 ? 'You can have up to 12 links.' : result.message;
});
$('password-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if ($('pw-next').value !== $('pw-repeat').value) { $('pw-note').textContent = 'The two new passwords do not match.'; return; }
  const result = await call('change-password', { current: $('pw-current').value, next: $('pw-next').value });
  $('pw-note').textContent = result.ok ? 'Password changed.' : result.message;
  if (result.ok) $('password-form').reset();
});

// ---------- tabs and state ----------

function renderTabs(state) {
  const key = JSON.stringify([state.activeId, state.tabs]);
  if (key === tabsShown) return;
  tabsShown = key;
  $('tabs').replaceChildren(...state.tabs.map((t) => {
    const el = document.createElement('div');
    el.className = 'tab' + (t.id === state.activeId ? ' active' : '');
    const label = document.createElement('span');
    label.textContent = t.title;
    label.title = t.title;
    const close = document.createElement('button');
    close.textContent = '×';
    close.setAttribute('aria-label', 'Close tab');
    close.addEventListener('mousedown', (e) => { e.stopPropagation(); if (e.button === 0) call('close-tab', t.id); });
    el.addEventListener('mousedown', (e) => call(e.button === 1 ? 'close-tab' : 'select-tab', t.id));
    if (t.icon) {
      const icon = document.createElement('img');
      icon.src = t.icon;
      icon.alt = '';
      el.append(icon);
    }
    el.append(label, close);
    return el;
  }));
}

window.browser.onState((state) => {
  $('lock').hidden = state.unlocked;
  $('main').hidden = !state.unlocked;
  applyLook(state);
  if (!state.unlocked) {
    if (openedAt && !lockedAgain) { // locked while in use
      lockedAgain = hasPassword = true;
      $('confirm').hidden = true;
      $('lock-text').textContent = 'Locked. Your tabs are still open.';
      $('lock-error').textContent = '';
      $('password').focus();
    }
    window.scene?.set({ open: false, alarm: false, visible: true });
    return;
  }
  lockedAgain = false;
  renderLinks(state.prefs.links);
  showSettings(state);
  if (!openedAt) { openedAt = Date.now(); showTime(); }
  renderTabs(state);

  // Do not overwrite what is being typed unless the page or tab changed.
  const key = state.activeId + ' ' + state.url;
  if (key !== shownFor || document.activeElement !== $('address')) $('address').value = state.url;
  if (key !== shownFor) $('start').value = '';
  shownFor = key;

  $('back').disabled = !state.canBack;
  $('forward').disabled = !state.canForward;
  $('reload').disabled = !state.url;
  $('blocker').textContent = { on: 'Ads blocked', loading: 'Loading ad blocker', off: 'Ad blocker off', disabled: 'Ad blocker off' }[state.blocker];
  if (state.blockedCount > blockedCount) strip.hit(state.blockedCount - blockedCount);
  blockedCount = state.blockedCount;
  $('count').textContent = blockedCount.toLocaleString('en-US');

  const blocked = state.vpn && !state.vpnUp;
  const connecting = blocked && state.vpnStep === 'connecting';
  const vpn = $('vpn');
  vpn.textContent = !state.vpn ? 'VPN off' : state.vpnUp ? 'VPN on' : connecting ? 'VPN connecting' : 'VPN down: blocked';
  vpn.className = !state.vpn ? '' : state.vpnUp ? 'up' : connecting ? 'wait' : 'down';
  vpn.title = !state.vpn ? 'Click to connect'
    : state.vpnUp ? 'Pages load only through Psiphon. Click to turn off.'
    : connecting ? 'Click to cancel and browse without VPN' : 'Click to connect';
  decode($('connection'), !state.vpn ? 'Normal, no VPN' : state.vpnUp ? 'Through Psiphon' : connecting ? 'Connecting to Psiphon' : 'Blocked, Psiphon is down');

  const start = !blocked && !state.error;
  const loading = !!state.tabs.find((t) => t.id === state.activeId)?.loading;
  document.body.classList.toggle('blocked', blocked);
  window.scene?.set({ open: true, alarm: blocked && !connecting, visible: !state.settingsOpen && (!state.url || !!state.error) });
  $('progress').hidden = !loading;
  strip.load(loading);
  for (const id of ['start-form', 'headline', 'links']) $(id).hidden = !start;
  $('page-title').hidden = start;
  $('vpn-actions').hidden = !blocked;
  const missing = blocked && state.vpnStep === 'missing';
  $('vpn-connect').hidden = connecting || missing;
  $('vpn-find').hidden = $('vpn-get').hidden = !missing;
  $('update').hidden = !start || !state.newVersion;
  if (state.newVersion) $('update').textContent = `Void ${state.newVersion} is out. Get the update.`;
  if (blocked) {
    $('page-title').textContent = connecting ? 'Connecting to the VPN' : 'The VPN is not connected';
    $('page-text').textContent = {
      connecting: 'Starting Psiphon. This can take up to a minute, and nothing loads until it is ready.',
      failed: 'Psiphon did not connect within a minute. Open its window from the taskbar and press Connect, or try again here.',
      missing: 'The VPN uses Psiphon, a free program that was not found on this PC. Download it, or show Void where it is.',
      idle: 'Nothing loads until it connects.',
    }[state.vpnStep];
  } else if (state.error) {
    $('page-title').textContent = 'This page did not load';
    $('page-text').textContent = state.error + '. Check the address or press reload.';
  } else {
    $('page-text').textContent = 'Files you download stay on this PC.';
  }
});

call('init').then((info) => {
  hasPassword = info.hasPassword;
  $('confirm').hidden = hasPassword;
  $('lock-text').textContent = hasPassword ? 'Enter your password.' : 'Choose a password. You will need it every time you open the browser.';
  $('password').focus();
});
