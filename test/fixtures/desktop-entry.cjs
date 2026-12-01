// Test-only native dialog and shell hooks for the desktop smoke test.
const path = require('node:path');
const Module = require('node:module');
const originalLoad = Module._load;
const source = path.resolve(process.env.RECORDER_TEST_SOURCE || path.join(__dirname, '../../src')); // a packaged app.asar/src works too
const main = path.join(source, 'main.cjs');
// Never touches the real OneDrive account. RECORDER_TEST_PERSONAL opts into a fake personal account.
const { app } = require('electron');
// main.cjs derives its stable profile from appData; keep tests out of the real one.
app.setPath('appData', app.getPath('userData'));
const onedrive = require(path.join(source, 'onedrive.cjs'));
const personal = process.env.RECORDER_TEST_PERSONAL || '';
onedrive.detectPersonalFolder = () => personal;
onedrive.isManaged = file => Boolean(personal) && onedrive.isInside(personal, file);
onedrive.waitUntilSynced = async () => true;
onedrive.copyLink = async file => { global.recorderFixture.linkedFile = file; return 'https://1drv.ms/v/test'; };
global.recorderFixture = { folder: process.env.RECORDER_TEST_FOLDER, shownFile: '' };
Module._load = function(request, parent, isMain) {
  if (parent?.filename === main && request === 'electron') {
    const electron = originalLoad.apply(this, arguments);
    electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [global.recorderFixture.folder] });
    electron.shell.showItemInFolder = file => { global.recorderFixture.shownFile = file; };
    return electron;
  }
  return originalLoad.apply(this, arguments);
};
require(main);
