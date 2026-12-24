import { chromium } from 'playwright';

const [url] = process.argv.slice(2);
const browser = await chromium.launch({
  args: ['--enable-unsafe-swiftshader'],
  ...(process.env.JJ_BRAVE_BIN && { executablePath: process.env.JJ_BRAVE_BIN }),
});
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const response = await page.goto(url, { timeout: 20_000 });
  if (!response?.ok()) throw Error(`opening the race returned HTTP ${response?.status()}`);
  await page.locator('#game canvas').waitFor({ state: 'visible', timeout: 20_000 });
  await page.locator('#loading[hidden]').waitFor({ state: 'attached', timeout: 20_000 });
  const speed = page.locator('#speed');
  const initial = Number(await speed.textContent());
  await page.keyboard.down('ArrowUp');
  await page.waitForFunction((before) => Number(document.querySelector('#speed')?.textContent) > before + 10,
    initial, { timeout: 15_000 });
  await page.keyboard.up('ArrowUp');
  if (errors.length) throw Error(errors[0]);
  console.log('smoke: PASS Copper Creek rendered and accelerated under keyboard input');
} catch (error) {
  console.error(`smoke: FAIL Copper Creek: ${error.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
