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
  const response = await page.goto(new URL('host', url).href, { timeout: 20_000 });
  if (!response?.ok()) throw Error(`opening the race returned HTTP ${response?.status()}`);
  await page.locator('#game canvas').waitFor({ state: 'visible', timeout: 20_000 });
  await page.locator('#loading[hidden]').waitFor({ state: 'attached', timeout: 20_000 });
  const speed = page.locator('#speed');
  const initial = Number(await speed.textContent());
  await page.keyboard.down('ArrowUp');
  await page.waitForFunction((before) => Number(document.querySelector('#speed')?.textContent) > before + 10,
    initial, { timeout: 15_000 });
  await page.keyboard.up('ArrowUp');
  await page.waitForFunction(() => Boolean(window.chaos?.room()?.url), undefined, { timeout: 15_000 });
  const joinUrl = await page.evaluate(() => window.chaos.room().url);
  const phone = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });
  phone.on('pageerror', (error) => errors.push(error.message));
  await phone.goto(joinUrl, { timeout: 20_000 });
  await phone.waitForFunction(() => window.__jjController?.inspect().phase === 'ready-to-join', undefined, { timeout: 15_000 });
  await phone.locator('#name').fill('Preview driver');
  await phone.getByRole('button', { name: 'Join the race' }).click();
  await phone.waitForFunction(() => window.__jjController?.inspect().phase === 'playing', undefined, { timeout: 15_000 });
  await phone.evaluate(() => window.__jjController.setSticks({ x: 0, y: -1, touch: true }, { x: 0, y: 0, touch: false }));
  await page.waitForFunction(() => {
    const seat = window.chaos.room()?.seats.find(({ name }) => name === 'Preview driver');
    const car = seat && window.chaos.state()?.cars[seat.car];
    return car && Math.hypot(car.vx, car.vz) > 3;
  }, undefined, { timeout: 15_000 });
  if (errors.length) throw Error(errors[0]);
  console.log('smoke: PASS Copper Creek drove under keyboard and phone input over WebRTC');
} catch (error) {
  console.error(`smoke: FAIL Copper Creek: ${error.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
