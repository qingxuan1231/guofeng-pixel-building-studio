'use strict';
/* ============================================================================
 * 城池工坊 · 实时视图接入（方案 B）
 * 与古建页同一套 GF.Viewer，差别只在口径：城池画幅大，「密度档」直接换成像素块：
 *   8px/m 档 → 8px 块（粗颗粒像素城）· 16 → 4px · 32 → 2px · 64 → 1px
 * 出图链路一行未动：导出、精灵表、ZIP 全部照旧。
 * ==========================================================================*/
(function () {
  const $ = (s) => document.querySelector(s);
  const view3d = $('#view3d');
  const canvas2d = $('#view');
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

  function blockFor(ppm) {
    const v = Number(ppm) || 8;
    // 8px/m 档 → 3px 块（能看清城墙垛口与街巷），16 → 2px，32/64 → 1px
    // 原来 8 档直接给 8px 块，144×85 的图拉满 1150px 舞台，锯齿会大得像一堆三角形
    return Math.max(1, Math.min(8, Math.round(24 / v)));
  }

  function sizeOf() {
    const wrapEl = $('#canvasWrap');
    return [wrapEl.clientWidth || 1200, wrapEl.clientHeight || 800];
  }

  function syncStat(t0) {
    if (!viewer) return;
    const s = viewer.state;
    const info = (state.mesh && state.mesh.cityInfo) || {};
    const ms = t0 ? ` · 建模 ${Math.round(performance.now() - t0)}ms` : '';
    $('#stat').textContent = `实时 · 三角面 ${s.tri.toLocaleString()} · RT ${s.rtW}×${s.rtH}px · ${s.blockPx || '—'}px 块${ms}`;
    const gateN = info.gates ? Object.values(info.gates).reduce((a, b) => a + b, 0) : 0;
    const exN = info.extras || 0;
    const cityStat = $('#cityStat');
    if (cityStat) {
      cityStat.textContent = `${info.cells || state.city.cols * state.city.rows} 坊 · 城墙 ${state.city.wallH}m · ` +
        `${gateN ? `坊门 ${gateN} 座 · ` : ''}${exN ? `古建 ${exN} 座 · ` : ''}${info.life ? `生活 ${info.life} 件 · ` : ''}种子 ${state.city.seed}`;
    }
  }

  // 供 20-render.js 的 rebuild 调用：几何建好就直接交 Three，跳过整帧光栅
  window.liveRebuild = function (t0) {
    if (!viewer) return;
    const r = state.city.render;
    viewer.setPalette(r.palette, true);
    viewer.setBlock(blockFor(r.ppm));
    viewer.setPitch(r.pitch);
    viewer.setPersp(r.persp == null ? 0 : Number(r.persp));
    if (state.mesh) viewer.setMesh(state.mesh);
    syncStat(t0);
  };

  function setLive(on) {
    if (on === live()) return;
    state.live = !!on;
    try { localStorage.setItem('gf.liveCity', on ? 'on' : 'off'); } catch (e) {}

    const b = $('#btnLive');
    if (b) {
      // 只报当前状态，不报「点了会去哪」；跟旁边的内核按钮口径一致
      b.textContent = on ? '实时' : '出图';
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.title = on ? '当前：实时三维视图 · 点一下回到像素出图' : '当前：像素出图 · 点一下进实时三维视图（拖动环视 / 滚轮缩放）';
    }
    const modeBtn = $('#btnMode');
    if (modeBtn) modeBtn.disabled = on;
    document.body.classList.toggle('live-mode', on);

    if (on) {
      const v = ensureViewer();
      const r = state.city.render;
      view3d.classList.add('on');
      canvas2d.style.display = 'none';
      const [w, h] = sizeOf();
      try { canvas2d.width = 1; canvas2d.height = 1; } catch (e) {}
      v.resize(w, h);
      requestAnimationFrame(() => {
        const s2 = sizeOf();
        if (Math.abs(s2[0] - w) > 2 || Math.abs(s2[1] - h) > 2) v.resize(s2[0], s2[1]);
      });
      v.setPalette(r.palette);
      v.setPitch(r.pitch);
      v.setPersp(r.persp == null ? 0 : Number(r.persp));
      v.setZoom(2);
      v.setBlock(blockFor(r.ppm));
      // 城池网格最吃细分：粗盒去掉 0.22m 细分后城墙/街面大幅减面，改参数才不用等
      GF.viewerCoarse(on);
      if (state.mesh) rebuild(true);
      v.start();
      syncStat(0);
      const hint = $('#hint');
      if (hint) hint.textContent = '实时三维：拖动环视 · Shift+拖动（或中键）平移 · ←→↑↓ 平移 · 滚轮缩放 · 双击复位；俯角/透视/密度滑条直接作用到三维相机。切回「出图」即可导出';
    } else {
      if (viewer) viewer.stop();
      view3d.classList.remove('on');
      canvas2d.style.display = '';
      const hint = $('#hint');
      if (hint) hint.textContent = '右键左右拖动转旋向 / 上下拖动调俯视 · Shift+右键拖动平移 · 滚轮以光标为锚点缩放 · 双击复位';
      GF.viewerCoarse(false);
      if (state.mesh) rebuild(true);
    }
    // 内核按钮跟着报状态（实时档显示 Three.js）
    if (typeof paintMode === 'function') paintMode();
  }

  /* ---------- 轨道交互 ---------- */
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
  view3d.addEventListener('auxclick', (e) => { if (live() && e.button === 1) e.preventDefault(); });
  view3d.addEventListener('contextmenu', (e) => { if (live()) e.preventDefault(); });
  view3d.addEventListener('pointermove', (e) => {
    if (!drag || !viewer) return;
    if (drag.pan) {
      const s3 = viewer.state;
      const kx = 2 / Math.max(1, s3.w), ky = 2 / Math.max(1, s3.h);
      viewer.setPan(drag.px - (e.clientX - drag.x) * kx, drag.py + (e.clientY - drag.y) * ky);
      return;
    }
    const yaw = drag.yaw + (e.clientX - drag.x) * 0.5;
    const pitch = Math.max(0, Math.min(90, drag.pitch + (e.clientY - drag.y) * 0.3));
    viewer.setYaw(yaw);
    viewer.setPitch(pitch);
    state.city.render.yaw = Math.round(((yaw % 360) + 360) % 360);
    state.city.render.pitch = Math.round(pitch);
    const pr = $('#pitchRange'), pv = $('#pitchVal');
    if (pr) pr.value = Math.round(pitch);
    if (pv) pv.textContent = Math.round(pitch);
  });
  view3d.addEventListener('pointerup', () => { drag = null; });
  view3d.addEventListener('pointercancel', () => { drag = null; });
  view3d.addEventListener('wheel', (e) => {
    if (!live() || !viewer) return;
    e.preventDefault();
    const z = Math.max(0.55, Math.min(8, viewer.state.zoom * (e.deltaY > 0 ? 0.92 : 1.08)));
    viewer.setZoom(z);
  }, { passive: false });
  view3d.addEventListener('dblclick', () => {
    if (!live() || !viewer) return;
    viewer.setYaw(45); viewer.setPitch(30); viewer.setZoom(2); viewer.setPan(0, 0);
    state.city.render.yaw = 45; state.city.render.pitch = 30;
    viewer.draw();
  });

  /* ---------- 方向键平移（实时） ---------- */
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

  /* ---------- 滑条在实时模式下直接驱动三维相机 ---------- */
  window.addEventListener('input', (e) => {
    if (!live() || !viewer) return;
    const t = e.target;
    if (t.id === 'pitchRange') {
      e.stopPropagation();
      const v = Math.max(0, Math.min(90, Math.round(Number(t.value))));
      state.city.render.pitch = v;
      viewer.setPitch(v);
      const pv = $('#pitchVal'); if (pv) pv.textContent = v;
      syncStat(0);
    } else if (t.id === 'perspRange') {
      e.stopPropagation();
      const k = Math.max(0, Math.min(1, Number(t.value) / 100));
      state.city.render.persp = k;
      viewer.setPersp(k);
      const pv = $('#perspVal'); if (pv) pv.textContent = Math.round(k * 100);
    } else if (t.id === 'densRange') {
      e.stopPropagation();
      const v = Number(t.value);
      state.city.render.ppm = v;
      const dv = $('#densVal'); if (dv) dv.textContent = v;
      viewer.setBlock(blockFor(v));
      syncStat(0);
    }
  }, true);

  /* ---------- 顶部相机按钮（鸟瞰/等轴/低视/近平视 · ⟲⟳45° · 中轴）----------
   * 这几个按钮走的是「改 state.city.render → onChange()」，实时模式下 onChange 只出软光栅帧，
   * 而 2D 画布已 display:none、宽高压到 1px，三维相机一动不动 —— 按钮看着就像失效。
   * 这里给它们一条直连 Three 的通路：返回 true 表示这次改视角已由三维相机接管，不必再走软光栅。 */
  window.liveCamera = function (patch) {
    if (!live() || !viewer) return false;
    const r = state.city.render;
    if (patch && patch.yaw != null) {
      r.yaw = ((Math.round(Number(patch.yaw)) % 360) + 360) % 360;
      viewer.setYaw(Number(patch.yaw));
    }
    if (patch && patch.pitch != null) {
      const p = Math.max(0, Math.min(90, Math.round(Number(patch.pitch))));
      r.pitch = p;
      viewer.setPitch(p);
      const pr = $('#pitchRange'), pv = $('#pitchVal');
      if (pr) pr.value = p;
      if (pv) pv.textContent = p;
    }
    if (patch && patch.panReset) viewer.setPan(0, 0);
    viewer.draw();
    syncStat(0);
    return true;
  };

  const btn = $('#btnLive');
  if (btn) btn.addEventListener('click', () => setLive(!live()));

  window.addEventListener('resize', () => {
    if (!live() || !viewer) return;
    const [w, h] = sizeOf();
    viewer.resize(w, h);
  });

  window.addEventListener('load', () => {
    let saved = null;
    try { saved = localStorage.getItem('gf.liveCity'); } catch (e) {}
    // 默认进实时，只有明确存过 off 才停在像素出图
    if (saved !== 'off' && state.mesh) setLive(true);
  });
})();

