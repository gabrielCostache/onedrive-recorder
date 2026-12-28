// Starts the packaged app itself (not the sources) and checks it opens and loads background removal.
// For CI runners only: it uses the app's normal profile folder.
const { _electron: electron, expect } = require('@playwright/test');
const executablePath = process.argv[2];
(async () => {
  if (!executablePath) throw new Error('Usage: node test/packaged-smoke.cjs <path to the packaged executable>');
  const app = await electron.launch({ executablePath, args: ['--use-fake-device-for-media-stream'] });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(30000);
    await expect(page.locator('#onboarding, #workspace').first()).toBeVisible();
    const info = await app.evaluate(({ app }) => ({ version: app.getVersion(), packaged: app.isPackaged, arch: process.arch }));
    if (!info.packaged) throw new Error('Not a packaged build');
    await expect.poll(() => page.evaluate(async () => Boolean(await loadSegmenter())), { timeout: 60000 }).toBe(true);
    console.log(`PASS: packaged ${info.version} (${info.arch}) opens and loads background removal`);
  } finally { await app.close().catch(() => {}); }
})().catch(error => { console.error(error); process.exitCode = 1; });
