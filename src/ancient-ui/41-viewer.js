'use strict';
/* ============================================================================
 * 界面 · 实时视图接入（方案 B）
 * 顶栏「实时 / 出图」切后端：
 *   - 出图：原 GF.render 软光栅 / GPU 光栅，全功能（点选、拖动、切剖、精灵表…）
 *   - 实时：Three.js 视图，同一份配方与 GF.Mesh，拖动即转、改参数即重建
 * 两块画布互斥显示：2D 画布与它的 2d 上下文照旧保留，导出随时可用。
 * ==========================================================================*/
(function () {
  const $ = (s) => document.querySelector(s);
  const wrap = $('#canvasWrap');
  const view3d = $('#view3d');
  if (!view3d || !GF.Viewer) return;

  let viewer = null;

  function live() { return !!state.live; }

  // 底栏帧率：实时视图实测 fps + 渲染上限（30/60/90/120/不限），选择记在 localStorage
  function bindFps(v) {
    const el = document.getElementById('fpsVal'), sel = document.getElementById('fpsCap');
    let cap = 120;
    try {
      const s = localStorage.getItem('gf.fpsCap');
      if (s !== null && s !== '') cap = Math.max(0, Number(s) || 0);
    } catch (e) {}
    v.setCap(cap);
    if (sel) {
      sel.value = String(cap);
      if (!sel.dataset.bound) {
        sel.dataset.bound = '1';
        sel.addEventListener('change', () => {
          const c2 = Math.max(0, Number(sel.value) || 0);
          v.setCap(c2);
          try { localStorage.setItem('gf.fpsCap', c2); } catch (e) {}
        });
      }
    }
    if (el) {
      el.textContent = '—';
      v.state.onFps = (f) => { el.textContent = f; };
    }
  }

  function ensureViewer() {
    if (viewer) return viewer;
    viewer = new GF.Viewer(view3d);
    state.viewer = viewer;
    bindFps(viewer);
    return viewer;
  }

  function sizeOf() {
    return [wrap.clientWidth || 1000, wrap.clientHeight || 700];
  }

  function syncHud() {
    if (!viewer) return;
    const s = viewer.state;
    const b = state.mesh && state.mesh.bounds ? state.mesh.bounds('ground') : null;
    $('#stat').textContent =
      `实时 · 三角面 ${s.tri.toLocaleString()} · RT ${s.rtW}×${s.rtH}px · ${Math.round(s.ppm * s.zoom / 2)}px/m` +
      (b ? ` · 占地 ${(b.x1 - b.x0).toFixed(1)}×${(b.z1 - b.z0).toFixed(1)}m` : '');
  }

  const VIEWERS = {
    all: { pitch: 30, zoom: 2 },
    roof: { pitch: 42, zoom: 4.2 },
    facade: { pitch: 16, zoom: 4.2 },
    base: { pitch: 14, zoom: 4.2 },
    court: { pitch: 38, zoom: 3.0 }
  };

  function applyView(name) {
    if (!viewer) return;
    const v = VIEWERS[name] || VIEWERS.all;
    state.recipe.render.pitch = v.pitch;
    state.zoom = v.zoom;
    viewer.setPitch(v.pitch);
    viewer.setZoom(v.zoom);
    const pr = $('#pitchRange'), pv = $('#pitchVal'), dr = $('#densRange');
    if (pr) pr.value = v.pitch;
    if (pv) pv.textContent = v.pitch;
    if (dr) dr.value = state.recipe.render.ppm;
    syncHud();
  }

  function setLive(on) {
    if (on === live()) return;
    state.live = !!on;
    try { localStorage.setItem('gf.liveMode', on ? 'on' : 'off'); } catch (e) {}

    // 按钮文字显示「现在是哪一档」，不再显示「点了会去哪」：
    // 之前实时档写着“出图”、出图档写着“实时”，跟旁边的 WebGPU/GPU/CPU（那是状态）
    // 语义相反，看着就像慢了一拍。现在两个按钮都只报状态，动作写在 title 里。
    const b = $('#btnLive');
    if (b) {
      b.textContent = on ? '实时' : '出图';
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.title = on ? '当前：实时三维视图 · 点一下回到像素出图' : '当前：像素出图 · 点一下进实时三维视图（拖动环视 / 滚轮缩放）';
    }
    const cut = $('#btnCut'), gridBtn = $('#btnGrid'), modeBtn = $('#btnMode');
    document.body.classList.toggle('live-mode', on);
    if (cut) cut.disabled = on;
    if (gridBtn) gridBtn.disabled = on;
    if (modeBtn) modeBtn.disabled = on;

    if (on) {
      const v = ensureViewer();
      view3d.classList.add('on');
      canvas.style.display = 'none';
      // 尺寸必须在画布可见之后量：隐藏状态下 clientWidth 是 0，
      // 量早了 RT 会按一个错误的小尺寸建出来，整张画面就被拉伸放大/缩小（塔看着不像塔）
      const [w, h] = sizeOf();
      if (selOv) selOv.style.display = 'none';
      // 2D 画布的底层缓冲先腾出来（出图帧能到几千万像素，挂在后台白占显存）
      try { canvas.width = 1; canvas.height = 1; } catch (e) {}
      v.resize(w, h);
      requestAnimationFrame(() => {
        const s2 = sizeOf();
        if (Math.abs(s2[0] - w) > 2 || Math.abs(s2[1] - h) > 2) v.resize(s2[0], s2[1]);
      });
      v.setPalette(state.recipe.render.palette);
      v.setPitch(state.recipe.render.pitch);
      v.setPersp(state.recipe.render.persp || 0);
      v.setZoom(state.zoom);
      // 实时视图的像素密度独立于配方：配方 8px/m 是出图口径，实时给个 24px/m 起步看得清，
      // 之后拖「像素密度」就是在调实时清晰度（同时写回配方，出图口径跟着走）
      state.livePpm = Math.max(state.recipe.render.ppm, 24);
      v.setPpm(state.livePpm);
      const dr = $('#densRange'), dv = $('#densVal');
      if (dr) dr.value = state.livePpm;
      if (dv) dv.textContent = state.livePpm;
      v.setGrid(state.grid);
      // 实时模式用粗盒（去 0.22m 细分）：Three 不需要那层防横纹细分，
      // 面数 -27%、重建 144ms → 87ms，手调参数才跟得上手
      GF.viewerCoarse(on);
      if (state.mesh) rebuild(true);
      v.start();
      syncHud();
      const hint = $('#hint');
      if (hint) hint.textContent = '实时三维：拖动环视 · Shift+拖动（或按住中键）平移 · ←→↑↓ 平移 · 滚轮缩放 · 双击复位；俯角/透视/密度滑条直接作用到三维相机，改任意参数即时重建。点选与拖动陈设请切回「出图」';
    } else {
      if (viewer) viewer.stop();
      view3d.classList.remove('on');
      canvas.style.display = '';
      if (selOv) selOv.style.display = '';
      // 密度滑条还原成配方口径
      const dr2 = $('#densRange'), dv2 = $('#densVal');
      if (dr2) dr2.value = state.recipe.render.ppm;
      if (dv2) dv2.textContent = state.recipe.render.ppm;
      const hint = $('#hint');
      if (hint) hint.textContent = '右键左右拖动转旋向 / 上下拖动调俯视 · Shift+右键拖动平移 · 按住 ← → ↑ ↓ 平移 · 滚轮以光标为锚点缩放 · 双击复位';
      // 切回出图：恢复 0.22m 细分再重建，否则导出的图会丢掉那层细节
      GF.viewerCoarse(false);
      if (state.mesh) rebuild(true);
    }
    // 左边那颗内核按钮也要跟着报当前状态（实时档显示 Three.js）
    if (typeof paintMode === 'function') paintMode();
  }

  /* ---------- 轨道交互（实时画布自己接管指针） ---------- */
  let drag = null;
  view3d.addEventListener('pointerdown', (e) => {
    if (!live() || !viewer) return;
    const pan = e.shiftKey || e.button === 1;
    if (e.button === 1) e.preventDefault();
    drag = {
      x: e.clientX, y: e.clientY, pan: pan,
      yaw: viewer.state.yaw, pitch: viewer.state.pitch,
      px: viewer.state.panX, py: viewer.state.panY
    };
    view3d.setPointerCapture(e.pointerId);
  });
  // 中键在 Chrome 里会触发自动滚动，实时画布上要压住
  view3d.addEventListener('auxclick', (e) => { if (live() && e.button === 1) e.preventDefault(); });
  view3d.addEventListener('contextmenu', (e) => { if (live()) e.preventDefault(); });
  view3d.addEventListener('pointermove', (e) => {
    if (!drag || !viewer) return;
    if (drag.pan) {
      // 画面跟着手走：1 个画布宽 = 2 个半视宽
      const s3 = viewer.state;
      const kx = 2 / Math.max(1, s3.w), ky = 2 / Math.max(1, s3.h);
      viewer.setPan(drag.px - (e.clientX - drag.x) * kx, drag.py + (e.clientY - drag.y) * ky);
      const hintEl = $('#hint');
      if (hintEl) hintEl.dataset.panning = '1';
      return;
    }
    const yaw = drag.yaw + (e.clientX - drag.x) * 0.55;
    const pitch = Math.max(0, Math.min(90, drag.pitch + (e.clientY - drag.y) * 0.35));
    viewer.setYaw(yaw);
    viewer.setPitch(pitch);
    state.recipe.render.yaw = Math.round(((yaw % 360) + 360) % 360);
    state.recipe.render.pitch = Math.round(pitch);
    const pr = $('#pitchRange'), pv = $('#pitchVal');
    if (pr) pr.value = Math.round(pitch);
    if (pv) pv.textContent = Math.round(pitch);
  });
  view3d.addEventListener('pointerup', () => { drag = null; });
  view3d.addEventListener('pointercancel', () => { drag = null; });
  view3d.addEventListener('wheel', (e) => {
    if (!live() || !viewer) return;
    e.preventDefault();
    state.zoom = Math.max(0.4, Math.min(8, state.zoom * (e.deltaY > 0 ? 0.92 : 1.08)));
    viewer.setZoom(state.zoom);
    syncHud();
  }, { passive: false });
  view3d.addEventListener('dblclick', () => {
    if (!live() || !viewer) return;
    viewer.setYaw(45); viewer.setPitch(30); state.zoom = 2; viewer.setZoom(2); viewer.setPan(0, 0);
    state.recipe.render.yaw = 45; state.recipe.render.pitch = 30;
    viewer.draw();
    syncHud();
  });

  /* ---------- 方向键平移（实时） ---------- */
  // 原 2D 交互把 ←→↑↓ 接到 canvas.style.transform 上；实时模式下画布是隐藏的，
  // 不截住的话按方向键「什么都没动」，也就是之前反馈的「平移失效」。
  window.addEventListener('keydown', (e) => {
    if (!live() || !viewer) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)) return;
    const k = e.key;
    const step = e.shiftKey ? 0.03 : 0.09;
    const s3 = viewer.state;
    let dx = 0, dy = 0;
    if (k === 'ArrowLeft' || k === '<') dx = 1;
    else if (k === 'ArrowRight' || k === '>') dx = -1;
    else if (k === 'ArrowUp') dy = -1;
    else if (k === 'ArrowDown') dy = 1;
    if (!dx && !dy) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    viewer.setPan(s3.panX + dx * step, s3.panY + dy * step);
  }, true);

  /* ---------- 相机滑条在实时模式下直接驱动 3D 相机 ---------- */
  // 捕获阶段截住，避免走到原「轻量帧」那条整帧重光栅的路径
  window.addEventListener('input', (e) => {
    if (!live() || !viewer) return;
    const t = e.target;
    if (t.id === 'pitchRange') {
      e.stopPropagation();
      const v = Math.round(Number(t.value));
      state.recipe.render.pitch = v;
      viewer.setPitch(v);
      const pv = $('#pitchVal'); if (pv) pv.textContent = v;
      syncHud();
    } else if (t.id === 'perspRange') {
      e.stopPropagation();
      const k = Number(t.value) / 100;
      state.recipe.render.persp = k;
      viewer.setPersp(k);
      const pv = $('#perspVal'); if (pv) pv.textContent = Math.round(k * 100);
      syncHud();
    } else if (t.id === 'densRange') {
      e.stopPropagation();
      const v = Number(t.value);
      state.recipe.render.ppm = v;
      const dv = $('#densVal'); if (dv) dv.textContent = v;
      state.livePpm = v;
      viewer.setPpm(v);
      syncHud();
    }
  }, true);

  /* ---------- 顶部按钮 ---------- */
  const btn = $('#btnLive');
  if (btn) btn.addEventListener('click', () => setLive(!live()));

  // 取景预设（全景 / 屋面 / 门面 / 台基 / 院落）在实时模式下改成直接搬相机
  document.querySelectorAll('[data-view]').forEach((b) => {
    b.addEventListener('click', (e) => {
      if (!live()) return;
      e.stopImmediatePropagation();
      applyView(b.dataset.view);
    }, true);
  });

  // 旋向 / 中轴在实时模式下直接转三维相机：97-events 里那两条走 renderOrbit（软光栅），
  // 实时下二维画布已隐藏、宽高压到 1px，转了也看不见 —— 按钮看着像失效。
  function liveYaw(delta, absolute) {
    if (!live() || !viewer) return false;
    const r = state.recipe.render;
    const y = absolute != null ? absolute : viewer.state.yaw + delta;
    r.yaw = ((Math.round(y) % 360) + 360) % 360;
    viewer.setYaw(y);
    if (typeof updateCamInfo === 'function') updateCamInfo();
    document.querySelectorAll('[data-view]').forEach((b) => b.classList.remove('on'));
    return true;
  }
  [['#rotL', 45], ['#rotR', -45]].forEach((pair) => {
    const b2 = $(pair[0]);
    if (!b2) return;
    b2.addEventListener('click', (e) => {
      if (!live()) return;
      e.stopImmediatePropagation();
      liveYaw(pair[1], null);
    }, true);
  });
  const axisB = $('#btnAxis');
  if (axisB) axisB.addEventListener('click', (e) => {
    if (!live()) return;
    e.stopImmediatePropagation();
    state.view = null;
    liveYaw(0, 0);
  }, true);

  // 网格按钮在实时模式下切 3D 栅格
  const gb = $('#btnGrid');
  if (gb) gb.addEventListener('click', (e) => {
    if (!live()) return;
    e.stopImmediatePropagation();
    state.grid = !state.grid;
    try { localStorage.setItem('gf.grid', state.grid ? 'on' : 'off'); } catch (err) {}
    if (viewer) viewer.setGrid(state.grid);
    setStat(state.grid ? '三维栅格已打开' : '三维栅格已关闭');
  }, true);

  window.addEventListener('resize', () => {
    if (!live() || !viewer) return;
    const [w, h] = sizeOf();
    viewer.resize(w, h);
    syncHud();
  });

  window.addEventListener('load', () => {
    let saved = null;
    try { saved = localStorage.getItem('gf.liveMode'); } catch (e) {}
    // 默认进实时：只有明确存过 off 才停在像素出图。实时档在普通独显/核显上就能跑满帧，
    // 打开就能转着看比先给一张静态图直观得多。
    if (saved !== 'off' && state.mesh) setLive(true);
  });
})();

