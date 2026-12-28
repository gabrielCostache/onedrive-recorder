// Real Electron with a fake camera and a fake personal OneDrive. RECORDER_TEST_FACE may point to a .mjpeg of a person.
const { _electron: electron, expect } = require('@playwright/test');
const { mkdtemp, readdir, rm, mkdir } = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
let step = 'launch';
const mark = name => { step = name; };
setTimeout(() => { console.error('TIMEOUT: webcam smoke test hung during: ' + step); process.exit(1); }, 6 * 60 * 1000).unref();
(async () => {
  const root = path.resolve(__dirname, '..'), face = process.env.RECORDER_TEST_FACE;
  const profile = await mkdtemp(path.join(os.tmpdir(), 'recorder-webcam-')), personal = path.join(profile, 'OneDrive');
  const folder = path.join(personal, 'OneDrive Recorder'), staging = path.join(profile, 'profile', 'OneDrive Recorder', 'staging');
  await mkdir(personal);
  const app = await electron.launch({ args: [path.join(__dirname, 'fixtures/desktop-entry.cjs'), '--user-data-dir=' + path.join(profile, 'profile'),
    '--use-fake-device-for-media-stream', ...(face ? ['--use-file-for-fake-video-capture=' + face] : [])], env: { ...process.env, RECORDER_TEST_PERSONAL: personal } });
  const overlay = async mode => { await expect.poll(() => app.windows().some(w => w.url().includes('mode=' + mode)), { timeout: 15000 }).toBe(true); return app.windows().find(w => w.url().includes('mode=' + mode)); };
  const bounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('mode=bubble')).getBounds());
  const alpha = (bubble, x, y) => bubble.evaluate(([x, y]) => { const c = document.getElementById('camera'); return c.getContext('2d').getImageData(c.width * x, c.height * y, 1, 1).data[3]; }, [x, y]);
  try {
    const page = await app.firstWindow(); page.setDefaultTimeout(15000);
    page.on('pageerror', error => console.error('page error', error));
    await expect(page.locator('#workspace')).toBeVisible(); // personal OneDrive adopted without setup
    await expect(page.locator('#workspace-destination')).toContainText(folder);
    mark('bubble');
    await page.locator('[data-mode=both]').click();
    await page.evaluate(() => { adoptStyle({ shape: 'square', background: 'normal' }); return api.cameraStyle(cameraStyle); }); // while still loading
    const bubble = await overlay('bubble');
    await expect.poll(() => alpha(bubble, .05, .06), { timeout: 15000 }).toBe(255);
    await page.locator('#camera-shape').selectOption('circle');
    await expect.poll(() => alpha(bubble, .02, .02)).toBeLessThan(10);
    await expect.poll(() => alpha(bubble, .5, .5), { timeout: 15000 }).toBe(255);
    if (await alpha(bubble, .02, .02) > 10) throw new Error('Circle corners are not transparent');
    let size = await bounds();
    if (size.width !== size.height) throw new Error('Circle must be square-bounded');
    await page.locator('#camera-shape').selectOption('square');
    await expect.poll(() => alpha(bubble, .05, .06)).toBe(255);
    await page.locator('#camera-shape').selectOption('free');
    await expect.poll(async () => (await bounds()).width).toBeGreaterThan(size.width);
    await bubble.evaluate(() => { for (let i = 0; i < 5; i++) overlay.drag('grow'); });
    await expect.poll(async () => (await bounds()).height).toBeGreaterThan(size.height);
    await page.locator('#camera-background').selectOption('removed');
    if (face) {
      // Everything is hidden while the model loads, so the empty corner must come first and the person after it.
      await expect.poll(() => alpha(bubble, .03, .1), { timeout: 25000 }).toBeLessThan(20);
      await expect.poll(() => alpha(bubble, .5, .7), { timeout: 25000 }).toBeGreaterThan(200);
      if (await alpha(bubble, .03, .1) > 20) throw new Error('Background is visible');
    } else await expect.poll(() => bubble.evaluate(async () => Boolean(await loadSegmenter())), { timeout: 25000 }).toBe(true);
    if (process.env.RECORDER_TEST_SHOTS) { require('node:fs').writeFileSync(path.join(process.env.RECORDER_TEST_SHOTS, 'bubble.png'), Buffer.from((await bubble.evaluate(() => document.getElementById('camera').toDataURL())).split(',')[1], 'base64')); await page.screenshot({ path: path.join(process.env.RECORDER_TEST_SHOTS, 'studio.png'), fullPage: true }); }
    await page.locator('#camera-background').selectOption('blur');
    await expect.poll(() => alpha(bubble, .03, .1), { timeout: 15000 }).toBeGreaterThan(200);
    await page.locator('#camera-background').selectOption('normal');

    mark('window recording');
    // Window source: bubble is composited. The synthetic screen is pure blue, so any other color is the camera.
    await page.locator('#microphone').uncheck();
    await page.evaluate(() => {
      source = { id: 'window:1:0', name: 'Synthetic window' };
      navigator.mediaDevices.getDisplayMedia = async () => { const c = document.createElement('canvas'); c.width = 640; c.height = 360; const x = c.getContext('2d'); setInterval(() => { x.fillStyle = '#00f'; x.fillRect(0, 0, 640, 360); }, 50); return c.captureStream(20); };
    });
    const useSource = id => app.evaluate(({ BrowserWindow }, id) => { BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('index.html')).captureSources = [{ id, name: 'x', display_id: '' }]; }, id);
    await useSource('window:1:0');
    await page.locator('#start').click();
    await overlay('countdown');
    let controls = await overlay('controls');
    await expect(controls.locator('#tools')).toBeHidden(); // highlights cannot reach a window capture
    await expect(page.locator('#timer')).toHaveText('00:02', { timeout: 15000 });
    const pixels = await page.evaluate(async () => {
      const v = document.createElement('video'); v.muted = true; v.srcObject = new MediaStream([recordTracks[0]]);
      await Promise.race([v.play(), new Promise((_, fail) => setTimeout(() => fail(new Error('composited video did not play')), 10000))]);
      const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; const x = c.getContext('2d'); x.drawImage(v, 0, 0);
      const h = bubbleState.size * c.height, w = h * bubbleState.aspect;
      return [[bubbleState.x * (c.width - w) + w / 2, bubbleState.y * (c.height - h) + h / 2], [c.width - 8, 8]].map(p => [...x.getImageData(p[0], p[1], 1, 1).data]);
    });
    const blue = p => p[2] > 200 && p[0] < 60 && p[1] < 60;
    if (blue(pixels[0]) || !blue(pixels[1])) throw new Error('Camera was not composited at the bubble position: ' + JSON.stringify(pixels));
    if ((await readdir(folder)).length) throw new Error('Partial recording leaked into OneDrive');

    mark('pause and restart');
    await controls.locator('#pause').click();
    await expect(controls.locator('#pause')).toHaveText('Continuă');
    const frozen = await page.locator('#timer').textContent();
    await page.waitForTimeout(1300);
    await expect(page.locator('#timer')).toHaveText(frozen);
    await controls.locator('#pause').click();
    await controls.locator('#restart').click(); await controls.locator('#restart').click();
    await expect(page.locator('#timer')).toHaveText('00:00', { timeout: 15000 });
    await expect.poll(() => page.evaluate(() => mediaRecorder?.state), { timeout: 15000 }).toBe('recording');
    await expect(page.locator('#timer')).toHaveText('00:02', { timeout: 15000 });
    controls = await overlay('controls');
    await controls.locator('#stop').click();
    await expect(page.locator('.recording-row')).toHaveCount(1, { timeout: 15000 });
    await expect(page.locator('.record-info p')).toContainText('În OneDrive');
    await expect.poll(() => page.evaluate(() => busyRecording)).toBe(false);
    if ((await readdir(folder)).length !== 1 || (await readdir(staging)).length) throw new Error('Restart left files behind');
    mark('preview seeking');
    await page.locator('.video-icon').click();
    const seek = await page.evaluate(async () => {
      const v = $('preview'); if (v.readyState < 2) await new Promise((done, fail) => { v.oncanplay = done; setTimeout(() => fail(new Error('preview never became playable')), 15000); });
      v.muted = true; const go = t => new Promise((done, fail) => { v.onseeked = done; setTimeout(() => fail(new Error('seek to ' + t + ' s did not finish')), 10000); v.currentTime = t; });
      await go(1.5); const forward = v.currentTime; await go(.3); return { duration: v.duration, forward, back: v.currentTime };
    });
    if (!(seek.duration > 1.5 && seek.duration < 10) || Math.abs(seek.forward - 1.5) > .1 || Math.abs(seek.back - .3) > .1) throw new Error('Cannot seek: ' + JSON.stringify(seek));
    await page.evaluate(() => { const v = $('preview'); v.pause(); v.currentTime = 0; });
    await page.locator('[data-skip="10"]').click();
    await expect.poll(() => page.evaluate(() => $('preview').currentTime)).toBeGreaterThan(1);
    await page.locator('[data-close=preview-dialog]').click();
    await page.getByRole('button', { name: 'Copiază link' }).click();
    await expect(page.locator('#status')).toContainText('Link copiat');
    if (!(await app.evaluate(() => global.recorderFixture.linkedFile)).startsWith(folder)) throw new Error('Wrong file linked');

    mark('highlights');
    // Screen source: highlight tools are available and draw; then discard leaves nothing behind.
    await page.evaluate(() => { source = { id: 'screen:0:0', name: 'Screen' }; }); await useSource('screen:0:0');
    await page.locator('#start').click();
    const layer = await overlay('highlight'); controls = await overlay('controls');
    await expect(controls.locator('#tools')).toBeVisible();
    const ink = () => layer.evaluate(() => { const c = document.getElementById('highlight'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n++; return n / (d.length / 4); });
    await controls.locator('[data-tool=spot]').click();
    await expect.poll(ink).toBeGreaterThan(.8);
    await controls.locator('[data-tool=halo]').click();
    await expect.poll(ink).toBeLessThan(.1);
    await controls.locator('[data-tool=box]').click();
    await expect(controls.locator('[data-tool=box]')).toHaveClass(/active/);
    await controls.locator('[data-tool=pen]').click();
    await layer.mouse.move(700, 500); await layer.mouse.down(); await layer.mouse.move(900, 500, { steps: 4 }); await layer.mouse.up();
    await expect.poll(ink).toBeGreaterThan(.0005);
    await controls.locator('#clear').click(); await controls.locator('[data-tool=box]').click();
    await layer.mouse.move(100, 100); await layer.mouse.down(); await layer.mouse.move(500, 400, { steps: 4 }); await layer.mouse.up();
    await expect.poll(ink).toBeGreaterThan(.5);
    if (process.env.RECORDER_TEST_SHOTS) { await layer.screenshot({ path: path.join(process.env.RECORDER_TEST_SHOTS, 'highlight.png') }); await controls.screenshot({ path: path.join(process.env.RECORDER_TEST_SHOTS, 'controls.png'), omitBackground: true }); }
    await controls.locator('#clear').click();
    await expect.poll(ink).toBe(0);
    await controls.locator('#discard').click(); await controls.locator('#discard').click();
    await expect.poll(() => page.evaluate(() => busyRecording), { timeout: 15000 }).toBe(false);
    if ((await readdir(folder)).length !== 1 || (await readdir(staging)).length) throw new Error('Discard left files behind');

    mark('countdown cancel');
    // Countdown can be cancelled; closing the main window closes the bubble too.
    await page.locator('#start').click(); await overlay('countdown'); await page.evaluate(() => stop());
    await expect.poll(() => page.evaluate(() => busyRecording), { timeout: 15000 }).toBe(false);

    mark('camera only');
    await page.locator('[data-mode=camera]').click();
    await page.locator('#start').click();
    await expect(page.locator('#timer')).toHaveText('00:02', { timeout: 20000 });
    await page.evaluate(() => stop());
    await expect(page.locator('.recording-row')).toHaveCount(2, { timeout: 15000 });
    await expect.poll(() => page.evaluate(() => busyRecording)).toBe(false);
    mark('closing');
    const closed = process.platform === 'darwin' ? null : app.waitForEvent('close');
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('index.html')).close(); });
    // macOS apps stay running without windows; there the overlays must still be gone.
    if (closed) await closed;
    else await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
    console.log('PASS: automatic personal OneDrive, bubble shapes, resize, background effects, window compositing, pause, restart, discard, highlights, countdown cancel, camera-only, link.');
  } finally { await app.close().catch(() => {}); await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
