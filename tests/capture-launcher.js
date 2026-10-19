const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { chromium, webkit, devices, expect } = require('@playwright/test');
const { chromiumOptions } = require('../scripts/chromium-options');
const { mount, MANUAL_CONFIG, launcher, launcherMenu } = require('./helpers');

const destination = process.env.XENGLISH_LAUNCHER_OUTPUT || path.join(__dirname, '..', 'artifacts', 'launcher-review');
const temporary = path.join(destination, '.video');
const sourcePath = process.env.XENGLISH_TEST_SCRIPT || path.join(__dirname, '..', 'x-english.user.js');
const source = fs.readFileSync(sourcePath);
const metadata = {
  version: require('../package.json').version,
  sourceSHA256: crypto.createHash('sha256').update(source).digest('hex'),
  generatedAt: new Date().toISOString(), fixture: 'Invented X/Spectrum prose; local GM mocks only',
  deviceCapture: false, realAPIRequests: false,
  note: 'Actual production animation speed on a desktop browser. This is not an iPhone frame-rate measurement. Videos use DPR 1.',
  captures: [], recordings: []
};
const save = () => fs.writeFileSync(path.join(destination, 'preview-info.json'), `${JSON.stringify(metadata, null, 2)}\n`);

async function decorate(page) {
  await page.addStyleTag({ content: `
    body { font-size:18px;line-height:1.55;background:#fff;color:#141821; }
    header { padding:15px 18px;background:transparent;font-size:18px; }
    .lead-space { height:42px;padding:12px 18px;font-size:11px;color:#7c7a88; }
    article { background:transparent;padding:18px;min-height:220px; }
    #tweet-a [data-testid="User-Name"] { color:#797380;font-size:14px; }
    #tweet-a [data-testid="tweetText"] { white-space:pre-line; }
    .filler { font-size:12px; }
    @media(prefers-color-scheme:dark) { body { background:#08090c;color:#eceaf0; } header,article { background:transparent;border-color:#282830; } }
  ` });
  await page.locator('body > header').evaluate(node => { node.textContent = '←　阅读'; });
  await page.locator('.lead-space').evaluate(node => { node.textContent = '分裂菜单预览 · 模拟页面'; });
  await page.locator('#tweet-a [data-testid="User-Name"]').evaluate(node => { node.textContent = 'Reading notes · @reading_demo'; });
  await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(node => {
    node.textContent = 'A judicious comparison reveals more than a striking first impression.\n\nThe useful question is whether an unfamiliar expression gives you a more precise way to describe what you already understand.';
  });
  await page.locator('#tweet-b [data-testid="User-Name"]').evaluate(node => { node.textContent = 'Morning notes · @morning_demo'; });
  await page.locator('.filler').evaluate(node => { node.textContent = '继续阅读'; });
}

async function prepare(context, spectrum = false) {
  await context.route('**/*', route => route.abort());
  const page = await context.newPage();
  await mount(page, spectrum ? {
    fixture: fs.readFileSync(path.join(__dirname, 'spectrum-fixture.html'), 'utf8').replace('<head>', '<head><meta charset="utf-8">'),
    url: 'https://spectrum.ieee.org/reading-pilot', config: { ...MANUAL_CONFIG, spectrumEnabled: true },
    beforeInject: async page => {
      await page.locator('body > header').evaluate(node => { node.textContent = 'IEEE Spectrum · 交互预览'; });
      // Exclusion probes remain in the test fixture; the review picture shows
      // only its invented article prose, not debugging placeholder labels.
      await page.addStyleTag({content:'#ad,#caption,#recommendation,#editor,#code,#author,#comment,#related{display:none}'});
    }
  } : { config: MANUAL_CONFIG, beforeInject: decorate });
  await expect(launcher(page)).toBeVisible();
  await page.waitForTimeout(550);
  return page;
}

async function settled(page) {
  await page.evaluate(async () => {
    const root = document.querySelector('#xenglish-root').shadowRoot;
    await Promise.allSettled(root.querySelector('.article-dock').getAnimations({ subtree: true }).map(animation => animation.finished));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function inspect(page) {
  return page.evaluate(() => {
    const root = document.querySelector('#xenglish-root').shadowRoot;
    const rect = node => { const r = node.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height, right:r.right, bottom:r.bottom }; };
    return { viewport:{width:innerWidth,height:innerHeight}, documentWidth:document.documentElement.scrollWidth,
      core:rect(root.querySelector('.launcher-core')),
      options:[...root.querySelectorAll('.launcher-option')].map(node => ({ label:node.textContent, bounds:rect(node),
        material:getComputedStyle(node).backdropFilter || getComputedStyle(node).webkitBackdropFilter,
        animations:node.getAnimations().map(animation => ({ id:animation.id,startTime:animation.startTime,currentTime:animation.currentTime,playState:animation.playState })) })),
      requests:window.__gm.requests.map(request => request.input.task) };
  });
}

async function capture(browser, browserName, width, colorScheme, spectrum = false) {
  const context = await browser.newContext({ ...devices['iPhone 13'], viewport:{width,height:700},
    deviceScaleFactor:1,colorScheme,reducedMotion:'no-preference' });
  try {
    const page = await prepare(context, spectrum);
    await launcher(page).focus(); await page.keyboard.press('Shift+F10'); await settled(page);
    const state = await inspect(page);
    for (const { bounds } of state.options) {
      if (bounds.x < -1 || bounds.y < -1 || bounds.right > width + 1 || bounds.bottom > 701 || bounds.height < 44) throw new Error(`Menu layout invalid: ${JSON.stringify(state)}`);
    }
    expect(state.requests).toEqual([]);
    expect(state.options.map(option => option.label)).toEqual(['阅读控制','设置','恢复自动标记','收藏']);
    const name = `${browserName}-${spectrum ? 'spectrum' : 'x'}-${width}-${colorScheme}`;
    await page.screenshot({path:path.join(destination,`${name}.png`),animations:'allow'});
    metadata.captures.push({name,browser:browser.version(),...state}); save();
  } finally { await context.close(); }
}

async function record(browser, colorScheme) {
  const context = await browser.newContext({ ...devices['iPhone 13'],viewport:{width:390,height:700},
    deviceScaleFactor:1,colorScheme,reducedMotion:'no-preference',recordVideo:{dir:temporary,size:{width:390,height:700}} });
  const page = await prepare(context); const video = page.video();
  await page.evaluate(() => {
    const root = document.querySelector('#xenglish-root').shadowRoot;
    const read = () => ({ at:performance.now(), hidden:root.querySelector('.launcher-menu').hidden,
      expanded:root.querySelector('.article-menu').getAttribute('aria-expanded'),
      items:[...root.querySelectorAll('.launcher-option')].map(node => {
        const style = getComputedStyle(node); const rect = node.getBoundingClientRect();
        return {opacity:+style.opacity,transform:style.transform,x:rect.x,y:rect.y,width:rect.width,height:rect.height,
          animations:node.getAnimations().map(a => ({id:a.id,currentTime:a.currentTime,startTime:a.startTime,rate:a.playbackRate,state:a.playState}))};
      }) });
    window.__launcherFrames = []; window.__launcherClicks = []; window.__launcherRecording = true;
    const frame = () => { if (!window.__launcherRecording) return; window.__launcherFrames.push(read()); requestAnimationFrame(frame); };
    let beforeClick = null;
    document.addEventListener('click', event => {
      if (!event.composedPath().includes(root.querySelector('.article-menu'))) return;
      beforeClick = read();
    },true);
    // Native event dispatch may checkpoint microtasks between listeners. This
    // target listener runs after the product's own target listener, so 'after'
    // is truly after the toggle rather than between capture and target phases.
    root.querySelector('.article-menu').addEventListener('click', () => {
      if(beforeClick) window.__launcherClicks.push({before:beforeClick,after:read()});
      beforeClick=null;
    });
    requestAnimationFrame(frame);
  });
  const tap = async () => {
    await launcherMenu(page).focus(); await page.keyboard.press('Enter');
  };
  // The keyboard alternative can reverse an in-flight surface without waiting
  // for animation stability. Touch users open the round control by holding it.
  const menuHidden = () => page.locator('.launcher-menu').evaluate(node=>node.hidden);
  await page.waitForTimeout(350); await tap(); await page.waitForTimeout(900);
  await tap(); await page.waitForTimeout(650); expect(await menuHidden(),'Ordinary closing must stay closed').toBe(true);
  await tap(); await page.waitForTimeout(110); await tap(); await tap();
  await page.waitForTimeout(850); expect(await menuHidden(),'Reversing the close must leave the menu open').toBe(false);
  await tap(); await page.waitForTimeout(600); expect(await menuHidden()).toBe(true);
  await tap(); await page.waitForTimeout(900);
  await page.getByRole('menuitem',{name:'阅读控制',exact:true}).tap();
  await page.waitForTimeout(900);
  const result = await page.evaluate(() => { window.__launcherRecording = false; return {frames:window.__launcherFrames,clicks:window.__launcherClicks,requests:window.__gm.requests.map(request=>request.input.task)}; });
  expect(result.requests).toEqual([]);
  const transitions = result.clicks.map(({before,after}) => ({ at:before.at,wasHidden:before.hidden,
    expandedBefore:before.expanded,expandedAfter:after.expanded,
    // A display:none box has no meaningful pre-entry geometry or opacity.
    geometryJump: before.hidden ? null : Math.max(...before.items.map((item,index) => Math.hypot(item.x-after.items[index].x,item.y-after.items[index].y))),
    opacityJump:before.hidden ? null : Math.max(...before.items.map((item,index) => Math.abs(item.opacity-after.items[index].opacity))),
    sharedStartTimes:after.items.map(item=>item.animations[0]?.startTime),
    rates:after.items.map(item=>item.animations[0]?.rate) }));
  for(const transition of transitions.filter(item=>!item.wasHidden)) {
    expect(transition.geometryJump,'Reversing a visible menu must preserve its current pose').toBeLessThan(.1);
    expect(transition.opacityJump,'Reversing a visible menu must preserve its opacity').toBeLessThan(.001);
  }
  const sharedClockMismatchFrames = result.frames.filter(frame=>!frame.hidden).filter(frame=> {
    const times = frame.items.map(item=>item.animations[0]?.startTime).filter(Number.isFinite);
    return times.length===3 && Math.max(...times)-Math.min(...times)>.02;
  }).length;
  expect(sharedClockMismatchFrames,'The three menu surfaces must keep the same animation clock').toBe(0);
  const basename = `launcher-motion-${colorScheme}`;
  fs.writeFileSync(path.join(destination,`${basename}-frames.json`),`${JSON.stringify(result,null,2)}\n`);
  await context.close();
  const webm = path.join(destination,`${basename}.webm`); await video.saveAs(webm); await video.delete();
  const mp4 = path.join(destination,`${basename}.mp4`);
  const trimStart = Math.max(0, result.frames[0].at / 1000 - .08);
  const conversion = spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-ss',String(trimStart),'-i',webm,'-c:v','libx264','-preset','fast','-crf','22','-pix_fmt','yuv420p','-movflags','+faststart',mp4],{encoding:'utf8'});
  if (conversion.status!==0) throw new Error(conversion.error?.message||conversion.stderr);
  const contact = spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-i',mp4,'-vf','fps=5,scale=156:280,tile=8x4','-frames:v','1',path.join(destination,`${basename}-contact.png`)],{encoding:'utf8'});
  if (contact.status!==0) throw new Error(contact.error?.message||contact.stderr);
  metadata.recordings.push({name:basename,colorScheme,frameCount:result.frames.length,transitions,sharedClockMismatchFrames,setupTrimSeconds:trimStart,
    interactions:['open','close','open then reverse while opening then reopen','close','open','reading controls'],productionSpeed:true}); save();
}

(async () => {
  fs.mkdirSync(temporary,{recursive:true});
  const browser = await chromium.launch(chromiumOptions(chromium));
  try {
    for(const width of [390,320]) for(const scheme of ['light','dark']) await capture(browser,'chromium',width,scheme);
    await capture(browser,'chromium',390,'light',true);
    for(const scheme of ['light','dark']) await record(browser,scheme);
  } finally { await browser.close(); }
  if(process.argv.includes('--webkit')) {
    const browser = await webkit.launch();
    try { for(const width of [390,320]) for(const scheme of ['light','dark']) await capture(browser,'webkit',width,scheme); }
    finally { await browser.close(); }
  }
  const finalSourceSHA256 = crypto.createHash('sha256').update(fs.readFileSync(sourcePath)).digest('hex');
  expect(finalSourceSHA256,'The product source must remain unchanged during the capture run').toBe(metadata.sourceSHA256);
  fs.rmSync(temporary,{recursive:true,force:true}); save();
  console.log(`Saved ${metadata.captures.length} screenshots and ${metadata.recordings.length} original-speed videos in ${destination}`);
})().catch(error=>{console.error(error);process.exitCode=1;});
