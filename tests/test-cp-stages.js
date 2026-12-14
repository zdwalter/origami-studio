// Run: node tests/test-cp-stages.js (no browser or third-party packages needed).
'use strict';
const assert = require('node:assert/strict');
require('../js/geom');
require('../js/cp');
require('../js/cpeditor');

// Stub only the DOM and drawing; exercise actual hit testing, tools, history and normalization.
class Editor extends globalThis.CPEditor {
  constructor() {
    super({ style: {}, clientWidth: 500, clientHeight: 500, getContext() {}, hasAttribute() { return true; } });
    this.setTool('type');
    this.setLineType('M');
  }
  _bind() {}
  _render() {}
  _draw() {}
  creases() { return this.getLines().filter(l => l.type !== 'B'); }
}

function segment(x1, x2, stage, foldAngle) {
  return { a: [x1, 0.5], b: [x2, 0.5], type: 'V', angle: 0, stage, foldAngle };
}

function check() {
  const ed = new Editor();
  ed.setDoc({ lines: [segment(0, 0.25, 1, 45), segment(0.5, 0.25, 4, 0),
    segment(0.5, 0.625), segment(0.75, 1, 7, 125)] });
  assert.deepEqual(ed.creases().map(l => [l.stage, l.foldAngle]),
    [[1, 45], [4, 0], [undefined, undefined], [7, 125]], 'adjacent, reversed, unstaged and disjoint collinear lines');

  // Several tiny pointer moves cross the joint, but this is a click, not a brush stroke.
  const before = ed.getDoc(), expected = ed.getDoc();
  const index = expected.lines.findIndex(l => l.stage === 4);
  expected.lines[index].type = 'M';
  const [x, y] = ed.toScreen([0.25, 0.5]);
  ed._toolDown([x + 1, y], {});
  for (const dx of [0.5, 0, -1]) ed._toolMove([x + dx, y], {});
  ed._toolUp([x - 1, y], {});
  assert.deepEqual(ed.getDoc(), expected, 'only the original hit changes; angle and foldAngle stay zero');
  assert.ok(ed.undo());
  assert.deepEqual(ed.getDoc(), before);
  assert.ok(!ed.canUndo());
  assert.ok(ed.redo());
  assert.deepEqual(ed.getDoc(), expected);
  ed.setSelection([index]);
  assert.equal(ed.setSelectedType('M'), false, 'no history entry for an identical type');
  assert.ok(ed.flipSelectedMV());
  assert.deepEqual(ed.getDoc(), before);
  assert.ok(ed.setSelectedType('M'));
  assert.deepEqual(ed.getDoc(), expected);

  // The most recent line owns the overlapping portion, including after a crossing splits it.
  ed.setDoc({ lines: [segment(0, 1, 2, 50), segment(0.75, 0.25, 6, 95)] });
  ed.addLines([{ a: [0.5, 0], b: [0.5, 1], type: 'V', stage: 8, foldAngle: 155 }]);
  const lines = ed.creases();
  const spans = lines.filter(l => l.a[1] === l.b[1]).map(l => [Math.min(l.a[0], l.b[0]), l.stage, l.foldAngle]);
  assert.deepEqual(spans.sort((a, b) => a[0] - b[0]), [[0, 2, 50], [0.25, 6, 95], [0.5, 6, 95], [0.75, 2, 50]]);
  assert.deepEqual(lines.filter(l => l.a[0] === l.b[0]).map(l => [l.stage, l.foldAngle]), [[8, 155], [8, 155]]);
  const left = ed.toScreen([0.375, 0.5]);
  ed._toolDown(left, {}); ed._toolUp(left, {});
  assert.deepEqual(ed.creases().filter(l => l.type === 'M').map(l => [l.stage, l.foldAngle]), [[6, 95]]);
  assert.ok(ed.undo());
  assert.deepEqual(ed.creases(), lines);

  // Even a single move event can represent a deliberate drag across multiple creases.
  ed.setDoc({ lines: [segment(0, 0.5, 3, 60), segment(0.5, 1, 3, 60)] });
  const right = ed.toScreen([0.625, 0.5]);
  ed._toolDown(left, {}); ed._toolMove(right, {}); ed._toolUp(right, {});
  assert.deepEqual(ed.creases().map(l => [l.type, l.stage, l.foldAngle]), [['M', 3, 60], ['M', 3, 60]]);
}

const cp = globalThis.CP;
check();
// CP snaps these two endpoints to their mean; neither resulting direction matches the input exactly.
const snapped = new Editor();
snapped.setDoc({ lines: [
  { ...segment(0, 0.5, 1, 75), b: [0.5, 0.4996] },
  { ...segment(0.5, 1, 9, 165), a: [0.5, 0.5004] }
] });
assert.deepEqual(snapped.creases().map(l => [l.stage, l.foldAngle]), [[1, 75], [9, 165]]);
console.log('PASS: CP.normalize — stage ownership, click/drag, selection, undo/redo');
try {
  globalThis.CP = undefined;
  check();
  console.log('PASS: fallbackNormalize — stage ownership, click/drag, selection, undo/redo');
} finally { globalThis.CP = cp; }
