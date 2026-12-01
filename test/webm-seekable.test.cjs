const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { makeSeekable, parseRange } = require('../src/webm-seekable.cjs');

const hex = text => Buffer.from(text.replaceAll(' ', ''), 'hex');
const header = hex('1a45dfa3 80 18538067 01ffffffffffffff 1549a966 87 2ad7b1830f4240 1654ae6b 88 ae86 d78101 838101');
const cluster = time => hex('1f43b675 01ffffffffffffff e781' + time + ' a385 8100008011 a385 8100210022');

test('live WebM gains a duration and an index; truncated tails are dropped', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'recorder-webm-')), a = path.join(root, 'a'), b = path.join(root, 'b'), c = path.join(root, 'c');
  try {
    await fs.writeFile(a, Buffer.concat([header, cluster('00'), cluster('64'), hex('a388 8100')]));
    assert.equal(await makeSeekable(a, b), true);
    const out = await fs.readFile(b);
    assert.equal(out.readDoubleBE(out.indexOf(hex('4489 0100000000000008')) + 10), 100 + 33 + 33);
    const cues = out.indexOf(hex('1c53bb6b'), out.indexOf(hex('1654ae6b'))), segment = out.indexOf(hex('18538067')) + 12;
    const first = out.indexOf(hex('f1 0100000000000008'), cues) + 9;
    assert.equal(out.subarray(segment + Number(out.readBigUInt64BE(first))).readUInt32BE(0), 0x1f43b675);
    assert.equal(out.length, segment + Number(out.readBigUInt64BE(segment - 8) & 0xffffffffffffffn));
    assert.equal(await makeSeekable(b, c), false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('damaged input is refused without leaving output', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'recorder-webm-'));
  try {
    await fs.writeFile(path.join(root, 'a'), 'not a video');
    await assert.rejects(makeSeekable(path.join(root, 'a'), path.join(root, 'b')));
    assert.deepEqual(await fs.readdir(root), ['a']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('byte ranges', () => {
  assert.deepEqual(parseRange('bytes=10-', 100), { start: 10, end: 99 });
  assert.deepEqual(parseRange('bytes=0-500', 100), { start: 0, end: 99 });
  assert.deepEqual(parseRange('bytes=-5', 100), { start: 95, end: 99 });
  assert.equal(parseRange('bytes=100-', 100), false);
  assert.equal(parseRange(null, 100), null);
});
