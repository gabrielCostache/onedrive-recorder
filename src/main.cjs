const { app, BrowserWindow, ipcMain, desktopCapturer, session, shell, dialog, protocol, powerSaveBlocker, clipboard } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { recordingFileName, rebaseRecordings, verifyWritableFolder } = require('./local-storage.cjs');
const onedrive = require('./onedrive.cjs');
const { makeSeekable, parseRange } = require('./webm-seekable.cjs');
const { createOverlays } = require('./overlays.cjs');

const legacyUserDataDir = app.getPath('userData');
const stableUserDataDir = path.join(app.getPath('appData'), 'OneDrive Recorder');
if (path.resolve(legacyUserDataDir) !== path.resolve(stableUserDataDir)) app.setPath('userData', stableUserDataDir);
// The portable exe starts slowly, so repeated double-clicks are likely; two copies would overwrite the library.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => { if (win && !win.isDestroyed() && !active) { if (win.isMinimized()) win.restore(); win.focus(); } });

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }, { scheme: 'recording', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }]);
let win, dataDir, config = {}, library = [], destinationPath = '', starting = false, active, captureSource, recordingSource, linking = false, startupNotice = '';
const page = 'app://recorder/index.html';
const vendorDir = path.dirname(require.resolve('@mediapipe/tasks-vision'));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.tflite': 'application/octet-stream' };

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
function saveJSON(name, value) {
  const destination = path.join(dataDir, name);
  fs.writeFileSync(destination + '.tmp', JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(destination + '.tmp', destination);
}
const overlays = createOverlays((channel, value) => send(channel, value));
function saveLibrary() { saveJSON('library.json', library); }
function send(channel, value) { if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, value); }
function publicState() {
  return { ready: Boolean(destinationPath), destinationPath, notice: startupNotice, autoLink: Boolean(config.autoLink), personalFolder: Boolean(onedrive.detectPersonalFolder()),
    recordings: library.map(item => ({ id: item.id, title: item.title, createdAt: item.createdAt,
      status: item.status, duration: item.duration, bytes: item.bytes, fileName: item.fileName,
      synced: Boolean(item.synced), seekable: Boolean(item.seekable), linkable: Boolean(item.fileName) && item.status === 'ready' && onedrive.isManaged(fileOf(item)),
      legacy: !item.fileName })) };
}
function requireReady() {
  if (!destinationPath) throw new Error('Alege mai întâi folderul OneDrive sincronizat pe acest calculator.');
  try {
    if (!fs.statSync(destinationPath).isDirectory()) throw new Error();
  } catch { throw new Error('Folderul OneDrive ales nu mai este disponibil. Alege-l din nou; videoclipurile salvate rămân în bibliotecă.'); }
}
function fileOf(item) { return item.path; }
function record(id) {
  const item = library.find(row => row.id === id);
  if (!item) throw new Error('Înregistrare inexistentă.');
  return item;
}
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    const contents = win?.webContents;
    if (!contents || contents.isDestroyed() || event.sender.id !== contents.id) {
      try { fs.appendFileSync(path.join(dataDir, 'ipc-errors.log'), `${new Date().toISOString()} ${channel}: sender-webcontents-mismatch\n`, { mode: 0o600 }); } catch {}
      throw new Error('Cerere neautorizată.');
    }
    return fn(...args);
  });
}

async function setDestination(folder) {
  const selected = await verifyWritableFolder(folder);
  if (await rebaseRecordings(library, config.destinationPath, selected)) saveLibrary();
  destinationPath = selected;
  config.destinationPath = selected;
  saveJSON('config.json', config);
  startupNotice = '';
  deliverStaged();
}
async function usePersonalOneDrive() {
  const root = onedrive.detectPersonalFolder();
  if (!root) throw new Error('Nu am găsit OneDrive personal pe acest calculator. Autentifică-te în aplicația OneDrive sau alege folderul manual.');
  const folder = path.join(root, 'OneDrive Recorder');
  await fsp.mkdir(folder, { recursive: true });
  await setDestination(folder);
}
// Recordings are written outside OneDrive and moved in complete, so half-written files are never uploaded.
const stagingDir = () => path.join(dataDir, 'staging');
const isStaged = item => Boolean(item.fileName) && path.dirname(item.path) === stagingDir();
// Overwrites in place so OneDrive keeps the same item and existing links. The complete repaired copy is
// removed only afterwards; if the PC stops midway, the next start finishes the job.
const repairedFile = item => path.join(stagingDir(), item.id + '.repaired');
async function applyRepaired(item) {
  const repaired = repairedFile(item);
  await fsp.copyFile(repaired, item.path);
  if ((await fsp.stat(item.path)).size !== (await fsp.stat(repaired)).size) throw new Error('Copierea clipului reparat nu s-a încheiat. Reîncearcă.');
  item.bytes = (await fsp.stat(item.path)).size;
  item.seekable = true;
  saveLibrary();
  await fsp.rm(repaired, { force: true });
}
let working = 0;
const indexing = new Set();
async function index(item) {
  if (item.seekable || indexing.has(item.id)) return;
  indexing.add(item.id); working++;
  try {
    if (fs.existsSync(repairedFile(item))) return await applyRepaired(item);
    const temporary = path.join(stagingDir(), item.id + '.seek');
    await fsp.rm(temporary, { force: true });
    // false means the file already carries an index
    if (await makeSeekable(item.path, temporary)) {
      if (isStaged(item)) { await fsp.rename(temporary, item.path); item.bytes = (await fsp.stat(item.path)).size; }
      else { await fsp.rename(temporary, repairedFile(item)); await applyRepaired(item); }
    }
    item.seekable = true;
  } finally { indexing.delete(item.id); working--; }
}
async function deliver(item) {
  try { await index(item); } catch {} // an unindexed video is still worth delivering
  const target = path.join(destinationPath, item.fileName);
  if (fs.existsSync(target)) throw new Error('Există deja un fișier cu acest nume în folderul ales.');
  try { await fsp.rename(item.path, target); }
  catch (error) {
    if (error.code !== 'EXDEV') throw error;
    const partial = path.join(destinationPath, '~' + item.id + '.tmp');
    try { await fsp.copyFile(item.path, partial); await fsp.rename(partial, target); }
    catch (failure) { await fsp.rm(partial, { force: true }).catch(() => {}); throw failure; }
    await fsp.rm(item.path, { force: true }).catch(() => {});
  }
  item.path = target;
}
async function deliverStaged() {
  for (const item of [...library]) {
    if (active?.item === item || indexing.has(item.id)) continue;
    try {
      if (fs.existsSync(repairedFile(item)) && !isStaged(item) && fs.existsSync(item.path)) await index(item);
      if (!isStaged(item) || !fs.existsSync(item.path)) continue;
      await deliver(item); saveLibrary(); trackSync(item);
    } catch {}
  }
  send('state-changed', publicState());
}
// Long videos on slow connections upload for hours, so the wait ends only when OneDrive finishes or the file is gone.
const syncing = new Map();
function waitSynced(item) {
  if (!syncing.has(item.id)) syncing.set(item.id, onedrive.waitUntilSynced(fileOf(item), 86400).then(synced => {
    if (synced && library.includes(item)) { item.synced = true; saveLibrary(); send('state-changed', publicState()); }
    return synced;
  }).finally(() => syncing.delete(item.id)));
  return syncing.get(item.id);
}
function trackSync(item) {
  if (!item.synced && !isStaged(item) && onedrive.isManaged(fileOf(item))) waitSynced(item).catch(() => {});
}
async function shareLink(item) {
  if (isStaged(item) || !onedrive.isManaged(fileOf(item))) throw new Error('Linkul direct este disponibil pentru clipurile aflate în folderul OneDrive.');
  if (!fs.existsSync(fileOf(item))) throw new Error('Fișierul nu mai există în folderul OneDrive ales.');
  if (!item.synced && !await waitSynced(item)) throw new Error('OneDrive nu a terminat de încărcat clipul. Verifică dacă sincronizarea rulează și reîncearcă.');
  if (linking) throw new Error('Se creează deja un link. Așteaptă câteva secunde.');
  linking = true;
  try { return await onedrive.copyLink(fileOf(item), clipboard); } finally { linking = false; }
}
const RESERVE = 300 * 1024 * 1024;
const freeSpace = folder => { const disk = fs.statfsSync(folder); return disk.bavail * disk.bsize; };
// A recording on another drive than OneDrive has to fit there as well.
function spaceLow(bytes) {
  const sameDrive = fs.statSync(stagingDir()).dev === fs.statSync(destinationPath).dev;
  return freeSpace(stagingDir()) < RESERVE || (!sameDrive && freeSpace(destinationPath) < bytes + RESERVE);
}

handle('state', () => publicState());
handle('use-onedrive', async () => {
  if (active || starting) throw new Error('Oprește înregistrarea înainte de a schimba folderul.');
  await usePersonalOneDrive();
  return publicState();
});
handle('set-auto-link', value => { config.autoLink = Boolean(value); saveJSON('config.json', config); });
handle('repair', async id => {
  const item = record(id);
  if (active || starting) throw new Error('Oprește înregistrarea înainte de reparare.');
  if (!fs.existsSync(fileOf(item))) throw new Error('Fișierul nu mai există în folderul OneDrive ales.');
  fs.mkdirSync(stagingDir(), { recursive: true });
  if (indexing.has(item.id)) throw new Error('Clipul este deja în curs de reparare.');
  await index(item);
  saveLibrary();
  return publicState();
});
handle('copy-link', id => shareLink(record(id)));
handle('camera-style', value => overlays.setStyle(value));
handle('bubble', (visible, deviceId, style) => { if (visible) overlays.showBubble(String(deviceId || ''), style); else overlays.closeBubble(); });
handle('countdown', () => { win.minimize(); return overlays.runCountdown(overlays.displayOf(recordingSource)); });
handle('controls', visible => {
  if (visible) return overlays.showControls(overlays.displayOf(recordingSource), Boolean(recordingSource?.id.startsWith('screen:')));
  overlays.hideControls(); overlays.cancelCountdown();
  if (win.isMinimized()) win.restore();
});
handle('controls-state', value => overlays.update({ time: String(value?.time || ''), paused: Boolean(value?.paused) }));
handle('camera-only', () => { recordingSource = undefined; });
handle('choose-folder', async () => {
  if (active || starting) throw new Error('Oprește înregistrarea înainte de a schimba folderul.');
  const result = await dialog.showOpenDialog(win, { title: 'Alege folderul OneDrive sincronizat', properties: ['openDirectory', 'createDirectory'] });
  if (result.canceled || !result.filePaths[0]) return publicState();
  await setDestination(result.filePaths[0]);
  return publicState();
});
handle('sources', async () => {
  requireReady();
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
  win.captureSources = sources;
  return sources.map(source => ({ id: source.id, name: source.name, thumbnail: source.thumbnail.toDataURL() }));
});
handle('select-source', id => {
  requireReady();
  captureSource = win.captureSources?.find(source => source.id === id);
  if (!captureSource) throw new Error('Selectează din nou ecranul sau fereastra.');
  recordingSource = captureSource;
  overlays.prepare(captureSource);
});
handle('record-start', async title => {
  requireReady();
  if (active || starting) throw new Error('Există deja o înregistrare activă.');
  fs.mkdirSync(stagingDir(), { recursive: true });
  if (spaceLow(RESERVE)) throw new Error('Spațiu insuficient pe disc. O oră de filmare ocupă până la 2 GB, plus încă pe atât, temporar, la finalizare.');
  starting = true;
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const fileName = recordingFileName(title, createdAt, id);
  const item = { id, title: String(title || 'Înregistrare').trim().slice(0, 120) || 'Înregistrare', createdAt,
    status: 'recording', duration: 0, bytes: 0, fileName, path: path.join(stagingDir(), fileName) };
  try {
    const file = await fsp.open(fileOf(item), 'wx', 0o600);
    active = { item, file, queue: Promise.resolve(), failure: null, blocker: powerSaveBlocker.start('prevent-display-sleep') };
    library.unshift(item);
    try { saveLibrary(); }
    catch (error) { library.shift(); await file.close(); powerSaveBlocker.stop(active.blocker); active = undefined; await fsp.rm(item.path, { force: true }); throw error; }
    return item.id;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EACCES' || error.code === 'EPERM') throw new Error('Nu putem crea fișierul în folderul ales. Verifică dacă folderul OneDrive este disponibil și permite scrierea.');
    throw error;
  } finally { starting = false; }
});
handle('record-chunk', (id, bytes) => {
  if (!active || active.item.id !== id || !(bytes instanceof Uint8Array) || bytes.byteLength > 32 * 1024 * 1024) throw new Error('Fragment de înregistrare invalid.');
  const current = active;
  current.queue = current.queue.then(async () => {
    if (current.failure) throw current.failure;
    const buffer = Buffer.from(bytes);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesWritten } = await current.file.write(buffer, offset, buffer.length - offset);
      if (!bytesWritten) throw new Error('Nu s-a putut scrie pe disc.');
      offset += bytesWritten;
    }
    current.item.bytes += bytes.length;
    if (!current.lowSpace && Date.now() - (current.checked || 0) > 10000) {
      current.checked = Date.now();
      let low = false;
      try { low = spaceLow(current.item.bytes); } catch {}
      if (low) { current.lowSpace = true; send('low-space'); } // stop while there is room to save properly
    }
  });
  return current.queue.catch(error => { current.failure = error; throw error; });
});
handle('record-finish', async (id, duration, interrupted = false) => {
  if (!active || active.item.id !== id) throw new Error('Înregistrare inactivă.');
  const current = active;
  try { await current.queue; } catch (error) { current.failure = error; }
  try { await current.file.sync(); } catch (error) { current.failure = error; }
  try { await current.file.close(); } catch (error) { current.failure = error; }
  powerSaveBlocker.stop(current.blocker);
  current.item.status = current.failure || interrupted || !current.item.bytes ? 'interrupted' : 'ready';
  current.item.duration = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  let undelivered;
  try { await deliver(current.item); } catch (error) { undelivered = error; }
  active = undefined;
  saveLibrary();
  trackSync(current.item);
  if (current.failure) throw new Error('Scrierea a eșuat; fișierul parțial a fost păstrat.');
  if (undelivered) throw new Error('Clipul este salvat pe acest calculator, dar nu a putut fi mutat în folderul ales. Se reîncearcă la următoarea pornire.');
  return publicState();
});
handle('record-discard', async id => {
  if (!active || active.item.id !== id) throw new Error('Înregistrare inactivă.');
  const current = active;
  await current.queue.catch(() => {});
  await current.file.close().catch(() => {});
  powerSaveBlocker.stop(current.blocker);
  active = undefined;
  library = library.filter(item => item !== current.item);
  saveLibrary();
  await fsp.rm(current.item.path, { force: true });
  return publicState();
});
handle('show-file', id => {
  const item = record(id);
  if (!fs.existsSync(fileOf(item))) throw new Error('Fișierul nu mai există în folderul OneDrive ales.');
  shell.showItemInFolder(fileOf(item));
});
handle('share-file', id => {
  const item = record(id);
  if (!fs.existsSync(fileOf(item))) throw new Error('Fișierul nu mai există în folderul OneDrive ales.');
  shell.showItemInFolder(fileOf(item));
  return true;
});
handle('open-folder', async () => {
  requireReady();
  const result = await shell.openPath(destinationPath);
  if (result) throw new Error('Folderul nu s-a putut deschide: ' + result);
  return true;
});

function createWindow() {
  win = new BrowserWindow({ width: 1220, height: 820, minWidth: 950, minHeight: 700, backgroundColor: '#f5f5f2',
    icon: path.join(__dirname, 'french-bulldog-camera.png'),
    title: 'OneDrive Recorder', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('render-process-gone', async () => {
    const interrupted = active;
    overlays.destroy();
    if (interrupted) {
      await interrupted.queue.catch(() => {});
      await interrupted.file.close().catch(() => {});
      powerSaveBlocker.stop(interrupted.blocker);
      interrupted.item.status = 'interrupted'; active = undefined;
      try { saveLibrary(); await deliverStaged(); } catch {}
    }
    startupNotice = 'Interfața s-a închis neașteptat. Fișierul parțial a fost păstrat.';
    if (win && !win.isDestroyed()) {
      const crashedWindow = win;
      createWindow();
      crashedWindow.destroy();
    }
  });
  win.on('close', event => {
    if (working && !active && !starting) {
      event.preventDefault();
      dialog.showMessageBoxSync(win, { type: 'info', message: 'Se finalizează un clip.', detail: 'Așteaptă câteva secunde, apoi închide aplicația.' });
      return;
    }
    if (active || starting) {
      event.preventDefault();
      dialog.showMessageBoxSync(win, { type: 'info', message: 'Înregistrarea este în curs.', detail: 'Oprește înregistrarea înainte de a închide aplicația.' });
    }
  });
  const created = win;
  win.on('closed', () => { if (win === created) overlays.destroy(); });
  win.loadURL(page);
}

app.whenReady().then(async () => {
  dataDir = app.getPath('userData');
  fs.mkdirSync(dataDir, { recursive: true });
  if (path.resolve(legacyUserDataDir) !== path.resolve(dataDir) && fs.existsSync(legacyUserDataDir)) {
    for (const name of ['config.json', 'library.json']) {
      const oldFile = path.join(legacyUserDataDir, name);
      const newFile = path.join(dataDir, name);
      try { fs.copyFileSync(oldFile, newFile, fs.constants.COPYFILE_EXCL); } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'EEXIST') throw error; }
    }
  }
  config = readJSON(path.join(dataDir, 'config.json'), {});
  library = readJSON(path.join(dataDir, 'library.json'), []);
  for (const item of library) {
    if (!item.path && item.id) item.path = path.join(dataDir, 'recordings', item.id + '.webm');
    if (item.status === 'recording') {
      item.status = 'interrupted';
      try { item.bytes = fs.statSync(fileOf(item)).size; } catch {}
    }
  }
  saveLibrary();
  if (config.destinationPath) {
    try { destinationPath = await verifyWritableFolder(config.destinationPath); }
    catch { startupNotice = 'Folderul OneDrive salvat nu este disponibil. Alege-l din nou; videoclipurile existente nu au fost mutate.'; }
  }
  if (!config.destinationPath && onedrive.detectPersonalFolder()) {
    try { await usePersonalOneDrive(); } catch {} // onboarding lets the user choose instead
  }
  // Refreshes recent badges without starting one helper process per old recording.
  for (const item of library.filter(row => row.status === 'ready' && !row.synced).slice(0, 5)) trackSync(item);
  protocol.handle('app', async request => {
    const url = new URL(request.url);
    const name = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const vendor = name.startsWith('vendor/');
    const root = vendor ? vendorDir : __dirname, file = path.join(root, vendor ? name.slice(7) : name);
    const type = MIME[path.extname(file)];
    if (url.host !== 'recorder' || !type || !onedrive.isInside(root, file)) return new Response('', { status: 404 });
    try { return new Response(await fsp.readFile(file), { headers: { 'content-type': type } }); }
    catch { return new Response('', { status: 404 }); }
  });
  protocol.handle('recording', request => {
    try {
      const url = new URL(request.url);
      if (url.host !== 'local' || !['GET', 'HEAD'].includes(request.method)) return new Response('', { status: 403 });
      const item = record(url.pathname.slice(1));
      const size = fs.statSync(fileOf(item)).size, range = parseRange(request.headers.get('range'), size);
      if (range === false) return new Response('', { status: 416, headers: { 'content-range': 'bytes */' + size } });
      const { start, end } = range || { start: 0, end: size - 1 };
      const headers = { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': String(end - start + 1) };
      if (range) headers['content-range'] = `bytes ${start}-${end}/${size}`;
      const body = request.method === 'HEAD' || !size ? null : Readable.toWeb(fs.createReadStream(fileOf(item), { start, end }));
      return new Response(body, { status: range ? 206 : 200, headers });
    } catch { return new Response('', { status: 404 }); }
  });
  const allowed = (contents, permission) => (contents === win?.webContents && ['media', 'display-capture'].includes(permission)) || (permission === 'media' && overlays.ownsCamera(contents));
  session.defaultSession.setPermissionCheckHandler((contents, permission) => allowed(contents, permission));
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => callback(allowed(contents, permission)));
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    if (request.frame !== win?.webContents.mainFrame || !captureSource) return callback({});
    const source = captureSource; captureSource = undefined;
    callback({ video: source });
  });
  createWindow();
  if (destinationPath) deliverStaged(); // a long interrupted video must not delay the window
  const { globalShortcut } = require('electron');
  globalShortcut.register('CommandOrControl+Shift+X', () => send('stop-recording'));
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch(error => { dialog.showErrorBox('Aplicația nu poate porni', error.message); app.quit(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('will-quit', () => require('electron').globalShortcut.unregisterAll());
