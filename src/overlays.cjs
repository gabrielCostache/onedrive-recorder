// Floating windows: webcam bubble, control bar, countdown and on-screen highlights.
const { BrowserWindow, ipcMain, screen, globalShortcut } = require('electron');
const path = require('node:path');
const ASPECT = { circle: 1, square: 1, free: 16 / 9 };
const BACKGROUNDS = ['normal', 'blur', 'removed'];
const TOOLS = ['halo', 'spot', 'box', 'pen'];
const MARGIN = 28, MIN = 110;

function cleanStyle(value) {
  return { shape: Object.hasOwn(ASPECT, value?.shape) ? value.shape : 'circle', background: BACKGROUNDS.includes(value?.background) ? value.background : 'normal' };
}
// Keeps the size sane and the whole bubble on its display. Pure, so it can be tested.
function fitBubble({ x, y, height }, aspect, area) {
  const h = Math.round(Math.max(MIN, Math.min(height, area.height * .9, area.width / aspect * .9))), w = Math.round(h * aspect);
  return { x: Math.round(Math.min(Math.max(x, area.x), area.x + area.width - w)), y: Math.round(Math.min(Math.max(y, area.y), area.y + area.height - h)), width: w, height: h };
}

function createOverlays(send) {
  let bubble, controls, countdown, highlight, bounds, drag, cursorTimer, tool = '', protect = false;
  let style = cleanStyle(), height = 240;
  const alive = window => Boolean(window) && !window.isDestroyed();
  const owns = (window, event) => alive(window) && event.sender.id === window.webContents.id;
  const push = (window, value) => { if (alive(window)) window.webContents.send('overlay-state', value); };

  function open(mode, frame, query = {}) {
    const window = new BrowserWindow({ ...frame, frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false,
      fullscreenable: false, skipTaskbar: true, hasShadow: false, show: false, focusable: mode === 'bubble' || mode === 'controls', title: 'Recorder',
      webPreferences: { preload: path.join(__dirname, 'overlay-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    window.setAlwaysOnTop(true, 'screen-saver');
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.once('ready-to-show', () => { if (alive(window)) { window.showInactive(); raise(); } });
    // Choices made while the page was loading would otherwise be lost (e.g. "remove background").
    window.webContents.once('did-finish-load', () => push(window, mode === 'bubble' ? style : mode === 'countdown' ? {} : { tool }));
    window.loadURL('app://recorder/overlay.html?' + new URLSearchParams({ mode, ...query })).catch(() => {});
    return window;
  }
  // The highlight layer covers the screen, so the bubble and the bar must stay above it.
  function raise() { for (const window of [bubble, controls]) if (alive(window) && window.isVisible()) window.moveTop(); }
  function displayOf(source) { return screen.getAllDisplays().find(display => String(display.id) === source?.display_id); }
  function currentDisplay() { return alive(bubble) ? screen.getDisplayMatching(bounds) : screen.getPrimaryDisplay(); }

  function report() {
    if (!alive(bubble)) return send('bubble-state', null);
    const area = screen.getDisplayMatching(bounds).bounds;
    send('bubble-state', { x: (bounds.x - area.x) / Math.max(1, area.width - bounds.width), y: (bounds.y - area.y) / Math.max(1, area.height - bounds.height),
      size: bounds.height / area.height, aspect: bounds.width / bounds.height });
  }
  function place(x, y, nextHeight, area) {
    bounds = fitBubble({ x, y, height: nextHeight }, ASPECT[style.shape], area);
    height = bounds.height;
    bubble.setBounds(bounds);
    report();
  }
  function closeBubble() { if (alive(bubble)) bubble.destroy(); bubble = undefined; drag = undefined; report(); }
  function showBubble(deviceId, nextStyle) {
    const area = currentDisplay().workArea, previous = alive(bubble) && bounds;
    closeBubble();
    style = cleanStyle(nextStyle);
    bounds = fitBubble({ x: previous ? previous.x : area.x + MARGIN, y: previous ? previous.y : area.y + area.height - height - MARGIN, height }, ASPECT[style.shape], area);
    bubble = open('bubble', bounds, { device: deviceId, ...style });
    bubble.setContentProtection(protect);
    report();
  }
  function setStyle(value) {
    style = cleanStyle(value);
    if (!alive(bubble)) return;
    place(bounds.x, bounds.y, height, screen.getDisplayMatching(bounds).bounds);
    push(bubble, style);
  }
  // Screen recordings capture the real bubble. Window recordings composite it into the video.
  function prepare(source) {
    protect = !source.id.startsWith('screen:');
    if (!alive(bubble)) return;
    bubble.setContentProtection(protect);
    const target = displayOf(source);
    if (target && screen.getDisplayMatching(bounds).id !== target.id) place(target.workArea.x + MARGIN, target.workArea.y + target.workArea.height - height - MARGIN, height, target.workArea);
  }

  function setTool(next) {
    if (!alive(highlight)) return;
    const clear = next === '';
    tool = next === tool ? '' : next;
    highlight.setIgnoreMouseEvents(!['box', 'pen'].includes(tool));
    push(highlight, { tool, clear });
    push(controls, { tool });
    clearInterval(cursorTimer);
    if (['halo', 'spot'].includes(tool)) {
      let last = '';
      cursorTimer = setInterval(() => {
        if (!alive(highlight)) return clearInterval(cursorTimer);
        const point = screen.getCursorScreenPoint(), frame = highlight.getBounds(), key = point.x + ',' + point.y;
        if (key === last) return;
        last = key;
        push(highlight, { cursor: { x: point.x - frame.x, y: point.y - frame.y } });
      }, 16);
    }
    raise();
  }
  const shortcuts = [...TOOLS.map((name, index) => ['Alt+Shift+' + (index + 1), name]), ['Alt+Shift+0', '']];
  function showControls(display, withTools) {
    hideControls();
    const target = display || currentDisplay(), area = target.workArea, width = withTools ? 720 : 350;
    if (withTools) {
      highlight = open('highlight', target.bounds);
      highlight.setIgnoreMouseEvents(true);
      for (const [key, name] of shortcuts) globalShortcut.register(key, () => setTool(name));
    }
    controls = open('controls', { x: Math.round(area.x + (area.width - width) / 2), y: area.y + area.height - 84, width, height: 64 }, { tools: withTools ? '1' : '0' });
    controls.setContentProtection(true);
  }
  function hideControls() {
    clearInterval(cursorTimer); tool = '';
    for (const [key] of shortcuts) globalShortcut.unregister(key);
    if (alive(highlight)) highlight.destroy();
    if (alive(controls)) controls.destroy();
    highlight = controls = undefined;
  }
  function runCountdown(display) {
    cancelCountdown();
    const window = countdown = open('countdown', (display || currentDisplay()).bounds);
    window.setContentProtection(true);
    window.setIgnoreMouseEvents(true);
    return new Promise(resolve => {
      const timer = setTimeout(() => window.destroy(), 3200);
      window.once('closed', () => {
        clearTimeout(timer);
        const completed = countdown === window;
        if (completed) countdown = undefined;
        resolve(completed);
      });
    });
  }
  function cancelCountdown() { const window = countdown; countdown = undefined; if (alive(window)) window.destroy(); }

  const on = (channel, window, fn) => ipcMain.on(channel, (event, value) => { if (owns(window(), event)) fn(value); });
  on('overlay-drag', () => bubble, phase => {
    const cursor = screen.getCursorScreenPoint(), area = screen.getDisplayNearestPoint(cursor).bounds;
    if (phase === 'start-move' || phase === 'start-resize') drag = { cursor, bounds };
    else if (phase === 'move' && drag) place(drag.bounds.x + cursor.x - drag.cursor.x, drag.bounds.y + cursor.y - drag.cursor.y, height, area);
    else if (phase === 'resize' && drag) { // handle is top-right: the bottom-left corner stays put
      const own = screen.getDisplayMatching(drag.bounds).bounds;
      const delta = Math.max((cursor.x - drag.cursor.x) / ASPECT[style.shape], drag.cursor.y - cursor.y);
      const next = fitBubble({ x: 0, y: 0, height: drag.bounds.height + delta }, ASPECT[style.shape], own).height;
      place(drag.bounds.x, drag.bounds.y + drag.bounds.height - next, next, own);
    } else if (phase === 'grow' || phase === 'shrink') {
      const own = screen.getDisplayMatching(bounds).bounds, next = height * (phase === 'grow' ? 1.08 : 1 / 1.08);
      place(bounds.x + (bounds.width - next * ASPECT[style.shape]) / 2, bounds.y + (bounds.height - next) / 2, next, own);
    } else if (phase === 'end') drag = undefined;
  });
  on('overlay-option', () => bubble, value => { const next = cleanStyle({ ...style, ...value }); setStyle(next); send('camera-style', next); });
  on('overlay-close', () => bubble, () => { closeBubble(); send('bubble-closed', ''); });
  on('overlay-error', () => bubble, text => { closeBubble(); send('bubble-closed', String(text).slice(0, 300)); });
  on('overlay-warn', () => bubble, text => send('camera-warning', String(text).slice(0, 300)));
  on('overlay-action', () => controls, action => { if (['stop', 'pause', 'restart', 'discard'].includes(action)) send('control-action', action); });
  on('overlay-tool', () => controls, name => { if (name === '' || TOOLS.includes(name)) setTool(name); });

  return {
    showBubble, closeBubble, setStyle, prepare, showControls, hideControls, runCountdown, cancelCountdown, displayOf,
    update: state => push(controls, state),
    ownsCamera: contents => Boolean(contents) && alive(bubble) && contents === bubble.webContents,
    destroy: () => { closeBubble(); hideControls(); cancelCountdown(); }
  };
}
module.exports = { createOverlays, cleanStyle, fitBubble };
