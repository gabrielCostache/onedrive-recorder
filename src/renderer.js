const api = window.recorder;
const $ = id => document.getElementById(id);
let state, source, mediaRecorder, streams = [], activeId, saving = Promise.resolve(), writeError,
  startedAt = 0, pausedAt = 0, pausedMs = 0, timer, busyRecording = false;
let showSetup = false;
let mode = 'screen', bubbleState = null, afterStop = 'save', countingDown = false, cancelled = false, compositor, recordTracks = [];
let cameraStyle = { shape: 'circle', background: 'normal' };
function remember(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} }
function recall(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
if (['both', 'screen', 'camera'].includes(recall('mode'))) mode = recall('mode');
cameraStyle = { ...cameraStyle, ...recall('cameraStyle') };

function message(text, error = false) {
  const modal = document.querySelector('dialog[open]');
  if (modal && error) {
    let alert = modal.querySelector('.inline-error');
    if (!alert) { alert = document.createElement('p'); alert.className = 'inline-error'; alert.setAttribute('role', 'alert'); modal.append(alert); }
    alert.textContent = text; alert.hidden = false; return;
  }
  $('status').textContent = text; $('status').classList.toggle('error', error); $('status').hidden = false;
  clearTimeout(message.timeout); message.timeout = setTimeout(() => $('status').hidden = true, error ? 14000 : 7000);
}
function fail(error) { message(error.message?.replace(/^Error invoking remote method '[^']+': Error: /, '') || String(error), true); }
function duration(seconds) { return Math.floor(seconds / 60).toString().padStart(2, '0') + ':' + Math.floor(seconds % 60).toString().padStart(2, '0'); }
function elapsed() { return (performance.now() - startedAt - pausedMs - (pausedAt ? performance.now() - pausedAt : 0)) / 1000; }
function button(text, action, className = 'secondary') {
  const element = document.createElement('button'); element.textContent = text; element.className = className;
  element.onclick = async () => { element.disabled = true; try { await action(); } catch (error) { fail(error); } finally { element.disabled = false; } };
  return element;
}
function render() {
  const setupVisible = (!state.ready || showSetup) && !busyRecording;
  $('onboarding').hidden = !setupVisible; $('workspace').hidden = setupVisible;
  $('setup-heading').textContent = state.ready ? 'Folderul tău OneDrive' : 'Alege folderul OneDrive sincronizat';
  $('setup-description').textContent = 'Alege folderul OneDrive disponibil pe acest calculator. Recorder salvează videoclipurile aici, iar aplicația OneDrive le sincronizează.';
  $('destination-name').textContent = state.destinationPath || 'Niciun folder selectat';
  $('setup-return').hidden = !state.ready;
  $('use-onedrive').hidden = !state.personalFolder;
  $('auto-link').checked = state.autoLink;
  $('setup-open-folder').hidden = !state.ready;
  $('setup-error').hidden = !state.notice;
  if (state.notice) $('setup-error').textContent = state.notice;
  $('workspace-destination').textContent = state.ready ? 'Salvare directă în ' + state.destinationPath + '. Sincronizarea este gestionată de OneDrive.' : 'Alege un folder OneDrive sincronizat.';
  $('count').textContent = state.recordings.length;
  $('library-total').textContent = state.recordings.length + (state.recordings.length === 1 ? ' videoclip' : ' videoclipuri');
  $('recordings').replaceChildren();
  if (!state.recordings.length) {
    const empty = document.createElement('div'); empty.className = 'empty';
    const title = document.createElement('strong'); title.textContent = 'Prima ta înregistrare începe aici.';
    empty.append(title, 'Alege un ecran, apasă Începe și spune ce ai de spus.'); $('recordings').append(empty);
  }
  for (const item of state.recordings) {
    const row = document.createElement('article'); row.className = 'recording-row';
    const play = button('▶', () => { $('preview-title').textContent = item.title; $('preview').src = 'recording://local/' + item.id; $('preview-dialog').showModal(); }, 'video-icon');
    play.setAttribute('aria-label', 'Previzualizează ' + item.title); play.disabled = item.status === 'recording' || item.status === 'interrupted';
    const info = document.createElement('div'); info.className = 'record-info';
    const title = document.createElement('strong'); title.textContent = item.title;
    const meta = document.createElement('p');
    const status = item.legacy ? 'Înregistrare veche · pe acest dispozitiv' : item.status === 'interrupted' ? 'Întreruptă — fișier parțial' : item.status === 'recording' ? 'Înregistrare în curs' : item.synced ? 'În OneDrive' : item.linkable ? 'Se încarcă în OneDrive…' : 'Salvată local în folderul OneDrive';
    meta.textContent = new Date(item.createdAt).toLocaleString('ro-RO', { dateStyle: 'medium', timeStyle: 'short' }) + ' · ' + duration(item.duration) + ' · ' + (item.bytes / 1048576).toFixed(1) + ' MB · ' + status;
    info.append(title, meta);
    const actions = document.createElement('div'); actions.className = 'row-actions';
    actions.append(button('Fișier ↗', () => api.showFile(item.id)));
    if (item.status === 'ready' && !item.seekable) actions.append(button('Repară derularea', async () => { state = await api.repair(item.id); render(); message('Reparat. Poți derula clipul. OneDrive încarcă versiunea nouă, iar linkul rămâne același.'); }));
    if (item.linkable) actions.append(button('Copiază link', () => copyLink(item.id), 'secondary link'));
    else if (item.status === 'ready' && !item.legacy) actions.append(button('Partajează în OneDrive ↗', async () => { await api.shareFile(item.id); message('Fișierul este selectat în folderul OneDrive. Folosește Share / Partajare din meniul OneDrive pentru a crea și copia linkul.'); }));
    row.append(play, info, actions); $('recordings').append(row);
  }
  for (const id of ['settings-open', 'connect', 'use-onedrive', 'choose-folder', 'setup-open-folder']) if ($(id)) $(id).disabled = busyRecording;
}
async function copyLink(id) {
  message('Se așteaptă încărcarea și se creează linkul în OneDrive…'); clearTimeout(message.timeout);
  await api.copyLink(id); message('Link copiat. Verifică în OneDrive cine are acces dacă clipul este sensibil.');
}
function setMode(next) {
  mode = next; remember('mode', mode); renderMode();
  return api.bubble(mode !== 'screen', $('camera-device').value, cameraStyle);
}
function renderMode() {
  document.querySelectorAll('[data-mode]').forEach(element => { element.setAttribute('aria-checked', String(element.dataset.mode === mode)); element.disabled = busyRecording; });
  $('camera-field').hidden = mode === 'screen';
  $('camera-shape').value = cameraStyle.shape; $('camera-background').value = cameraStyle.background;
  $('screen-card').style.opacity = mode === 'camera' ? '.45' : '';
  $('choose-source').disabled = busyRecording || mode === 'camera';
}
function adoptStyle(value) { cameraStyle = value; remember('cameraStyle', value); compositor?.restyle(); renderMode(); }
function videoElement(track) {
  const element = document.createElement('video'); element.muted = true; element.srcObject = new MediaStream([track]); return element;
}
// Renders our own frames: a captured window cannot contain the floating bubble, and camera effects exist only on canvas.
async function composite(screenTrack, camera) {
  const base = screenTrack && videoElement(screenTrack);
  const view = new CameraView(camera, text => message(text, true));
  const restyle = () => view.setStyle(base ? cameraStyle : { ...cameraStyle, shape: 'free' });
  await Promise.all([base?.play(), view.play(), restyle()]);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, (base || view.video).videoWidth & ~1); canvas.height = Math.max(2, (base || view.video).videoHeight & ~1);
  const context = canvas.getContext('2d', { alpha: false }), track = camera.getVideoTracks()[0];
  const draw = () => {
    const { width, height } = canvas;
    context.fillStyle = base ? '#111' : '#e7efdb'; context.fillRect(0, 0, width, height);
    if (!base) return view.draw(context, 0, 0, width, height, false);
    const scale = Math.min(width / base.videoWidth, height / base.videoHeight);
    if (!Number.isFinite(scale)) return;
    const w = base.videoWidth * scale, h = base.videoHeight * scale;
    context.drawImage(base, (width - w) / 2, (height - h) / 2, w, h);
    if (!bubbleState || track.readyState !== 'live') return;
    let size = Math.min(height * .9, Math.max(64, bubbleState.size * height));
    size = Math.min(size, width * .9 / bubbleState.aspect);
    const wide = size * bubbleState.aspect;
    view.draw(context, bubbleState.x * (width - wide), bubbleState.y * (height - size), wide, size);
  };
  draw();
  const loop = setInterval(draw, 1000 / 30), stream = canvas.captureStream(30);
  streams.push(stream);
  compositor = { restyle, stop() { clearInterval(loop); view.stop(); if (base) base.srcObject = null; } };
  return stream.getVideoTracks()[0];
}
function releaseStreams() {
  compositor?.stop(); compositor = undefined;
  streams.forEach(stream => stream.getTracks().forEach(track => { track.onended = null; track.stop(); })); streams = []; recordTracks = [];
}
function tick() {
  $('timer').textContent = duration(elapsed());
  api.controlsState({ time: duration(elapsed()), paused: Boolean(pausedAt) }).catch(() => {});
}
function recordingUI(isRecording) {
  $('start').hidden = isRecording; $('stop').hidden = !isRecording; $('pause').hidden = !isRecording;
  for (const id of ['choose-source', 'title', 'microphone', 'mic-device', 'camera-device', 'start']) $(id).disabled = busyRecording || !state.ready;
  render(); renderMode();
}
function stop() {
  if (countingDown) { cancelled = true; return api.controls(false); }
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    $('stop').disabled = true; $('pause').disabled = true;
    if (pausedAt) { pausedMs += performance.now() - pausedAt; pausedAt = 0; }
    mediaRecorder.stop();
  }
}
function idle() {
  clearInterval(timer); releaseStreams();
  activeId = undefined; busyRecording = false; mediaRecorder = undefined; afterStop = 'save';
  $('stop').disabled = false; $('pause').disabled = false; $('pause').textContent = 'Pauză'; recordingUI(false);
  return api.controls(false).catch(() => {});
}
async function finish() {
  const finishedId = activeId, seconds = elapsed(), outcome = afterStop;
  clearInterval(timer); afterStop = 'save';
  if (outcome !== 'restart' || writeError) releaseStreams();
  try {
    await saving.catch(() => {});
    if (outcome !== 'save' && !writeError) {
      state = await api.discard(finishedId); activeId = undefined; mediaRecorder = undefined;
      if (outcome === 'restart') return await begin();
      await idle(); return message('Înregistrarea a fost ștearsă.');
    }
    await api.controls(false).catch(() => {});
    message('Se finalizează clipul… La o oră de filmare poate dura până la un minut.'); clearTimeout(message.timeout);
    await api.finish(finishedId, seconds, Boolean(writeError));
    state = await api.state(); // sync may already have completed while finish was replying
    if (writeError) throw writeError;
    await idle();
    if (state.autoLink && state.recordings.find(item => item.id === finishedId)?.linkable) copyLink(finishedId).catch(fail);
    else message('Videoclipul a fost salvat în folderul OneDrive. Încărcarea în cloud continuă în fundal.');
  } catch (error) { state = await api.state().catch(() => state); await idle(); fail(error); }
}
async function acquire() {
  const tracks = [];
  let camera;
  if (mode !== 'screen') {
    const id = $('camera-device').value;
    camera = await navigator.mediaDevices.getUserMedia({ video: { deviceId: id ? { exact: id } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: false });
    streams.push(camera);
  }
  if (mode === 'camera') {
    await api.cameraOnly(); tracks.push(await composite(null, camera));
    camera.getVideoTracks()[0].onended = () => { message('Camera s-a deconectat. Înregistrarea a fost oprită.', true); stop(); };
  } else {
    await api.selectSource(source.id);
    const screen = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: 1920, max: 1920 }, height: { ideal: 1080, max: 1080 }, frameRate: { ideal: 30, max: 30 } }, audio: false });
    streams.push(screen);
    const track = screen.getVideoTracks()[0]; track.onended = stop;
    tracks.push(camera && !source.id.startsWith('screen:') ? await composite(track, camera) : track);
  }
  if ($('microphone').checked) {
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: $('mic-device').value ? { exact: $('mic-device').value } : undefined, echoCancellation: true, noiseSuppression: true }, video: false });
    streams.push(mic); tracks.push(...mic.getAudioTracks());
    mic.getAudioTracks().forEach(track => track.onended = () => { writeError = new Error('Microfonul s-a deconectat. Înregistrarea a fost oprită, iar fișierul parțial este păstrat.'); stop(); });
  }
  refreshDevices().catch(() => {});
  return tracks;
}
async function begin() {
  saving = Promise.resolve(); writeError = null; cancelled = false;
  const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error('Înregistrarea WebM nu este disponibilă pe acest sistem.');
  await api.controls(false);
  countingDown = true;
  let completed;
  try { completed = await api.countdown(); } finally { countingDown = false; }
  if (!completed || cancelled || recordTracks.some(track => track.readyState !== 'live')) { const reason = writeError?.message; await idle(); return message(reason || 'Înregistrarea a fost anulată.', Boolean(reason)); }
  const id = activeId = await api.start($('title').value || 'Înregistrare ' + new Date().toLocaleDateString('ro-RO'));
  mediaRecorder = new MediaRecorder(new MediaStream(recordTracks), { mimeType, videoBitsPerSecond: 4500000, videoKeyFrameIntervalDuration: 2000 });
  mediaRecorder.ondataavailable = event => {
    if (!event.data.size) return;
    saving = saving.then(async () => {
      if (writeError) return;
      const buffer = new Uint8Array(await event.data.arrayBuffer());
      for (let offset = 0; offset < buffer.length; offset += 4 * 1024 * 1024) await api.chunk(id, buffer.slice(offset, offset + 4 * 1024 * 1024));
    }).catch(error => { writeError = error; fail(error); stop(); });
  };
  mediaRecorder.onstop = finish;
  mediaRecorder.onerror = event => { writeError = event.error || new Error('Captura a eșuat.'); stop(); };
  startedAt = performance.now(); pausedAt = 0; pausedMs = 0;
  mediaRecorder.start(2000); $('stop').disabled = $('pause').disabled = false; $('pause').textContent = 'Pauză'; recordingUI(true);
  timer = setInterval(tick, 500); tick();
  await api.controls(true).catch(fail); // the global shortcut still stops the recording
}
$('start').onclick = async () => {
  if (busyRecording) return;
  if (mode !== 'camera' && !source) return message('Selectează mai întâi ecranul sau fereastra.', true);
  if (!state.ready) return message('Alege mai întâi folderul OneDrive sincronizat.', true);
  busyRecording = true; recordingUI(false);
  try { recordTracks = await acquire(); await begin(); }
  catch (error) {
    if (activeId) { try { state = await api.finish(activeId, 0, true); } catch {} }
    await idle();
    fail(['NotFoundError', 'OverconstrainedError'].includes(error.name) ? new Error('Camera sau microfonul nu a fost găsit. Conectează-l ori dezactivează-l.') : error);
  }
};
$('stop').onclick = stop;
$('pause').onclick = () => {
  if (mediaRecorder?.state === 'recording') { mediaRecorder.pause(); pausedAt = performance.now(); $('pause').textContent = 'Continuă'; }
  else if (mediaRecorder?.state === 'paused') { pausedMs += performance.now() - pausedAt; pausedAt = 0; mediaRecorder.resume(); $('pause').textContent = 'Pauză'; }
  if (mediaRecorder) tick();
};
$('choose-source').onclick = async () => {
  $('choose-source').disabled = true;
  try {
    const sources = await api.sources(); $('sources').replaceChildren();
    if (!sources.length) throw new Error('Nu am găsit surse. Verifică permisiunea Screen Recording și repornește aplicația.');
    for (const item of sources) {
      const choice = button('', () => { source = item; $('source-label').textContent = item.name; $('source-dialog').close(); }, 'source');
      const thumbnail = document.createElement('img'); thumbnail.src = item.thumbnail; thumbnail.alt = '';
      const label = document.createElement('span'); label.textContent = item.name; choice.append(thumbnail, label); $('sources').append(choice);
    }
    $('source-dialog').showModal();
  } catch (error) { fail(error); } finally { $('choose-source').disabled = busyRecording || mode === 'camera'; }
};
$('use-onedrive').onclick = async () => {
  $('setup-error').hidden = true;
  try { state = await api.useOneDrive(); showSetup = false; recordingUI(false); message('OneDrive conectat.'); }
  catch (error) { $('setup-error').textContent = error.message; $('setup-error').hidden = false; }
};
$('choose-folder').onclick = async () => {
  $('setup-error').hidden = true;
  try { state = await api.chooseFolder(); recordingUI(false); if (state.ready) { showSetup = false; message('Folder setat. Recorder salvează videoclipurile aici; OneDrive le sincronizează în cloud.'); render(); } }
  catch (error) { $('setup-error').textContent = error.message; $('setup-error').hidden = false; }
};
$('setup-open-folder').onclick = async () => { try { await api.openFolder(); } catch (error) { fail(error); } };
$('settings-open').onclick = $('connect').onclick = () => { showSetup = true; render(); };
$('setup-return').onclick = () => { showSetup = false; render(); };
$('library-nav').onclick = () => $('library').scrollIntoView({ behavior: 'smooth' });
$('new-recording').onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
document.querySelectorAll('[data-close]').forEach(element => element.onclick = () => $(element.dataset.close).close());
document.querySelectorAll('[data-skip]').forEach(element => element.onclick = () => { const video = $('preview'); video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + Number(element.dataset.skip))); });
$('speed').onchange = () => { $('preview').playbackRate = Number($('speed').value); };
$('preview').addEventListener('loadedmetadata', () => { $('preview').playbackRate = Number($('speed').value); });
$('preview-dialog').addEventListener('close', () => { $('preview').pause(); $('preview').removeAttribute('src'); $('preview').load(); });
$('preview').addEventListener('error', () => { if ($('preview').hasAttribute('src')) message('Fișierul local nu poate fi redat. Verifică dacă există; o înregistrare întreruptă poate fi incompletă.', true); });
api.onStateChanged(value => { state = value; render(); });
api.onStop(stop);
api.onBubbleState(value => { bubbleState = value; });
api.onBubbleClosed(error => {
  if (!busyRecording) { mode = 'screen'; remember('mode', mode); renderMode(); }
  if (error) message(error, true);
});
api.onCameraStyle(adoptStyle);
api.onCameraWarning(text => message(text, true));
api.onLowSpace(() => { message('Spațiul pe disc este aproape plin. Înregistrarea a fost oprită și salvată.', true); stop(); });
api.onControl(action => {
  if (action === 'pause') return $('pause').onclick();
  if (action !== 'stop') afterStop = action;
  stop();
});
document.querySelectorAll('[data-mode]').forEach(element => element.onclick = () => setMode(element.dataset.mode).catch(fail));
$('camera-device').onchange = () => setMode(mode).catch(fail);
$('camera-shape').onchange = $('camera-background').onchange = () => {
  adoptStyle({ shape: $('camera-shape').value, background: $('camera-background').value });
  api.cameraStyle(cameraStyle).catch(fail);
};
$('auto-link').onchange = async () => {
  const value = $('auto-link').checked;
  try { await api.setAutoLink(value); state.autoLink = value; } catch (error) { $('auto-link').checked = !value; fail(error); }
};
window.addEventListener('beforeunload', event => { if (busyRecording) { event.preventDefault(); event.returnValue = ''; } });
async function refreshDevices() {
  const previous = $('mic-device').value; const devices = await navigator.mediaDevices.enumerateDevices();
  refreshCameras(devices);
  $('mic-device').replaceChildren(new Option('Microfonul implicit', ''));
  for (const device of devices.filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default')) $('mic-device').add(new Option(device.label || 'Microfon ' + $('mic-device').length, device.deviceId));
  if ([...$('mic-device').options].some(option => option.value === previous)) $('mic-device').value = previous;
}
function refreshCameras(devices) {
  const select = $('camera-device'), previous = select.value;
  select.replaceChildren(new Option('Camera implicită', ''));
  for (const device of devices.filter(d => d.kind === 'videoinput' && d.deviceId)) select.add(new Option(device.label || 'Cameră ' + select.length, device.deviceId));
  if ([...select.options].some(option => option.value === previous)) select.value = previous;
}
navigator.mediaDevices.addEventListener('devicechange', () => refreshDevices().catch(() => {}));
api.state().then(value => { state = value; recordingUI(false); if (mode !== 'screen') api.bubble(true, '', cameraStyle).catch(fail); if (state.notice) message(state.notice, true); return refreshDevices(); }).catch(fail);
