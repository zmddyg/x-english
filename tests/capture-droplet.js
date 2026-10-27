const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium, devices, expect } = require('@playwright/test');
const { chromiumOptions } = require('../scripts/chromium-options');
const { mount, MANUAL_CONFIG, launcher, launcherMenu, dialog, selectText, DEFINITION } = require('./helpers');
const destination = process.env.XENGLISH_DROPLET_OUTPUT || path.join(__dirname, '..', 'artifacts', 'droplet-review');
fs.mkdirSync(destination, { recursive: true });
const sourcePath = path.resolve(__dirname, '../x-english.user.js');
const snapshotPath = path.join(destination, 'captured-source.user.js');
fs.copyFileSync(sourcePath, snapshotPath);
process.env.XENGLISH_TEST_SCRIPT = snapshotPath;
const hash = () => crypto.createHash('sha256').update(fs.readFileSync(sourcePath)).digest('hex');
const metadata = { sourceSHA256: hash(), createdAt: new Date().toISOString(), engine: 'Chromium desktop', actualIPhone: false, realAPIRequests: false, snapshots: [], videoEvents: [] };
const save = () => fs.writeFileSync(path.join(destination, 'provenance.json'), JSON.stringify(metadata, null, 2));
async function decorate(page) {
  await page.addStyleTag({ content: `body{background:#f8f9fc;color:#242837;font-size:18px;line-height:1.6} header{background:transparent;border-color:#e5e7ed;padding:16px 18px}.lead-space{height:70px;padding:14px 18px;font-size:11px;color:#7c8092} article{background:transparent;border-color:#e5e7ed;padding:20px 18px} [data-testid="User-Name"]{color:#838396;font-size:13px}.filler{padding:18px;font-size:12px;background:radial-gradient(ellipse at 6% 7%,rgb(153 178 219 / 12%),transparent 55%)} @media(prefers-color-scheme:dark){body{background:#10121a;color:#e9eaf3}header,article{background:transparent;border-color:#292d3b}.filler{background:radial-gradient(ellipse at 6% 7%,rgb(93 112 170 / 22%),transparent 55%)}}` });
  await page.locator('body > header').evaluate(node => { node.textContent = 'Reading notes'; });
  await page.locator('.lead-space').evaluate(node => { node.textContent = '界面预览 · 本地模拟内容'; });
  await page.locator('.filler').evaluate(node => { node.textContent = 'Continue reading'; });
}
async function prepare(browser, colorScheme, width = 390, recording = false) {
  const context = await browser.newContext({ ...devices['iPhone 13'],viewport:{width,height:700},deviceScaleFactor:2,colorScheme,reducedMotion:'no-preference', ...(recording ? {recordVideo:{dir:path.join(destination,'.video'),size:{width:390,height:700}}} : {}) });
  await context.route('**/*',route=>route.abort());
  const page = await context.newPage();
  await mount(page,{config:MANUAL_CONFIG,beforeInject:decorate});
  await expect(launcher(page)).toBeVisible(); await page.waitForTimeout(550);
  return {page,context};
}
async function pause(page,time) {
  await page.evaluate(time=>{
    const root=document.querySelector('#xenglish-root').shadowRoot;
    root.activeElement?.blur();
    const animations=[...root.querySelectorAll('.launcher-core,.launcher-option,.launcher-option > .launcher-icon')].flatMap(node=>node.getAnimations()).filter(a=>a.id.startsWith('xenglish-launcher'));
    for(const a of animations){a.pause();a.currentTime=time;}
  },time);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  return page.evaluate(time=>{
    const root=document.querySelector('#xenglish-root').shadowRoot;
    const animations=root.querySelector('.article-dock').getAnimations({subtree:true}).filter(a=>a.id.startsWith('xenglish-launcher'));
    const box=n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}};
    const path=root.querySelector('.liquid-rim').getAttribute('d');
    return {time,animations:animations.map(a=>({id:a.id,currentTime:a.currentTime,startTime:a.startTime})),core:box(root.querySelector('.launcher-core')),options:[...root.querySelectorAll('.launcher-option')].map(n=>({bounds:box(n),opacity:getComputedStyle(n).opacity})),liquid:{parts:(path.match(/M/g)||[]).length,bounds:box(root.querySelector('.launcher-liquid')),clip:getComputedStyle(root.querySelector('.launcher-liquid-glass')).clipPath},requests:window.__gm.requests.length};
  },time);
}
async function captureMenu(browser,theme) {
  const {page,context}=await prepare(browser,theme);
  try {
    const anchor=await launcher(page).boundingBox();
    const clipY=Math.max(0,anchor.y-145);
    await launcher(page).focus(); await page.keyboard.press('Shift+F10');
    await pause(page,0);
    for(const time of [0,180,270,310,350,620]) {
      const state=await pause(page,time);
      await page.screenshot({path:path.join(destination,`menu-${theme}-${time}.png`),scale:'css',animations:'allow'});
      await page.screenshot({path:path.join(destination,`menu-${theme}-${time}-detail.png`),scale:'css',animations:'allow',clip:{x:0,y:clipY,width:180,height:Math.min(240,700-clipY)}});
      metadata.snapshots.push({name:`menu-${theme}-${time}`,theme,...state}); save();
    }
  } finally {await context.close();}
}
async function captureWord(browser){
  const {page,context}=await prepare(browser,'light',320);
  try {
    await selectText(page,'contrition');
    await page.getByRole('button',{name:'查询选中的 contrition',exact:true}).tap();
    await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
    await page.waitForTimeout(550);
    await page.evaluate(()=>document.querySelector('#xenglish-root').shadowRoot.activeElement?.blur());
    await page.screenshot({path:path.join(destination,'word-320-light.png'),scale:'css',animations:'allow'});
  } finally{await context.close();}
}
async function record(browser){
  const {page,context}=await prepare(browser,'light',390,true);
  const video=page.video();
  try{
    const cdp=await context.newCDPSession(page);
    const rect=await launcher(page).boundingBox();
    const point={x:rect.x+rect.width/2,y:rect.y+rect.height/2};
    await page.evaluate(()=>{
      const root=document.querySelector('#xenglish-root').shadowRoot;
      window.__dropletFrames=[];window.__dropletRecording=true;
      const tick=()=>{if(!window.__dropletRecording)return;window.__dropletFrames.push({at:performance.now(),expanded:root.querySelector('.launcher').getAttribute('aria-expanded'),hidden:root.querySelector('.launcher-menu').hidden,parts:(root.querySelector('.liquid-rim').getAttribute('d').match(/M/g)||[]).length,animations:[...root.querySelectorAll('.launcher-core,.launcher-option,.launcher-option > .launcher-icon')].flatMap(n=>n.getAnimations()).filter(a=>a.id.startsWith('xenglish-launcher')).map(a=>({id:a.id,time:a.currentTime,rate:a.playbackRate}))});requestAnimationFrame(tick)};
      requestAnimationFrame(tick);
    });
    const mark=async name=>metadata.videoEvents.push({name,at:await page.evaluate(()=>performance.now())});
    await page.waitForTimeout(350);await mark('actual touch hold start');
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...point,radiusX:5,radiusY:5,id:0}]});
    await page.waitForTimeout(620);await mark('actual touch release');
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.waitForTimeout(850);
    await mark('close');await launcher(page).tap(); await page.waitForTimeout(600);
    const toggle=async()=>{await launcherMenu(page).focus();await page.keyboard.press('Enter');};
    await mark('keyboard alternative open');await toggle();
    await page.waitForTimeout(300);await mark('reverse while opening');await toggle();
    await page.waitForTimeout(35);await mark('reopen during close');await toggle();
    await page.waitForTimeout(1000);await mark('final close');await launcher(page).tap();
    await page.waitForTimeout(700);
    metadata.recording=await page.evaluate(()=>{window.__dropletRecording=false;return {frames:window.__dropletFrames,requests:window.__gm.requests.length}});
  }finally{await context.close();await video.saveAs(path.join(destination,'droplet-real-speed.webm'));await video.delete();}
}
(async()=>{
  fs.mkdirSync(destination,{recursive:true});
  const browser=await chromium.launch(chromiumOptions(chromium));
  try{for(const scheme of ['light','dark'])await captureMenu(browser,scheme);await captureWord(browser);await record(browser);}
  finally{await browser.close();}
  metadata.sourceSHA256After=hash();metadata.captureSourceSHA256=crypto.createHash('sha256').update(fs.readFileSync(snapshotPath)).digest('hex');save();console.log(`Captured ${metadata.snapshots.length} frames, 320px word card and real-speed touch video. Snapshot source: ${metadata.captureSourceSHA256}`);
})().catch(error=>{console.error(error);process.exitCode=1});
