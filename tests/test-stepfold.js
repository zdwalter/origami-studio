// Node tests for the step-fold engine and every tutorial model.
var path = require('path');
['geom', 'cp', 'stepfold', 'stepmodels'].forEach(function (f) { require(path.join(__dirname, '..', 'js', f + '.js')); });
var SF = globalThis.StepFold, SM = globalThis.StepModels, CP = globalThis.CP, OG = globalThis.OG;
var fails = 0, passes = 0;
function ok(c, m) { if (c) passes++; else { fails++; console.log('FAIL:', m); } }
function near(a, b, t, m) { ok(Math.abs(a - b) <= t, m + ' (' + a + ' vs ' + b + ')'); }

// half fold (valley): bottom half up onto the top half
var s = SF.create();
var r = SF.fold(s, { a: [0, 0.5], b: [1, 0.5], side: [0.5, 0.9], kind: 'valley' });
ok(!r.error, 'half fold ok');
var b = SF.bounds(r.state);
near(b.height, 0.5, 1e-9, 'outline height 0.5'); near(b.width, 1, 1e-9, 'outline width 1');
ok(r.state.facets.length === 2, 'two layers');
var top = r.state.facets.slice().sort(function (x, y) { return y.layer - x.layer; })[0];
ok(SF.affine.det(top.T) < 0, 'valley: moved flap shows its back on top');
ok(r.creases.length === 1 && r.creases[0].type === 'V', 'valley recorded as V on front');
near(SF.totalArea(r.state), 1, 1e-12, 'area conserved');
// mountain → flap goes below
var r2 = SF.fold(s, { a: [0, 0.5], b: [1, 0.5], side: [0.5, 0.9], kind: 'mountain' });
var bottom = r2.state.facets.slice().sort(function (x, y) { return x.layer - y.layer; })[0];
ok(SF.affine.det(bottom.T) < 0, 'mountain: moved flap is underneath');
ok(r2.creases[0].type === 'M', 'mountain recorded as M');
// flip then valley → recorded as mountain on the paper front
var f = SF.flip(s);
var r3 = SF.fold(f, { a: [0.5, 0], b: [0.5, 1], side: [0.9, 0.5], kind: 'valley' });
ok(r3.creases[0].type === 'M', 'valley on flipped paper = M on front');
// fold through two layers: second fold on folded state, crease types differ per layer
var r4 = SF.fold(r.state, { a: [0.5, 0], b: [0.5, 1], side: [0.9, 0.25], kind: 'valley' });
ok(r4.state.facets.length === 4 && r4.creases.length === 2, 'fold through 2 layers');
var types = r4.creases.map(function (c) { return c.type; }).sort().join('');
ok(types === 'MV', 'two-layer fold creates one M and one V on the front: ' + types);
// valley layer ordering: formerly bottom moving layer ends on top
var lay = r4.state.facets.map(function (x) { return x.layer; }).sort();
ok(lay.join(',') === '0,1,2,3', 'compact layers');
// 'top' scope folds only the top layer
// (open edge is at y = 0; near the closed fold at y = 0.5 the layers are joined and must move together)
var r5 = SF.fold(r.state, { a: [0, 0.1], b: [1, 0.1], side: [0.5, 0.05], kind: 'valley', scope: 'top' });
ok(!r5.error && r5.moved.length === 1, 'top scope at open edge moves only top layer: ' + (r5.error || r5.moved.length));
var r6 = SF.fold(r.state, { a: [0, 0.4], b: [1, 0.4], side: [0.5, 0.45], kind: 'valley', scope: 'top' });
ok(!r6.error && r6.moved.length === 2, 'top scope near closed edge moves joined layers: ' + (r6.error || r6.moved.length));
// constructions
var l = SF.pointToPoint([0, 0], [1, 1]);
near(OG.orient(l.a, l.b, [0, 1]), 0, 1e-12, 'p2p bisector through (0,1)');
var e = SF.edgeToEdge([[0, 0], [1, 0]], [[0, 0], [0, 1]]);
near(Math.abs(OG.norm(OG.sub(e.b, e.a))[0]), Math.SQRT1_2, 1e-9, 'e2e bisector 45°');
// serialize roundtrip
var ser = SF.deserialize(SF.serialize(r4.state));
ok(ser.facets.length === 4 && ser.creases.length === r4.state.creases.length, 'serialize roundtrip');
// crease pattern of a 2-layer fold is flat-foldable
var cp = SF.creasePattern(r4.state);
ok(CP.validate(cp).ok, 'CP from step fold is valid: ' + CP.validate(cp).summary);

// every model
SM.list().forEach(function (meta) {
  var m = SM.get(meta.id), st = SF.create({ width: m.width, height: m.height }), A = m.width * m.height, good = true;
  m.steps.forEach(function (step, i) {
    if (!good) return;
    var rr = SF.applyOp(st, step.op);
    if (rr.error) { good = false; ok(false, meta.id + ' step ' + i + ': ' + rr.error); return; }
    st = rr.state;
    near(SF.totalArea(st), A, 1e-9, meta.id + ' step ' + i + ' area');
  });
  if (good) {
    // 含「折出折痕再展开 / 打开」的图纸里，有些折痕在成品中是 0°（根本没折），
    // 它们不该参与前川定理判定，所以这类图纸跳过整体平折检查，只查面积与步骤可执行性。
    var hasZeroCrease = m.steps.some(function (s2) { return s2.op.type === 'crease' || s2.op.type === 'unfold'; });
    var v = CP.validate(SF.creasePattern(st));
    if (hasZeroCrease) console.log('model', meta.id.padEnd(10), m.steps.length + ' steps', st.facets.length + ' facets', '（含 0° 折痕，跳过整体平折检查）');
    else ok(v.ok, meta.id + ' final CP flat-foldable: ' + v.summary);
    console.log('model', meta.id.padEnd(10), m.steps.length + ' steps', st.facets.length + ' facets', v.summary);
  }
});

// ---- 「仅最上层」(topSheet)：捏起最上面那层 + 沿折痕相连的层 + 挡在翻转路径上的层 ----
(function () {
  function foldCount(st, op, sc) { var o = JSON.parse(JSON.stringify(op)); o.scope = sc; var r = SF.fold(st, o); return r.error ? -1 : r.moved.length; }
  // 1) 对折后在角上折小三角：只该带最上面那一片
  var s1 = SF.create({ width: 1, height: 1 });
  s1 = SF.fold(s1, { a: [0, 0.5], b: [1, 0.5], side: [0.5, 0.9], kind: 'valley' }).state;
  var corner = { type: 'fold', a: [0.7, 0], b: [1, 0.3], side: [0.95, 0.05], kind: 'valley' };
  ok(foldCount(s1, corner, 'all') === 2 && foldCount(s1, corner, 'topSheet') === 1, 'topSheet：对折后折角只折最上层（all=2, top=' + foldCount(s1, corner, 'topSheet') + '）');
  // 2) 滑翔机第 9 步：整片机翼靠折痕连在一起 / 互相挡路，仅最上层 = 所有层
  var g = SM.get('glider'), s2 = SF.create({ width: g.width, height: g.height });
  for (var i = 0; i < 8; i++) s2 = SF.applyOp(s2, g.steps[i].op).state;
  ok(foldCount(s2, g.steps[8].op, 'topSheet') === foldCount(s2, g.steps[8].op, 'all'), 'topSheet：滑翔机机翼与所有层一致');
  // 3) 纸飞机前翼：后翼是另一侧的翻片，不该被带上
  var pl = SM.get('plane'), s3 = SF.create({ width: pl.width, height: pl.height });
  for (i = 0; i < 5; i++) s3 = SF.applyOp(s3, pl.steps[i].op).state;
  var nAll = foldCount(s3, pl.steps[5].op, 'all'), nTop = foldCount(s3, pl.steps[5].op, 'topSheet');
  ok(nTop > 0 && nTop < nAll, 'topSheet：纸飞机前翼只折前面那半（all=' + nAll + ', top=' + nTop + '）');
})();

// 经典飞镖：必须执行教程自身的选层设置。单独试算 topSheet 无法发现教程选错层。
(function () {
  var plane = SM.get('plane'), state = SF.create(plane);
  var arrow = [0.66, 0.51], wing = [0.8, 0.9], hinge = plane.steps[5].op.a[0];
  plane.steps.forEach(function (step, i) {
    var r = SF.applyOp(state, step.op);
    state = r.state;
    if (i === 5 || i === 6) ok(r.moved.length === 4, '飞镖第 ' + (i + 1) + ' 步连同翼根夹层一起折');
    if (i === 5) {
      var rear = SF.facetAt(state, arrow);
      ok(rear && SF.affine.det(rear.T) < 0 && SF.hitFacet(state, wing) >= 0, '折完前翼露出后翼，后翼尚未翻折');
    }
  });
  ok(SF.hitFacet(state, arrow) === -1, '后翼折完后，箭头处不再有突出的蓝色纸片');
  near(SF.bounds(state).max[0], hinge, 1e-9, '飞镖所有纸片都收至翼根折线以内');
  var pose = SF.buildPoseModel(plane.steps, plane);
  near(pose.bounds().max[0] + plane.width / 2, hinge, 1e-6, '飞镖 3D 成品与平面右轮廓一致');
})();

// ---- 3D 展开展示姿态：默认 180° 时投影应与平面成品完全一致
(function () {
  function sig(pts) { return pts.map(function (p) { return p.join(';'); }).sort().join('|'); }
  var allOk = true, list = SM.list().map(function (m) { return m.id; });
  list.forEach(function (id) {
    var m = SM.get(id), st = SF.create({ width: m.width, height: m.height });
    m.steps.forEach(function (s) { var r = SF.applyOp(st, s.op); if (!r.error) st = r.state; });
    var flatAngles = {}; m.steps.forEach(function (_, i) { flatAngles[i] = 180; });
    var pose = SF.threeDPose(m.steps, { width: m.width, height: m.height, angles: flatAngles });
    var a = sig(pose.polys.map(function (p) {
      return p.pts.map(function (q) { return [q[0], q[1], 0].map(function (v) { return v.toFixed(3); }).join(','); }).sort();
    }));
    var b = sig(st.facets.map(function (f) {
      return f.poly.map(function (q) { var p = SF.affine.apply(f.T, q); return [p[0], p[1], 0].map(function (v) { return v.toFixed(3); }).join(','); }).sort();
    }));
    if (a !== b) { allOk = false; console.log('  3D pose 与平面不一致:', id); }
  });
  ok(allOk, '3D 展示姿态：180° 时与平面成品一致（' + list.length + ' 个教程）');
  // 打开机翼后应当出现厚度（z 不再为 0）
  var g = SM.get('glider'), pg = SF.threeDPose(g.steps, { width: g.width, height: g.height, angles: g.displayAngles || {} });
  var zSpan = pg.max[2] - pg.min[2];
  ok(zSpan > 0.02, '3D 展示姿态：滑翔机展开后有机翼高度（z 跨度 ' + zSpan.toFixed(3) + '）');
  var flatAngles2 = {}; g.steps.forEach(function (_, i) { flatAngles2[i] = 180; });
  var flat = SF.threeDPose(g.steps, { width: g.width, height: g.height, angles: flatAngles2 });
  ok(Math.abs((flat.max[2] - flat.min[2])) < 1e-6, '3D 展示姿态：全部按 180° 时仍是平的');
  // 折角写在 fold 操作里（op.angle）也生效
  // 展开展示：沿机身线对称对开 90°（两翼各 45°）
  ok(!!g.displayOpen && g.displayOpen.angle === 90, '滑翔机配置对称对开展示（两翼之间 90°）');
  var pg2 = SF.threeDPose(g.steps, { width: g.width, height: g.height, angles: (function () { var a2 = {}; g.steps.forEach(function (_, i2) { a2[i2] = 180; }); return a2; })(), openByLine: g.displayOpen });
  ok(Math.abs((pg2.max[2] - pg2.min[2]) - 0.5) < 0.08, '滑翔机对称对开后两翼张开（z 跨度 ' + (pg2.max[2] - pg2.min[2]).toFixed(3) + '）');
  // 左右两半应基本对称
  var semi = 0;
  pg2.polys.forEach(function (p) {
    var a3 = p.pts[0], b3 = p.pts[1], c3 = p.pts[2];
    var u3 = [b3[0] - a3[0], b3[1] - a3[1], b3[2] - a3[2]], v3 = [c3[0] - a3[0], c3[1] - a3[1], c3[2] - a3[2]];
    var n3 = [u3[1] * v3[2] - u3[2] * v3[1], u3[2] * v3[0] - u3[0] * v3[2], u3[0] * v3[1] - u3[1] * v3[0]];
    var L3 = Math.hypot(n3[0], n3[1], n3[2]) || 1;
    if (Math.abs(n3[2] / L3) > 0.3) semi++;
  });
  ok(semi > 20, '滑翔机对开后两侧都有立起来的翼面（' + semi + ' 片）');
})();

// ---- 展开复原：几何回到整张纸，折痕全部留下
(function () {
  var g = SM.get('glider'), st = SF.create({ width: g.width, height: g.height });
  for (var i = 0; i < 6; i++) st = SF.applyOp(st, g.steps[i].op).state;
  ok(st.facets.length > 1, '展开复原：先折出多层（' + st.facets.length + ' 片）');
  var nCrease = st.creases.length;
  var r = SF.applyOp(st, { type: 'unfoldAll' });
  ok(!r.error && r.state.facets.length === 1, '展开复原：几何回到整张纸');
  ok(r.state.creases.length === nCrease, '展开复原：折痕数量不变（' + nCrease + ' 条）');
  ok(r.state.creases.every(function (c) { return c.angle === 0; }), '展开复原：折痕角度归 0（只是折痕，不是折起的角）');
  var cp = SF.creasePattern(r.state, 't');
  ok(cp.lines.filter(function (l) { return l.type === 'M' || l.type === 'V'; }).length === nCrease, '展开复原：折痕图里能看到全部折痕');
  ok(Math.abs(SF.bounds(r.state).width - g.width) < 1e-9, '展开复原：纸张尺寸回到原样');
  // 打开上一折
  var st2 = SF.create({ width: 1, height: 1 });
  st2 = SF.applyOp(st2, { type: 'fold', a: [0.5, 0], b: [0.5, 1], side: [0.2, 0.5], kind: 'valley' }).state;
  ok(st2.facets.length === 2, '打开上一折：先折一次得到两层');
  var r2 = SF.applyOp(st2, { type: 'unfold' });
  ok(!r2.error && r2.state.facets.length === 1 && r2.state.creases.length === 1, '打开上一折：几何复原但折痕保留');
})();

// ---- 折痕带 stage（第几步折的）与 foldAngle（当时折多少度）
(function () {
  var s = SF.create({ width: 1, height: 1 });
  var r1 = SF.fold(s, { a: [0.5, 0], b: [0.5, 1], side: [0.2, 0.5], kind: 'valley', angle: 90 });
  ok(r1.creases.every(function (c) { return c.stage === 1; }), '折痕记录 stage=1（第一次折）');
  ok(r1.creases.every(function (c) { return c.foldAngle === 90; }), '折角 90° 的折痕记录 foldAngle=90');
  var r2 = SF.fold(r1.state, { a: [0, 0.5], b: [1, 0.5], side: [0.5, 0.8], kind: 'valley' });
  ok(r2.creases.every(function (c) { return c.stage === 2; }), '第二次折记录 stage=2');
  ok(r2.creases.every(function (c) { return c.foldAngle === 180; }), '没指定折角时 foldAngle=180');
  var cp = SF.creasePattern(r2.state, 't');
  var lines = cp.lines.filter(function (l) { return l.type === 'M' || l.type === 'V'; });
  ok(lines.some(function (l) { return l.stage === 1 && l.foldAngle === 90; }), '折痕图保留 stage 与 foldAngle');
  // 展开复原后信息不丢
  var u = SF.applyOp(r2.state, { type: 'unfoldAll' }).state;
  ok(u.creases.some(function (c) { return c.stage === 1 && c.foldAngle === 90; }), '展开复原后 stage / foldAngle 仍在');
  // 折叠再展开（crease 操作）也保留
  var c2 = SF.applyOp(SF.create({ width: 1, height: 1 }), { type: 'crease', a: [0.5, 0], b: [0.5, 1], side: [0.2, 0.5], angle: 90 });
  ok(c2.state.creases.length === 1 && c2.state.creases[0].foldAngle === 90, '折出折痕再展开：foldAngle 仍为 90');
  // 教程模型：每一步的折痕 stage 单调、且 3D 网格能按 stage 分阶段
  if (global.CP) {
    var g = SM.get('glider'), stg = SF.create({ width: g.width, height: g.height });
    g.steps.forEach(function (sp) { var rr = SF.applyOp(stg, sp.op); if (!rr.error) stg = rr.state; });
    var norm = CP.normalize(SF.creasePattern(stg, 'g').lines, { width: g.width, height: g.height });
    var mesh = CP.buildMesh({ lines: norm, width: g.width, height: g.height });
    var mx = 0; mesh.hinges.forEach(function (h) { mx = Math.max(mx, h.stage || 0); });
    ok(mx >= 5, '滑翔机折痕带多个 stage（最大 ' + mx + '），3D 仿真可按顺序折');
  }
})();

// ---- 3D 目标角度直接采用 foldAngle
(function () {
  var s = SF.create({ width: 1, height: 1 });
  var r = SF.fold(s, { a: [0.5, 0], b: [0.5, 1], side: [0.2, 0.5], kind: 'valley', angle: 90 });
  var lines = SF.creasePattern(r.state, 't').lines;
  var norm = CP.normalize(lines, { width: 1, height: 1 });
  var mesh = CP.buildMesh({ lines: norm, width: 1, height: 1 });
  var cre = mesh.hinges.filter(function (h) { return h.type === 'V' || h.type === 'M'; });
  ok(cre.length >= 1 && cre.every(function (h) { return Math.abs(Math.abs(h.target) - 90) < 1e-6; }), '3D 折痕目标角 = foldAngle（90°）');
  // 只是压痕（angle 0）的折痕，即使记录过折角，目标仍是 0
  var c2 = SF.applyOp(SF.create({ width: 1, height: 1 }), { type: 'crease', a: [0.5, 0], b: [0.5, 1], side: [0.2, 0.5], angle: 90 });
  var n2 = CP.normalize(SF.creasePattern(c2.state, 't').lines, { width: 1, height: 1 });
  var m2 = CP.buildMesh({ lines: n2, width: 1, height: 1 });
  var cr2 = m2.hinges.filter(function (h) { return h.type === 'V' || h.type === 'M'; });
  ok(cr2.every(function (h) { return Math.abs(h.target) < 1e-6; }), '压痕（展开）的折痕目标角保持 0');
})();

// ---- 折叠树直接生成 3D 模型（绕开折痕图重建）
(function () {
  var g = SM.get('glider');
  var pm = SF.buildPoseModel(g.steps, { width: g.width, height: g.height });
  ok(pm.isPose === true && pm.n > 50, '折叠树模型：顶点数 ' + pm.n);
  ok(pm.mesh.tris.length > 20, '折叠树模型：三角形 ' + pm.mesh.tris.length + ' 个');
  ok(pm.maxStage >= 5, '折叠树模型：分阶段数 ' + pm.maxStage);
  pm.setFoldPercent(0);
  var b0 = pm.bounds(), s0 = [b0.max[0] - b0.min[0], b0.max[1] - b0.min[1], b0.max[2] - b0.min[2]];
  ok(Math.abs(b0.max[2] - b0.min[2]) < 0.05, '折叠树模型：0% 时是整张平纸（层间微移 ' + (b0.max[2] - b0.min[2]).toFixed(4) + '）');
  ok(Math.abs((b0.max[0] - b0.min[0]) - g.width) < 1e-6 && Math.abs((b0.max[1] - b0.min[1]) - g.height) < 1e-6, '折叠树模型：0% 时尺寸等于原纸');
  pm.setFoldPercent(1);
  var b1 = pm.bounds(), s1 = [b1.max[0] - b1.min[0], b1.max[1] - b1.min[1], b1.max[2] - b1.min[2]];
  ok(s1[2] > 0.2, '折叠树模型：100% 时折出立体形状（z 跨度 ' + s1[2].toFixed(3) + '）');
  ok(s0[0] > s1[0] * 2, '折叠树模型：折完后尺寸明显变小（' + s0[0].toFixed(2) + ' → ' + s1[0].toFixed(2) + '）');
  ok(typeof pm.toOBJ('x') === 'string' && pm.toOBJ('x').indexOf('v ') > 0, '折叠树模型：可导出 OBJ');
})();

// ---- 3D 折叠树模型与平面视图逐步一致：正反面、几何、折叠方向（层序）
(function () {
  function inv(T) { var m = T.m, d = m[0] * m[3] - m[1] * m[2]; var im = [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d]; return { m: im, t: [-(im[0] * T.t[0] + im[2] * T.t[1]), -(im[1] * T.t[0] + im[3] * T.t[1])] }; }
  function to3(poly2, pts3, q) {
    var a = poly2[0], b = poly2[1], c = null, ci = 2;
    for (; ci < poly2.length; ci++) { c = poly2[ci]; if (Math.abs(OG.orient(a, b, c)) > 1e-9) break; }
    var dt = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    var u = ((q[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (q[1] - a[1])) / dt, v = ((b[0] - a[0]) * (q[1] - a[1]) - (q[0] - a[0]) * (b[1] - a[1])) / dt;
    var A = pts3[0], B = pts3[1], C = pts3[ci];
    return [A[0] + u * (B[0] - A[0]) + v * (C[0] - A[0]), A[1] + u * (B[1] - A[1]) + v * (C[1] - A[1]), A[2] + u * (B[2] - A[2]) + v * (C[2] - A[2])];
  }
  var sideBad = 0, dirBad = 0, checked = 0;
  SM.list().forEach(function (mm) {
    var m = SM.get(mm.id);
    m.steps.forEach(function (step, i) {
      var sub = m.steps.slice(0, i + 1);
      var before = SF.create({ width: m.width, height: m.height });
      m.steps.slice(0, i).forEach(function (s) { var r0 = SF.applyOp(before, s.op); if (!r0.error) before = r0.state; });
      var r = SF.applyOp(before, step.op); if (r.error) return;
      var after = r.state;
      // (a) 全部 180°：每片纸露出的面（正/反）与平面视图相同
      var flatA = {}; sub.forEach(function (_, k) { flatA[k] = 180; });
      var pf = SF.threeDPose(sub, { width: m.width, height: m.height, angles: flatA });
      after.facets.forEach(function (f, k) { if ((pf.polys[k].front[2] > 0) !== (SF.affine.det(f.T) > 0)) sideBad++; });
      // (b) 这一折开到 170°：被折动的纸片在平面视图里在上层的，三维里也要在上方
      if (step.op.type !== 'fold') return;
      // 前面的折角不是 180°（比如机翼折起 80°）时，纸已经不是平面，
      // “平面里的上下层”这个判据本身不再成立，跳过这一步。
      var prefixAngled = m.steps.slice(0, i).some(function (s2) {
        var t2 = s2.op && s2.op.type;
        return (t2 === 'fold' || t2 === 'crease') && s2.op.angle !== undefined && Math.abs(s2.op.angle % 360 - 180) > 1e-9;
      });
      if (prefixAngled) return;
      // 图纸里有「折了再展开」时，三维姿态在展开处要重新锚定到平面状态，
      // 之后“这一折往哪边翻”在数值上没有唯一解（纸片常常贴着折线），
      // 这种图纸只检查 (a) 正反面与 (c) 顶点绕向，不检查 (b) 上下层。
      if (m.steps.some(function (s3) { var t3 = s3.op && s3.op.type; return t3 === 'unfold' || t3 === 'unfoldAll' || t3 === 'unfoldLayer'; })) return;
      var moved = {}; (r.moved || []).forEach(function (id) { moved[id] = 1; });
      var ang = {}; sub.forEach(function (_, k) { ang[k] = k === i ? 170 : 180; });
      // 这一步自己记录了折角（例如机翼折起 80°）时，按它自己的角度折，否则等于用错的角度去比
      if (step.op.angle !== undefined) ang[i] = step.op.angle;
      var pose = SF.threeDPose(sub, { width: m.width, height: m.height, angles: ang });
      after.facets.forEach(function (A, a) {
        if (!moved[A.id]) return;
        after.facets.forEach(function (B, b) {
          if (moved[B.id]) return;
          var PA = A.poly.map(function (q) { return SF.affine.apply(A.T, q); }), PB = B.poly.map(function (q) { return SF.affine.apply(B.T, q); });
          var cA = OG.polyCentroid(PA), cB = OG.polyCentroid(PB), cands = [cA, cB], pt = null;
          PA.forEach(function (q) { cands.push(OG.lerp(cA, q, 0.8)); }); PB.forEach(function (q) { cands.push(OG.lerp(cB, q, 0.8)); });
          cands.forEach(function (c) { if (!pt && OG.pointInPoly(c, PA) && OG.pointInPoly(c, PB) && !OG.pointOnPolyBoundary(c, PA, 1e-5) && !OG.pointOnPolyBoundary(c, PB, 1e-5)) pt = c; });
          if (!pt) return;
          // 极窄的碎片（用户的折线彼此贴得很近时会产生）上下关系在数值上是模糊的，跳过
          var minArea = 0.004 * m.width * m.height;
          if (Math.abs(OG.polyArea(PA)) < minArea || Math.abs(OG.polyArea(PB)) < minArea) return;
          checked++;
          var zA = to3(A.poly, pose.polys[a].pts, SF.affine.apply(inv(A.T), pt))[2], zB = to3(B.poly, pose.polys[b].pts, SF.affine.apply(inv(B.T), pt))[2];
          if (Math.abs(zA - zB) < 0.005) return;     // 两片几乎等高（点在折线附近）：判不出上下，不计
          if ((A.layer > B.layer) !== (zA > zB)) dirBad++;
        });
      });
    });
  });
  ok(sideBad === 0, '3D 与平面视图：每一步每片纸露出的正/反面一致（不一致 ' + sideBad + '）');
  ok(checked > 50 && dirBad === 0, '3D 与平面视图：每一步折叠方向/上下层一致（检查 ' + checked + ' 对，错 ' + dirBad + '）');
  // (c) 折叠树模型：顶点绕向统一（平放时全部正面朝 +Z）
  var g = SM.get('glider'), pm = SF.buildPoseModel(g.steps, { width: g.width, height: g.height });
  pm.setFoldPercent(0);
  var up = 0, dn = 0, P = pm.positions;
  pm.mesh.tris.forEach(function (t) {
    var ax = P[t[1] * 3] - P[t[0] * 3], ay = P[t[1] * 3 + 1] - P[t[0] * 3 + 1], bx = P[t[2] * 3] - P[t[0] * 3], by = P[t[2] * 3 + 1] - P[t[0] * 3 + 1];
    if (ax * by - ay * bx > 0) up++; else dn++;
  });
  ok(dn === 0 && up > 0, '折叠树模型：展开时所有三角形正面朝观察者（' + up + '/' + (up + dn) + '）');
})();

// ---- 「滑翔机 #2」前 6 步：逐阶段与用户按图纸折好后导出的工程文件比对折痕 ----
(function () {
  var fs = null;
  try { fs = require('fs'); } catch (e) { return; }
  var path = null;
  try { path = require('path'); } catch (e) { return; }
  var file = path && path.join(__dirname, 'fixtures', 'glider2-user.json');
  if (!fs || !file || !fs.existsSync(file)) return;
  var ref = JSON.parse(fs.readFileSync(file, 'utf8'));
  var want = {};
  ref.doc.lines.forEach(function (l) {
    if (l.type === 'B') return;
    (want[l.stage] = want[l.stage] || []).push(l);
  });
  function canon(l) {
    var dx = l.b[0] - l.a[0], dy = l.b[1] - l.a[1], L = Math.hypot(dx, dy);
    var ang = Math.atan2(dy, dx) * 180 / Math.PI;
    while (ang < 0) ang += 180; while (ang >= 180) ang -= 180;
    var nx = -dy / L, ny = dx / L, off = nx * l.a[0] + ny * l.a[1];
    if (ang > 90) { ang -= 180; off = -off; }
    return { ang: Math.abs(ang), off: off, type: l.type };
  }
  var m = SM.get('glider2'), st = SF.create({ width: m.width, height: m.height });
  var bad = [], foldNo = 0;
  m.steps.forEach(function (step) {
    var isFold = step.op && (step.op.type === 'fold' || step.op.type === 'crease');
    if (isFold) foldNo++;
    var stage = foldNo;
    var r = SF.applyOp(st, step.op);
    if (r.error) { bad.push(step.title + '应用失败'); return; }
    st = r.state;
    if (!isFold) return;
    var got = SF.creasePattern(st, 'x').lines.filter(function (l) { return l.type !== 'B' && l.stage === stage; }).map(canon);
    var exp = (want[stage] || []).map(canon), used = [], hit = 0;
    got.forEach(function (g) {
      for (var k = 0; k < exp.length; k++) {
        if (used[k]) continue;
        if (Math.abs(g.ang - exp[k].ang) < 2.5 && Math.abs(g.off - exp[k].off) < 0.03 && g.type === exp[k].type) { used[k] = 1; hit++; return; }
      }
    });
    if (hit !== exp.length) bad.push('第' + stage + '步折痕 ' + hit + '/' + exp.length);
  });
  ok(bad.length === 0, '滑翔机#2 全部 9 个折叠阶段与用户折痕图逐条一致' + (bad.length ? '（' + bad.join('，') + '）' : ''));
})();

// ---- 折了再展开（教程里常见）：留折痕、几何回平面、翻面后也能用、3D 能演出来
(function () {
  var st = SF.create({ width: 1, height: 1 });
  function ap(op) { var r = SF.applyOp(st, op); if (!r.error) st = r.state; return !r.error; }
  ap({ type: 'fold', a: [0.5, 0], b: [0, 0.5], side: [0.08, 0.08], kind: 'valley' });
  var folded = st.facets.length;
  ap({ type: 'unfold' });
  ok(folded === 2 && st.facets.length === 1, '「打开上一折」几何回到整张纸（' + folded + ' → ' + st.facets.length + ' 片）');
  ok(st.creases.length === 1, '折了再展开后折痕保留（' + st.creases.length + ' 条）');
  // 翻面之后也能打开上一折
  ap({ type: 'fold', a: [0.5, 0.2], b: [0.5, 1], side: [0.1, 0.6], kind: 'valley' });
  var n2 = st.facets.length;
  ap({ type: 'flip' });
  ap({ type: 'unfold' });
  ok(n2 > 1 && st.facets.length === 1, '翻面之后仍然能打开上一折（' + n2 + ' → ' + st.facets.length + ' 片）');
  ok(st.creases.length === 2, '两次“折了再展开”留下两条折痕（' + st.creases.length + ' 条）');
  // 3D：折一下再展开，中途应该有高度
  var pm = SF.buildPoseModel([
    { op: { type: 'fold', a: [0.5, 0], b: [0, 0.5], side: [0.08, 0.08], kind: 'valley', scope: 'all' } },
    { op: { type: 'unfold' } }
  ], { width: 1, height: 1 });
  function span(fp) {
    pm.setFoldPercent(fp);
    var mn = 1e9, mx = -1e9;
    for (var i = 2; i < pm.positions.length; i += 3) { if (pm.positions[i] < mn) mn = pm.positions[i]; if (pm.positions[i] > mx) mx = pm.positions[i]; }
    return mx - mn;
  }
  ok(span(0.25) > 0.15 && Math.abs(span(1)) < 0.02, '3D 能把“折起来又展开”演出来（中途 ' + span(0.25).toFixed(2) + '，末端 ' + span(1).toFixed(2) + '）');
})();

// ---- 打开「某层」：点纸面把该处最上面那一层掀开（沿它自己的折线反向折回）
(function () {
  var st = SF.create({ width: 1, height: 1 });
  function ap(op) { var r = SF.applyOp(st, op); if (!r.error) st = r.state; return r; }
  ap({ type: 'fold', a: [0.5, 0], b: [0, 0.5], side: [0.08, 0.08], kind: 'valley' });
  ap({ type: 'fold', a: [0.5, 0], b: [0.5, 1], side: [0.2, 0.5], kind: 'valley' });
  var before = st.facets.length, creases = st.creases.length;
  var b = SF.bounds(st);
  var probe = null;
  for (var y = 0.15; y < 0.95 && !probe; y += 0.1) {
    for (var x = 0.05; x < 0.95 && !probe; x += 0.1) {
      if (!SF.facetAt(st, [x, y])) continue;
      var r = SF.peelLayer(st, [x, y]);
      if (!r.error) probe = { r: r, pt: [x, y] };
    }
  }
  ok(!!probe, '「打开某层」能找到并掀开这一层');
  if (probe) {
    var r2 = probe.r;
    ok(!!r2.op && r2.op.type === 'fold', '掀开本身就是一次折叠（可以被记成一步、能撤销）');
    ok(r2.state.creases.length > creases, '掀开后会多一条折痕记录（' + creases + ' → ' + r2.state.creases.length + '）');
    ok(!!r2.moved && r2.moved.length > 0, '掀开时确实翻动了纸片（' + ((r2.moved && r2.moved.length) || 0) + ' 片）');
    // 掀开后的几何仍然是整张纸（面积守恒）
    var area = 0;
    r2.state.facets.forEach(function (f) { area += Math.abs(OG.polyArea(f.poly)); });
    ok(Math.abs(area - 1) < 1e-6, '掀开后纸张面积守恒（' + area.toFixed(4) + '）');
    // 通过 op 重放
    var r3 = SF.applyOp(st, r2.op);
    ok(!r3.error, '掀开的 op 可以重放（导出/3D 用）');
  }
})();

// ---- 「打开某层」：回到折之前的样子（用快照精确还原），折痕保留
(function () {
  var st = SF.create({ width: 1, height: 1 });
  function ap(op) { var r = SF.applyOp(st, op); if (!r.error) st = r.state; return r; }
  ap({ type: 'fold', a: [0.5, 0], b: [0, 0.5], side: [0.08, 0.08], kind: 'valley' });
  ap({ type: 'fold', a: [0.5, 0], b: [0.5, 1], side: [0.2, 0.5], kind: 'valley' });
  var mid = st.facets.length;
  ap({ type: 'fold', a: [0.3, 0.1], b: [0.3, 0.7], side: [0.6, 0.4], kind: 'valley' });
  var after = st.facets.length, creases = st.creases.length;
  // 取最上层纸片的中心当点选位置（保证点上有纸）
  var top = null;
  st.facets.forEach(function (f) { if (!top || f.layer > top.layer) top = f; });
  var P = top.poly.map(function (q) { return SF.affine.apply(top.T, q); });
  var cen = OG.polyCentroid(P);
  var paper = SF.affine.apply(SF.affine.invert(top.T), cen);
  var r = SF.unfoldLayer(st, paper, 1);
  ok(!r.error && r.exact, '「打开某层」对最近这一折用快照精确还原' + (r.error ? '（' + r.error + '）' : ''));
  if (!r.error) {
    ok(r.state.facets.length === mid, '几何回到折之前（' + after + ' → ' + r.state.facets.length + ' 片，折之前是 ' + mid + ' 片）');
    ok(r.state.creases.length === creases, '折痕全部保留（' + r.state.creases.length + ' 条）');
    var area = 0;
    r.state.facets.forEach(function (f) { area += Math.abs(OG.polyArea(f.poly)); });
    ok(Math.abs(area - 1) < 1e-6, '面积守恒（' + area.toFixed(4) + '）');
  }
})();

// ---- 「鸭翼滑翔机（Canard）」17 步：逐阶段与用户按图纸折好后导出的工程文件比对 ----
(function () {
  var fs = null, path = null;
  try { fs = require('fs'); path = require('path'); } catch (e) { return; }
  var file = path && path.join(__dirname, 'fixtures', 'canard-user.json');
  if (!fs || !file || !fs.existsSync(file)) return;
  var ref = JSON.parse(fs.readFileSync(file, 'utf8'));
  function canon(l) {
    var dx = l.b[0] - l.a[0], dy = l.b[1] - l.a[1], L = Math.hypot(dx, dy);
    var ang = Math.atan2(dy, dx) * 180 / Math.PI;
    while (ang < 0) ang += 180; while (ang >= 180) ang -= 180;
    var nx = -dy / L, ny = dx / L, off = nx * l.a[0] + ny * l.a[1];
    if (ang > 90) { ang -= 180; off = -off; }
    return { ang: Math.abs(ang), off: off, type: l.type };
  }
  var m = SM.get('canard'), st = SF.create({ width: m.width, height: m.height });
  var bad = [], foldNo = 0;
  m.steps.forEach(function (step) {
    var isFold = step.op && (step.op.type === 'fold' || step.op.type === 'crease');
    if (isFold) foldNo++;
    var r = SF.applyOp(st, step.op);
    if (r.error) { bad.push(step.title + ' 应用失败'); return; }
    st = r.state;
  });
  var ours = SF.creasePattern(st, 'x').lines.filter(function (l) { return l.type !== 'B'; }).map(canon);
  var theirs = (ref.doc.lines || []).filter(function (l) { return l.type !== 'B'; }).map(canon);
  var used = [], hit = 0;
  ours.forEach(function (g) {
    for (var i = 0; i < theirs.length; i++) {
      if (used[i]) continue;
      if (Math.abs(g.ang - theirs[i].ang) < 2.5 && Math.abs(g.off - theirs[i].off) < 0.03 && g.type === theirs[i].type) { used[i] = 1; hit++; return; }
    }
  });
  ok(bad.length === 0 && hit === theirs.length,
     '鸭翼滑翔机：17 步折完后的折痕与用户工程文件逐条一致（' + hit + '/' + theirs.length + '）');
})();

// ---- 「三角翼（Delta）」：与用户导出的工程文件逐顶点比对（含「折了再打开」合并成的压痕） ----
(function () {
  var fs = null, path = null;
  try { fs = require('fs'); path = require('path'); } catch (e) { return; }
  var file = path && path.join(__dirname, 'fixtures', 'delta-user.json');
  if (!fs || !file || !fs.existsSync(file)) return;
  var ref = JSON.parse(fs.readFileSync(file, 'utf8'));
  function run(steps) {
    var st = SF.create({ width: ref.width, height: ref.height });
    steps.forEach(function (s) { var r = SF.applyOp(st, s.op); if (!r.error) st = r.state; });
    return st;
  }
  function pts(s) {
    var o = [];
    s.facets.forEach(function (f) { f.poly.forEach(function (q) { o.push(SF.affine.apply(f.T, q)); }); });
    return o;
  }
  var A = run(ref.steps), B = run(SM.get('delta').steps);
  ok(A.facets.length === B.facets.length, '三角翼：纸片数与工程文件一致（' + B.facets.length + ' 片）');
  var pa = pts(A), pb = pts(B), mx = 0;
  pb.forEach(function (p) {
    var dm = Infinity;
    pa.forEach(function (q) { var d = OG.dist(p, q); if (d < dm) dm = d; });
    if (dm > mx) mx = dm;
  });
  ok(mx < 1e-9, '三角翼：折完后的几何与工程文件逐顶点一致（最大偏差 ' + mx.toExponential(1) + '）');
  ok(Math.abs(SF.totalArea(B) - ref.width * ref.height) < 1e-9, '三角翼：面积守恒');
  // 3D 折叠树：0% 是整张纸，100% 折完尺寸明显变小且不出界（曾经因为「折了再打开」炸开）
  var m = SM.get('delta'), pm = SF.buildPoseModel(m.steps, { width: m.width, height: m.height });
  pm.setFoldPercent(0);
  var b0 = pm.bounds();
  pm.setFoldPercent(1);
  var b1 = pm.bounds();
  var sz1 = [b1.max[0] - b1.min[0], b1.max[1] - b1.min[1], b1.max[2] - b1.min[2]];
  ok(sz1[0] <= m.width + 1e-6 && sz1[1] <= m.height + 1e-6 && sz1[2] < 0.8,
     '三角翼：3D 成品不出界、也没有被炸开（' + sz1.map(function (v) { return v.toFixed(2); }).join(' × ') + '）');
  ok(sz1[0] < m.width * 0.7, '三角翼：3D 折完后确实变小（' + (b0.max[0] - b0.min[0]).toFixed(2) + ' → ' + sz1[0].toFixed(2) + '）');
})();

// ---- 「打开某层」在旋转/翻面过的模型上也要能找到那一折（曾经报“折线这一侧没有纸”）
(function () {
  var st = SF.create({ width: 1, height: 1 });
  function ap(op) { var r = SF.applyOp(st, op); if (!r.error) st = r.state; return r; }
  ap({ type: 'fold', a: [0, 0], b: [1, 1], side: [0.85, 0.15], kind: 'valley', scope: 'all' });
  ap({ type: 'fold', a: [0.5, 1], b: [0.5, 0], side: [1, 0.5], kind: 'valley', scope: 'all' });
  ap({ type: 'fold', a: [-1, 0.5], b: [1, 0.5], side: [0.5, 0.9], kind: 'valley', scope: 'all' });
  ap({ type: 'flip' });
  ap({ type: 'rotate', deg: -45 });
  ap({ type: 'fold', a: [0.3, 0.3], b: [0.9, 0.3], side: [0.5, 0.1], kind: 'valley', scope: 'topSheet' });
  var before = st.facets.length, area = SF.totalArea(st);
  // 在形状里找一个有纸的点
  var b = SF.bounds(st), pt = null;
  for (var y = b.min[1] + 0.02; y < b.max[1] - 0.02 && !pt; y += (b.max[1] - b.min[1]) / 8) {
    for (var x = b.min[0] + 0.02; x < b.max[0] - 0.02 && !pt; x += (b.max[0] - b.min[0]) / 8) {
      if (SF.facetAt(st, [x, y])) pt = [x, y];
    }
  }
  ok(!!pt, '旋转/翻面过的模型上能找到可点的纸');
  var paper = SF.affine.apply(SF.affine.invert(SF.facetAt(st, pt).T), pt);
  var r = SF.unfoldLayer(st, paper, 1);
  ok(!r.error, '「打开某层」在旋转/翻面过的模型上也能打开' + (r.error ? '（' + r.error + '）' : ''));
  if (!r.error) {
    ok(Math.abs(SF.totalArea(r.state) - area) < 1e-9, '打开后纸张面积不变');
    ok(r.state.creases.length >= st.creases.length - 1, '打开的折痕保留（' + st.creases.length + ' → ' + r.state.creases.length + '）');
  }
})();
console.log(passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
