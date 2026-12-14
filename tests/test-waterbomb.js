// Geometry checks independently of the browser, including the old, unnamed base operation.
const assert = require('node:assert/strict');
require('../js/geom');
require('../js/stepfold');
require('../js/stepmodels');
const SF = global.StepFold;
function next(state, op) {
  const r = SF.applyOp(state, op);
  assert.ifError(r.error);
  return r.state;
}
for (const [width, height] of [[1, 1], [Math.SQRT1_2, 1], [1, .65]]) {
  const sheet = SF.create({ width, height });
  const steps = StepModels.getBase('waterbomb').steps;
  const base = next(sheet, steps[0].op);
  assert.deepEqual(next(sheet, { type: 'base' }), base);
  assert.ok(Math.abs(SF.totalArea(base) - width * height) < 1e-10);
  assert.deepEqual(base.creases.map(c => c.type), ['V', 'V', 'M']);
  if (width < height) {
    assert.deepEqual(base.creases.map(c => [c.a, c.b]), [
      [[0, 0], [width, width]], [[width, 0], [0, width]], [[0, width / 2], [width, width / 2]]
    ]);
    const strip = SF.facetAt(base, [width / 2, .9]);
    assert.deepEqual(SF.affine.apply(strip.T, [0, 1]), [0, 1]);
  }
  const model = SF.buildPoseModel(steps, sheet);
  for (let k = 0; k <= 20; ++k) {
    model.setFoldPercent(k / 20);
    const { vertices_coords: verts, faces_vertices: tris } = model.toFOLD('base');
    const originals = model.mesh.nodes2d;
    const dist = (p, q) => Math.hypot(...p.map((x, i) => x - q[i]));
    const shared = new Map();
    originals.forEach((pt, i) => {
      const key = pt.join(',');
      if (shared.has(key)) assert.ok(dist(verts[i], shared.get(key)) < 1e-6, 'shared corner split');
      shared.set(key, verts[i]);
      if (k === 0) assert.ok(dist(verts[i], [pt[0] - width / 2, height / 2 - pt[1], 0]) < 1e-6);
    });
    tris.forEach(tri => tri.forEach((a, n) => {
      const b = tri[(n + 1) % 3];
      assert.ok(Math.abs(dist(verts[a], verts[b]) - dist(originals[a], originals[b])) < 1e-6, 'paper stretched');
    }));
    if (k === 10) assert.ok(model.bounds().max[2] > .2);
  }
  const b = SF.bounds(base);
  assert.ok(Math.abs(model.bounds().max[1] - (height / 2 - b.min[1])) < 1e-6);
  const fold = { type: 'fold', kind: 'valley', scope: 'all', a: [0, b.center[1]], b: [1, b.center[1]], side: b.min };
  const folded = next(base, fold), flipped = next(folded, { type: 'flip' });
  assert.deepEqual(next(flipped, { type: 'unfold' }).facets, SF.flip(base).facets);
  const opened = next(base, { type: 'unfold' });
  assert.equal(opened.facets.length, 1);
  assert.ok(opened.creases.every(c => c.angle === 0));
  const reopening = SF.buildPoseModel([...steps, { type: 'unfold' }], sheet);
  reopening.setFoldPercent(.75);
  assert.ok(reopening.bounds().max[2] > .2);
  reopening.setFoldPercent(1);
  assert.ok(Math.abs(reopening.bounds().max[2]) < 1e-6);
  const pressed = next(sheet, { ...fold, type: 'crease' });
  assert.ok(SF.unfold(pressed).error, 'a pre-crease must not be counted as a folded layer');
}
console.log('PASS: 3 paper shapes × 21 frames, rigid panels, shared edges, CP, playback and unfolding');
