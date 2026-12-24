import { chromium } from 'playwright';

const [url] = process.argv.slice(2);
const browser = await chromium.launch({
  args: ['--enable-unsafe-swiftshader', ...(process.env.JJ_SMOKE_ARGS?.split(' ') ?? [])],
  ...(process.env.JJ_BRAVE_BIN && { executablePath: process.env.JJ_BRAVE_BIN }),
});
let step = 'open the host';
const t0 = Date.now();
const at = (next) => { console.error(`timing: ${step} took ${Date.now() - t0}ms total`); step = next; };
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const response = await page.goto(new URL('host', url).href, { timeout: 45_000 });
  if (!response?.ok()) throw Error(`opening the race returned HTTP ${response?.status()}`);
  await page.locator('#game canvas').waitFor({ state: 'visible', timeout: 45_000 });
  await page.locator('#loading[hidden]').waitFor({ state: 'attached', timeout: 45_000 });
  at('keyboard drive');
  const speed = page.locator('#speed');
  const initial = Number(await speed.textContent());
  await page.keyboard.down('ArrowUp');
  await page.waitForFunction((before) => Number(document.querySelector('#speed')?.textContent) > before + 10,
    initial, { timeout: 45_000 });
  await page.keyboard.up('ArrowUp');
  at('room link');
  await page.waitForFunction(() => Boolean(window.chaos?.room()?.url), undefined, { timeout: 45_000 });
  const joinUrl = await page.evaluate(() => window.chaos.room().url);
  at('phone opens the join page');
  const phone = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });
  phone.on('pageerror', (error) => errors.push(error.message));
  await phone.goto(joinUrl, { timeout: 45_000 });
  await phone.waitForFunction(() => window.__jjController?.inspect().phase === 'ready-to-join', undefined, { timeout: 45_000 });
  at('phone joins');
  await phone.locator('#name').fill('Preview driver');
  await phone.getByRole('button', { name: 'Join the race' }).click();
  await phone.waitForFunction(() => window.__jjController?.inspect().phase === 'playing', undefined, { timeout: 45_000 });
  at('phone drives the car');
  await phone.evaluate(() => window.__jjController.setSticks({ x: 0, y: -1, touch: true }, { x: 0, y: 0, touch: false }));
  await page.waitForFunction(() => {
    const seat = window.chaos.room()?.seats.find(({ name }) => name === 'Preview driver');
    const car = seat && window.chaos.state()?.cars[seat.car];
    return car && Math.hypot(car.vx, car.vz) > 3;
  }, undefined, { timeout: 45_000 });
  if (errors.length) throw Error(errors[0]);
  console.log('smoke: PASS Copper Creek drove under keyboard and phone input over WebRTC');
} catch (error) {
  console.log(`smoke: FAIL Copper Creek at "${step}": ${error.message.split('\n')[0]}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
