// The journeys' Chromium launch arguments. Default: SwiftShader (software WebGL, as on CI runners without a GPU).
// `JJ_CHROMIUM_GPU=1` renders the host through ANGLE on Vulkan instead (eris's RTX 2080 Super headless): timing
// receipts that depend on host frame time (Identify press-to-visible) are measured that way and say so.
// `JJ_CHROMIUM_GPU=native` leaves the GL choice to Chromium (a Mac's Metal GPU).
// `JJ_CHROMIUM_GPU=render` (a CI browser slot that sees a GPU, scripts/ci/run-slot.mjs): the same ANGLE-on-Vulkan pages,
// but `gpu` stays false, so the file asserts exactly what it asserts on a SwiftShader slot. The GPU only takes the
// rendering off the runner's CPU; hardware-only checks stay in gpu.yml (br-15gd).
//
// What Chromium really renders with is a fact of the machine, not of this variable (br-tlhn, 2026-12-15): ask
// `webglRenderer(browser)`. Measured that day: in the CI image on eris-browser (`--gpus=all`) ANGLE on Vulkan is Mesa
// llvmpipe, software, because the container has NVIDIA's libraries and no Vulkan driver manifest for them; on eris
// itself Chromium shown both the Intel and the NVIDIA Vulkan drivers creates no WebGL context at all.
import { existsSync } from 'node:fs';
import { afterEach } from 'node:test';
const mode = process.env.JJ_CHROMIUM_GPU ?? '0';
export const gpu = mode === '1' || mode === 'native';
// eris has two Vulkan drivers, the Intel UHD 730's and the RTX 2080 Super's. Shown both, headless Chromium loses its
// WebGL context as it is made (ANGLE `initExternalMemory`: VK_ERROR_OUT_OF_DEVICE_MEMORY) and the host page never
// reaches the Lobby: every Chromium journey of gpu.yml timed out that way from 23 Nov 2026. Shown one, it renders on
// it. So where the system has NVIDIA's driver manifest, the browsers these files launch see that driver only.
const NVIDIA_VULKAN = ['/usr/share/vulkan/icd.d/nvidia_icd.json', '/etc/vulkan/icd.d/nvidia_icd.json'];
if ((mode === '1' || mode === 'render') && process.platform === 'linux' && !process.env.VK_DRIVER_FILES && !process.env.VK_ICD_FILENAMES) {
  const manifest = NVIDIA_VULKAN.find((f) => existsSync(f));
  if (manifest) process.env.VK_DRIVER_FILES = process.env.VK_ICD_FILENAMES = manifest;
}

/**
 * What this browser's pages draw WebGL with: the driver's own renderer string, and whether that is hardware. Software
 * renderers (SwiftShader, Mesa llvmpipe and softpipe) and a browser that gives no WebGL2 context are not.
 * @param {import('playwright').Browser} browser
 * @returns {Promise<{ name: string | null, hardware: boolean }>}
 */
export async function webglRenderer(browser) {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    const name = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return null;
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    });
    return { name, hardware: name !== null && !/swiftshader|llvmpipe|softpipe|lavapipe|software/i.test(name) };
  } finally {
    await ctx.close();
  }
}
const GPU_ARGS = ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu'];
/** For files that launch Chromium with its defaults: nothing added, except on a CI slot with a GPU (`render`, br-15gd). */
export const slotArgs = mode === 'render' ? GPU_ARGS : [];
const SOFTWARE_ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'];
export const chromiumArgs = [
  '--disable-features=WebRtcHideLocalIpsWithMdns',
  ...(mode === '1' || mode === 'render'
    ? GPU_ARGS
    : mode === 'native'
      ? ['--ignore-gpu-blocklist', '--enable-gpu']
      : SOFTWARE_ARGS),
];
/** SwiftShader whatever the slot: for a file whose assertion is the main thread's cost of drawing, which a GPU slot moves
 *  off the main thread (pt1-pause-idle: CI run 26145's GPU slot raced at 0.05 s/s busy, so a paused page's fixed
 *  0.015 s/s of timers and room updates read as "not idle"; SwiftShader races at ~1 s/s, receipt br-gw74.3). */
export const softwareChromiumArgs = ['--disable-features=WebRtcHideLocalIpsWithMdns', ...SOFTWARE_ARGS];

/**
 * Closes every browser context a test left open, after each test of the file. A live host page keeps rendering (and
 * its sim worker keeps stepping) until its context closes, and every page of one browser shares one GPU process: on
 * SwiftShader, three leaked live hosts slowed the next host's open from 1 s to 7 s, and a fourth never reached the
 * Lobby (run 1547's c07-settings and c08-hub; reproduced in the CI image on triton: 1.2, 1.4, 5.8, 7.8 s, then 90 s
 * timeouts, and 0.9-1.2 s every time with each context closed). Only for files whose tests each open their own pages.
 * @param {() => import('playwright').Browser | undefined} getBrowser
 */
export function closeContextsAfterEach(getBrowser) {
  afterEach(async () => {
    for (const ctx of getBrowser()?.contexts() ?? []) await ctx.close().catch(() => {});
  });
}
