'use strict';
const { app, BrowserWindow, WebContentsView, Menu, session, ipcMain, globalShortcut, clipboard, nativeTheme, dialog, powerMonitor } = require('electron');
const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');

const PANIC_KEYS = ['Ctrl+Shift+Q', 'Ctrl+Shift+X', 'Ctrl+Alt+Q', 'F9'];
const SEARCH = {
  DuckDuckGo: 'https://duckduckgo.com/?q=',
  Google: 'https://www.google.com/search?q=',
  Bing: 'https://www.bing.com/search?q=',
  Brave: 'https://search.brave.com/search?q=',
};
const ACCENTS = ['orange', 'ice', 'violet', 'green', 'white'];
const LOCK_MINUTES = [0, 1, 5, 15, 30];
const DEFAULT_PREFS = {
  search: 'DuckDuckGo',
  panicKey: 'Ctrl+Shift+Q',
  lockAfter: 0,
  autoVpn: false,
  adBlocker: true,
  accent: 'orange',
  animation: true,
  links: [
    { name: 'YouTube', url: 'https://www.youtube.com/' },
    { name: 'Gmail', url: 'https://mail.google.com/' },
    { name: 'WhatsApp', url: 'https://web.whatsapp.com/' },
    { name: 'Facebook', url: 'https://www.facebook.com/' },
    { name: 'Wikipedia', url: 'https://www.wikipedia.org/' },
  ],
};
const TOOLBAR_HEIGHT = 96;
const PAGE_GAP = 8;
const BLOCKLIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// Settings (password hash + VPN switch) are the only thing kept between runs.
const PSIPHON_PAGE = 'https://psiphon3.com/en/download.html';
const { version, repository } = require('./package.json');
const CONNECT_LIMIT_MS = 60000;

const settingsDir = path.join(process.env.APPDATA, 'void-browser');
const settingsFile = path.join(settingsDir, 'settings.json');
const blocklistFile = path.join(settingsDir, 'blocklist.bin');

// Chromium insists on a profile folder. Each run gets its own, deleted on exit.
const profileRoot = path.join(process.env.LOCALAPPDATA, 'void-browser-temp');
const runDir = path.join(profileRoot, 's-' + crypto.randomBytes(6).toString('hex'));
fs.mkdirSync(runDir, { recursive: true });
app.setPath('userData', profileRoot);
app.setPath('sessionData', runDir);
app.setPath('crashDumps', path.join(runDir, 'crashes'));
app.setAppUserModelId('Void.Browser'); // its own taskbar button and icon
app.commandLine.appendSwitch('dns-prefetch-disable');

let win = null;
let webSession = null;
let settings = {};
let unlocked = false;
let failedAttempts = 0;
let retryAt = 0;
let tabs = [];
let activeId = null;
let nextId = 1;
let blockerState = 'loading';
let blockedCount = 0;
let activeBlocker = null;
let settingsOpen = false;
let countTimer = null;
let vpnUp = false;
let vpnStep = 'idle'; // idle, connecting, failed or missing
let connectTimer = null;
let startedVpn = false;
let appliedProxy = null;
let cleaned = false;

// ---------- settings and password ----------

function loadSettings() {
  try {
    settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  } catch (err) {
    // A damaged file must not silently remove the password.
    if (err.code !== 'ENOENT') throw err;
    settings = { vpn: false };
  }
}

function saveSettings() {
  fs.mkdirSync(settingsDir, { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
}

const hashPassword = (password, salt) => crypto.scryptSync(password, Buffer.from(salt, 'hex'), 32);

// ---------- wiping ----------

function removeOldRuns() {
  for (const name of fs.readdirSync(profileRoot)) {
    const full = path.join(profileRoot, name);
    if (name.startsWith('s-') && full !== runDir) {
      try { fs.rmSync(full, { recursive: true, force: true }); } catch { /* retried next start */ }
    }
  }
}

// Files stay locked until we exit, so a hidden helper removes them afterwards.
function scheduleCleanup() {
  if (cleaned) return;
  cleaned = true;
  spawn(process.execPath, [path.join(__dirname, 'cleanup.js'), String(process.pid), runDir], {
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
    cwd: process.env.APPDATA,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  }).unref();
}

function panic() {
  if (win && !win.isDestroyed()) win.hide();
  scheduleCleanup();
  app.exit(0);
}

// ---------- VPN (Psiphon) ----------

function registryValue(name) {
  return new Promise((resolve) => {
    execFile('reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', name],
      { windowsHide: true },
      (err, out) => {
        const m = !err && out.match(/REG_\w+\s+(.+?)\s*$/m);
        resolve(m ? m[1] : '');
      });
  });
}

// Psiphon picks a new port on each start and publishes it as the Windows proxy.
async function findPsiphonPort() {
  if (parseInt(await registryValue('ProxyEnable'), 16) !== 1) return null;
  const server = await registryValue('ProxyServer');
  const m = server.match(/https=127\.0\.0\.1:(\d+)/) || server.match(/^127\.0\.0\.1:(\d+)$/);
  return m ? Number(m[1]) : null;
}

function portOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (ok) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(1500, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

// Where the user said it is, or the usual download places.
function findPsiphonExe() {
  const home = process.env.USERPROFILE;
  return [
    settings.psiphon,
    path.join(home, 'Downloads', 'psiphon3.exe'),
    path.join(home, 'Downloads', 'Programs', 'psiphon3.exe'),
    path.join(home, 'Desktop', 'psiphon3.exe'),
  ].find((file) => file && fs.existsSync(file)) || null;
}

function stopConnecting(step) {
  clearInterval(connectTimer);
  connectTimer = null;
  vpnStep = step;
}

// Starts Psiphon if needed and checks every second until its proxy answers.
// Until then the browser stays blocked, so nothing leaks while connecting.
async function connectVpn() {
  settings.vpn = true;
  saveSettings();
  await updateProxy();
  if (vpnUp || connectTimer) return;
  const exe = findPsiphonExe();
  if (!exe) { stopConnecting('missing'); pushState(); return; }
  vpnStep = 'connecting';
  const deadline = Date.now() + CONNECT_LIMIT_MS;
  connectTimer = setInterval(() => {
    if (Date.now() > deadline) { stopConnecting('failed'); pushState(); } else updateProxy();
  }, 1000);
  pushState();
  execFile('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:SB_EXE -WindowStyle Minimized -ErrorAction Stop'],
    { windowsHide: true, env: { ...process.env, SB_EXE: exe } },
    (err) => { if (err && vpnStep === 'connecting') { stopConnecting('failed'); pushState(); } });
}

async function disconnectVpn() {
  stopConnecting('idle');
  settings.vpn = false;
  saveSettings();
  await updateProxy();
}

let proxyQueue = Promise.resolve();
function updateProxy() {
  proxyQueue = proxyQueue.then(applyProxy, applyProxy);
  return proxyQueue;
}

async function applyProxy() {
  let config;
  if (settings.vpn) {
    const port = await findPsiphonPort();
    vpnUp = port !== null && await portOpen(port);
    if (vpnUp && vpnStep !== 'idle') stopConnecting('idle');
    // With VPN mode on and Psiphon down, point at a dead port: nothing goes direct.
    config = { mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${vpnUp ? port : 1}` };
  } else {
    vpnUp = false;
    config = { mode: 'system' };
  }
  const key = JSON.stringify(config);
  if (key !== appliedProxy) {
    await webSession.setProxy(config);
    await webSession.closeAllConnections();
    appliedProxy = key;
  }
  pushState();
}

// ---------- new version notice ----------

let newVersion = null;
let updateChecked = false;

// Asks GitHub once per session, through the same private connection as the tabs.
async function checkForUpdate() {
  if (updateChecked || !repository || !unlocked || (settings.vpn && !vpnUp)) return;
  updateChecked = true;
  try {
    const res = await webSession.fetch(`https://api.github.com/repos/${repository}/releases/latest`);
    const latest = res.ok ? String((await res.json()).tag_name).replace(/^v/, '') : '';
    if (!/^\d+\.\d+\.\d+$/.test(latest)) return;
    const [a, b] = [latest, version].map((v) => v.split('.').map(Number));
    const i = a.findIndex((n, k) => n !== b[k]);
    if (i >= 0 && a[i] > b[i]) { newVersion = latest; pushState(); }
  } catch { /* offline: try again next time the browser opens */ }
}

// ---------- ad and tracker blocking ----------

function useBlocker() {
  if (!activeBlocker) return;
  if (settings.prefs.adBlocker) activeBlocker.enableBlockingInSession(webSession);
  blockerState = settings.prefs.adBlocker ? 'on' : 'disabled';
}

function enableBlocker(blocker) {
  activeBlocker = blocker;
  useBlocker();
  blocker.on('request-blocked', () => {
    blockedCount++;
    countTimer ??= setTimeout(() => { countTimer = null; pushState(); }, 250);
  });
}

async function startBlocker() {
  if (!settings.prefs.adBlocker) { blockerState = 'disabled'; pushState(); return; }
  try {
    const { ElectronBlocker } = require('@ghostery/adblocker-electron');
    let blocker = null;
    let fresh = false;
    try {
      fresh = Date.now() - fs.statSync(blocklistFile).mtimeMs < BLOCKLIST_MAX_AGE_MS;
      blocker = ElectronBlocker.deserialize(new Uint8Array(fs.readFileSync(blocklistFile)));
      enableBlocker(blocker);
      pushState();
    } catch { blocker = null; }

    if (!blocker || !fresh) {
      const updated = await ElectronBlocker.fromPrebuiltAdsAndTracking((url) => webSession.fetch(url));
      fs.mkdirSync(settingsDir, { recursive: true });
      fs.writeFileSync(blocklistFile, updated.serialize());
      if (!blocker) enableBlocker(updated); // otherwise used from next start
    }
  } catch (err) {
    console.error('blocker:', err.message);
    if (blockerState === 'loading') blockerState = 'off';
  }
  pushState();
}

// ---------- tabs ----------

const activeTab = () => tabs.find((t) => t.id === activeId);
const isWebUrl = (url) => /^https?:\/\//i.test(url);

function toUrl(input) {
  const text = input.trim();
  if (!text) return null;
  if (isWebUrl(text)) return text;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(text)) return 'http://' + text;
  if (!/\s/.test(text) && /^[^/?#@]+\.[^./?#\d][^/?#]*([/?#]|$)/.test(text)) return 'https://' + text;
  return SEARCH[settings.prefs.search] + encodeURIComponent(text);
}

function pushState() {
  if (!win || win.isDestroyed()) return;
  const { accent, animation } = settings.prefs || DEFAULT_PREFS;
  // While locked, the window is told nothing about the open tabs.
  if (!unlocked) { win.webContents.send('state', { unlocked, accent, animation }); return; }
  const tab = activeTab();
  win.webContents.send('state', {
    unlocked,
    accent,
    animation,
    settingsOpen,
    prefs: settings.prefs,
    psiphon: findPsiphonExe() || '',
    version,
    vpn: !!settings.vpn,
    vpnUp,
    vpnStep,
    newVersion,
    blocker: blockerState,
    blockedCount,
    activeId,
    tabs: tabs.map((t) => ({ id: t.id, title: t.title, loading: t.loading, icon: t.icon })),
    url: tab ? tab.url : '',
    error: tab ? tab.error : null,
    canBack: !!tab && tab.view.webContents.navigationHistory.canGoBack(),
    canForward: !!tab && tab.view.webContents.navigationHistory.canGoForward(),
  });
}

function layout() {
  if (!win || win.isDestroyed()) return;
  const { width, height } = win.getContentBounds();
  const full = win.isFullScreen() && activeTab()?.htmlFullscreen;
  const top = full ? 0 : TOOLBAR_HEIGHT;
  for (const t of tabs) {
    const gap = full ? 0 : PAGE_GAP;
    t.view.setBounds({ x: gap, y: top, width: Math.max(0, width - gap * 2), height: Math.max(0, height - top - gap) });
    t.view.setBorderRadius(0);
    t.view.setVisible(unlocked && !settingsOpen && t.id === activeId && !!t.url && !t.error);
  }
}

function refresh() { layout(); pushState(); }

function navigate(tab, url) {
  if (!tab || !isWebUrl(url)) return;
  tab.url = url;
  tab.error = null;
  if (tab.id === activeId) settingsOpen = false;
  refresh();
  tab.view.webContents.loadURL(url).catch(() => { /* reported by did-fail-load */ });
  tab.view.webContents.focus();
}

// Site icons go through the private session, so they use the VPN and are never saved.
async function fetchIcon(url) {
  if (!url) return null;
  try {
    const res = await webSession.fetch(url);
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!res.ok || !/^image\/[\w.+-]+$/.test(type)) return null;
    const data = Buffer.from(await res.arrayBuffer());
    return data.length && data.length < 200000 ? `data:${type};base64,${data.toString('base64')}` : null;
  } catch { return null; }
}

function newTab(url, background = false) {
  if (!unlocked) return;
  const view = new WebContentsView({
    webPreferences: {
      session: webSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  const wc = view.webContents;
  const tab = { id: nextId++, view, title: 'New tab', url: '', loading: false, error: null, icon: null, htmlFullscreen: false };
  tabs.push(tab);
  win.contentView.addChildView(view);

  // Stop WebRTC from revealing the real IP address outside the proxy.
  wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  wc.setWindowOpenHandler(({ url: target, disposition }) => {
    if (isWebUrl(target)) newTab(target, disposition === 'background-tab');
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e) => { if (!isWebUrl(e.url)) e.preventDefault(); });
  wc.on('page-title-updated', (_e, title) => { tab.title = title; pushState(); });
  wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) tab.icon = null; });
  wc.on('page-favicon-updated', async (_e, urls) => {
    const page = tab.url;
    const icon = await fetchIcon(urls.find(isWebUrl));
    if (icon && tab.url === page) { tab.icon = icon; pushState(); }
  });
  wc.on('did-start-loading', () => { tab.loading = true; pushState(); });
  wc.on('did-stop-loading', () => { tab.loading = false; pushState(); });
  wc.on('did-navigate', (_e, target) => {
    if (isWebUrl(target)) { tab.url = target; tab.error = null; }
    refresh();
  });
  wc.on('did-navigate-in-page', (_e, target, isMain) => {
    if (isMain && isWebUrl(target)) { tab.url = target; pushState(); }
  });
  wc.on('did-fail-load', (_e, code, desc, target, isMain) => {
    if (!isMain || code === -3) return; // -3: cancelled by a newer navigation
    tab.url = target || tab.url;
    tab.title = 'Page not loaded';
    tab.error = desc || String(code);
    refresh();
  });
  wc.on('render-process-gone', () => { tab.error = 'The page crashed'; refresh(); });
  wc.on('enter-html-full-screen', () => { tab.htmlFullscreen = true; win.setFullScreen(true); layout(); });
  wc.on('leave-html-full-screen', () => { tab.htmlFullscreen = false; win.setFullScreen(false); layout(); });
  wc.on('context-menu', (_e, p) => {
    const items = [];
    if (isWebUrl(p.linkURL)) {
      items.push({ label: 'Open link in new tab', click: () => newTab(p.linkURL, true) });
      items.push({ label: 'Copy link', click: () => clipboard.writeText(p.linkURL) });
    }
    if (p.mediaType === 'image' && isWebUrl(p.srcURL)) {
      items.push({ label: 'Save image...', click: () => wc.downloadURL(p.srcURL) });
    }
    if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' });
    else if (p.selectionText) items.push({ role: 'copy' });
    if (!items.length) {
      items.push({ label: 'Back', click: () => goBack() }, { label: 'Reload', click: () => reload() });
    }
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  if (!background) { activeId = tab.id; settingsOpen = false; }
  refresh();
  if (url) {
    navigate(tab, url);
    if (background) activeTab()?.view.webContents.focus();
  } else {
    focusAddress();
  }
}

function closeTab(id) {
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  const [tab] = tabs.splice(i, 1);
  win.contentView.removeChildView(tab.view);
  tab.view.webContents.close();
  if (activeId === id) activeId = (tabs[i] || tabs[i - 1])?.id ?? null;
  if (!tabs.length) newTab();
  else refresh();
}

function selectTab(id) {
  if (!tabs.some((t) => t.id === id)) return;
  activeId = id;
  settingsOpen = false;
  refresh();
  if (activeTab().url) activeTab().view.webContents.focus();
}

function cycleTab(step) {
  if (!tabs.length) return;
  const i = tabs.findIndex((t) => t.id === activeId);
  selectTab(tabs[(i + step + tabs.length) % tabs.length].id);
}

function focusAddress() {
  if (!unlocked) return;
  win.webContents.focus();
  win.webContents.send('focus-address');
}

function closeSettings() { if (settingsOpen) { settingsOpen = false; refresh(); } }
function goBack() { closeSettings(); activeTab()?.view.webContents.navigationHistory.goBack(); }
function goForward() { closeSettings(); activeTab()?.view.webContents.navigationHistory.goForward(); }
function reload() {
  const tab = activeTab();
  if (!tab || !tab.url) return;
  closeSettings();
  if (tab.error) navigate(tab, tab.url);
  else tab.view.webContents.reload();
}
function zoom(step) {
  const wc = activeTab()?.view.webContents;
  if (wc) wc.setZoomLevel(step === 0 ? 0 : Math.max(-5, Math.min(5, wc.getZoomLevel() + step)));
}

function buildMenu() {
  const key = (label, accelerator, click) => ({ label, accelerator, click });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'editMenu' },
    {
      label: 'Browser',
      submenu: [
        key('New tab', 'Ctrl+T', () => newTab()),
        key('Close tab', 'Ctrl+W', () => { if (unlocked) closeTab(activeId); }),
        key('Next tab', 'Ctrl+Tab', () => cycleTab(1)),
        key('Previous tab', 'Ctrl+Shift+Tab', () => cycleTab(-1)),
        key('Address bar', 'Ctrl+L', focusAddress),
        key('Reload', 'Ctrl+R', reload),
        key('Reload', 'F5', reload),
        key('Back', 'Alt+Left', goBack),
        key('Forward', 'Alt+Right', goForward),
        key('Zoom in', 'Ctrl+=', () => zoom(0.5)),
        key('Zoom out', 'Ctrl+-', () => zoom(-0.5)),
        key('Reset zoom', 'Ctrl+0', () => zoom(0)),
      ],
    },
  ]));
}

// ---------- messages from the toolbar ----------

function handle(channel, fn, needsUnlock = true) {
  ipcMain.handle(channel, (event, arg) => {
    if (!win || event.sender !== win.webContents) return undefined;
    if (needsUnlock && !unlocked) return undefined;
    return fn(arg);
  });
}

handle('init', () => { pushState(); return { hasPassword: !!settings.hash }; }, false);

handle('unlock', (password) => {
  if (unlocked) return { ok: true };
  if (typeof password !== 'string') return { ok: false, message: 'Enter a password.' };
  const wait = Math.ceil((retryAt - Date.now()) / 1000);
  if (wait > 0) return { ok: false, message: `Too many tries. Wait ${wait} seconds.` };

  if (!settings.hash) {
    if (password.length < 4) return { ok: false, message: 'Use at least 4 characters.' };
    settings.salt = crypto.randomBytes(16).toString('hex');
    settings.hash = hashPassword(password, settings.salt).toString('hex');
    saveSettings();
  } else if (!crypto.timingSafeEqual(hashPassword(password, settings.salt), Buffer.from(settings.hash, 'hex'))) {
    failedAttempts++;
    if (failedAttempts >= 5) retryAt = Date.now() + 30000;
    return { ok: false, message: 'Wrong password.' };
  }
  failedAttempts = 0;
  unlocked = true;
  for (const t of tabs) t.view.webContents.setAudioMuted(false);
  if (tabs.length) refresh();
  else newTab();
  if (!startedVpn) { startedVpn = true; if (settings.prefs.autoVpn) connectVpn(); }
  return { ok: true };
}, false);

function lock() {
  if (!unlocked) return;
  unlocked = false;
  settingsOpen = false;
  if (win.isFullScreen()) win.setFullScreen(false);
  for (const t of tabs) t.view.webContents.setAudioMuted(true);
  refresh();
  win.webContents.focus();
}

function registerPanicKey(key) {
  if (globalShortcut.isRegistered(key)) return true;
  if (!globalShortcut.register(key, panic)) return false;
  for (const other of PANIC_KEYS) if (other !== key) globalShortcut.unregister(other);
  return true;
}

function cleanLinks(list) {
  if (!Array.isArray(list) || list.length > 12) return null;
  const links = [];
  for (const item of list) {
    const name = String(item?.name ?? '').trim().slice(0, 30);
    let url = String(item?.url ?? '').trim();
    if (!name || !url) return null;
    if (!isWebUrl(url)) url = 'https://' + url;
    try { url = new URL(url).href; } catch { return null; }
    links.push({ name, url });
  }
  return links;
}

const isSwitch = (v) => typeof v === 'boolean';
const allowedValue = {
  search: (v) => Object.hasOwn(SEARCH, v),
  panicKey: (v) => PANIC_KEYS.includes(v),
  lockAfter: (v) => LOCK_MINUTES.includes(v),
  accent: (v) => ACCENTS.includes(v),
  autoVpn: isSwitch,
  adBlocker: isSwitch,
  animation: isSwitch,
  links: Array.isArray,
};

handle('set-pref', ({ key, value } = {}) => {
  if (!Object.hasOwn(allowedValue, key) || !allowedValue[key](value)) return { ok: false, message: 'That value is not allowed.' };
  if (key === 'links') {
    value = cleanLinks(value);
    if (!value) return { ok: false, message: 'Give every link a name and a web address.' };
  }
  if (key === 'panicKey' && !registerPanicKey(value)) return { ok: false, message: 'Another program already uses that key. Choose a different one.' };
  settings.prefs[key] = value;
  saveSettings();
  if (key === 'adBlocker') {
    if (!value && activeBlocker && blockerState === 'on') activeBlocker.disableBlockingInSession(webSession);
    if (activeBlocker) useBlocker();
    else { blockerState = 'loading'; startBlocker(); }
  }
  pushState();
  return { ok: true };
});

handle('change-password', ({ current, next } = {}) => {
  if (typeof current !== 'string' || typeof next !== 'string') return { ok: false, message: 'Fill in both passwords.' };
  const wait = Math.ceil((retryAt - Date.now()) / 1000);
  if (wait > 0) return { ok: false, message: `Too many tries. Wait ${wait} seconds.` };
  if (!crypto.timingSafeEqual(hashPassword(current, settings.salt), Buffer.from(settings.hash, 'hex'))) {
    failedAttempts++;
    if (failedAttempts >= 5) retryAt = Date.now() + 30000;
    return { ok: false, message: 'The current password is wrong.' };
  }
  if (next.length < 4) return { ok: false, message: 'Use at least 4 characters.' };
  failedAttempts = 0;
  settings.salt = crypto.randomBytes(16).toString('hex');
  settings.hash = hashPassword(next, settings.salt).toString('hex');
  saveSettings();
  return { ok: true };
});

handle('open-settings', (open) => {
  settingsOpen = !!open;
  refresh();
  if (settingsOpen) win.webContents.focus();
});
handle('lock', lock);

handle('go', (text) => {
  const url = typeof text === 'string' && toUrl(text);
  if (url) navigate(activeTab(), url);
});
handle('new-tab', () => newTab());
handle('close-tab', closeTab);
handle('select-tab', selectTab);
handle('back', goBack);
handle('forward', goForward);
handle('reload', reload);
handle('panic', panic);
// Connected or connecting: a click turns it off. Otherwise a click connects.
handle('toggle-vpn', () => (settings.vpn && (vpnUp || vpnStep === 'connecting') ? disconnectVpn() : connectVpn()));
handle('vpn-off', disconnectVpn);
async function pickPsiphon() {
  const picked = await dialog.showOpenDialog(win, {
    title: 'Choose the Psiphon program',
    properties: ['openFile'],
    filters: [{ name: 'Psiphon', extensions: ['exe'] }],
  });
  if (picked.canceled) return false;
  settings.psiphon = picked.filePaths[0];
  saveSettings();
  pushState();
  return true;
}
handle('pick-psiphon', pickPsiphon);
handle('find-psiphon', async () => { if (await pickPsiphon()) await connectVpn(); });
handle('get-psiphon', async () => {
  await disconnectVpn();
  navigate(activeTab(), PSIPHON_PAGE);
});
handle('get-update', () => { if (newVersion) newTab(`https://github.com/${repository}/releases/latest`); });

// ---------- start ----------

if (!app.requestSingleInstanceLock()) {
  try { fs.rmSync(runDir, { recursive: true, force: true }); } catch { /* next start */ }
  app.exit(0);
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('before-quit', scheduleCleanup);
  app.on('window-all-closed', () => app.quit());

  app.whenReady().then(async () => {
    removeOldRuns();
    loadSettings();
    settings.prefs = { ...DEFAULT_PREFS, ...settings.prefs };

    // No "persist:" prefix, so cookies, storage and cache stay in memory.
    webSession = session.fromPartition('private', { cache: false });
    webSession.setUserAgent(webSession.getUserAgent()
      .replace(/\s(?:Electron|void-browser|Void)\/\S+/gi, ''));
    webSession.setSpellCheckerEnabled(false);
    const allowed = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write']);
    webSession.setPermissionRequestHandler((_wc, permission, cb) => cb(allowed.has(permission)));
    webSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));

    nativeTheme.themeSource = 'dark'; // dark menus, and sites that offer a dark version use it
    buildMenu();
    win = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 640,
      minHeight: 420,
      title: 'Void',
      icon: path.join(__dirname, 'logo.ico'),
      backgroundColor: '#050505',
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#00000000', symbolColor: '#dddddd', height: 43 },
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        partition: 'toolbar',
        sandbox: true,
        contextIsolation: true,
        spellcheck: false,
      },
    });
    win.setMenuBarVisibility(false);
    win.on('page-title-updated', (e) => e.preventDefault()); // never show site names in the taskbar
    win.on('resize', layout);
    win.on('enter-full-screen', layout);
    win.on('leave-full-screen', layout);
    win.on('closed', () => { win = null; });
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

    if (!registerPanicKey(settings.prefs.panicKey)) console.error('panic key is taken by another app');

    await updateProxy(); // must finish before anything can load
    await win.loadFile(path.join(__dirname, 'index.html'));
    startBlocker();
    setInterval(() => {
      updateProxy();
      checkForUpdate();
      if (settings.prefs.lockAfter && powerMonitor.getSystemIdleTime() >= settings.prefs.lockAfter * 60) lock();
      if (blockerState === 'off' && (!settings.vpn || vpnUp)) { blockerState = 'loading'; startBlocker(); }
    }, 3000);
  }).catch((err) => {
    require('electron').dialog.showErrorBox('Void could not start', String(err.message || err));
    app.exit(1);
  });
}
