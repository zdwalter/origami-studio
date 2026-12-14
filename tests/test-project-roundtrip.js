// Run locally, from the bundled file, or against a deployed build via ORIGAMI_URL.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const puppeteer = require(require.resolve('puppeteer-core', { paths: [__dirname, path.resolve(__dirname, '../../.tools')] }));
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paper-project-'));
  try {
    const page = await browser.newPage(), errors = [], dialogs = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', async d => { dialogs.push(d.message()); await d.accept(d.type() === 'prompt' ? '水雷回放' : undefined); });
    await page.setViewport({ width: 1440, height: 930 });
    const cdp = await page.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir, eventsEnabled: true });
    const url = process.env.ORIGAMI_URL || pathToFileURL(path.resolve(__dirname, '../index.html')).href;
    await page.goto(url);
    await page.waitForFunction(() => window.OrigamiStudio?.stepView);
    const v = () => page.evaluate(() => {
      const view = OrigamiStudio.stepView;
      return [view.pos, view.steps.length, view.state().facets, view.state().creases];
    });
    async function download(kind, suffix) {
      const before = fs.readdirSync(dir);
      const finished = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Download timeout ' + kind + ' ' + errors)), 10000);
        function progress(event) {
          if (event.state === 'inProgress') return;
          clearTimeout(timer); cdp.off('Browser.downloadProgress', progress);
          if (event.state === 'completed') resolve(); else reject(Error('Download ' + event.state));
        }
        cdp.on('Browser.downloadProgress', progress);
      });
      await page.click('#btnExport'); await page.click('[data-export="' + kind + '"]');
      await finished;
      return path.join(dir, fs.readdirSync(dir).find(f => f.endsWith(suffix) && !before.includes(f)));
    }
    await page.select('#stPaper', 'a4');
    await page.click('#stBase'); await page.click('[data-base="waterbomb"]');
    const base = await v(); assert.equal(base[0], 1); assert.equal(base[2].length, 6);
    await page.click('#stTo3D');
    await page.waitForFunction(() => OrigamiStudio.solver.isPose && OrigamiStudio.fp === 1);
    await page.evaluate(() => {
      const r = document.getElementById('foldRange'); r.value = 50; r.dispatchEvent(new Event('input'));
    });
    await page.waitForFunction(() => OrigamiStudio.fp === .5 && !OrigamiStudio.renderer.camGoal);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-pose.png' });
    const folded = JSON.parse(fs.readFileSync(await download('fold3d', '.fold')));
    assert.ok(folded.vertices_coords.some(p => p[2] > .2));
    await page.click('[data-mode="step"].mode-tab');
    await page.click('#stFlip'); await page.waitForFunction(() => !OrigamiStudio.stepView.anim);
    await page.evaluate(() => {
      const v = OrigamiStudio.stepView;
      v.setGuideCreases({ lines: [{ a: [0, .85], b: [v.state().width, .85], type: 'M' }] });
    });
    await page.click('[data-stool="foldcrease"]');
    const [x, y] = await page.evaluate(() => {
      const v = OrigamiStudio.stepView, r = v.canvas.getBoundingClientRect(), p = v.toScreen([.22, .85]);
      return [r.left + p[0], r.top + p[1] + 4];
    });
    await page.mouse.move(x, y); await page.waitForFunction(() => OrigamiStudio.stepView.ui.preview);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-hover.png' });
    await page.mouse.click(x, y); await page.waitForFunction(() => !OrigamiStudio.stepView.anim);
    const final = await v(); assert.equal(final[0], 3); assert.equal(final[3].at(-1).stage, 3);
    assert.equal(final[3].at(-1).type, 'M');
    await page.focus('#stepCanvas');
    await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
    assert.equal((await v())[0], 2, 'keyboard undo must run once, not once per handler');
    await page.waitForFunction(() => !OrigamiStudio.stepView.anim);
    await page.click('#stFirst'); assert.equal((await v())[0], 0);
    await page.click('#stSteps li[data-i="0"]'); assert.equal((await v())[0], 1);
    await page.focus('#stSeek'); await page.keyboard.press('ArrowRight'); assert.equal((await v())[0], 2);
    const file = await download('project', '.json');
    assert.equal(JSON.parse(fs.readFileSync(file)).stepIndex, 2);
    await page.click('#stReset'); await (await page.$('#fileInput')).uploadFile(file);
    await page.waitForFunction(() => OrigamiStudio.stepView.pos === 2);
    await page.click('#stLast'); assert.deepEqual(await v(), final);
    await page.click('#btnSaveLib'); await page.click('#stReset'); await page.click('[data-ptab="mine"]');
    await page.click('#mineList .lib-item'); assert.deepEqual(await v(), final);
    await page.click('#stToDesign'); await page.waitForFunction(() => OrigamiStudio.editor?.doc.lines.some(l => l.stage === 3));
    await page.click('.ltype[data-type="V"]'); await page.click('[data-tool="type"]');
    const cp = await page.evaluate(() => {
      const ed = OrigamiStudio.editor, rect = ed.canvas.getBoundingClientRect(), p = ed.toScreen([.22, .85]);
      return [rect.left + p[0], rect.top + p[1]];
    });
    await page.mouse.click(...cp); await page.click('#edWriteBack');
    assert.match(dialogs.at(-1), /第 3 步 → 山折/);
    assert.equal(await page.evaluate(() => OrigamiStudio.stepView.steps[2].op.kind), 'mountain');
    assert.equal((await v())[3].at(-1).type, 'V');
    await page.click('#stUnfoldOne'); await page.waitForFunction(() => !OrigamiStudio.stepView.anim);
    assert.equal((await v())[2].length, base[2].length);
    const rollback = await page.evaluate(() => {
      const view = OrigamiStudio.stepView, prev = view.history;
      try { view.loadModel({ width: 1, height: 1, steps: [{ op: { type: 'flip' } }, { op: { type: 'fold' } }] }); }
      catch (e) { return view.history === prev && e.message.includes('第 2 步'); }
      return false;
    });
    assert.equal(rollback, true, 'a bad later step must not replace the current project with a prefix');
    await page.evaluate(() => {
      const view = OrigamiStudio.stepView;
      view.reset(1, 1);
      for (const [a, b] of [[[0, 0], [1, 1]], [[0, 1], [1, 0]]]) {
        view._userOp({ type: 'crease', kind: 'valley', a, b, side: [.1, .3] }, '压痕', '');
        view._finishAnim();
      }
    });
    assert.deepEqual((await v())[3].map(c => c.stage), [1, 2]);
    await page.click('#stToDesign');
    await page.evaluate(() => OrigamiStudio.editor.invertAllMV());
    await page.click('#edWriteBack');
    assert.match(dialogs.at(-1), /第 1 步 → 山折\n第 2 步 → 山折/);
    assert.deepEqual((await v())[3].map(c => c.type), ['M', 'M']);
    assert.deepEqual(errors, []);
    console.log('PASS: A4 base → 3D FOLD → flip → click crease → seek → project export/import → library → back-side write-back → unfold', await page.$eval('#buildVer', el => el.textContent));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
