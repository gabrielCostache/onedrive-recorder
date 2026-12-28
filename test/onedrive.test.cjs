const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { isLink, isInside } = require('../src/onedrive.cjs');

test('only OneDrive links are accepted from the clipboard', () => {
  assert.ok(isLink('https://1drv.ms/v/c/abc'));
  assert.ok(isLink('https://contoso-my.sharepoint.com/x'));
  assert.ok(!isLink('https://1drv.ms.evil.example/v'));
  assert.ok(!isLink('http://1drv.ms/v'));
  assert.ok(!isLink('some text'));
});

test('folder containment is not fooled by siblings or traversal', () => {
  const root = path.resolve('OneDrive');
  assert.ok(isInside(root, path.join(root, 'a', 'b.webm')));
  assert.ok(!isInside(root, root + '2'));
  assert.ok(!isInside(root, path.join(root, '..', 'b.webm')));
});

test('the macOS personal OneDrive folder is found, work folders are not', async () => {
  const fsp = require('node:fs/promises'), os = require('node:os');
  const { macPersonalFolder } = require('../src/onedrive.cjs');
  const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'recorder-mac-'));
  try {
    assert.equal(macPersonalFolder(home), '');
    await fsp.mkdir(path.join(home, 'Library', 'CloudStorage', 'OneDrive-Contoso'), { recursive: true });
    assert.equal(macPersonalFolder(home), '');
    await fsp.mkdir(path.join(home, 'Library', 'CloudStorage', 'OneDrive-Personal'));
    assert.equal(macPersonalFolder(home), path.join(home, 'Library', 'CloudStorage', 'OneDrive-Personal'));
  } finally { await fsp.rm(home, { recursive: true, force: true }); }
});
