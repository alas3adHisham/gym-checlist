// Browser checks. Needs Playwright with Chromium. Serves the app under a nested path, like GitHub Pages.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const assert = require('assert/strict');

const root = path.join(__dirname, '..');
const BASE = '/some/project/';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const program = JSON.parse(fs.readFileSync(path.join(root, 'program.json')));
const shots = process.env.SHOTS;
let swVersion = '1', port = 0, server;

const serve = () => new Promise(resolve => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x').pathname;
    let file = url.startsWith(BASE) ? path.join(root, url.slice(BASE.length) || 'index.html') : '';
    if (!file || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    let body = fs.readFileSync(file);
    if (file.endsWith('sw.js')) body = String(body).replace(/const VERSION = '[^']*'/, `const VERSION = '${swVersion}'`);
    if (file.endsWith('styles.css')) body = `${body}\n/* build ${swVersion} */`;
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'text/plain', 'cache-control': 'max-age=600' });
    res.end(body);
  }).listen(port, () => { port = server.address().port; resolve(); });
});
const stop = () => new Promise(r => { server.close(r); server.closeAllConnections(); });

let passed = 0;
const step = async (name, fn) => { await fn(); passed++; console.log(`ok - ${name}`); };

(async () => {
  await serve();
  const url = `http://localhost:${port}${BASE}`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-'));
  const errors = [], foreign = [];
  let context, page;
  const launch = async (size = { width: 360, height: 740 }) => {
    context = await chromium.launchPersistentContext(profile, { viewport: size, hasTouch: true, isMobile: true, deviceScaleFactor: 2, acceptDownloads: true });
    page = context.pages()[0];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('request', r => { if (!/^(blob|data):/.test(r.url()) && !r.url().startsWith(url)) foreign.push(r.url()); });
    await page.goto(url);
    await page.waitForSelector('#dayTitle');
  };
  const relaunch = async () => { await context.close(); await launch(); };
  const go = async (w, d) => {
    await page.selectOption('#weekSelect', String(w));
    await page.locator('.day').nth(d - 1).click();
  };
  const f = (name, set, what) => page.getByRole('textbox', { name: new RegExp(`^${name}, set ${set}, ${what}`) });
  const box = (name, set) => page.getByRole('checkbox', { name: `${name}, set ${set}, done` });
  const counter = text => page.waitForFunction(t => document.querySelector('#counter').textContent === t, text);
  const records = store => page.evaluate(s => new Promise(r => {
    indexedDB.open('gym-checklist-upper-core').onsuccess = e => {
      e.target.result.transaction(s).objectStore(s).getAll().onsuccess = q => { e.target.result.close(); r(q.target.result); };
    };
  }), store);
  const settled = () => page.evaluate(() => new Promise(r => setTimeout(r, 150)));
  const get = async (w, d, ex, s) => { await settled(); return (await records('sets')).find(r => r.id === `upper-core-6w/w${w}/d${d}/${ex}/s${s}`); };
  const shot = async name => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

  await launch();
  await step('starts blank on Week 1 Monday and becomes ready offline', async () => {
    assert.equal(await page.textContent('#where'), 'Week 1 Mon');
    await counter('0 of 14 sets done');
    assert.equal((await records('sets')).length, 0);
    await page.waitForFunction(() => /: ready/.test(document.querySelector('#offlineState').textContent));
    await shot('1-monday');
  });

  await step('per-set weights save, survive an offline relaunch, and undo keeps them', async () => {
    await f('Incline chest press', 1, 'weight').fill('12.5');
    await f('Incline chest press', 2, 'weight').fill('10');
    await box('Incline chest press', 1).tap();
    await counter('1 of 14 sets done');
    await settled();
    await stop();
    await relaunch();
    await counter('1 of 14 sets done');
    assert.equal(await f('Incline chest press', 1, 'weight').inputValue(), '12.5');
    assert.equal(await f('Incline chest press', 2, 'weight').inputValue(), '10');
    assert.equal(await box('Incline chest press', 1).isChecked(), true);
    assert.equal(await box('Incline chest press', 2).isChecked(), false);
    await box('Incline chest press', 1).tap();
    await counter('0 of 14 sets done');
    assert.equal(await f('Incline chest press', 1, 'weight').inputValue(), '12.5');
    assert.equal((await get(1, 1, 'incline', 1)).done, false);
  });

  await step('offline: all 42 days, order, sizes, 468 checkboxes and 18 pictures', async () => {
    const seen = new Set(), pictures = new Set();
    for (const w of program.weeks) for (const d of w.days) {
      await go(w.week, d.day);
      assert.deepEqual(await page.locator('.card h3').allTextContents(),
        d.moves.length ? d.moves.map(m => program.exercises[m.id].name) : [`Week ${w.week} notes`]);
      const info = await page.evaluate(async () => {
        const imgs = [...document.querySelectorAll('.picture img')];
        await Promise.all(imgs.map(i => i.decode()));
        const small = [...document.querySelectorAll('button, select, input:not([type=file]), textarea')]
          .filter(e => e.checkVisibility() && (e.getBoundingClientRect().height < 44 || e.getBoundingClientRect().width < 44)).map(e => e.outerHTML);
        return { imgs: imgs.map(i => i.src), checks: [...document.querySelectorAll('main [type=checkbox]')].map(e => e.getAttribute('aria-label')),
          tags: [...document.querySelectorAll('.tags .tag:not(.done-tag)')].map(e => e.textContent.toLowerCase()), small,
          wide: document.documentElement.scrollWidth > innerWidth };
      });
      assert.equal(info.checks.length, d.moves.length * 2);
      assert.deepEqual(info.tags, d.moves.map(m => m.effort));
      assert.equal(info.wide, false, 'horizontal scroll');
      assert.deepEqual(info.small, []);
      info.checks.forEach(c => seen.add(`${w.week}/${d.day}/${c}`));
      info.imgs.forEach(i => pictures.add(i));
    }
    assert.equal(seen.size, 468);
    assert.equal(pictures.size, 18);
    assert.match(await page.textContent('.day-end'), /last day of the program/);
    assert.equal(await page.locator('.next').count(), 0);
  });

  await step('the same exercise on other days stays blank', async () => {
    for (const [w, d] of [[1, 4], [2, 1]]) {
      await go(w, d);
      assert.equal(await f('Incline chest press', 1, 'weight').inputValue(), '');
      assert.equal(await f('Incline chest press', 2, 'weight').inputValue(), '');
    }
    await go(1, 1);
    assert.equal(await f('Incline chest press', 1, 'weight').inputValue(), '12.5');
  });

  await step('kg each, pin, bodyweight, comma, blank, zero and invalid values', async () => {
    const kg = f('Dumbbell curl', 1, 'kg each');
    await kg.pressSequentially('7,5');
    assert.equal(await kg.evaluate(e => e === document.activeElement), true);
    let r = await get(1, 1, 'curl', 1);
    assert.deepEqual([r.weight, r.unit, r.reps, r.done], [7.5, 'kgEach', null, false]);
    await kg.fill('0');
    assert.equal((await get(1, 1, 'curl', 1)).weight, 0);
    await kg.fill('');
    assert.equal((await get(1, 1, 'curl', 1)).weight, null);

    const pin = page.getByRole('combobox', { name: 'Seated cable row, set 1, weight unit' });
    await f('Seated cable row', 1, 'weight').fill('12.5');
    await pin.selectOption('pin');
    assert.match(await page.locator('.error:visible').textContent(), /Pin must be a whole number.*Last saved: 12\.5 kg/);
    r = await get(1, 1, 'lowrow', 1);
    assert.deepEqual([r.weight, r.unit], [12.5, 'kg']);
    await f('Seated cable row', 1, 'pin').fill('6');
    r = await get(1, 1, 'lowrow', 1);
    assert.deepEqual([r.weight, r.unit], [6, 'pin']);
    assert.equal(await get(1, 1, 'lowrow', 2), undefined);

    assert.equal(await page.getByRole('group', { name: 'Short crunch, set 1' }).getByRole('textbox').count(), 1);
    const reps = f('Short crunch', 1, 'actual reps');
    await reps.fill('8');
    await reps.fill('8.5');
    assert.match(await page.locator('.error:visible').textContent(), /whole number.*Last saved: 8 reps/);
    assert.equal(await reps.inputValue(), '8.5');
    await shot('2-invalid');
    r = await get(1, 1, 'crunch', 1);
    assert.deepEqual([r.weight, r.unit, r.reps, r.done], [null, null, 8, false]);
    await reps.fill('9');
    assert.equal(await page.locator('.error:visible').count(), 0);
    assert.equal(await f('Incline chest press', 1, 'weight').getAttribute('inputmode'), 'decimal');
    assert.equal(await reps.getAttribute('inputmode'), 'numeric');
  });

  await step('complete, undo, next day, and no scroll jump on tap', async () => {
    const boxes = page.locator('main [type=checkbox]');
    for (let i = 0; i < 14; i++) {
      await boxes.nth(i).scrollIntoViewIfNeeded();
      const y = await page.evaluate(() => scrollY);
      await boxes.nth(i).tap();
      await counter(`${i + 1} of 14 sets done`);
      assert.equal(await page.evaluate(() => scrollY), y);
      assert.equal(await page.locator('.done-tag:visible').count(), Math.floor((i + 1) / 2));
    }
    assert.equal(await page.locator('.workout-complete:visible').count(), 1);
    assert.equal(await page.textContent('#where'), 'Week 1 Mon');
    await shot('3-complete');
    await boxes.nth(13).tap();
    await counter('13 of 14 sets done');
    assert.equal(await page.locator('.workout-complete:visible').count(), 0);
    await boxes.nth(13).tap();
    await counter('14 of 14 sets done');
    await page.locator('.next').tap();
    assert.equal(await page.textContent('#where'), 'Week 1 Tue');
    assert.equal(await page.evaluate(() => scrollY), 0);
  });

  await step('picture enlarges and closes at the same scroll position', async () => {
    const picture = page.getByRole('button', { name: 'Enlarge illustration: Hammer curl' });
    await picture.scrollIntoViewIfNeeded();
    const y = await page.evaluate(() => scrollY);
    assert.ok(y > 0);
    const small = (await picture.boundingBox()).width;
    await picture.tap();
    assert.ok((await page.locator('#imageLarge').boundingBox()).width > small * 1.5);
    await shot('4-picture');
    await page.locator('#imageClose').tap();
    assert.equal(await page.evaluate(() => scrollY), y);
  });

  await step('Sunday notes are kept per week, selection is remembered', async () => {
    await go(1, 7);
    assert.match(await page.textContent('.week-count'), /^14 of 78/);
    await page.getByLabel('Machine settings').fill('Seat 4');
    await shot('5-sunday');
    await go(6, 7);
    assert.equal(await page.getByLabel('Machine settings').inputValue(), '');
    await page.getByLabel('Soreness or setup questions').fill('None');
    await settled();
    await relaunch();
    assert.equal(await page.textContent('#where'), 'Week 6 Sun');
    assert.equal(await page.getByLabel('Soreness or setup questions').inputValue(), 'None');
    await go(1, 7);
    assert.equal(await page.getByLabel('Machine settings').inputValue(), 'Seat 4');
    await page.locator('.next').tap();
    assert.equal(await page.textContent('#where'), 'Week 2 Mon');
  });

  await step('added weeks: weeks 7-12 repeat the plan with a separate log and persist', async () => {
    await go(6, 7);
    await shot('9-add-weeks');
    await page.getByRole('button', { name: 'Add weeks 7–12' }).tap();
    assert.equal(await page.textContent('#where'), 'Week 6 Sun');
    assert.equal(await page.locator('#weekSelect option').count(), 12);
    await page.locator('.next').tap();
    assert.equal(await page.textContent('#where'), 'Week 7 Mon');
    assert.deepEqual(await page.locator('.card h3').allTextContents(),
      program.weeks[0].days[0].moves.map(m => program.exercises[m.id].name));
    await counter('0 of 14 sets done');
    assert.equal(await f('Incline chest press', 1, 'weight').inputValue(), '');
    await f('Incline chest press', 1, 'weight').fill('15');
    await box('Incline chest press', 1).tap();
    await counter('1 of 14 sets done');
    assert.equal((await get(7, 1, 'incline', 1)).weight, 15);
    await relaunch();
    assert.equal(await page.textContent('#where'), 'Week 7 Mon');
    await counter('1 of 14 sets done');
    await go(1, 1);
    await counter('14 of 14 sets done');
    assert.equal(await f('Incline chest press', 1, 'weight').inputValue(), '12.5');
    await go(12, 7);
    assert.equal(await page.getByRole('button', { name: 'Add weeks 13–18' }).count(), 1);
  });

  let backup;
  const snapshot = async () => { await settled(); return JSON.stringify([await records('sets'), await records('notes'), await records('meta')]); };
  const choose = text => page.setInputFiles('#restoreFile', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await step('backup export, invalid, cancelled and confirmed restore', async () => {
    await page.locator('#guideButton').tap();
    await shot('6-guide');
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#exportButton').tap()]);
    backup = fs.readFileSync(await download.path(), 'utf8');
    const original = await snapshot();
    await go(2, 1);
    await box('Seated cable row', 1).tap();
    const changed = await snapshot();
    assert.notEqual(changed, original);
    for (const text of ['{', backup.replace('"kg"', '"lb"')]) {
      await choose(text);
      await page.waitForFunction(() => /Nothing was changed/.test(document.querySelector('#dataMessage').textContent));
      assert.equal(await page.locator('#restoreDialog').isVisible(), false);
      assert.equal(await snapshot(), changed);
      await page.evaluate(() => { document.querySelector('#dataMessage').textContent = ''; });
    }
    await choose(backup);
    await page.locator('#restoreCancel').tap();
    assert.equal(await snapshot(), changed);
    // A write failure in the middle of a restore must roll back everything.
    await page.evaluate(() => { const p = IDBObjectStore.prototype; p.real = p.put; let n = 0; p.put = function (v) { if (++n > 2) throw new Error('full'); return this.real(v); }; });
    await choose(backup);
    await page.locator('#restoreConfirm').tap();
    await page.waitForFunction(() => /was not changed/.test(document.querySelector('#dataMessage').textContent));
    assert.equal(await snapshot(), changed);
    await page.evaluate(() => { IDBObjectStore.prototype.put = IDBObjectStore.prototype.real; });
    await choose(backup);
    await page.locator('#restoreConfirm').tap();
    await page.waitForFunction(() => document.querySelector('#dataMessage').textContent === 'Backup restored.');
    assert.equal(await snapshot(), original);
    const { weeks, ...old } = JSON.parse(backup);
    await choose(JSON.stringify({ ...old, version: 1, sets: old.sets.filter(s => s.week < 7), selection: { week: 1, day: 1 } }));
    await page.locator('#restoreConfirm').tap();
    await page.waitForFunction(() => document.querySelectorAll('#weekSelect option').length === 6);
    await counter('14 of 14 sets done');
    await page.locator('#guideButton').tap();
  });

  await step('storage failure is shown, input kept, retry saves', async () => {
    await go(3, 2);
    await settled();
    await page.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new Error('full'); }; });
    await f('Lat pulldown', 1, 'weight').fill('30');
    await box('Lat pulldown', 1).tap();
    await page.waitForSelector('#saveError:visible');
    assert.equal(await f('Lat pulldown', 1, 'weight').inputValue(), '30');
    assert.equal(await page.textContent('#counter'), '0 of 12 sets done');
    assert.equal(await get(3, 2, 'pulldown', 1), undefined);
    await shot('7-save-error');
    await page.evaluate(() => { IDBObjectStore.prototype.put = IDBObjectStore.prototype.real; });
    await page.locator('#retryButton').tap();
    await counter('1 of 12 sets done');
    assert.equal(await page.locator('#saveError').isVisible(), false);
    assert.equal((await get(3, 2, 'pulldown', 1)).weight, 30);
  });

  await step('rapid edits keep the newest value', async () => {
    await page.evaluate(() => {
      const input = document.querySelector('[aria-label^="Lat pulldown, set 2, weight"]');
      for (let i = 1; i <= 200; i++) { input.value = i; input.dispatchEvent(new Event('input')); }
      document.querySelector('[aria-label="Lat pulldown, set 2, done"]').click();
    });
    const r = await get(3, 2, 'pulldown', 2);
    assert.deepEqual([r.weight, r.done], [200, true]);
  });

  await step('layout with a keyboard-sized viewport keeps the field in view', async () => {
    const field = f('Rope pressdown', 2, 'weight');
    await field.tap();
    await page.setViewportSize({ width: 360, height: 400 });
    await field.press('4');
    const b = await field.boundingBox();
    const strip = await page.locator('#strip').boundingBox();
    assert.ok(b.y >= strip.y + strip.height && b.y + b.height <= 400, JSON.stringify({ b, strip }));
    await shot('8-keyboard');
    await page.setViewportSize({ width: 360, height: 740 });
    await go(3, 2);
  });

  await step('update installs quietly, takes over on relaunch, keeps the log and other caches', async () => {
    const before = await snapshot();
    await page.evaluate(() => caches.open('another-app'));
    swVersion = 'test-2';
    await serve();
    let reloaded = false;
    page.on('framenavigated', () => { reloaded = true; });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg.update();
      while (!reg.waiting) await new Promise(r => setTimeout(r, 50));
    });
    await settled();
    assert.equal(reloaded, false);
    await stop();
    await relaunch();
    await page.waitForFunction(async () => (await caches.keys()).length === 2);
    const names = await page.evaluate(() => caches.keys());
    assert.ok(names.includes('another-app') && names.some(n => n.endsWith('|test-2')), String(names));
    assert.match(await page.evaluate(async () => (await fetch('styles.css')).text()), /build test-2/);
    assert.equal(await snapshot(), before);
  });

  await step('manifest is valid and installable under the nested path', async () => {
    await serve();
    await page.reload();
    const cdp = await context.newCDPSession(page);
    const m = await cdp.send('Page.getAppManifest');
    assert.deepEqual(m.errors, []);
    assert.equal(m.manifest.id, `http://localhost:${port}/gym-checklist-upper-core`);
    const problems = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.map(e => e.errorId);
    assert.deepEqual(problems.filter(e => e !== 'in-incognito'), []);
  });

  await step('no script errors and no requests outside the app folder', async () => {
    // 'full' is the storage failure these checks inject on purpose.
    assert.deepEqual(errors.filter(e => e !== 'Error: full'), []);
    assert.deepEqual(foreign, []);
  });

  console.log(`${passed} browser checks passed`);
  await context.close();
  await stop();
  fs.rmSync(profile, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exit(1); });
