/*
 * app.js — 纸境 · 折纸仿真平台 application shell.
 * Wires together: CPPatterns (library) → CP (model) → OrigamiSolver (physics) → PaperRenderer (WebGL),
 * CPEditor (2D crease-pattern design), StepView/StepFold/StepModels (interactive step-by-step folding).
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var LS = { current: 'origami-studio.current.v1', mine: 'origami-studio.mine.v1', prefs: 'origami-studio.prefs.v1' };
  var COLORS = { B: '#1f2328', M: '#e5484d', V: '#3e7bfa', F: '#b9b9b9', U: '#e0a526', C: '#2fb36d' };
  var SWATCHES = [['#e8553d', '#f6f1e7'], ['#2f6fed', '#ffffff'], ['#1f9d72', '#f4efe2'], ['#f2b632', '#fffaf0'], ['#7a4bd1', '#efe9fb'],
    ['#222222', '#c9a45c'], ['#d94f8a', '#fff1f6'], ['#f5f2ea', '#f5f2ea'], ['#8b2c2c', '#e8d7b5']];
  var SIM_PARAMS = [
    { key: 'axialStiffness', label: '轴向刚度', min: 5, max: 80, step: 1 },
    { key: 'creaseStiffness', label: '折痕刚度', min: 0.05, max: 3, step: 0.05 },
    { key: 'facetStiffness', label: '面板刚度', min: 0.05, max: 3, step: 0.05 },
    { key: 'damping', label: '阻尼', min: 0.05, max: 1, step: 0.01 },
    { key: 'speed', label: '折叠速度', min: 0.1, max: 3, step: 0.1 }
  ];
  var DEFAULT_SIM = { axialStiffness: 20, creaseStiffness: 0.7, facetStiffness: 0.7, damping: 0.45, speed: 1 };

  var S = {
    mode: 'sim', doc: null, presetId: null, params: null, mesh: null, solver: null, renderer: null,
    target: 0, fp: 0, playing: false, playDir: 1, playHold: 0, settled: 0, sleepT: 0, sim: Object.assign({}, DEFAULT_SIM),
    showStrain: false, front: '#e8553d', back: '#f6f1e7', category: 'all', editor: null, stepView: null, rebuildTimer: 0,
    collisionPref: true,
    frames: 0, fpsT: performance.now(), fps: 0, itersPerFrame: 0, autoFit: true, fitPending: false, grab: false
  };

  // ------------------------------------------------------------------ utilities
  function toast(msg, err) {
    var t = $('toast'); t.textContent = msg; t.classList.toggle('err', !!err); t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove('show'); }, err ? 4200 : 2200);
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function download(name, data, mime) {
    var blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  function dataURLtoBlob(u) {
    var p = u.split(','), bin = atob(p[1]), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: p[0].split(':')[1].split(';')[0] });
  }
  function fileBase() {
    // 分步折叠模式下用分步模型的折痕名（S.doc 那时是上一次 3D 的旧文档，文件名会张冠李戴）
    var nm = (S.mode === 'step' && S.stepView && S.stepView.getCreasePattern && S.stepView.getCreasePattern().name) || (S.doc && S.doc.name) || 'origami';
    if (S.mode === 'step') nm = String(nm).replace(/\s*折痕$/, '') + ' 折痕';
    return String(nm).replace(/[\\/:*?"<>|\s]+/g, '_');
  }
  // 构建版本号（来自 index.html 给 app.js 打的 ?v= 戳）+ 有新版本时提示刷新
  var BUILD_VER = (function () {
    try {
      var src = (document.querySelector('script[src*="app.js"]') || {}).src || '';
      var m = src.match(/[?&]v=([0-9A-Za-z._-]+)/);
      return m ? m[1] : 'dev';
    } catch (e) { return 'dev'; }
  })();
  function showBuildVer() {
    var el = document.getElementById('buildVer');
    if (el) el.textContent = '构建版本：' + BUILD_VER + (BUILD_VER === 'dev' ? '（本地开发）' : '');
  }
  function checkForUpdate() {
    // file:// 下 fetch 会被 CORS 拦掉，本地打开时跳过版本检查
    try {
      if (location.protocol === 'file:' || location.protocol === 'null:') return;
      fetch('version.json?_=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (!j || !j.version) return;
        if (BUILD_VER !== 'dev' && j.version !== BUILD_VER) {
          toast('页面有新版本（' + j.version + '），请刷新一次（Cmd/Ctrl+Shift+R）', true);
        }
      }).catch(function () {});
    } catch (e) {}
  }

  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function stars(n) { return '★★★★★'.slice(0, n) + '<span style="opacity:.25">' + '★★★★★'.slice(n) + '</span>'; }
  function cleanDoc(doc) {
    return { name: doc.name || '未命名', description: doc.description || '', width: doc.width || 1, height: doc.height || 1,
      lines: (doc.lines || []).map(function (l) {
        var o = { a: [+l.a[0], +l.a[1]], b: [+l.b[0], +l.b[1]], type: l.type, angle: l.angle };
        if (l.stage) o.stage = l.stage;          // 折痕分阶段时必须保留，否则会退回“所有折痕同时折”
        if (l.foldAngle !== undefined && l.foldAngle !== null) o.foldAngle = l.foldAngle;   // 这条折痕当初折了多少度
        return o;
      }),
      presetId: doc.presetId, params: doc.params, foldPercent: doc.foldPercent, removeCutIslands: doc.removeCutIslands,
      flatFoldable: doc.flatFoldable, approximate: doc.approximate, stackedLayers: doc.stackedLayers,
      curves: doc.curves || undefined, stepPattern: doc.stepPattern || undefined };
  }

  /** Draw a crease pattern into a 2D canvas context (thumbnails, PNG export). */
  function drawCP(canvas, doc, opts) {
    opts = opts || {};
    var dpr = opts.dpr || Math.min(window.devicePixelRatio || 1, 2);
    var cw = opts.width || canvas.clientWidth || 52, ch = opts.height || canvas.clientHeight || cw;
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = opts.bg || '#f7f5f0'; ctx.fillRect(0, 0, cw, ch);
    var pad = opts.pad === undefined ? Math.max(3, cw * 0.06) : opts.pad;
    var w = doc.width || 1, h = doc.height || 1, s = Math.min((cw - 2 * pad) / w, (ch - 2 * pad) / h);
    var ox = (cw - w * s) / 2, oy = (ch - h * s) / 2;
    ctx.fillStyle = opts.paper || '#ffffff'; ctx.fillRect(ox, oy, w * s, h * s);
    var lines = (opts.normalized ? doc.lines : (doc.lines || []));
    var order = { F: 0, U: 1, M: 2, V: 2, C: 3, B: 4 };
    lines.slice().sort(function (a, b) { return order[a.type] - order[b.type]; }).forEach(function (l) {
      ctx.beginPath();
      ctx.strokeStyle = COLORS[l.type] || '#000';
      var lw = l.type === 'B' ? 1.6 : l.type === 'F' ? 0.6 : 1.1;
      ctx.lineWidth = lw * (opts.lineScale || 1);
      ctx.globalAlpha = (l.type === 'M' || l.type === 'V') ? Math.max(0.35, (l.angle === undefined ? 180 : l.angle) / 180) : 1;
      if (opts.dashed) {
        var d = opts.lineScale || 1;
        ctx.setLineDash(l.type === 'V' ? [6 * d, 4 * d] : l.type === 'M' ? [8 * d, 3 * d, 2 * d, 3 * d] : l.type === 'U' ? [2 * d, 3 * d] : []);
      }
      ctx.moveTo(ox + l.a[0] * s, oy + l.a[1] * s); ctx.lineTo(ox + l.b[0] * s, oy + l.b[1] * s); ctx.stroke();
      ctx.setLineDash([]);
    });
    ctx.globalAlpha = 1;
    return { ox: ox, oy: oy, s: s };
  }

  // ------------------------------------------------------------------ simulation
  function rendererMesh(mesh, solver) {
    var n = mesh.nodes2d.length, uvs = new Float32Array(n * 2), idx = new Uint32Array(mesh.tris.length * 3);
    for (var i = 0; i < n; i++) { uvs[i * 2] = mesh.nodes2d[i][0] / mesh.width; uvs[i * 2 + 1] = mesh.nodes2d[i][1] / mesh.height; }
    mesh.tris.forEach(function (t, k) { idx[k * 3] = t[0]; idx[k * 3 + 1] = t[1]; idx[k * 3 + 2] = t[2]; });
    var lineIdx = [];
    if (mesh.lineIdx && mesh.lineIdx.length) lineIdx = mesh.lineIdx.slice();      // 折叠树直接生成的模型自带折痕线
    else mesh.edges.forEach(function (e) { if (e.line) lineIdx.push([e.n[0], e.n[1], e.type]); });
    var out = { positions: solver.positions, uvs: uvs, indices: idx, lineIdx: lineIdx };
    if (mesh.stack) out.stack = mesh.stack;    // 动态当前层序，与相机方向一起决定遮挡
    if (mesh.bias) out.bias = mesh.bias;      // 兼容旧的静态深度偏置
    if (mesh.ambient !== undefined) out.ambient = mesh.ambient;   // 折叠树模型：颜色不被光照改变
    if (mesh.colors) out.colors = mesh.colors;                   // 折叠树模型：逐片固定纸色
    return out;
  }

  /** (Re)build mesh + solver for the current document. keepFold: continue folding from current percentage. */
  function rebuild(opts) {
    opts = opts || {};
    var doc = S.doc;
    var t0 = performance.now();
    var mesh;
    try { mesh = CP.buildMesh(doc); }
    catch (e) { console.error(e); toast('无法生成网格：' + e.message, true); return; }
    if (!mesh.tris.length) { toast('折痕图没有可用的面', true); return; }
    S.mesh = mesh;
    S.poseSource = null; syncPoseControls(false);
    S.poseModel = null;                          // 换回普通文档时清掉折叠树模型
    if ($('cpCard')) $('cpCard').hidden = false;
    if ($('poseCard')) $('poseCard').hidden = true;
    if (S.renderer) S.renderer.fixedColors = false;
    S.solver = new OrigamiSolver(mesh, S.sim);
    // 多层紧贴的图案（菱形筒、同心圆褶）：开了自碰撞会把几十层纸顶开、把形状撑变形，这里临时关掉
    var effCollision = doc.stackedLayers ? false : S.collisionPref;
    S.solver.params.collision = effCollision;
    if ($('collisionChk')) $('collisionChk').checked = effCollision;
    if (doc.stackedLayers && S.collisionPref && opts.toast !== false) {
      toast('这个图案折起来就是多层紧贴在一起，已临时关闭自碰撞（打开会把层顶开、形状变形）');
    }
    if ($('thicknessRange')) S.solver.params.thickness = (+$('thicknessRange').value) / 1000;
    S.fp = 0;
    S.solver.setFoldPercent(0);
    if (S.renderer) {
      S.renderer.setMesh(rendererMesh(mesh, S.solver));
      if (opts.fit !== false) { S.renderer.fit(false); }
    }
    S.settled = 0;
    S.fitPending = true;
    updateInfo();
    updateCPPanel();
    if (mesh.warnings.length && opts.warn !== false) toast(mesh.warnings.join('；'));
    S.buildMs = performance.now() - t0;
  }

  function setTarget(pct, fromUser) {
    S.target = Math.max(S.poseModel ? 0 : -1, Math.min(1, pct));
    if (S.poseModel && fromUser) S.fitPending = true;
    $('foldRange').value = Math.round(S.target * 100);
    $('foldVal').textContent = Math.round(S.target * 100) + '%';
    S.settled = 0;
    if (fromUser && S.playing) setPlaying(false);
  }
  function setPlaying(on) {
    S.playing = on;
    document.body.classList.toggle('playing', on);
    $('btnPlay').title = on ? '暂停 (空格)' : '播放折叠动画 (空格)';
    if (on) { S.playDir = S.target >= 0.99 ? -1 : 1; S.playHold = 0; S.settled = 0; }
  }

  function strainColor(t) {
    // blue → cyan → yellow → orange → red
    var stops = [[0.17, 0.48, 0.71], [0.67, 0.85, 0.91], [1, 1, 0.75], [0.99, 0.68, 0.38], [0.84, 0.1, 0.11]];
    t = Math.max(0, Math.min(1, t)) * (stops.length - 1);
    var i = Math.min(stops.length - 2, Math.floor(t)), f = t - i, a = stops[i], b = stops[i + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  }

  var lastFrame = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.05, (now - lastFrame) / 1000); lastFrame = now;
    var r = S.renderer, s = S.solver;
    if (!r) return;
    var visible = S.mode !== 'step';
    if (s && visible) {
      // play: ping-pong between 0 and 100 %
      if (S.playing) {
        if (S.playHold > 0) { S.playHold -= dt; if (S.playHold <= 0) S.playDir *= -1; }
        else {
          var nt = S.target + S.playDir * dt * 0.35 * S.sim.speed;
          if (nt >= 1) { nt = 1; S.playHold = 0.9; } else if (nt <= 0) { nt = 0; S.playHold = 0.6; }
          setTarget(nt);
        }
      }
      // ramp actual fold percentage toward target to keep the explicit integrator stable
      var rate = 0.9 * S.sim.speed * dt;
      var d = S.target - S.fp;
      S.fp += Math.abs(d) < rate ? d : Math.sign(d) * rate;
      s.setFoldPercent(S.fp);
      if (S.settled < 90 || s.grab) {
        // as many solver iterations as fit in ~9 ms
        var budget = 9, t0 = performance.now(), iters = 0, batch = 10;
        while (!s.isPose && performance.now() - t0 < budget && iters < 400) { s.step(batch); iters += batch; }
        S.itersPerFrame = iters;
        var ke = s.kinetic();
        // 只在“折完了、而且纸静止了”之后才慢慢把纸面转正：
        // 折叠过程中纸面法向本来就在变，这时候去追它，会让纸一直轻轻发抖。
        var foldMoving = Math.abs(S.target - S.fp) > 1e-6;
        if (!s.grab && !foldMoving && ke < 1e-7) s.orient(0.12);
        // 完全静止、而且纸面已经朝观众了，才算“停稳”——否则继续微调朝向
        var facing = (s._flatness !== undefined && s._flatness < 0.6) || ((s._orientErr === undefined ? 0 : s._orientErr) < 0.05);
        var still = Math.abs(S.target - S.fp) < 1e-6 && !s.grab && facing;
        // 碰撞/接触会留下纳米级的持续微动，永远等不到 ke<1e-9；下面加“休眠”：
        // 速度足够小并且持续 25 帧，就直接清零速度并停止迭代，避免纸一直轻轻发抖。
        if (still && s.maxSpeed() < 2e-3) S.sleepT++; else S.sleepT = 0;
        if (S.sleepT > 25) { s.v.fill(0); S.settled = 90; S.sleepT = 0; }
        else if (still && ke < 1e-9) S.settled++; else S.settled = 0;
        r.updatePositions(s.positions);
        if (S.showStrain) {
          var st = s.strain(), cols = new Float32Array(s.n * 3), ref = Math.max(0.01, st.max);
          for (var i = 0; i < s.n; i++) { var c = strainColor(st.node[i] / ref); cols[i * 3] = c[0]; cols[i * 3 + 1] = c[1]; cols[i * 3 + 2] = c[2]; }
          r.setColors(cols);
          $('strainMax').textContent = (st.max * 100).toFixed(2) + '%';
        }
        if (S.autoFit && S.fitPending && Math.abs(S.target - S.fp) < 1e-6 && ke < 1e-6) { r.fit(true); S.fitPending = false; }
      } else S.itersPerFrame = 0;
    }
    if (visible && (r.dirty || r.camGoal)) r.render();
    // stats ~4x per second
    S.frames++;
    if (now - S.fpsT > 250) {
      S.fps = S.frames * 1000 / (now - S.fpsT); S.frames = 0; S.fpsT = now;
      if (s && visible) updateStats();
    }
  }

  function updateStats() {
    var s = S.solver, m = S.mesh;
    if (!s) return;
    var c = { M: 0, V: 0, U: 0 };
    (s.isPose ? S.doc.lines : m.hinges).forEach(function (h) { if (c[h.type] !== undefined) c[h.type]++; });
    $('stNodes').textContent = s.n + ' / ' + m.tris.length;
    $('stCreases').textContent = c.M + ' / ' + c.V + ' / ' + c.U;
    $('stErr').textContent = s.isPose ? '—' : s.creaseError().toFixed(2) + '°';
    $('stStrain').textContent = s.isPose ? '—' : (s.strain().max * 100).toFixed(3) + '%';
    $('stIter').textContent = s.isPose ? '步骤回放' : S.itersPerFrame ? S.itersPerFrame : '静止';
    $('stContacts').textContent = s.params.collision ? (s.collisions || 0) + ' 处' : '已关闭';
    $('stFps').textContent = S.fps.toFixed(0) + ' fps';
  }

  function updateInfo() {
    var d = S.doc;
    $('modelName').textContent = d.name || '未命名';
    var st = CP.stats(d);
    if (S.poseModel) {
      st.counts = { M: 0, V: 0, C: 0 };
      d.lines.forEach(function (l) { if (l.type === 'M' || l.type === 'V') st.counts[l.type]++; });
    }
    $('modelInfo').textContent = '纸张 ' + (+d.width.toFixed(3)) + ' × ' + (+d.height.toFixed(3)) + ' · ' + st.counts.M + ' 山折 · ' + st.counts.V + ' 谷折' + (st.counts.C ? ' · ' + st.counts.C + ' 剪切' : '');
    document.title = (d.name || '未命名') + ' · 纸境 折纸仿真平台';
  }

  function updateCPPanel() {
    var d = S.doc;
    var lines = CP.normalize(d.lines, { width: d.width, height: d.height, stepPattern: d.stepPattern });
    var thumb = $('cpThumb');
    var w = thumb.clientWidth || 260;
    drawCP(thumb, { width: d.width, height: d.height, lines: lines }, { width: w, height: w, dashed: true, lineScale: 1, normalized: true });
    var st = CP.stats(d), v = CP.validate(d);
    $('cpStats').textContent = st.vertices + ' 顶点 · ' + st.edges + ' 边 · ' + st.faces + ' 面';
    var color = v.checked === 0 ? 'var(--muted)' : v.ok ? 'var(--ok)' : 'var(--bad)';
    $('validation').innerHTML = '<span class="dot" style="background:' + color + '"></span><span>' + esc(v.summary) + (v.ok && v.checked ? '' : '') + '</span>';
    if (S.editor && S.editor.setValidation) S.editor.setValidation(v);
    // overlay markers on thumbnail
    if (v.checked) {
      var ctx = thumb.getContext('2d'), pad = Math.max(3, w * 0.06), s = Math.min((w - 2 * pad) / d.width, (w - 2 * pad) / d.height);
      var ox = (w - d.width * s) / 2, oy = (w - d.height * s) / 2;
      v.vertices.forEach(function (x) {
        if (x.ok) return;
        ctx.beginPath(); ctx.strokeStyle = '#e5484d'; ctx.lineWidth = 1.5;
        ctx.arc(ox + x.p[0] * s, oy + x.p[1] * s, 4, 0, Math.PI * 2); ctx.stroke();
      });
    }
  }

  // ------------------------------------------------------------------ documents
  function loadDoc(doc, opts) {
    opts = opts || {};
    clearTimeout(S.rebuildTimer);
    S.doc = cleanDoc(doc);
    S.presetId = opts.presetId || doc.presetId || null;
    if (S.editor && opts.toEditor !== false) S.editor.setDoc(S.doc, { resetHistory: opts.resetHistory !== false });
    rebuild(opts);
    var fp = opts.foldPercent !== undefined ? opts.foldPercent : (doc.foldPercent !== undefined ? doc.foldPercent : 0.8);
    if (opts.keepTarget) setTarget(S.target); else setTarget(fp);
    renderParams();
    markActiveLib();
    saveCurrent();
    if (!opts.fromHash && /#cp=/.test(location.hash)) history.replaceState(null, '', location.href.split('#')[0]);
    S.editorTouched = false;
    S.stepKindLink = opts.stepSource || null;
    S.stepKindBase = S.editor && S.stepKindLink ? cpGeomMap(S.editor.doc.lines) : null;
    updateWriteBack();
  }
  function loadPreset(id, vals, opts) {
    var doc = CPPatterns.create(id, vals);
    S.params = doc.params;
    loadDoc(doc, Object.assign({ presetId: id }, opts || {}));
  }

  function renderParams() {
    var card = $('paramCard'), list = $('paramList');
    var meta = S.presetId && CPPatterns.list().filter(function (p) { return p.id === S.presetId; })[0];
    if (!meta || !meta.params.length) { card.hidden = true; return; }
    card.hidden = false;
    list.innerHTML = '';
    meta.params.forEach(function (p) {
      var val = S.doc.params && S.doc.params[p.key] !== undefined ? S.doc.params[p.key] : p.value;
      var row = document.createElement('div'); row.className = 'param';
      row.innerHTML = '<label title="' + esc(p.label) + '">' + esc(p.label) + '</label><input type="range" min="' + p.min + '" max="' + p.max + '" step="' + p.step + '" value="' + val + '"><output>' + val + '</output>';
      var inp = row.querySelector('input'), out = row.querySelector('output');
      inp.addEventListener('input', function () {
        out.textContent = inp.value;
        clearTimeout(S.rebuildTimer);
        S.rebuildTimer = setTimeout(function () {
          var vals = Object.assign({}, S.doc.params || {}); vals[p.key] = +inp.value;
          var doc = CPPatterns.create(S.presetId, vals);
          loadDoc(doc, { presetId: S.presetId, keepTarget: true, fit: false });
        }, 120);
      });
      list.appendChild(row);
    });
  }

  function saveCurrent() {
    lsSet(LS.current, { doc: S.doc, presetId: S.presetId, target: S.target });
  }

  // ------------------------------------------------------------------ library UI
  function renderCats() {
    var box = $('libCats');
    var cats = [{ id: 'all', name: '全部' }].concat(CPPatterns.categories);
    box.innerHTML = cats.map(function (c) { return '<button class="chip' + (S.category === c.id ? ' active' : '') + '" data-cat="' + c.id + '">' + esc(c.name) + '</button>'; }).join('');
  }
  function renderLib() {
    var q = $('libSearch').value.trim().toLowerCase(), box = $('libList');
    box.innerHTML = '';
    var all = CPPatterns.list();
    CPPatterns.categories.forEach(function (cat) {
      if (S.category !== 'all' && S.category !== cat.id) return;
      var items = all.filter(function (p) { return p.category === cat.id && (!q || (p.name + p.description + p.id).toLowerCase().indexOf(q) >= 0); });
      if (!items.length) return;
      var g = document.createElement('div'); g.className = 'lib-group'; g.textContent = cat.name; box.appendChild(g);
      items.forEach(function (p) {
        var b = document.createElement('button'); b.className = 'lib-item'; b.dataset.id = p.id;
        b.innerHTML = '<canvas width="52" height="52"></canvas><div><div class="nm">' + esc(p.name) + ' <span class="stars">' + stars(p.difficulty) + '</span></div><div class="ds">' + esc(p.description) + '</div></div>';
        b.title = p.description;
        b.addEventListener('click', function () {
          if (S.mode === 'step') switchMode('sim');
          loadPreset(p.id);
          toast('已载入：' + p.name);
        });
        box.appendChild(b);
        var c = b.querySelector('canvas');
        requestAnimationFrame(function () { drawCP(c, CPPatterns.create(p.id), { width: 52, height: 52 }); });
      });
    });
    if (!box.children.length) box.innerHTML = '<div class="empty">没有匹配的图案</div>';
    markActiveLib();
  }
  /** 分步教程缩略图：把成品姿态投影到 52×52 的小画布上 */
  function drawTutorialThumb(canvas, model) {
    var ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    var pm;
    try { pm = StepFold.buildPoseModel(model.steps, { width: model.width, height: model.height }); }
    catch (e) { return; }
    var b = pm.bounds();
    var cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2;
    var span = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]) || 1;
    var sc = (W - 10) / span, P = pm.positions;
    pm.mesh.tris.forEach(function (t) {
      var zs = 0;
      var pts = t.map(function (i) {
        zs += P[i * 3 + 2];
        return [W / 2 + (P[i * 3] - cx) * sc, H / 2 - (P[i * 3 + 1] - cy) * sc];
      });
      ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(pts[1][0], pts[1][1]); ctx.lineTo(pts[2][0], pts[2][1]); ctx.closePath();
      ctx.fillStyle = zs / 3 > 0 ? '#e8553d' : '#f6f1e7'; ctx.fill();
      ctx.strokeStyle = 'rgba(90,70,55,0.35)'; ctx.lineWidth = 0.5; ctx.stroke();
    });
  }
  function renderTutorials() {
    var box = $('tutList');
    if (!box) return;
    box.innerHTML = '';
    StepModels.list().forEach(function (meta) {
      var model = StepModels.get(meta.id);
      var b = document.createElement('button');
      b.className = 'lib-item'; b.dataset.tut = meta.id; b.title = meta.description || '';
      b.innerHTML = '<canvas width="52" height="52"></canvas><div><div class="nm">' + esc(meta.name) + ' <span class="stars">' + stars(meta.difficulty) + '</span></div><div class="ds">' + model.steps.length + ' 步 · ' + esc((meta.description || '').slice(0, 18)) + '…</div></div>';
      b.addEventListener('click', function () {
        switchMode('step');
        var sel = $('stepModelSel');
        sel.value = meta.id; sel.dispatchEvent(new Event('change'));
        toast('开始教程：' + meta.name);
      });
      box.appendChild(b);
      var c = b.querySelector('canvas');
      requestAnimationFrame(function () { drawTutorialThumb(c, model); });
    });
  }
  function markActiveLib() {
    $$('#libList .lib-item').forEach(function (el) { el.classList.toggle('active', el.dataset.id === S.presetId); });
  }

  function getMine() { return lsGet(LS.mine, []); }
  function renderMine() {
    var list = getMine(), box = $('mineList');
    $('mineCount').textContent = list.length;
    box.innerHTML = list.length ? '' : '<div class="empty">还没有保存的作品。<br>点击顶部“保存”即可收藏当前折痕图。</div>';
    list.forEach(function (it, i) {
      var b = document.createElement('div'); b.className = 'lib-item'; b.tabIndex = 0;
      var ds = new Date(it.time).toLocaleString('zh-CN') + (it.steps && it.steps.length ? ' · ' + it.steps.length + ' 步' : ' · 折痕图');
      b.innerHTML = '<canvas width="52" height="52"></canvas><div><div class="nm">' + esc(it.name) + '<button class="del" title="删除">×</button></div><div class="ds">' + ds + '</div></div>';
      b.addEventListener('click', function (e) {
        if (e.target.classList.contains('del')) {
          if (!confirm('删除作品“' + it.name + '”？')) return;
          var l = getMine(); l.splice(i, 1); lsSet(LS.mine, l); renderMine(); return;
        }
        if (it.steps && (it.steps.length || it.guides)) {
          try { openStepProject(it, it.name); }
          catch (err) { toast('未载入作品：' + err.message, true); }
          return;
        }
        if (S.mode === 'step') switchMode('sim');
        loadDoc(it.doc, { foldPercent: it.target !== undefined ? it.target : 0.8 });
        toast('已载入：' + it.name);
      });
      box.appendChild(b);
      drawCP(b.querySelector('canvas'), it.doc, { width: 52, height: 52 });
    });
  }
  // 「我的作品」与项目文件共用同一份快照。独立编辑的折痕图不能被后台的旧步骤替换。
  function projectSnapshot() {
    var v = S.stepView, doc = currentDoc();
    var out = { app: 'origami-studio', version: 1, doc: doc, front: S.front, back: S.back, sim: S.sim, target: S.target };
    var fromSteps = S.mode === 'step' || (v && S.poseSource === v.state()) || (linkedDesign() && !S.editorTouched);
    if (fromSteps && v && (v.steps.length || v.guides.length)) {
      out.steps = v.getSteps().map(function (st) { return { title: st.title, description: st.description, op: st.op }; });
      out.stepIndex = v.pos;
      if (v.guides.length) out.guides = v.guides;
      out.width = v.state().width; out.height = v.state().height;
      if (S.mode !== 'sim') { out.front = $('stFront').value; out.back = $('stBack').value; }
    }
    return out;
  }
  function openStepProject(project, name) {
    var v = ensureStepView(), doc = project.doc;
    var model = { id: 'project', name: name, width: project.width || doc.width, height: project.height || doc.height,
      steps: project.steps, guides: project.guides };
    if (![model.width, model.height].every(function (n) { return Number.isFinite(n) && n > 0; })) throw new Error('纸张尺寸无效');
    stopAuto();
    v.loadModel(model); // 成功后才替换画布、选择器和配色
    switchMode('step');
    var sel = $('stepModelSel'), opt = sel.querySelector('option[value="project"]');
    if (!opt) { opt = document.createElement('option'); opt.value = 'project'; sel.appendChild(opt); }
    opt.textContent = name; opt.stepModel = model; sel.value = model.id;
    syncPaperSelect(model);
    $('stFront').value = project.front || S.front; $('stBack').value = project.back || S.back;
    v.setPaperColors($('stFront').value, $('stBack').value);
    v.gotoStep(Number.isInteger(project.stepIndex) ? project.stepIndex : model.steps.length, true);
    $('stepModelDesc').textContent = '已载入作品 · 共 ' + model.steps.length + ' 步';
    $('stStatus').textContent = '已恢复到第 ' + v.pos + ' 步，可以继续折叠';
    toast('已载入：' + name + '（' + v.pos + ' / ' + model.steps.length + ' 步）');
  }
  function saveToMine() {
    var item = projectSnapshot();
    if (item.steps) item.doc = S.stepView.getFinalCreasePattern();
    var defName = (item.doc.name || '我的折纸').replace(/\s*折痕$/, '');
    var name = prompt(item.steps ? '作品名称（保存步骤和当前进度）' : '作品名称（保存当前折痕图）', defName);
    if (name === null) return;
    item.name = name.trim() || '我的折纸'; item.time = Date.now();
    item.doc = Object.assign({}, item.doc, { name: item.name });
    var list = getMine(); list.unshift(item);
    if (list.length > 60) list.length = 60;
    if (!lsSet(LS.mine, list)) { toast('保存失败：浏览器存储空间不足', true); return; }
    renderMine(); saveCurrent();
    toast(item.steps ? ('已保存到“我的作品”（含 ' + item.steps.length + ' 步顺序）') : '已保存到“我的作品”（折痕图）');
  }

  // ------------------------------------------------------------------ modes
  function switchMode(mode) {
    if (mode === S.mode) return;
    S.mode = mode;
    $('app').dataset.mode = mode;
    if (mode !== 'step') stopAuto(); else ensureStepView();
    if (mode === 'design') {
      ensureEditor();
      if (S.poseModel && S.editorTouched) {
        S.doc = S.designDraft || S.editor.getDoc();
        rebuild({ fit: true });
      } else if (S.poseModel) loadDoc(S.doc, { stepSource: S.poseSource });
    }
    updateWriteBack();
    $$('.mode-tab').forEach(function (b) { var on = b.dataset.mode === mode; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
    requestAnimationFrame(function () {
      if (S.renderer) { S.renderer.resize(); S.renderer.fit(false); S.renderer.dirty = true; }
      if (S.editor && S.editor.resize) S.editor.resize();
      if (S.stepView && S.stepView.resize) S.stepView.resize();
      if (mode === 'design' && S.editor && S.editor.fit) S.editor.fit();
    });
    var p = lsGet(LS.prefs, {}); p.mode = mode; lsSet(LS.prefs, p);
  }

  // ------------------------------------------------------------------ crease-pattern editor
  function ensureEditor() {
    if (S.editor) return S.editor;
    if (typeof CPEditor === 'undefined') { $('edStatus').textContent = '折痕编辑器模块未加载'; return null; }
    S.editor = new CPEditor($('cpCanvas'), {
      onChange: function (doc) {
        S.editorTouched = true;                   // 用户真的动过折痕设计
        S.doc = cleanDoc(Object.assign({}, S.doc, doc));
        S.presetId = null; $('paramCard').hidden = true; markActiveLib();
        if (/#cp=/.test(location.hash)) history.replaceState(null, '', location.href.split('#')[0]);
        clearTimeout(S.rebuildTimer);
        S.rebuildTimer = setTimeout(function () { rebuild({ fit: false, warn: false }); saveCurrent(); }, 150);
      },
      onStatus: function (t) { $('edStatus').textContent = t; },
      onSelectionChange: function () { }
    });
    S.editor.setDoc(S.doc, { resetHistory: true });
    if (linkedDesign()) S.stepKindBase = cpGeomMap(S.editor.doc.lines);
    applyGrid();
    S.editor.setLineType(currentLineType());
    S.editor.setDefaultAngle(+$('lineAngle').value || 180);
    if (S.editor.setValidation) S.editor.setValidation(CP.validate(S.doc));
    return S.editor;
  }
  function currentLineType() { var a = document.querySelector('#typeGroup .ltype.active'); return a ? a.dataset.type : 'M'; }
  function applyGrid() {
    if (!S.editor) return;
    var v = $('gridSel').value;
    if (v.charAt(0) === 't') S.editor.setGrid({ divisions: +v.slice(1), type: 'triangle' });
    else S.editor.setGrid({ divisions: +v, type: +v ? 'square' : 'none' });
    var on = $('snapChk').checked;
    S.editor.setSnap({ grid: on, vertex: on, midpoint: on, intersection: on, onLine: on, angle22_5: true });
  }
  function setTool(t) {
    $$('#toolGroup .tbtn').forEach(function (b) { b.classList.toggle('active', b.dataset.tool === t); });
    if (S.editor) S.editor.setTool(t);
  }
  function setLineType(t) {
    $$('#typeGroup .ltype').forEach(function (b) { b.classList.toggle('active', b.dataset.type === t); });
    if (S.editor) S.editor.setLineType(t);
    if ((t === 'M' || t === 'V') && +$('lineAngle').value === 0) $('lineAngle').value = 180;
  }

  // ------------------------------------------------------------------ step folding
  // 可选纸张：正方形 1:1、A4（1:√2）。宽高比由模型或用户选择决定
  var PAPER = { square: { w: 1, h: 1, name: '正方形 1:1' }, a4: { w: Math.SQRT1_2, h: 1, name: 'A4 1:√2' } };
  function paperKind() {
    var p = lsGet(LS.prefs, {});
    return PAPER[p.paper] ? p.paper : 'square';
  }
  function setPaperKind(kind) {
    if (!PAPER[kind]) kind = 'square';
    var p = lsGet(LS.prefs, {}); p.paper = kind; lsSet(LS.prefs, p);
    if ($('stPaper')) $('stPaper').value = kind;
    return PAPER[kind];
  }
  /** 按纸张新建一张纸（清空教程选择与步骤） */
  function newPaper(kind) {
    if (!S.stepView) return;
    stopAuto();
    var state = S.stepView.state();
    var spec = kind === 'custom' ? { w: state.width, h: state.height, name: '长方形纸' } : setPaperKind(kind || paperKind());
    $('stepModelSel').value = '';
    $('stepModelDesc').textContent = '';
    S.stepView.reset(spec.w, spec.h);
    syncPaperSelect(S.stepView.state());
    renderStepList();
    toast('新纸：' + spec.name + '（' + spec.w.toFixed(3) + ' × ' + spec.h.toFixed(2) + '）');
  }
  /** 教程载入后，让纸张选择器和模型实际纸张一致 */
  function syncPaperSelect(model) {
    if (!model || !$('stPaper')) return;
    var ratio = model.width / model.height;
    var sel = $('stPaper'), custom = sel.querySelector('[value="custom"]');
    if (custom) custom.remove();
    var kind = Math.abs(ratio - Math.SQRT1_2) < 1e-6 ? 'a4' : Math.abs(ratio - 1) < 1e-6 ? 'square' : 'custom';
    if (kind === 'custom') {
      var label = ratio === 2 ? '长方形 2:1' : '自定义 ' + (+model.width.toFixed(4)) + ':' + (+model.height.toFixed(4));
      sel.add(new Option(label, 'custom')); sel.value = 'custom';
    } else setPaperKind(kind);
  }

  function ensureStepView() {
    if (S.stepView) return S.stepView;
    if (typeof StepView === 'undefined') { $('stStatus').textContent = '分步折叠模块未加载'; return null; }
    S.stepView = new StepView($('stepCanvas'), {
      onChange: function () {
        renderStepList();
        if (S.syncStepEditor) S.syncStepEditor();
        // 折到最后一步、且这个作品能展开展示时，提示一次
        try {
          var v = S.stepView, info = v.getInfo();
          var m = v.model;
          if (m && v.canShow3D() && info.modelSteps > 0 && info.stepIndex >= info.modelSteps) {
            S.hinted3D = S.hinted3D || {};
            if (!S.hinted3D[m.id]) {
              S.hinted3D[m.id] = 1;
              setTimeout(function () {
                if (S.mode === 'step' && v.model === m && v.pos === info.modelSteps) toast('折完了！点「3D 展开展示」看看成品的三维样子');
              }, 500);
            }
          }
        } catch (e) {}
      },
      onStatus: function (t) { $('stStatus').textContent = t; }
    });
    S.stepView.setPaperColors($('stFront').value, $('stBack').value);
    var pk = paperKind();
    $('stPaper').value = pk;
    S.stepView.reset(PAPER[pk].w, PAPER[pk].h);
    var sel = $('stepModelSel');
    sel.innerHTML = '<option value="">— 自由折叠（空白纸） —</option>' + StepModels.list().map(function (m) {
      return '<option value="' + m.id + '">' + esc(m.name) + '（' + '★'.repeat(m.difficulty || 1) + '）</option>';
    }).join('');
    renderStepList();
    return S.stepView;
  }
  function renderStepList() {
    var v = S.stepView; if (!v) return;
    var info = v.getInfo ? v.getInfo() : null;
    var steps = (info && info.steps) || (v.getSteps ? v.getSteps() : []);
    var cur = info ? info.stepIndex : 0;
    var box = $('stSteps');
    if (!steps.length) box.innerHTML = '<li class="user"><div><b>自由折叠</b><span>用工具栏中的工具在纸上自由折叠，或从上方选择教程模型。</span></div></li>';
    else box.innerHTML = steps.map(function (st, i) {
      var cls = i + 1 < cur ? 'done' : i + 1 === cur ? 'current' : '';
      var isFold = st.op && st.op.type === 'fold';
      var ang = isFold && st.op.angle !== undefined ? st.op.angle : (isFold ? 180 : null);
      var badge = (ang === null || ang >= 180) ? '' : '<em class="ang">' + ang + '°</em>';
      return '<li class="' + cls + (st.user ? ' user' : '') + '" data-i="' + i + '" tabindex="0" role="button"' + (cls === 'current' ? ' aria-current="step"' : '') + '><div><b>' + esc(st.title || ('步骤 ' + (i + 1))) + badge + '</b><span>' + esc(st.description || '') + '</span></div></li>';
    }).join('');
    var total = info && info.modelSteps !== undefined ? info.modelSteps : steps.length;
    $('stStepNo').textContent = (info ? Math.min(cur, total) : 0) + ' / ' + total;
    $('stTimeline').hidden = !total;
    $('stSeek').max = total; $('stSeek').value = cur;
    $('stSeek').setAttribute('aria-valuetext', '第 ' + cur + ' 步，共 ' + total + ' 步');
    $('stFirst').disabled = cur === 0; $('stLast').disabled = cur === total;
    $('stAuto').disabled = !total;
    $('st3D').classList.toggle('primary', v.show3d);
    $('st3D').textContent = v.show3d ? '← 回到平面' : '3D 展开展示';
    $('st3DAngleWrap').hidden = !v.show3d || !v.canShow3D();
    if (v.show3d && v.canShow3D()) {
      var activeAngles = Object.values(v.displayAngles());
      var deg = activeAngles[activeAngles.length - 1];
      $('st3DAngle').value = deg;
      $('st3DAngleOut').textContent = activeAngles.every(function (a) { return a === deg; }) ? deg + '°' : '按步骤';
    }
    $('stUndo').disabled = $('stPrev').disabled = !v.canUndo(); $('stRedo').disabled = $('stNext').disabled = !v.canRedo();
    var curEl = box.querySelector('.current');
    if (curEl && window.innerWidth > 1000) curEl.scrollIntoView({ block: 'nearest' });
  }
  // 归一化后按“来源步骤 + 两个完整端点”比较。不能用包围盒：两条对角线会撞键。
  function cpGeomMap(lines) {
    var map = Object.create(null);
    function point(p) { return Math.round(p[0] * 1e7) + ',' + Math.round(p[1] * 1e7); }
    lines.forEach(function (l) {
      if (!l.stage || (l.type !== 'V' && l.type !== 'M')) return;
      var key = l.stage + ':' + [point(l.a), point(l.b)].sort().join('|');
      map[key] = { stage: l.stage, type: l.type };
    });
    return map;
  }
  function linkedDesign() {
    return !!(S.stepView && S.stepKindLink && S.stepKindLink === S.stepView.state());
  }
  function updateWriteBack() {
    $('edWriteBack').hidden = S.mode !== 'design' || !linkedDesign();
  }
  function writeBackToSteps() {
    if (!linkedDesign() || !S.editor || !S.stepKindBase) { toast('步骤已变化，请从分步折叠重新送入折痕图', true); return; }
    var v = S.stepView, steps = v.getSteps(), cur = cpGeomMap(S.editor.doc.lines);
    var changes = {}, fixed = false;
    Object.keys(cur).forEach(function (key) {
      var line = cur[key], orig = S.stepKindBase[key];
      if (!orig || orig.type === line.type) return;
      var step = steps[line.stage - 1];
      if (!step || !['fold', 'crease'].includes(step.op.type)) { fixed = true; return; }
      // 背面折痕与操作的山谷正好相反；纸面某段翻向，应该反转原步骤，而非照抄新类型。
      changes[line.stage] = step.op.kind === 'mountain' ? 'valley' : 'mountain';
    });
    var ids = Object.keys(changes);
    if (!ids.length) {
      toast(fixed ? '基本型的收拢折痕不能逐条改向。可导出修改后的折痕图。' : '未检测到已有步骤的山谷变化');
      return;
    }
    var msg = '写回以下 ' + ids.length + ' 步并自动重折？' + '\n' + ids.map(function (i) {
      return '第 ' + i + ' 步 → ' + (changes[i] === 'mountain' ? '山折' : '谷折');
    }).join('\n') + '\n\n同一步的所有折痕会一起反向。新增、删除的线和基本型内部折痕不写回。';
    if (!window.confirm(msg)) return;
    try { v.setStepKinds(changes); }
    catch (e) { toast('未写回，原步骤已保留。' + e.message, true); return; }
    S.editorTouched = false;
    switchMode('step');
    toast('已写回 ' + ids.length + ' 步并自动重折');
  }

  function stepToDesign() {
    var v = S.stepView; if (!v) return;
    if (v.anim) v._finishAnim();
    if (!v.state().creases.length) { toast('还没有折痕，先折几下吧', true); return; }
    if (S.editorTouched && !linkedDesign() && !window.confirm('载入当前步骤的折痕会替换设计中的改动。要继续吗？')) return;
    if (!linkedDesign()) loadDoc(v.getCreasePattern(), { foldPercent: 0.9, stepSource: v.state() });
    switchMode('design');
    toast('用「改类型」修改山谷，再点「写回分步折叠」确认改动');
  }

  function stepTo3D() {
    var v = S.stepView; if (!v) return;
    if (v.anim) v._finishAnim();
    // 只取到“当前这一步”为止：3D 显示的就是你在分步视图里正看着的那个状态
    var steps = v.getSteps().slice(0, v.getInfo().stepIndex);
    if (!steps.length || !steps.some(function (st) { return st.op && (st.op.type === 'fold' || st.op.type === 'base'); })) { toast('还没有折痕，先折几下吧', true); return; }
    var doc = v.getCreasePattern();
    var name = ($('stepModelSel').selectedOptions[0] && $('stepModelSel').value ? $('stepModelSel').selectedOptions[0].textContent.replace(/（.*$/, '') : '分步折叠') + ' 折痕';
    doc.name = doc.name || name;
    // 直接从折叠树生成 3D（不走折痕图重建：多层折痕图对求解器是矛盾的，会算歪）
    var pm;
    try { pm = StepFold.buildPoseModel(steps, { width: doc.width, height: doc.height }); }
    catch (e) { console.error(e); }
    switchMode('sim');
    if (!pm) { loadDoc(doc, { foldPercent: 0.9 }); return; }
    if ($('stFront') && $('stBack')) setColors($('stFront').value, $('stBack').value);
    if (S.editorTouched && !S.poseModel) S.designDraft = S.doc;
    S.doc = cleanDoc(doc);
    S.presetId = null;
    S.mesh = pm.mesh;
    S.solver = pm;
    S.poseModel = pm;
    S.poseSource = v.state();
    clearTimeout(S.rebuildTimer);
    setGrab(false);
    syncPoseControls(true);
    S.fp = 0; S.settled = 0; S.fitPending = true; S.sleepT = 0;
    pm.setFoldPercent(0);
    if (S.renderer) {
      S.renderer.setMesh(rendererMesh(pm.mesh, pm));
      S.renderer.fixedColors = false;         // 正/反面按纸片真实朝向着色，和平面视图同一套规则
      S.renderer.fit(false);
    }
    if ($('cpCard')) $('cpCard').hidden = true;          // 分步成品：不显示折痕图卡片（那是另一套路径）
    if ($('poseCard')) {
      $('poseCard').hidden = false;
      $('poseInfo').textContent = '共 ' + steps.length + ' 步 · ' + pm.mesh.tris.length + ' 个三角形 · 拖动「折叠程度」按顺序折';
    }
    updateInfo(); renderParams();
    setTarget(1);
    toast('已成 3D 模型：按折叠顺序一道一道折（拖「折叠程度」回看每一步）');
  }

  // ------------------------------------------------------------------ import / export
  function importFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var text = String(reader.result), name = file.name.replace(/\.[^.]+$/, ''), doc;
        if (/^\s*</.test(text)) doc = CP.fromSVG(text, name);
        else {
          var obj = JSON.parse(text);
          if (obj.app === 'origami-studio' && obj.doc) {
            doc = obj.doc;
            if (obj.front) setColors(obj.front, obj.back);
            if (obj.sim) { S.sim = Object.assign({}, DEFAULT_SIM, obj.sim); renderSimParams(); }
          } else doc = CP.fromFOLD(obj, name);
        }
        if (obj && obj.app === 'origami-studio' && Array.isArray(obj.steps) && (obj.steps.length || obj.guides)) {
          openStepProject(obj, (doc.name || name).replace(/\s*折痕$/, '') || '导入的分步模型');
          return;
        }
        if (S.mode === 'step') switchMode('sim');
        loadDoc(doc, { foldPercent: doc.foldPercent !== undefined ? doc.foldPercent : 0.7 });
        toast('已导入：' + (doc.name || name));
      } catch (e) { console.error(e); toast('导入失败：' + e.message, true); }
    };
    reader.readAsText(file);
  }
  /** 当前模式下“看到的那张纸”对应的折痕图：分步折叠模式下要用分步视图的状态，
   *  不能再用 S.doc（那是上一次载入 3D 的文档，早就过期了——之前导出拿到旧文件就是这个 bug）。 */
  function currentDoc() {
    if (S.mode === 'step' && S.stepView) {
      var cp = S.stepView.getCreasePattern();
      if (cp && cp.lines && cp.lines.length) {
        var sel = $('stepModelSel');
        var nm = sel && sel.value && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent.replace(/（.*$/, '').trim() : '分步折叠';
        cp.name = nm + ' 折痕';
        cp.description = '由分步折叠生成的折痕图';
        return cp;
      }
    }
    return S.doc;
  }

  function doExport(kind) {
    var base = fileBase(), s = S.solver, doc = currentDoc();
    if (S.mode === 'step' && ['fold3d', 'obj', 'stl'].includes(kind)) {
      s = StepFold.buildPoseModel(S.stepView.getSteps().slice(0, S.stepView.pos), doc);
    }
    switch (kind) {
      case 'svg': download(base + '.svg', CP.toSVG(doc), 'image/svg+xml'); break;
      case 'fold': download(base + '.fold', JSON.stringify(CP.toFOLD(doc), null, 1), 'application/json'); break;
      case 'cp-png': {
        var c = document.createElement('canvas');
        var W = 1600, H = Math.round(1600 * (doc.height / doc.width));
        drawCP(c, { width: doc.width, height: doc.height, lines: CP.normalize(doc.lines, doc) }, { width: W, height: H, dpr: 1, dashed: true, lineScale: 3, pad: 40, normalized: true, bg: '#ffffff' });
        download(base + '-cp.png', dataURLtoBlob(c.toDataURL('image/png')));
        break;
      }
      case 'fold3d': if (s) download(base + '-folded.fold', JSON.stringify(s.toFOLD(doc.name), null, 1), 'application/json'); break;
      case 'obj': if (s) download(base + '.obj', s.toOBJ(doc.name), 'text/plain'); break;
      case 'stl': if (s) download(base + '.stl', new Blob([s.toSTL()], { type: 'model/stl' })); break;
      case 'png': {
        if (S.mode === 'step' && S.stepView) { download(base + '-step.png', dataURLtoBlob(S.stepView.exportPNG())); break; }
        var bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#f3f1ec';
        download(base + '-3d.png', dataURLtoBlob(S.renderer.exportPNG(bg)));
        break;
      }
      case 'project': {
        var out = projectSnapshot();
        download(base + '.origami.json', JSON.stringify(out, null, 1), 'application/json');
        break;
      }
      case 'link': {
        var url = location.href.split('#')[0] + '#cp=' + encodeShare(doc);
        history.replaceState(null, '', url);
        var done = function () { toast('分享链接已复制到剪贴板'); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, function () { prompt('复制下面的链接：', url); });
        else prompt('复制下面的链接：', url);
        return;
      }
    }
    toast('已导出');
  }
  function encodeShare(doc) {
    var r = function (x) { return Math.round(x * 1e6) / 1e6; };
    var compact = { n: doc.name, w: r(doc.width), h: r(doc.height), l: doc.lines.filter(function (l) { return l.type !== 'B'; }).map(function (l) { return [r(l.a[0]), r(l.a[1]), r(l.b[0]), r(l.b[1]), l.type, l.angle === undefined ? 180 : r(l.angle)]; }) };
    return btoa(unescape(encodeURIComponent(JSON.stringify(compact)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function decodeShare(str) {
    str = str.replace(/-/g, '+').replace(/_/g, '/');
    var o = JSON.parse(decodeURIComponent(escape(atob(str))));
    return { name: o.n || '分享的折痕图', width: o.w || 1, height: o.h || 1, lines: o.l.map(function (x) { return { a: [x[0], x[1]], b: [x[2], x[3]], type: x[4], angle: x[5] }; }) };
  }

  // ------------------------------------------------------------------ appearance & sim params
  function setColors(front, back) {
    S.front = front; S.back = back;
    $('colFront').value = front; $('colBack').value = back;
    if (S.renderer) S.renderer.set({ front: front, back: back });
    var p = lsGet(LS.prefs, {}); p.front = front; p.back = back; lsSet(LS.prefs, p);
  }
  function renderSimParams() {
    var box = $('simParams'); box.innerHTML = '';
    SIM_PARAMS.forEach(function (p) {
      var row = document.createElement('div'); row.className = 'param';
      var v = S.sim[p.key];
      row.innerHTML = '<label>' + p.label + '</label><input type="range" min="' + p.min + '" max="' + p.max + '" step="' + p.step + '" value="' + v + '"><output>' + v + '</output>';
      var inp = row.querySelector('input'), out = row.querySelector('output');
      inp.addEventListener('input', function () {
        S.sim[p.key] = +inp.value; out.textContent = inp.value;
        if (S.solver && !S.poseModel && p.key !== 'speed') { var o = {}; o[p.key] = +inp.value; S.solver.setParams(o); }
        S.settled = 0;
        var pr = lsGet(LS.prefs, {}); pr.sim = S.sim; lsSet(LS.prefs, pr);
      });
      box.appendChild(row);
    });
  }

  function toggle(id, on) { $(id).classList.toggle('on', on); }

  // ------------------------------------------------------------------ events
  function bindUI() {
    $$('.mode-tab').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.dataset.mode === 'design' && S.mode === 'step' && S.stepView && S.stepView.state().creases.length && !S.editorTouched) {
          stepToDesign(); return;
        }
        switchMode(b.dataset.mode);
      });
    });
    $$('.ptab').forEach(function (b) {
      b.addEventListener('click', function () {
        $$('.ptab').forEach(function (x) { x.classList.toggle('active', x === b); });
        $$('[data-ptab-body]').forEach(function (x) { x.hidden = x.dataset.ptabBody !== b.dataset.ptab; });
        if (b.dataset.ptab === 'mine') renderMine();
      });
    });
    $('libCats').addEventListener('click', function (e) { var c = e.target.closest('.chip'); if (!c) return; S.category = c.dataset.cat; renderCats(); renderLib(); });
    $('libSearch').addEventListener('input', renderLib);

    // fold controls
    $('foldRange').addEventListener('input', function () { setTarget(+this.value / 100, true); });
    $$('[data-fold]').forEach(function (b) { b.addEventListener('click', function () { setTarget(+b.dataset.fold / 100, true); }); });
    $('btnPlay').addEventListener('click', function () { setPlaying(!S.playing); });
    $('btnResetSim').addEventListener('click', resetSim);

    // view
    $$('[data-view]').forEach(function (b) { b.addEventListener('click', function () { S.renderer.setView(b.dataset.view); S.renderer.fit(true); }); });
    $('btnFit').addEventListener('click', function () { S.renderer.fit(true); });
    $('btnFull').addEventListener('click', function () {
      var el = $('viewport');
      if (document.fullscreenElement) document.exitFullscreen(); else if (el.requestFullscreen) el.requestFullscreen().catch(function () { toast('浏览器不允许全屏', true); });
    });
    document.addEventListener('fullscreenchange', function () { setTimeout(function () { S.renderer.resize(); S.renderer.dirty = true; }, 50); });
    $('togCreases').addEventListener('click', function () { var on = !this.classList.contains('on'); toggle('togCreases', on); S.renderer.set({ showCreases: on, showBoundary: true }); });
    $('togWire').addEventListener('click', function () { var on = !this.classList.contains('on'); toggle('togWire', on); S.renderer.set({ showWire: on }); S.renderer.updatePositions(S.solver.positions); });
    $('togStrain').addEventListener('click', function () {
      var on = !this.classList.contains('on'); toggle('togStrain', on); S.showStrain = on; S.renderer.set({ showStrain: on }); $('strainLegend').hidden = !on; S.settled = 0;
    });
    $('togGround').addEventListener('click', function () { var on = !this.classList.contains('on'); toggle('togGround', on); S.renderer.set({ showGround: on, showShadow: on }); });
    $('togGrab').addEventListener('click', function () { setGrab(!S.grab); });

    // appearance
    $('colFront').addEventListener('input', function () { setColors(this.value, S.back); });
    $('colBack').addEventListener('input', function () { setColors(S.front, this.value); });
    $('swatches').innerHTML = SWATCHES.map(function (s) { return '<button class="sw" style="--f:' + s[0] + ';--b:' + s[1] + '" data-f="' + s[0] + '" data-b="' + s[1] + '" title="' + s[0] + ' / ' + s[1] + '"></button>'; }).join('');
    $('swatches').addEventListener('click', function (e) { var b = e.target.closest('.sw'); if (b) setColors(b.dataset.f, b.dataset.b); });
    $('patternSel').addEventListener('change', function () { S.renderer.set({ pattern: +this.value }); });
    $('texChk').addEventListener('change', function () { S.renderer.set({ texture: this.checked }); });
    $('simDefaults').addEventListener('click', function () { S.sim = Object.assign({}, DEFAULT_SIM); renderSimParams(); if (S.solver && !S.poseModel) S.solver.setParams(S.sim); S.settled = 0; toast('仿真参数已恢复默认'); });
    $('autoFit').addEventListener('change', function () { S.autoFit = this.checked; });
    $('collisionChk').addEventListener('change', function () {
      S.collisionPref = this.checked;
      if (!S.solver) return;
      S.solver.params.collision = this.checked; S.settled = 0;
      var pr = lsGet(LS.prefs, {}); pr.collision = this.checked; lsSet(LS.prefs, pr);
      toast(this.checked ? '已开启自碰撞：纸张层与层之间会互相顶住' : '已关闭自碰撞：层与层可以互相穿过');
    });
    $('thicknessRange').addEventListener('input', function () {
      $('thicknessOut').textContent = this.value;
      if (S.solver) { S.solver.params.thickness = (+this.value) / 1000; S.settled = 0; }
      var pr = lsGet(LS.prefs, {}); pr.thickness = +this.value; lsSet(LS.prefs, pr);
    });
    $('flatChk').addEventListener('change', function () { S.renderer.flatShading = this.checked; S.renderer.fPos = null; S.renderer.updatePositions(S.solver.positions); });
    $('cpThumb').addEventListener('click', function () { switchMode('design'); });

    // import / export
    $('btnImport').addEventListener('click', function () { $('fileInput').click(); });
    $('fileInput').addEventListener('change', function () { if (this.files[0]) importFile(this.files[0]); this.value = ''; });
    dropdown('btnExport', 'exportMenu');
    $('exportMenu').addEventListener('click', function (e) { var b = e.target.closest('[data-export]'); if (!b) return; this.hidden = true; doExport(b.dataset.export); });
    $('btnSaveLib').addEventListener('click', saveToMine);
    var dragDepth = 0;
    window.addEventListener('dragenter', function (e) { if (hasFiles(e)) { dragDepth++; $('dropMask').classList.add('show'); e.preventDefault(); } });
    window.addEventListener('dragover', function (e) { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('dragleave', function () { if (--dragDepth <= 0) { dragDepth = 0; $('dropMask').classList.remove('show'); } });
    window.addEventListener('drop', function (e) {
      dragDepth = 0; $('dropMask').classList.remove('show');
      if (!hasFiles(e)) return; e.preventDefault();
      importFile(e.dataTransfer.files[0]);
    });

    // theme & help
    $('btnTheme').addEventListener('click', function () {
      var dark = document.documentElement.dataset.theme !== 'dark';
      document.documentElement.dataset.theme = dark ? 'dark' : '';
      var p = lsGet(LS.prefs, {}); p.dark = dark; lsSet(LS.prefs, p);
      if (S.editor && S.editor.redraw) S.editor.redraw();
      S.renderer.dirty = true;
    });
    $('btnHelp').addEventListener('click', openHelp);
    $('helpModal').addEventListener('click', function (e) { if (e.target === this || e.target.classList.contains('modal-close')) closeHelp(); });

    // design toolbar
    $$('#toolGroup .tbtn').forEach(function (b) { b.addEventListener('click', function () { setTool(b.dataset.tool); }); });
    $$('#typeGroup .ltype').forEach(function (b) { b.addEventListener('click', function () { setLineType(b.dataset.type); }); });
    $('lineAngle').addEventListener('change', function () { var v = Math.max(0, Math.min(180, +this.value || 0)); this.value = v; if (S.editor) S.editor.setDefaultAngle(v); });
    $('edUndo').addEventListener('click', function () { if (S.editor) S.editor.undo(); });
    $('edRedo').addEventListener('click', function () { if (S.editor) S.editor.redo(); });
    $('gridSel').addEventListener('change', applyGrid);
    $('snapChk').addEventListener('change', applyGrid);
    dropdown('edMore', 'edMenu');
    $('edMenu').addEventListener('click', function (e) {
      var b = e.target.closest('[data-ed]'); if (!b || !S.editor) return; this.hidden = true;
      var ed = S.editor;
      switch (b.dataset.ed) {
        case 'selectAll': ed.selectAll(); break;
        case 'deleteSelected': ed.deleteSelected(); break;
        case 'flipSelected': ed.flipSelectedMV(); break;
        case 'invertAll': ed.invertAllMV(); break;
        case 'selAngle': { var v = prompt('所选折痕的目标折角（0–180°）', '180'); if (v !== null && isFinite(+v)) ed.setSelectedAngle(Math.max(0, Math.min(180, +v))); break; }
        case 'clear': if (confirm('清空所有折痕？')) ed.clear(); break;
        case 'newSquare': newSheet(1, 1); break;
        case 'newRect': newSheet(1 / Math.SQRT2, 1); break;
        case 'newCustom': {
          var r = prompt('输入纸张宽:高（例如 2:1 或 1.5）', '2:1'); if (!r) break;
          var parts = r.split(/[:：x×]/).map(parseFloat), ratio = parts.length > 1 ? parts[0] / parts[1] : parts[0];
          if (!(ratio > 0.05 && ratio < 20)) { toast('比例无效', true); break; }
          newSheet(ratio >= 1 ? 1 : ratio, ratio >= 1 ? 1 / ratio : 1); break;
        }
      }
    });

    // step mode
    $$('#stepToolGroup .tbtn').forEach(function (b) {
      b.addEventListener('click', function () { $$('#stepToolGroup .tbtn').forEach(function (x) { x.classList.toggle('active', x === b); }); if (S.stepView) S.stepView.setTool(b.dataset.stool); });
    });
    $$('#kindSeg button').forEach(function (b) { b.addEventListener('click', function () { $$('#kindSeg button').forEach(function (x) { x.classList.toggle('active', x === b); }); if (S.stepView) S.stepView.setKind(b.dataset.kind); }); });
    $$('#scopeSeg button').forEach(function (b) { b.addEventListener('click', function () { $$('#scopeSeg button').forEach(function (x) { x.classList.toggle('active', x === b); }); if (S.stepView) S.stepView.setScope(b.dataset.scope); }); });
    $('stUndo').addEventListener('click', function () { if (S.stepView) S.stepView.undo(); });
    $('stRedo').addEventListener('click', function () { if (S.stepView) S.stepView.redo(); });
    $('stFlip').addEventListener('click', function () { if (S.stepView) S.stepView.flip(); });
    $('stRotL').addEventListener('click', function () { if (S.stepView) S.stepView.rotate(-45); });
    $('stRotR').addEventListener('click', function () { if (S.stepView) S.stepView.rotate(45); });
    $('stReset').addEventListener('click', function () { newPaper($('stPaper').value); });
    $('stPeel').addEventListener('click', function () {
      if (!S.stepView) return;
      var on = !(this.dataset.on === '1');
      this.dataset.on = on ? '1' : '0';
      this.classList.toggle('primary', on);
      S.stepView.setTool(on ? 'peel' : 'line');
      $('stStatus').textContent = on ? '打开某层：在纸上点一下，打开该处最上面那一层所在的折（再点一次开下一层）' : '折线：在纸上拖出一条折线';
    });
    $('stCreaseOnly').addEventListener('click', function () {
      var on = !(this.dataset.on === '1');
      this.dataset.on = on ? '1' : '0';
      this.classList.toggle('active', on);
      if (S.stepView) S.stepView.setCreaseOnly(on);
      toast(on ? '压痕模式：画出的折线只压出折痕（折一下即展开），纸保持平面' : '已回到普通折叠模式');
    });
    $('stPaper').addEventListener('change', function () { newPaper(this.value); });
    $('stTo3D').addEventListener('click', stepTo3D);
    $('stToDesign').addEventListener('click', stepToDesign);
    // 「插入基本型」下拉
    if ($('stBase')) {
      function renderBaseMenu() {
        var menu = $('baseMenu');
        if (!menu || typeof StepModels === 'undefined') return;
        menu.innerHTML = StepModels.bases().map(function (b) {
          return '<button data-base="' + b.id + '" title="' + esc(b.description) + '">' + esc(b.name) + '<em>' + b.steps + ' 步</em></button>';
        }).join('');
      }
      $('stBase').addEventListener('click', function (e) {
        e.stopPropagation();
        var menu = $('baseMenu');
        if (!menu) return;
        if (menu.hidden) { renderBaseMenu(); menu.hidden = false; } else menu.hidden = true;
      });
      $('baseMenu').addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('[data-base]') : null;
        if (!b) return;
        $('baseMenu').hidden = true;
        var base = StepModels.getBase(b.getAttribute('data-base'));
        if (!base || !S.stepView) return;
        stopAuto();
        if (S.stepView.insertBase(base)) {
          $('stepModelSel').value = ''; $('stepModelDesc').textContent = base.name;
          syncPaperSelect(S.stepView.state());
        }
      });
      document.addEventListener('click', function () { if ($('baseMenu')) $('baseMenu').hidden = true; });
    }
    if ($('edWriteBack')) $('edWriteBack').addEventListener('click', writeBackToSteps);
    if ($('edToStep')) $('edToStep').addEventListener('click', function () {
      if (!S.editor || !ensureStepView()) return;
      var doc = S.editor.getDoc ? S.editor.getDoc() : S.editor.doc;
      if (!doc.lines.some(function (l) { return l.type === 'M' || l.type === 'V'; })) { toast('请先画一条山折或谷折', true); return; }
      var st = S.stepView.state();
      if (Math.abs(st.width - doc.width) > 1e-6 || Math.abs(st.height - doc.height) > 1e-6) {
        if ((S.stepView.steps.length || st.creases.length) && !confirm('纸张尺寸不同，载入参考折痕将清空当前步骤。要继续吗？')) return;
        S.stepView.reset(doc.width, doc.height);
        $('stepModelSel').value = ''; $('stepModelDesc').textContent = '';
        syncPaperSelect(doc);
      }
      switchMode('step');
      var n = S.stepView.setGuideCreases(doc);
      document.querySelector('#stepToolGroup [data-stool="foldcrease"]').click();
      toast(n ? ('已载入 ' + n + ' 条参考折痕：靠近折痕预览折向') : '折痕已在纸上，直接用「点折痕折」');
    });
    $('st3DAngle').addEventListener('input', function () {
      if (!S.stepView) return;
      S.stepView.setDisplayAngle(+this.value);
      $('st3DAngleOut').textContent = this.value + '°';
    });
    $('stStageNums').addEventListener('click', function () {
      if (!S.stepView) return;
      var on = S.stepView.setShowStages(!S.stepView.showStages);
      this.textContent = on ? '步骤号 ✓' : '步骤号 ✗';
      this.classList.toggle('primary', false);
    });
    $('stUnfoldAll').addEventListener('click', function () {
      if (!S.stepView) return;
      if (S.stepView.show3d) { S.stepView.set3D(false); this.classList.remove('primary'); $('st3D').classList.remove('primary'); $('st3D').textContent = '3D 展开展示'; }
      if (S.stepView.unfoldAll()) toast('已展开铺平，折痕都留在纸上（用「导出 → 项目文件」可以存成折痕图）');
    });
    $('stUnfoldOne').addEventListener('click', function () {
      if (!S.stepView) return;
      if (S.stepView.unfoldOne()) toast('已打开上一折，折痕保留');
    });
    $('stAngle').addEventListener('change', function () {
      if (!S.stepView) return;
      var deg = S.stepView.setFoldAngle(+this.value);
      toast(deg >= 180 ? '折角 180°：折平（常规折法）' : ('折角 ' + deg + '°：这一折只折到 ' + deg + '°，点「3D 展开展示」看三维姿态'));
    });
    $('stDone3D').addEventListener('click', stepTo3D);
    $('st3D').addEventListener('click', function () {
      if (!S.stepView) return;
      var on = S.stepView.set3D(!S.stepView.show3d);
      this.classList.toggle('primary', on);
      this.textContent = on ? '← 回到平面' : '3D 展开展示';
      renderStepList();
    });
    $('stepModelSel').addEventListener('change', function () {
      var v = S.stepView; if (!v) return;
      stopAuto();
      if (!this.value) { newPaper($('stPaper').value); return; }
      var m = this.selectedOptions[0].stepModel || StepModels.get(this.value);
      if (!m) return;
      v.loadModel(m);
      syncPaperSelect(m);
      if (m.frontColor) { $('stFront').value = m.frontColor; v.setPaperColors(m.frontColor, $('stBack').value); }
      $('stepModelDesc').textContent = (StepModels.list().filter(function (x) { return x.id === m.id; })[0] || {}).description || '';
      renderStepList();
    });
    function syncStepEditor() {
      var v = S.stepView; if (!v) return;
      var info = v.getInfo(), i = info.stepIndex - 1;
      var st = i >= 0 ? v.getSteps()[i] : null;
      var isFold = !!(st && st.op && st.op.type === 'fold');
      $('stEditRow').hidden = !isFold;
      $('stEditHint').hidden = isFold;
      var labels = { base: '基本型', flip: '翻面', rotate: '旋转', crease: '压痕', unfold: '打开上一折', unfoldAll: '展开复原', unfoldLayer: '打开某层' };
      $('stEditWhich').textContent = st ? '（第 ' + (i + 1) + ' 步 · ' + (isFold ? (st.op.kind === 'mountain' ? '山折' : '谷折') : labels[st.op.type] || '其他') + '）' : '';
      if (isFold) {
        var ang = st.op.angle !== undefined ? st.op.angle : 180;
        $('stStepAngle').value = ang;
        $('stStepAngleOut').textContent = ang + '°' + (ang >= 180 ? '（折平）' : '');
      }
    }
    S.syncStepEditor = syncStepEditor;
    function applyStepAngle(deg) {
      var v = S.stepView; if (!v) return;
      var i = v.getInfo().stepIndex - 1;
      if (i < 0) return;
      if (!v.setStepAngle(i, deg)) return;
      $('stStepAngle').value = deg; $('stStepAngleOut').textContent = deg + '°' + (deg >= 180 ? '（折平）' : '');
      renderStepList();
      if (S.stepView.show3d) S.stepView.dirty = true;
    }
    $('stStepAngle').addEventListener('input', function () { applyStepAngle(+this.value); });
    $('stStepAngle180').addEventListener('click', function () { applyStepAngle(180); });
    $('stStepAngle90').addEventListener('click', function () { applyStepAngle(90); });
    $('stStepAngle60').addEventListener('click', function () { applyStepAngle(60); });
    $('stPrev').addEventListener('click', function () { stopAuto(); if (S.stepView) S.stepView.prev(); });
    $('stNext').addEventListener('click', function () { stopAuto(); if (S.stepView) S.stepView.next(); });
    $('stAuto').addEventListener('click', function () { if (S.autoTimer) stopAuto(); else startAuto(); });
    function seekStep(pos) {
      stopAuto(); S.stepView.gotoStep(pos, true);
      $('stStatus').textContent = pos ? '第 ' + pos + ' 步：' + S.stepView.steps[pos - 1].title : '起点 · 尚未折叠';
    }
    $('stSeek').addEventListener('input', function () { seekStep(+this.value); });
    $('stFirst').addEventListener('click', function () { seekStep(0); });
    $('stLast').addEventListener('click', function () { seekStep(S.stepView.steps.length); });
    $('stSteps').addEventListener('click', function (e) {
      var li = e.target.closest('li[data-i]'); if (li) seekStep(+li.dataset.i + 1);
    });
    $('stSteps').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); var pos = +e.target.dataset.i + 1;
      seekStep(pos); $('stSteps').children[pos - 1].focus();
    });
    $('stFront').addEventListener('input', function () { if (S.stepView) S.stepView.setPaperColors(this.value, $('stBack').value); });
    $('stBack').addEventListener('input', function () { if (S.stepView) S.stepView.setPaperColors($('stFront').value, this.value); });

    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', function () {
      if (S.renderer) { S.renderer.resize(); S.renderer.dirty = true; }
      if (S.editor && S.editor.resize) S.editor.resize();
      if (S.stepView && S.stepView.resize) S.stepView.resize();
      if (S.doc) updateCPPanel();
    });
    window.addEventListener('hashchange', loadFromHash);
    window.addEventListener('beforeunload', saveCurrent);
  }

  function startAuto() {
    var v = S.stepView; if (!v) return;
    var info = v.getInfo ? v.getInfo() : null;
    if (info && info.stepIndex >= info.modelSteps) v.gotoStep(0);
    $('stAuto').textContent = '■ 停止演示';
    S.autoTimer = setInterval(function () {
      var inf = v.getInfo ? v.getInfo() : null;
      if (!inf || inf.stepIndex >= inf.modelSteps) { stopAuto(); toast('演示完成'); return; }
      if (!inf.animating) v.next();
    }, 1600);
    v.next();
  }
  function stopAuto() { if (S.autoTimer) { clearInterval(S.autoTimer); S.autoTimer = 0; } $('stAuto').textContent = '▶ 自动演示'; }

  function newSheet(w, h) {
    loadDoc({ name: '新折痕图', width: w, height: h, lines: [] }, { foldPercent: 0 });
    if (S.editor && S.editor.fit) S.editor.fit();
    toast('已新建 ' + (+w.toFixed(3)) + ' × ' + (+h.toFixed(3)) + ' 纸张');
  }
  function resetSim() { if (!S.solver) return; setTarget(0, true); S.solver.reset(); S.fp = 0; S.settled = 0; S.fitPending = true; S.renderer.updatePositions(S.solver.positions); }
  function syncPoseControls(pose) {
    $('foldRange').min = pose ? 0 : -100;
    var ticks = $$('.fold-ticks span');
    ticks[0].textContent = pose ? '0%' : '-100%（山谷反转）';
    ticks[1].textContent = pose ? '50%' : '0';
    ['togGrab', 'collisionChk', 'thicknessRange', 'simDefaults'].forEach(function (id) { $(id).disabled = pose; });
    if (pose) $('collisionChk').checked = false;
    $$('#simParams input').forEach(function (el, i) { el.disabled = pose && SIM_PARAMS[i].key !== 'speed'; });
  }
  function setGrab(on) {
    if (on && S.poseModel) { toast('分步回放请拖动折叠进度；自由拖拽仅用于折痕图仿真'); return; }
    S.grab = on; toggle('togGrab', on);
    S.renderer.grabEnabled = on;
    $('glCanvas').classList.toggle('grab', on);
    toast(on ? '拖拽模式：按住纸面上任意一点拖动（Shift+拖动 仍可旋转视角）' : '已退出拖拽模式');
  }
  function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0; }
  function dropdown(btnId, menuId) {
    var btn = $(btnId), menu = $(menuId);
    btn.addEventListener('click', function (e) { e.stopPropagation(); var open = menu.hidden; $$('.menu').forEach(function (m) { m.hidden = true; }); menu.hidden = !open; });
    document.addEventListener('click', function (e) { if (!menu.contains(e.target)) menu.hidden = true; });
  }
  function openHelp() { $('helpModal').hidden = false; $('helpModal').querySelector('.modal-close').focus(); }
  function closeHelp() { $('helpModal').hidden = true; }

  function onKey(e) {
    if (e.defaultPrevented) return; // 画布已处理的撤销/重做不要再次执行。
    var tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea' || e.target.isContentEditable) return;
    if (!$('helpModal').hidden) { if (e.key === 'Escape') closeHelp(); return; }
    var mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveToMine(); return; }
    if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); $('fileInput').click(); return; }
    if (e.key === '?') { openHelp(); return; }
    var active = document.activeElement;
    if (S.mode === 'design' && (active === $('cpCanvas') || $('cpCanvas').matches(':hover'))) return; // editor handles its own keys
    if (S.mode === 'step') {
      if (active === $('stepCanvas') && !mod && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) S.stepView.redo(); else S.stepView.undo(); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); stopAuto(); S.stepView && S.stepView.next(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); stopAuto(); S.stepView && S.stepView.prev(); }
      return;
    }
    if (mod) {
      if (S.mode === 'design' && S.editor && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) S.editor.redo(); else S.editor.undo(); }
      return;
    }
    var r = S.renderer;
    switch (e.key) {
      case ' ': e.preventDefault(); setPlaying(!S.playing); break;
      case 'f': case 'F': r.fit(true); break;
      case 'r': case 'R': resetSim(); break;
      case '0': r.setView('persp'); r.fit(true); break;
      case '1': r.setView('front'); r.fit(true); break;
      case '3': r.setView('right'); r.fit(true); break;
      case '7': r.setView('top'); r.fit(true); break;
      case 'w': case 'W': $('togWire').click(); break;
      case 'h': case 'H': $('togStrain').click(); break;
      case 'c': case 'C': $('togCreases').click(); break;
      case 'g': case 'G': setGrab(!S.grab); break;
      case 'ArrowRight': setTarget(S.target + 0.05, true); break;
      case 'ArrowLeft': setTarget(S.target - 0.05, true); break;
    }
  }

  function loadFromHash() {
    var m = location.hash.match(/#cp=([A-Za-z0-9_\-]+)/);
    if (!m) return false;
    try { loadDoc(decodeShare(m[1]), { foldPercent: 0.7, fromHash: true }); toast('已从分享链接载入折痕图'); return true; }
    catch (e) { toast('分享链接无效', true); return false; }
  }

  // ------------------------------------------------------------------ init
  function init() {
    var prefs = lsGet(LS.prefs, {});
    if (prefs.dark) document.documentElement.dataset.theme = 'dark';
    if (prefs.sim) S.sim = Object.assign({}, DEFAULT_SIM, prefs.sim);
    if (prefs.front) { S.front = prefs.front; S.back = prefs.back || S.back; }
    try {
      S.renderer = new PaperRenderer($('glCanvas'), {
        onDragNode: function (phase, node, p) {
          if (!S.solver || S.poseModel) return;
          if (phase === 'end') S.solver.setGrab(null); else S.solver.setGrab(node, p);
          S.settled = 0;
        }
      });
      S.renderer.flatShading = true;
      S.renderer.set({ front: S.front, back: S.back });
    } catch (e) {
      console.error(e);
      $('glError').hidden = false;
      $('glError').innerHTML = '<div><b>无法初始化 WebGL</b><br>' + esc(e.message) + '<br>请使用支持 WebGL 的现代浏览器（Chrome / Edge / Firefox / Safari）。</div>';
    }
    bindUI();
    setColors(S.front, S.back);
    renderSimParams();
    renderCats(); renderLib(); renderMine();
    if (!loadFromHash()) {
      var cur = lsGet(LS.current, null);
      if (cur && cur.doc && cur.doc.lines) {
        try { loadDoc(cur.doc, { presetId: cur.presetId, foldPercent: cur.target !== undefined ? cur.target : 0.8 }); }
        catch (e) { loadPreset('bird-base'); }
      } else loadPreset('bird-base');
    }
    // apply saved collision prefs
    S.collisionPref = prefs.collision !== false;
    $('collisionChk').checked = S.collisionPref;
    if (S.solver && !S.doc.stackedLayers) S.solver.params.collision = S.collisionPref;
    if (prefs.thickness) {
      $('thicknessRange').value = prefs.thickness; $('thicknessOut').textContent = prefs.thickness;
      if (S.solver) S.solver.params.thickness = prefs.thickness / 1000;
    }
    renderTutorials();
    // 分步折叠是第一入口：没有明确选择时一律先进这里
    switchMode(prefs.mode === 'design' ? 'design' : 'step');
    showBuildVer();
    checkForUpdate();
    requestAnimationFrame(frame);
    window.OrigamiStudio = S; // for debugging / tests
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
