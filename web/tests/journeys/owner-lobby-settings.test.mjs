// Owner 2026-10-12: real join → vehicle → Ready, with host input administration in the pause menu.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync } from 'node:fs';
import { chromium, webkit } from 'playwright';
import { build } from '../../landing/tests/lib/site.mjs';
import { chromiumArgs } from './lib/chromium.mjs';
import { serveWithLocalStun } from './lib/stun.mjs';
const deployed = process.env.JJ_PREVIEW_URL ? new URL(process.env.JJ_PREVIEW_URL) : null;
const BASE = deployed ? deployed.pathname.replace(/\/?$/, '/') : '/p/owner-lobby/';
const dist = deployed ? null : build('./', 'owner-lobby');
const wait = async (page, fn, arg) => { try { return await page.waitForFunction(fn, arg, { timeout: 30000, polling: 100 }); } catch (e) { console.log('WAIT FAILED', String(fn), await page.evaluate(() => ({room:window.__jjRoom?.view(), seats:JSON.stringify(window.__jjRoom?.view()?.seats), controller:window.__jjController?.inspect(), fault:document.querySelector('[data-fault]')?.textContent, chrome:JSON.stringify(window.__jjChrome?.state), history:JSON.stringify(window.__jjChrome?.history), menuHidden:!!document.querySelector('[data-menu]')?.closest('[hidden]'), menuText:document.querySelector('[data-menu], [data-controllers-view], [data-controls-view]')?.textContent?.slice(0,200)}))); throw e; } };
const shot = async (page, name) => {
  if (!process.env.JJ_CAPTURE_DIR) return;
  mkdirSync(process.env.JJ_CAPTURE_DIR, { recursive: true });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.screenshot({path: `${process.env.JJ_CAPTURE_DIR}/${name}.jpg`, quality: 85});
};
// WebKit quarantined (CI owner, br-wweu, owner BrownHill): failed at 36 s in run 5598 (job 12288).
for (const engine of [chromium, webkit]) test(`${engine.name()}: phone, keys and pad choose visibly; settings preserve pause and controller actions`, { timeout: 300000 }, async () => {
  const server = deployed ? {origin:deployed.origin,close:async()=>{}} : await serveWithLocalStun(dist, BASE);
  const browser = await engine.launch(engine === chromium ? {channel:process.env.JJ_CHROMIUM_GPU==='native'?'chromium':undefined,args: chromiumArgs} : {});
  const errors = [];
  let host;
  try {
    host = await (await browser.newContext({viewport:{width:1366,height:768}})).newPage();
    await host.addInitScript(() => {
      localStorage.setItem('jj.hostVehicle.1', 'tradie-ute');
      window.__pads = [];
      navigator.getGamepads = () => window.__pads;
      window.__pad = (axes, ready = false) => {
        window.__pads[0] = {index:0,id:'Owner journey pad',connected:true,mapping:'standard',axes,buttons:Array.from({length:17},(_,i)=>({pressed:i===9&&ready,value:i===9&&ready?1:0}))};
      };
    });
    host.on('pageerror', e=>errors.push(e.message));
    await host.goto(`${server.origin}${BASE}host?room&test=live`);
    await wait(host, () => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby');
    assert.equal(await host.locator('[data-jj-input-drawer]').count(), 0, 'no floating input panel');
    assert.equal(await host.locator('[data-screen=lobby] [data-act=catch-up]').count(), 0);
    await host.getByRole('button',{name:'Host menu',exact:true}).click();
    for (const name of ['Race rules','Controllers','Display & sound','Advanced']) assert.equal(await host.getByRole('button',{name,exact:true}).count(),1);
    await host.getByRole('button',{name:'Race rules',exact:true}).click();
    assert.match(await host.locator('[data-race-rules]').innerText(),/Give trailing racers a small speed and boost recharge advantage\./);
    assert.equal(await host.getByRole('button',{name:'Light',exact:true}).getAttribute('aria-pressed'),'true');
    await host.getByRole('button',{name:'Off',exact:true}).click();
    await wait(host,()=>window.__jjRoom.view().catchUp===false);
    await host.getByRole('button',{name:'Light',exact:true}).click();
    await wait(host,()=>window.__jjRoom.view().catchUp===true);
    // Council review round 3 (#7): laps start on Auto (the track's length decides), lit; a chosen number lights in its place.
    const lapsLit = () => document.querySelector('[data-race-rules] [data-rule=laps][aria-pressed=true]')?.dataset.value;
    assert.equal(await host.evaluate(lapsLit),'auto');
    assert.equal(await host.evaluate(()=>window.__jjRoom.view().lapsAuto),true);
    await host.locator('[data-race-rules] [data-rule=laps][data-value="3"]').click();
    await wait(host,()=>window.__jjRoom.view().lapsAuto===false&&window.__jjRoom.view().nextLaps===3);
    await wait(host,()=>document.querySelector('[data-race-rules] [data-rule=laps][aria-pressed=true]')?.dataset.value==='3');
    await host.locator('[data-race-rules] [data-rule=laps][data-value="auto"]').click();
    await wait(host,()=>window.__jjRoom.view().lapsAuto===true);
    await wait(host,()=>document.querySelector('[data-race-rules] [data-rule=laps][aria-pressed=true]')?.dataset.value==='auto');
    await shot(host,`${engine.name()}-race-rules`);
    await host.getByRole('button',{name:'Back',exact:true}).click();
    await host.getByRole('button',{name:'Controllers',exact:true}).click();
    await host.locator('[data-jj-input-drawer] [data-act=add][data-source="1"]').click();
    await wait(host,()=>window.__jjRoom.view().seats.some(s=>s.localSource===1&&s.vehicle==='tradie-ute'&&s.choosing&&!s.ready));
    await shot(host,`${engine.name()}-controllers`);
    await host.getByRole('button',{name:'Back',exact:true}).click();
    await host.getByRole('button',{name:'Close',exact:true}).click();
    await host.locator('[data-local-use="1"]').click();
    await wait(host,()=>window.__jjRoom.view().seats.find(s=>s.localSource===1)?.choosing===false);
    // A pad's first Start joins only. Steer chooses; the next Start confirms, and a further Start readies.
    await host.evaluate(()=>window.__pad([0,0,0,0],true));
    await wait(host,()=>window.__jjRoom.view().seats.some(s=>s.localSource!==1&&s.localSource!==null));
    const padSource = await host.evaluate(()=>window.__jjRoom.view().seats.find(s=>s.localSource!==1&&s.localSource!==null).localSource);
    await host.evaluate(()=>window.__pad([0,0,0,0],false));
    await wait(host,source=>window.__jjRoom.view().seats.find(s=>s.localSource===source)?.choosing===true,padSource);
    await host.evaluate(()=>window.__pad([0,0,1,0],false));
    await wait(host,source=>window.__jjRoom.view().seats.find(s=>s.localSource===source)?.vehicle==='tradie-ute',padSource);
    // br-bwju.9: a pad player sees where its pick sits in the roster and how many cars there are, as a phone does.
    const options = await host.locator(`[data-local-vehicle="${padSource}"] option`).evaluateAll(os=>os.map(o=>o.value));
    await wait(host,([source,want])=>document.querySelector(`.lb-cc:has([data-local-vehicle="${source}"]) [data-local-count]`)?.textContent===want,[padSource,`Car ${options.indexOf('tradie-ute')+1} of ${options.length}`]);
    assert.ok(await host.locator(`.lb-cc:has([data-local-vehicle="${padSource}"]) [data-local-count]`).isVisible(),'the count is on screen');
    await shot(host,`${engine.name()}-pad-car-count`);
    await host.evaluate(()=>window.__pad([0,0,0,0],true));
    await wait(host,source=>window.__jjRoom.view().seats.find(s=>s.localSource===source)?.choosing===false,padSource);
    assert.equal(await host.evaluate(source=>window.__jjRoom.view().seats.find(s=>s.localSource===source).ready,padSource),false);
    await host.evaluate(()=>window.__pad([0,0,0,0],false));
    await wait(host,source=>window.__jjControls.vehicleChoices().find(p=>p.source===source)?.readyHeld===false,padSource);
    await host.evaluate(()=>window.__pad([0,0,0,0],true));
    await wait(host,source=>window.__jjRoom.view().seats.find(s=>s.localSource===source)?.ready===true,padSource);
    await host.evaluate(()=>window.__pad([0,0,0,0],false));
    const phone = await (await browser.newContext({viewport:{width:412,height:915},hasTouch:true})).newPage();
    // The remembered car is per realm (`jj.car.<realm>`): `test` locally, `preview` on a deployed preview.
    const {realm} = await (await fetch(`${server.origin}${BASE}version`)).json();
    await phone.addInitScript(r=>{localStorage.setItem(`jj.car.${r}`,'tradie-ute');localStorage.setItem('jj.tutorial','done');},realm);
    phone.on('pageerror', e=>errors.push(e.message));
    await phone.goto(await host.evaluate(()=>window.__jjNet.joinUrl()));
    await wait(phone,()=>window.__jjController?.inspect().phase==='ready-to-join');
    await phone.locator('#name').fill('Davo');
    await phone.getByRole('button',{name:'Join the race'}).click();
    await phone.locator('[data-overlay=cars]').waitFor();
    assert.equal(await phone.locator('[data-car-name]').textContent(),'Tradie Ute');
    assert.equal(await phone.locator('[data-act=ready]').isDisabled(),true);
    await shot(phone,`${engine.name()}-phone-choice`);
    // Joining asks for fullscreen, and the browser's window follows the document both ways a little later: a resize
    // while the window is fullscreen is refused ("restore it to normal state first", CI 30138, 30459 and 30479 on the
    // eris slots). Leaving once was not enough there: the window is fullscreen before the document says so, so a leave
    // asked for in between did nothing and the window then stayed fullscreen for good (fifty retries of the resize
    // alone, 5 s, all refused; in the CI image 3 runs of 12 read "not fullscreen" twice with the resize refused, then
    // fullscreen). So each try leaves fullscreen if the document is in it by then, as a person rotating the phone would.
    const fullscreen=[];
    for(let k=0;;k++){
      fullscreen.push(await phone.evaluate(async()=>{const was=!!document.fullscreenElement; if(was) await document.exitFullscreen(); return was;}));
      try{await phone.setViewportSize({width:915,height:412}); if(k) console.log(`# ${engine.name()}: the phone's resize took ${k+1} tries; the document was fullscreen at each: ${fullscreen.map(Number).join('')}`); break;}
      catch(e){if(k>=100||!/restore it to normal state/.test(e.message)) throw new Error(`${e.message} (the document was fullscreen at each try: ${fullscreen.map(Number).join('')})`); await phone.waitForTimeout(100);}
    }
    assert.equal(await phone.locator('[data-overlay=cars]').count(),1,'resize rehosts one picker');
    await shot(phone,`${engine.name()}-phone-choice-landscape`);
    await phone.getByRole('button',{name:'Use this vehicle'}).click();
    await wait(host,()=>window.__jjRoom.view().seats.find(s=>s.name==='Davo')?.choosing===false);
    await shot(phone,`${engine.name()}-phone-ready`);
    await shot(host,`${engine.name()}-lobby-three`);
    for(const [width,height] of [[412,915],[915,412],[375,667],[1920,1080],[1366,768],[673,841],[841,673]]) {
      await host.setViewportSize({width,height});
      await shot(host,`${engine.name()}-lobby-${width}x${height}`);
      // br-zhuw: every picker and legend under the roster is reachable (inside the strip, which scrolls), never under the
      // footer or into Start race, and the announcer's caption covers no lobby text while it shows.
      const lay = await host.evaluate(()=>{
        const box=(e)=>e.getBoundingClientRect();
        const meet=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
        const strip=document.querySelector('.lb-controls:not([hidden])');
        const foot=document.querySelector('.jj-foot, footer, [data-foot]');
        const go=document.querySelector('.lb-go');
        const cap=document.querySelector('#jj-caption .capt, #jj-caption > *');
        const out={stripUnderFoot:false,stripIntoGo:false,unreachable:[],captionOver:[]};
        if(strip){
          const s=box(strip);
          if(foot) out.stripUnderFoot=s.bottom>box(foot).top+1;
          if(go&&getComputedStyle(go).display!=='none') out.stripIntoGo=meet(s,box(go));
          // Reachable: scrolling the strip brings each card's top into view, and its bottom (a card can be taller than
          // the strip on a short landscape screen).
          // The strip is measured after each scroll: WebKit may scroll the clipped lobby around it as well, moving it.
          for(const cc of strip.querySelectorAll('.lb-cc')){
            cc.scrollIntoView({block:'start'});
            let v=box(strip);
            const top=box(cc).top>=v.top-1&&box(cc).top<v.bottom;
            cc.scrollIntoView({block:'end'});
            v=box(strip);
            const bottom=box(cc).bottom<=v.bottom+1&&box(cc).bottom>v.top;
            if(!(top&&bottom)) out.unreachable.push(`${cc.textContent.trim().slice(0,30)} card ${JSON.stringify([box(cc).top,box(cc).bottom].map(Math.round))} strip ${JSON.stringify([v.top,v.bottom].map(Math.round))} scroll ${strip.scrollHeight}/${strip.clientHeight} ${getComputedStyle(strip).overflowY}`);
          }
        }
        if(cap&&box(cap).height>0) for(const e of document.querySelectorAll('.lobby .lb-hint, .lobby .lb-cc, .lobby .lcard')) if(meet(box(e),box(cap))) out.captionOver.push(e.className);
        return out;
      });
      assert.deepEqual(lay,{stripUnderFoot:false,stripIntoGo:false,unreachable:[],captionOver:[]},`${engine.name()} lobby ${width}x${height}: ${JSON.stringify(lay)}`);
      if(width<500) {
        // Visual staging: a just-arrived room update can replace this card while Playwright waits for stability.
        await host.locator(`[data-local-ready="${padSource}"]`).evaluate(el=>el.scrollIntoView({block:'nearest'}));
        await shot(host,`${engine.name()}-lobby-pad-choice-${width}x${height}`);
      }
      await host.getByRole('button',{name:'Host menu',exact:true}).click();
      for(const section of ['Controllers','Race rules','Display & sound','Advanced']) {
        await host.getByRole('button',{name:section,exact:true}).click();
        await shot(host,`${engine.name()}-${section.replaceAll(' ','-').replace('&','and')}-${width}x${height}`);
        if(section==='Controllers' && height<500) {
          await host.getByRole('button',{name:'Back',exact:true}).evaluate(el=>el.scrollIntoView({block:'nearest'}));
          await shot(host,`${engine.name()}-Controllers-scrolled-${width}x${height}`);
        }
        if(section==='Display & sound' && width===1920 && await host.locator('[data-act=fullscreen]').count()) {
          await host.locator('[data-act=fullscreen]').click();
          await wait(host,()=>!!document.fullscreenElement);
          await shot(host,`${engine.name()}-host-fullscreen-${width}x${height}`);
          await host.evaluate(()=>document.exitFullscreen());
        }
        await host.getByRole('button',{name:'Back',exact:true}).click();
      }
      await host.getByRole('button',{name:'Close',exact:true}).click();
    }
    // The rest runs at the laptop size, as it did before the foldable sizes (br-8qen) joined the end of the loop.
    await host.setViewportSize({width:1366,height:768});
    await host.locator('[data-local-ready="1"]').click();
    await wait(host,()=>window.__jjRoom.view().seats.find(s=>s.localSource===1)?.ready===true);
    // br-b2sv: the phone's command counts before Ready: sent (cmds) and dropped on a closed channel, to tell a lost click
    // from a dropped command.
    const cmdsBefore = await phone.evaluate(()=>window.__jjController.inspect().stats);
    await phone.locator('[data-act=ready]').click();
    await wait(host,()=>window.__jjRoom.view().phase==='Running').catch(async e=>{
      console.log('PHONE', JSON.stringify({cmdsBefore, ...await phone.evaluate(()=>({inspect:window.__jjController?.inspect(), ready:document.querySelector('[data-act=ready]')?.outerHTML}))}));
      throw e;
    });
    assert.equal(await host.locator('[data-jj-input-drawer]').count(),0);
    // Manual Recover keeps this damaged vehicle; an out-of-bounds wreck creates a fresh one and persistent dynamic remains.
    await host.evaluate(()=>window.__jjTest.hold(true));
    const car = await host.evaluate(()=>window.__jjRoom.view().seats.find(s=>s.name==='Davo').car);
    const before = await host.evaluate(async car=>(await window.__jjTest.observe()).cars.find(c=>c.car===car),car);
    await host.evaluate(async ({car,before})=>{
      await window.__jjTest.command({cmd:'damage',car,part:'front',health:0});
      await window.__jjTest.command({cmd:'place',car,pose:{x:before.position[0],y:before.position[1]+2,z:before.position[2],headingDeg:before.headingDeg,rollDeg:180},linvel:[0,0,0]});
      await window.__jjTest.step(1);
    },{car,before});
    await phone.locator('[data-act=recover]').click();
    let recovered;
    for(let i=0;i<100;i++) {
      await host.evaluate(()=>window.__jjTest.step(1));
      recovered = await host.evaluate(async car=>(await window.__jjTest.observe()).cars.find(c=>c.car===car),car);
      if(recovered.race.recoveries>before.race.recoveries) break;
      await host.waitForTimeout(20);
    }
    assert.ok(recovered.race.recoveries>before.race.recoveries,'real phone Recover reached the existing car');
    assert.equal(recovered.vehicle,before.vehicle);
    assert.equal(recovered.parts.find(p=>p.part==='front').state,'detached','Recover retains damage');
    assert.equal(recovered.husks,before.husks,'Recover adds no husk');
    await host.evaluate(async car=>{await window.__jjTest.command({cmd:'place',car,pose:{x:0,y:-100,z:0,headingDeg:0},linvel:[0,0,0]});await window.__jjTest.step(360);},car);
    const wrecked = await host.evaluate(()=>window.__jjTest.observe());
    const fresh = wrecked.cars.find(c=>c.car===car);
    assert.equal(fresh.vehicle,before.vehicle,'wreck keeps the selected roster vehicle');
    assert.ok(fresh.race.wrecks>before.race.wrecks);
    assert.ok(fresh.husks>before.husks);
    assert.ok(fresh.parts.every(p=>p.state==='intact'),'wreck respawn restores every part');
    assert.ok(wrecked.debris.length>=before.parts.length,'old husk and parts remain');
    assert.ok(wrecked.debris.every(d=>d.dynamic===true),'all old remains are dynamic');
    await host.evaluate(()=>window.__jjTest.step(240));
    const later = await host.evaluate(()=>window.__jjTest.observe());
    assert.ok(later.debris.length>=wrecked.debris.length,'remains persist beyond the respawn hold');
    assert.ok(later.debris.every(d=>d.dynamic===true));
    await host.evaluate(()=>window.__jjTest.hold(false));
    await host.getByRole('button',{name:'Pause',exact:true}).click();
    await wait(host,async()=>((await window.__jjTest.observe()).host.pauseMask & 1) !== 0);
    await wait(host,()=>window.__jjChrome.state.menu===true && !!document.querySelector('[data-menu] [data-act=display]'));
    await host.getByRole('button',{name:'Display & sound',exact:true}).click();
    await host.locator('#jj-mute').click();
    assert.equal(await host.evaluate(()=>window.__jjAudio.state().muted),true);
    await shot(host,`${engine.name()}-display-sound`);
    await host.getByRole('button',{name:'Back',exact:true}).click();
    await host.getByRole('button',{name:'Advanced',exact:true}).click();
    await host.getByRole('button',{name:'Diagnostics',exact:true}).click();
    await host.locator('[data-diag-code]').waitFor();
    await shot(host,`${engine.name()}-advanced`);
    await host.keyboard.press('Escape');
    assert.equal(await host.evaluate(()=>window.__jjChrome.state.menu),false);
    await wait(host,async()=>((await window.__jjTest.observe()).host.pauseMask & 1) === 0);
    // Controllers actions use the reliable menu lane while paused; the latest Sit out choice wins.
    await host.getByRole('button',{name:'Pause',exact:true}).click();
    await host.getByRole('button',{name:'Controllers',exact:true}).click();
    const localRow = host.locator('[data-jj-input-drawer] li[data-source="1"]');
    await localRow.getByRole('button',{name:'Sit out',exact:true}).click();
    await localRow.getByRole('button',{name:'Return',exact:true}).click();
    await shot(host,`${engine.name()}-controllers-racing-actions`);
    await host.keyboard.press('Escape');
    await host.waitForTimeout(4500);
    await wait(host,()=>window.__jjRoom.view().seats.find(s=>s.localSource===1)?.presence==='Active');
    const oldLocal = await host.evaluate(()=>window.__jjRoom.view().seats.find(s=>s.localSource===1).seat);
    await host.getByRole('button',{name:'Pause',exact:true}).click();
    // br-guz1: Leave holds still from the Controllers page's first draw. Its box is read every frame for 2 s from the
    // frame it first appears, while the pointer leaves the drawer and comes back onto Leave, as a person's would. Before
    // the fix a race's fold for the floating drawer reached this page: the bar and the helper's block above the rows showed
    // only while the pointer was over the drawer, so Leave sat at y 313 or 406 (1366x768) by where the pointer was, and a
    // press made just as the pointer arrived landed beside it (CI run 31242 and eris, 1 run in 10: 'down:-'). And the
    // menu centred the panel above the announcer caption's reserved space, so a caption ending moved Leave 27 px.
    await host.evaluate(()=>{
      window.__leaveBoxes = null;
      const boxes = [];
      let t0 = null;
      let was = '';
      const frame = ()=>{
        const b = document.querySelector('[data-controllers-view] [data-jj-input-drawer] li[data-source="1"] [data-act=leave]')?.getBoundingClientRect();
        if (b && t0 === null) t0 = performance.now();
        if (b) {
          const box = [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)];
          // Each frame's box, and with each new box what was on the page: the panel's top and height, and the rows.
          const now = box.join(',');
          const p = document.querySelector('[data-controllers-view]').getBoundingClientRect();
          boxes.push([Math.round(performance.now()-t0), ...box, ...(now === was ? [] : [`panel ${Math.round(p.top)}+${Math.round(p.height)}`, [...document.querySelectorAll('[data-controllers-view] .dr-rows li')].map(li=>li.textContent).join(' | ')])]);
          was = now;
        }
        if (t0 !== null && performance.now()-t0 >= 2000) window.__leaveBoxes = boxes; else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    await host.getByRole('button',{name:'Controllers',exact:true}).click();
    const leave = localRow.getByRole('button',{name:'Leave',exact:true});
    await leave.waitFor();
    await host.mouse.move(2,2);
    await host.waitForTimeout(500);
    await leave.hover();
    await wait(host,()=>window.__leaveBoxes !== null);
    const boxes = await host.evaluate(()=>window.__leaveBoxes);
    const where = new Set(boxes.map(b=>b.slice(1,5).join(',')));
    assert.equal(where.size,1,`Leave held still for 2 s from the page's first draw (${boxes.length} frames): ${JSON.stringify(boxes.filter(b=>b.length>5))}`);
    // A press on Leave that is still down when the drawer has something new to draw still leaves. The pad is unplugged
    // while the button is held, which rewrites the pad's row (the drawer redraws every 500 ms when its text changed).
    // Before the fix the redraw replaced the pressed button, its click went nowhere and the row never offered Add (CI
    // run 30845, WebKit: 'down:leave' then 'click:-', then 30 s waiting for Add). A person's press lasts a tenth of a
    // second or more; a slow host makes the gap between a script's press and release as long.
    // The menu's history (its last 24 entries) records each press with the button it hit: one press, and it is on Leave.
    await leave.hover();
    await host.mouse.down();
    const hit = await host.evaluate(()=>(window.__jjChrome?.history ?? []).filter(h=>h.startsWith('down:')).at(-1));
    assert.ok(hit?.startsWith('down:leave'),`the press began on Leave: ${hit}`);
    await host.evaluate(()=>{
      const pad = window.__pads[0]; window.__pads[0]=null;
      const e = new Event('gamepaddisconnected');
      Object.defineProperty(e,'gamepad',{value:{...pad,connected:false}});
      window.dispatchEvent(e);
    });
    const padRow = host.locator(`[data-jj-input-drawer] li[data-source="${padSource}"]`);
    await host.waitForTimeout(1200);
    assert.equal(await padRow.getAttribute('data-state'),'playing','the drawer holds its redraw while a button is pressed');
    await host.mouse.up();
    await localRow.getByRole('button',{name:'Add',exact:true}).click();
    await padRow.getByRole('button',{name:'Remove',exact:true}).click();
    await shot(host,`${engine.name()}-controllers-paused-add-remove`);
    await host.keyboard.press('Escape');
    await wait(host,old=>{
      const seats=window.__jjRoom.view().seats;
      return seats.length===2 && seats.some(s=>s.localSource===1 && s.seat!==old && s.car!==null);
    },oldLocal);
    await shot(host,`${engine.name()}-race-after-controllers`);
    assert.deepEqual(errors,[]);
  } catch(e) { console.log('errors', errors, 'host link', JSON.stringify(await host?.evaluate(()=>window.__jjNet?.inspect()).catch(()=>null)), 'menu', JSON.stringify(await host?.evaluate(()=>({state:window.__jjChrome?.state, history:window.__jjChrome?.history, pause:document.querySelector('[data-act=menu]')?.textContent, footers:document.querySelectorAll('footer [data-act=menu]').length, menus:document.querySelectorAll('[data-menu]').length, topAtPause:(()=>{const b=document.querySelector('[data-act=menu]')?.getBoundingClientRect(); const el=b&&document.elementFromPoint(b.x+b.width/2,b.y+b.height/2); return el?`${el.nodeName}.${el.className}`:null;})()})).catch(()=>null))); throw e; } finally { await browser.close(); await server.close(); }
});
