const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { chromium, webkit, devices, expect } = require('@playwright/test');
const { mount, dialog, DEFAULT_CONFIG, MANUAL_CONFIG, DEFINITION, EXAMPLE, launcher, close, enterPicking, termButton, openHome } = require('./helpers');

const destination = path.join(__dirname, '..', 'artifacts');
const temporary = path.join(destination, '.motion-recording');

function timeline(page) {
  const started = Date.now();
  return async milliseconds => {
    const remaining = started + milliseconds - Date.now();
    if (remaining > 0) await page.waitForTimeout(remaining);
  };
}

async function saveRecording(context, video, name, renderer, contactFps) {
  await context.close();
  const webm = path.join(destination, `${name}.webm`);
  await video.saveAs(webm);
  await video.delete();
  const mp4 = path.join(destination, `${name}.mp4`);
  const conversion = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', webm,
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '24', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', mp4
  ], { encoding: 'utf8' });
  console.log(`Saved ${renderer} ${name}.webm: production animations, mocked API, 390 × 844 simulated page.`);
  if (conversion.status !== 0) {
    console.log(`MP4 conversion skipped: ${conversion.error?.message || conversion.stderr.trim()}`);
    return;
  }
  console.log(`Saved ${name}.mp4 for convenient playback.`);
  const contact = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', mp4,
    '-vf', `fps=${contactFps},scale=195:422,tile=6x2`, '-frames:v', '1',
    path.join(destination, name === 'motion-demo' ? 'motion-contact.png' : `${name}-contact.png`)
  ], { encoding: 'utf8' });
  if (contact.status !== 0) console.log(`Contact sheet skipped: ${contact.error?.message || contact.stderr.trim()}`);
}

// DPR 1 avoids a Linux Chromium high-DPR backdrop edge rendering defect also
// reproduced with a standalone CSS blur. CSS viewport/touch remain mobile;
// this recording does not measure physical-iPhone rendering or frame rate.
async function newRecording(browser) {
  const context = await browser.newContext({
    ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1,
    colorScheme: 'dark', reducedMotion: 'no-preference',
    recordVideo: { dir: temporary, size: { width: 390, height: 844 } }
  });
  const page = await context.newPage();
  return { context, page, video: page.video() };
}

async function captureOpeningMotion(browser, renderer) {
  const { context, page, video } = await newRecording(browser);
  await mount(page, {
    config: MANUAL_CONFIG, autoRespond: false,
    responses: { gloss: { certainty: 'clear', chinese: '真诚的；发自内心的' } },
    beforeInject: page => page.locator('.lead-space').evaluate((el, renderer) => {
      el.textContent = `动效预览 · ${renderer} 模拟页面与释义`;
    }, renderer)
  });
  await launcher(page).waitFor();
  const at = timeline(page);
  await at(500);
  await openHome(page);
  await at(1700);
  const disclosure = dialog(page).getByText('本机今日用量', { exact: true });
  await disclosure.tap();
  await at(2500);
  await dialog(page).locator('.body').evaluate(body => body.scrollTo({ top: 210, behavior: 'smooth' }));
  await at(3800);
  await disclosure.tap();
  await at(5300);
  await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
  // This is a password field; clear the test credential without scrolling or
  // saving it, and never reveal a key in the recording.
  await page.getByLabel('API Key', { exact: true }).evaluate(input => { input.value = ''; });
  await at(7100);
  await close(page);
  await at(8000);
  await enterPicking(page);
  await at(9000);
  await page.getByRole('button', { name: '选择 contrition', exact: true }).first().tap();
  // Simulate a short network response time so the real pending state is visible.
  await at(9500);
  await page.evaluate(() => window.__gm.respond(0));
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await at(11200);
  await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeVisible();
  await at(12500);
  await dialog(page).getByRole('button', { name: '收起中文', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeHidden();
  await at(13800);
  await dialog(page).getByRole('button', { name: '换个语境', exact: true }).tap();
  await at(14300);
  await page.evaluate(() => window.__gm.respond(1));
  await expect(dialog(page).getByText(EXAMPLE.example, { exact: true })).toBeVisible();
  await at(16100);
  await dialog(page).getByRole('button', { name: '查看 Sincere 的简短中文提示', exact: true }).tap();
  await at(16600);
  await page.evaluate(() => window.__gm.respond(2));
  await expect(dialog(page).locator('.gloss-help')).toContainText('真诚的；发自内心的');
  await at(19000);
  await close(page);
  await at(20500);
  await saveRecording(context, video, 'motion-demo', renderer, '1/2');
}

async function captureScrollStability(browser, renderer) {
  const { context, page, video } = await newRecording(browser);
  await mount(page, {
    config: DEFAULT_CONFIG,
    beforeInject: page => page.locator('.lead-space').evaluate((el, renderer) => {
      el.textContent = `滚动稳定性 · ${renderer} 模拟页面；浏览器原生滚动，正文字号 17 → 22 → 17px`;
      el.style.height = '320px';
    }, renderer)
  });
  await termButton(page).waitFor();
  const at = timeline(page);
  await at(300);
  await termButton(page).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await at(1100);
  await page.evaluate(() => scrollTo({ top: 140, behavior: 'smooth' }));
  await at(2400);
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'smooth' }));
  await at(3500);
  // Change only fixture typography, exercising actual text reflow and the
  // userscript's real marks/card anchors. This is not a simulated iOS pinch.
  await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(el => { el.style.fontSize = '22px'; });
  await at(4700);
  await page.evaluate(() => scrollTo({ top: 95, behavior: 'smooth' }));
  await at(5800);
  await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(el => { el.style.fontSize = '17px'; });
  await at(6500);
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'smooth' }));
  await at(7000);
  await close(page);
  await at(7400);
  await saveRecording(context, video, 'scroll-stability-demo', renderer, '1');
}

// Record the real userscript at its production animation speed. Only the page
// fixture and API responses are mocked; pauses merely give the viewer time to read.
(async () => {
  fs.mkdirSync(temporary, { recursive: true });
  const chromiumPath = process.env.XENGLISH_CHROMIUM_PATH;
  const renderer = chromiumPath ? 'Chromium' : 'WebKit';
  const browser = chromiumPath
    ? await chromium.launch({ executablePath: chromiumPath })
    : await webkit.launch();
  try {
    if (!process.argv.includes('--scroll-only')) await captureOpeningMotion(browser, renderer);
    if (!process.argv.includes('--motion-only')) await captureScrollStability(browser, renderer);
    fs.rmSync(temporary, { recursive: true, force: true });
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
