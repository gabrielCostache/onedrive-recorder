const { contextBridge, ipcRenderer } = require('electron');
const invoke = channel => (...args) => ipcRenderer.invoke(channel, ...args);
const listen = channel => callback => {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};
contextBridge.exposeInMainWorld('recorder', {
  state: invoke('state'), chooseFolder: invoke('choose-folder'), openFolder: invoke('open-folder'),
  sources: invoke('sources'), selectSource: invoke('select-source'), start: invoke('record-start'),
  chunk: invoke('record-chunk'), finish: invoke('record-finish'), showFile: invoke('show-file'), shareFile: invoke('share-file'),
  useOneDrive: invoke('use-onedrive'), setAutoLink: invoke('set-auto-link'), copyLink: invoke('copy-link'), repair: invoke('repair'), discard: invoke('record-discard'),
  bubble: invoke('bubble'), countdown: invoke('countdown'), controls: invoke('controls'), controlsState: invoke('controls-state'), cameraOnly: invoke('camera-only'),
  cameraStyle: invoke('camera-style'), onCameraStyle: listen('camera-style'), onCameraWarning: listen('camera-warning'),
  onBubbleState: listen('bubble-state'), onBubbleClosed: listen('bubble-closed'), onLowSpace: listen('low-space'), onControl: listen('control-action'),
  onStateChanged: listen('state-changed'), onStop: listen('stop-recording')
});
