// Run with Node + puppeteer-core; all hover, Shift and click inputs are real Chrome events.
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const puppeteer = require(require.resolve('puppeteer-core', { paths: [__dirname, path.resolve(__dirname, '../../.tools')] }));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  });
  try {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewport({ width: 1500, height: 960, deviceScaleFactor: 2 });
    await page.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
    await page.click('.mode-tab[data-mode="step"]');
    await page.click('[data-stool="foldcrease"]');
    const vertical = (x, type) => ({ a: [x, 0], b: [x, 1], type });
    const reset = (lines, kind = 'valley') => page.evaluate((lines, kind) => {
      const v = OrigamiStudio.stepView;
      v.reset(1, 1); v.setKind(kind);
      v.setGuideCreases({ width: 1, height: 1, lines });
    }, lines, kind);
    const idle = () => page.waitForFunction(() => {
      const v = OrigamiStudio.stepView;
      return !v.anim && !v.viewGoal && !v.dirty;
    }, { timeout: 5000 });
    async function move(x, y, dx = 0, dy = 0) {
      const p = await page.evaluate((x, y) => {
        const v = OrigamiStudio.stepView, r = v.canvas.getBoundingClientRect(), s = v.toScreen([x, y]);
        return [r.left + s[0], r.top + s[1]];
      }, x, y);
      await page.mouse.move(p[0] + dx, p[1] + dy);
      await idle();
    }
    const hover = async () => {
      await idle();
      return page.evaluate(() => {
        const v = OrigamiStudio.stepView, { hoverCrease: line, preview } = v.ui;
        if (!line || !preview) return null;
        const [x, y] = v.toScreen(OG.lerp(line.a, line.b, 0.25)).map(z => Math.floor(z * v.dpr));
        const [red, , blue] = v.ctx.getImageData(x, y, 1, 1).data;
        return { line, op: preview.op, error: preview.res.error, color: red > blue ? 'M' : 'V' };
      });
    };
    async function checkPreview(kind, side) {
      const h = await hover();
      assert.ok(h, 'missing hover preview');
      assert.equal(h.error, undefined);
      assert.equal(h.op.kind, kind);
      assert.equal(h.line.type, kind === 'mountain' ? 'M' : 'V');
      assert.equal(h.color, h.line.type, 'rendered highlight color disagrees with preview');
      assert.equal(Math.sign(h.op.side[0] - h.op.a[0]), side);
      return h.op;
    }
    async function click(expected, paperType) {
      await page.mouse.down(); await page.mouse.up();
      const result = await page.evaluate(() => {
        const v = OrigamiStudio.stepView;
        return { op: v.steps.at(-1).op, type: v.state().creases.at(-1).type };
      });
      assert.deepEqual(result.op, expected, 'click and preview must agree');
      if (paperType) assert.equal(result.type, paperType);
      await idle();
    }

    await reset([vertical(0, 'M'), vertical(0.35, 'M')]);
    await move(0, 0.4, 2);
    assert.equal(await hover(), null, 'paper border must not snap');
    await page.mouse.down(); await page.mouse.up();
    assert.equal(await page.evaluate(() => OrigamiStudio.stepView.pos), 0);
    assert.ok(await page.evaluate(() => OrigamiStudio.stepView._nearestCrease([1, 0.5], [0.5, 0.5])), 'linefold still supports paper edges');

    await page.click('[data-stool="foldcrease"]'); // focus remains on toolbar, not canvas
    await move(0.35, 0.4, -5);
    await checkPreview('mountain', -1);
    await page.keyboard.down('Shift'); await checkPreview('valley', -1);
    await page.keyboard.up('Shift'); await checkPreview('mountain', -1);
    await move(0.35, 0.4, 5); await checkPreview('mountain', 1);
    await page.mouse.move(1, 1); assert.equal(await hover(), null);
    await move(0.35, 0.4);
    await click(await checkPreview('mountain', -1), 'M');

    await reset([vertical(0.35, 'V')], 'mountain');
    await move(0.35, 0.4, -5); await checkPreview('valley', -1);
    await page.keyboard.down('Shift');
    await click(await checkPreview('mountain', -1), 'M');
    await page.keyboard.up('Shift');

    await reset([vertical(0.3, 'M')]);
    await page.click('#stFlip'); await idle();
    await move(0.7, 0.4, 5);
    await click(await checkPreview('valley', 1), 'M');

    // Right flap covers x=.4..7. The visible back of x=.95 projects onto x=.45.
    await reset([vertical(0.7, 'V'), vertical(0.45, 'M'), vertical(0.95, 'M'), vertical(0.5, 'V'),
      { a: [0.1, 0.6], b: [0.69, 0.6], type: 'M' }], 'mountain');
    await move(0.7, 0.4, 5);
    await click(await checkPreview('valley', 1), 'V');
    await move(0.5, 0.6);
    assert.equal(await hover(), null, 'covered guides must not snap');
    await move(0.3, 0.6, 0, 5);
    assert.ok(Math.abs((await hover()).line.b[0] - 0.4) < 1e-7, 'highlight must stop at occlusion');
    await move(0.45, 0.4, 5);
    await click(await checkPreview('valley', 1));
    assert.deepEqual(errors, []);
    console.log('PASS: Chrome pointer hover, color, side, Shift, flip, paper type, visible layers and edge rejection');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
