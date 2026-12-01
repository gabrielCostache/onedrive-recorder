const { contextBridge, ipcRenderer } = require('electron');
const call = channel => value => ipcRenderer.send(channel, value);
contextBridge.exposeInMainWorld('overlay', {
  drag: call('overlay-drag'), option: call('overlay-option'), close: call('overlay-close'), error: call('overlay-error'),
  warn: call('overlay-warn'), action: call('overlay-action'), tool: call('overlay-tool'),
  onState: callback => { ipcRenderer.on('overlay-state', (_event, value) => callback(value)); }
});
