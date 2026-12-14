// Verify the actual tutorial recipes, including 3D animation between step boundaries.
const assert = require('node:assert/strict');
for (const name of ['geom', 'cp', 'stepfold', 'stepmodels', 'stepview']) require('../js/' + name);
const SF = StepFold;
const dist = (a,b) => Math.hypot(...a.map((x,i) => x-b[i]));
let stepsChecked = 0, framesChecked = 0, worst = 0;

function checkSeams(points, positions, label) {
  const seen = new Map();
  points.forEach((p,i) => {
    const k = p.map(x => Math.round(x * 1e9)).join(',');
    if (seen.has(k)) {
      const gap = dist(positions[i], seen.get(k));
      assert.ok(gap < 1e-6, `${label}: split at ${p}: ${gap}`);
      worst = Math.max(worst, gap);
    } else seen.set(k, positions[i]);
  });
}

for (const item of StepModels.list()) {
  const model = StepModels.get(item.id), view = Object.create(StepView.prototype);
  const {id, width, height, steps} = model;
  Object.assign(view, {model}, view._buildHistory(steps, width, height));
  const playback = SF.buildPoseModel(steps, model);
  const timed = steps.filter(s => s.op.type !== 'crease');
  assert.equal(playback.maxStage, timed.length);
  let frame = 0;
  for (const [i, step] of steps.entries()) {
    const label = `${id} #${i+1} ${step.title}`;
    view.pos = i + 1;
    const st = view.state(), prev = view.history[i];
    assert.ok(Math.abs(SF.totalArea(st) - width*height) < 1e-9, `${label}: area`);
    for (const face of st.facets) {
      assert.ok(Math.abs(Math.abs(SF.affine.det(face.T))-1) < 1e-8, `${label}: non-rigid transform`);
      for (const q of face.poly) for (const other of st.facets) {
        if (other === face || !OG.pointOnPolyBoundary(q, other.poly, 1e-9)) continue;
        assert.ok(OG.dist(SF.affine.apply(face.T,q), SF.affine.apply(other.T,q)) < 1e-6, `${label}: detached corner`);
      }
    }
    if (step.op.type === 'crease') {
      assert.deepEqual(SF.visibleFaces(st), SF.visibleFaces(prev), `${label}: precrease must reopen`);
      assert.ok(view.meta[i].peak.moved.length, `${label}: missing press animation`);
    } else frame++;
    const display = SF.threeDPose(steps.slice(0,i+1), {width,height,angles:view.displayAngles()});
    checkSeams(display.state.facets.flatMap(f=>f.poly),display.polys.flatMap(p=>p.pts),label);
    const pose = SF.threeDPose(steps.slice(0,i+1), model);
    const box = playback.setFoldPercent(frame/timed.length).bounds();
    assert.ok(dist(box.min,[pose.min[0]-width/2,height/2-pose.max[1],pose.min[2]]) < 1e-6, `${label}: min`);
    assert.ok(dist(box.max,[pose.max[0]-width/2,height/2-pose.min[1],pose.max[2]]) < 1e-6, `${label}: max`);
    stepsChecked++;
  }
  for (let n=0;n<=timed.length*4;n++) {
    const verts = playback.setFoldPercent(n/(timed.length*4)).toFOLD(id).vertices_coords;
    assert.ok(verts.flat().every(Number.isFinite));
    checkSeams(playback.mesh.nodes2d,verts,`${id} frame ${n}`);
    framesChecked++;
  }
  const cp = view.getCreasePattern();
  const internal = cp.lines.filter(l=>l.type !== 'B');
  for (const l of internal) {
    assert.ok(['fold','crease'].includes(steps[l.stage-1].op.type), `${id}: wrong stage ${l.stage}`);
    for (const [axis,limit] of [[0,width],[1,height]]) for (const edge of [0,limit]) {
      assert.ok(Math.max(Math.abs(l.a[axis]-edge),Math.abs(l.b[axis]-edge)) > 1e-8, `${id}: paper boundary counted as hinge`);
    }
  }
  if (id === 'fan') {
    assert.deepEqual(internal.map(l=>l.type), ['V','M','V','M','V','M','V']);
    internal.forEach((l,i)=>assert.deepEqual([l.a[0],l.b[0]],[(7-i)/8,(7-i)/8]));
  }
  if (id === 'glider2') assert.deepEqual(view.displayAngles(), {7:165,8:120,10:120});
  if (id === 'glider') assert.deepEqual(view.displayAngles(), {9:90,11:90});
  if (id === 'canard' || id === 'delta') {
    const ref = require(`./fixtures/${id}-user.json`);
    assert.deepEqual(steps.map(s=>s.op),ref.steps.map(s=>s.op));
  }
  if (id === 'delta') {
    assert.deepEqual(view.history.slice(1,6).map(s=>s.facets.length), [1,2,4,2,1]);
    assert.deepEqual(view.history[5].creases.map(c=>Math.round(c.a[0]/width*4)).sort(), [1,2,3]);
  }
  const validation = CP.validate(cp);
  console.log(`${id}: ${steps.length} steps, ${internal.length} segments, ${validation.bad}/${validation.checked} static vertex warnings`);
  // The original Canard has near-coincident, slightly skewed lines. Do not alter the reference to force a pass.
  assert.ok(validation.bad <= (id === 'canard' ? 3 : 0), `${id}: ${validation.summary}`);
}
console.log(`PASS: ${StepModels.list().length} tutorials, ${stepsChecked} steps, ${framesChecked} frames, max shared-point error ${worst}`);
