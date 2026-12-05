// br-pz5a.3 phone stills of the item UI from the static harness (phone-harness.html, copied into a built
// web/dist-test/weapons/controller/harness.html with its two stylesheet names set to that build's), served on PORT
// (python3 -m http.server PORT in web/dist-test/weapons).
import { join } from 'node:path';
const REPO = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium } = await import(`${REPO}/node_modules/playwright/index.mjs`);
const out = process.env.JJ_CAPTURE_DIR;
const port = process.env.PORT;
const browser = await chromium.launch();
const cases = [
  ['held', 'thong', 'sticks'], ['used', 'thong', 'sticks'], ['hit', 'thong', 'sticks'], ['ouch', 'thong', 'sticks'],
  ['held', 'pie', 'sticks'], ['got', 'pie', 'sticks'], ['held', 'thong', 'buttons'], ['held', 'pie', 'buttons'], ['held', 'sanga', 'buttons'],
];
for (const [w, h] of [[915, 412], [412, 915], [375, 667]]) {
  const page = await (await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true })).newPage();
  for (const [s, item, layout] of cases) {
    await page.goto(`http://127.0.0.1:${port}/controller/harness.html?s=${s}&item=${item}&layout=${layout}`);
    await page.waitForTimeout(700);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    const file = `phone-${w}x${h}-${layout}-${item}-${s}.jpg`;
    await page.screenshot({ path: join(out, file), type: 'jpeg', quality: 72 });
    console.log(file, overflow ? 'OVERFLOW' : '');
  }
}
await browser.close();
