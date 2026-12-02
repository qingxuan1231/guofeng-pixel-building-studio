'use strict';
  /* ----------------------------- 渲染与视图 ----------------------------- */
  // 预览预算：屏幕只看得见这么大，多出来的像素不必算（导出永远不传，全精度）
  // 高 DPI / 高倍缩放不再把像素数乘到失控；像素画最终是 CSS 放大显示，1.25x 足够。
  const PREVIEW_MAX_PIXELS = 2600000;
  // 完整预览的硬上限：64 档全精度帧可以到几千万像素，CPU 光栅和 putImageData 都会卡，
  // 这里定一个“仍能看清细节、但不至于内存爆掉”的宽上限；导出永远不受此限。
  const PREVIEW_HARD_CAP = 24000000;
  function previewBudget(zoom) {
    const w = wrap.clientWidth || 1600;
    const h = wrap.clientHeight || 900;
    const dpr = Math.min(1.25, window.devicePixelRatio || 1);
    const z = Math.min(2.2, Math.max(1, (zoom == null ? state.zoom : zoom) / 2));
    return Math.min(PREVIEW_MAX_PIXELS, w * h * dpr * dpr * z * z);
  }

  // 记录完整预览的画幅比例，并预先算好轻量帧的固定画布尺寸。
  // 拖动俯角/转向时始终复用同一块 FBO，不会因为取景包围盒差 1px 反复重建。
  function rememberViewFrame() {
    if (!state.frame) return;
    state.orbitK = 1;
    const f = state.frame;
    state.viewAspect = f.w / f.h;
    // 完整帧的原生尺寸记下来：转向时轻量帧像素少，但画布 CSS 尺寸仍锁在这个尺寸，
    // 不会因为轻量帧变小而在舞台上突然缩成一小块。
    state.viewW = f.w; state.viewH = f.h;
    // 轻量帧用同一取景窗，只是像素密度按预算等比降到 lightK：
    // 画幅等比缩小、显示时再按 viewW/f.w 放大回去 —— 屏上比例与完整帧一模一样，
    // 松手/按下都不会"抽一下"，拖动过程也不跟着俯角缩放。
    state.orbitBasePPM = (f.map && f.map.ppm) || state.city.render.ppm;
    const bud = Math.min(previewBudget(), 1200000);
    state.lightK = Math.min(1, Math.sqrt(bud / Math.max(1, f.w * f.h)));
    const cap = 1050000;
    if (f.w * f.h <= cap) {
      state.lightFrame = [f.w, f.h];
    } else {
      const px = Math.min(previewBudget(), cap);
      const fw = Math.max(4, Math.floor(Math.sqrt(px * state.viewAspect) / 4) * 4);
      const fh = Math.max(4, Math.floor(px / fw / 4) * 4);
      // 轻量帧和完整帧同一画幅比例；固定画布只负责“铺满舞台”，像素密度每帧自适应
      state.lightFrame = [fw, fh];
    }
  }

  function fitExtentForPreview() {
    if (!state.mesh) return null;
    const r = state.city.render;
    const key = [r.pitch, r.persp == null ? 1 : r.persp, state.mesh.triCount].join('|');
    if (state.fitKey !== key) {
      // margin 显式给 1.08：scan 24 个朝向取最大投影宽高，再留 8% 余量。
      // 于是这个窗和朝向无关，转视角时主体在画里的比例恒定（不再越转越大/越小）
      state.fitExtent = GF.fitExtents(state.mesh, { pitch: r.pitch, persp: r.persp == null ? 1 : r.persp, margin: 1.08 });
      state.fitKey = key;
    }
    return state.fitExtent;
  }

  function renderOpts(ppmOverride, pad, preview, extra) {
    const r = state.city.render;
    const o = {
      ppm: ppmOverride || r.ppm, pitch: r.pitch, yaw: r.yaw, palette: r.palette,
      style: r.style || 'pixel', styleAmount: r.styleAmount == null ? 0.7 : r.styleAmount,
      outline: r.outline !== false, shadow: r.shadow !== false,
      sunAz: r.sunAz == null ? null : Number(r.sunAz),
      shadowAngle: r.shadowAngle == null ? null : r.shadowAngle,
      persp: r.persp == null ? 1 : Math.max(0, Math.min(1, Number(r.persp))),
      transparent: r.transparent !== false, focus: false, seed: state.city.seed,
      pad: pad, gpu: state.gpu
    };
    if (preview) {
      o.preview = true;
      // 完整预览也设一个宽松硬上限：64px/m 时整城帧能到几千万像素，
      // 不加保护 CPU 光栅会卡死。正常档位远够不到这个上限。
      if (!(extra && extra.light)) o.maxPixels = PREVIEW_HARD_CAP;
      // 固定取景窗：画幅由「窗 × 像素密度」决定，俯角/转角只换内容不换比例
      o.fitExtent = fitExtentForPreview();
      // 拖动/滑杆过程中的轻量帧才按屏幕像素预算降档
      if (extra && extra.light) o.maxPixels = previewBudget();
    }
    if (extra) Object.assign(o, extra);
    return o;
  }

  function draw(skipLayout) {
    const f = state.frame;
    if (!f) return;
    if (state.gpu && f.gpu !== true) {
      state.gpuMiss = (state.gpuMiss || 0) + 1;
      if (state.gpuMiss >= 2) {
        state.gpu = false;
        try { localStorage.setItem('gf.renderMode', 'cpu'); } catch (e) {}
        paintMode();
        $('#stat').textContent = 'GPU 光栅不可用，已自动切回 CPU';
      }
    } else if (state.gpu) {
      state.gpuMiss = 0;
    }
    // 同尺寸不要反复设置 canvas.width/height：每次赋值都会清空画布并重置上下文。
    if (canvas.width !== f.w || canvas.height !== f.h) {
      canvas.width = f.w;
      canvas.height = f.h;
    }
    const ctx = canvas.getContext('2d');
    const img = (f.rgba instanceof Uint8ClampedArray)
      ? new ImageData(f.rgba, f.w, f.h)
      : new ImageData(new Uint8ClampedArray(f.rgba), f.w, f.h);
    ctx.putImageData(img, 0, 0);
    if (!skipLayout) layout();
  }

  function fitZoom() {
    const w = state.viewW || (state.frame && state.frame.w) || wrap.clientWidth || 1;
    const h = state.viewH || (state.frame && state.frame.h) || wrap.clientHeight || 1;
    const vw = wrap.clientWidth || 1200, vh = wrap.clientHeight || 800;
    return GF.clamp(Math.min(vw / w, vh / h) * 0.96, 0.08, 8);
  }

  // 密度档 → 初始视图缩放：8/16 档给 1:1 原生像素，让“1 米=8/16 个像素块”真实可数；
  // 32/64 档画幅很大，给适配缩放让高清图整体入画。
  function densityZoom(ppm) {
    return ppm <= 16 ? 1 : fitZoom();
  }

  function layout() {
    const f = state.frame;
    if (!f) return;
    // 像素视图：画布按完整帧的原生像素显示，1 帧像素 = 1 CSS 像素，滚轮只放大 CSS，
    // 不再把高密度帧压回舞台宽度，导致 44px/m 看起来像 5px/m。
    // 轻量帧像素尺寸比完整帧小（只降密度），CSS 要按 viewW/f.w 放大回完整帧的尺寸；
    // 完整帧时 viewW === f.w，scale 就是 state.zoom
    const scale = state.zoom * (state.viewW ? state.viewW / f.w : 1);
    const bw = f.w * scale, bh = f.h * scale;
    // 平移限制：画布显示多大就只能在多出来的那点里挪，绝不允许把城挪出画面、露出纸底
    const overX = Math.max(0, (bw - wrap.clientWidth) / 2);
    const overY = Math.max(0, (bh - wrap.clientHeight) / 2);
    state.panX = GF.clamp(state.panX, -overX, overX);
    state.panY = GF.clamp(state.panY, -overY, overY);
    canvas.style.width = bw + 'px';
    canvas.style.height = bh + 'px';
    canvas.style.transform = `translate(calc(-50% + ${state.panX}px), calc(-50% + ${state.panY}px))`;
  }

  /* 只重画，不重建几何：转视角、俯角、画风、像素密度都走这里
   * dynamic=true：俯角/透视滑条用当前投影内容的真实宽高比出轻量帧，
   * 避免固定 FBO 的画幅和当前角度不匹配，拖动时整座城缩成一小块。 */
  function renderPreview(orbit, tag, dynamic) {
    if (!state.mesh) return;
    if (state.busy) { state.pendingRender = true; return; }
    const t0 = performance.now();
    let o;
    if (orbit) {
      // 转向 / 俯角：同一取景窗 + 按预算等比降密度（不是另一套格画幅），
      // 因为密度是"完整帧密度 × lightK"，不会出现整数 ppm 跳档，屏上比例与完整帧一致
      const k = state.lightK > 0 && state.lightK < 1 ? state.lightK : 1;
      const base = state.orbitBasePPM || state.city.render.ppm;
      o = renderOpts(Math.max(1, base * k), null, true);
      o.outline = false;
      // 密度已按预算降过，别再让内核对像素数二次压密度。
      // 注意：内核的 o.light 是光照向量，不能当"轻量档"开关用（写 true 会让明暗算成 NaN）
      o.maxPixels = 6000000;
    } else {
      o = renderOpts(null, null, true);
    }
    state.frame = GF.render(state.mesh, o);
    if (!orbit) rememberViewFrame();
    // 粘滞状态只在轨道帧内维护：把本帧取整后的整数 ppm 留给下帧参考；
    // 渲染完整帧后归零，防止把完整帧的浮点 ppm 当作粘滞档位带回旋转，重新引入亚像素漂移。
    state.orbitStickPPM = orbit ? ((state.frame.map && state.frame.map.ppm) || 0) : 0;
    const ppmNow = state.city.render.ppm;
    if (!orbit && state.previewPpm != null && state.previewPpm !== ppmNow) {
      // 用户改密度：8/16 档切到 1:1 原生像素，让“1 米=8/16 个像素块”真实可数；
      // 32/64 档画幅太大，保持适配缩放看全城。
      state.panX = state.panY = 0;
      state.zoom = densityZoom(ppmNow);
    }
    state.previewPpm = ppmNow;
    draw(false);
    if (!orbit) {
      const pm = state.frame.map && state.frame.map.ppm ? state.frame.map.ppm : 0;
      const acc = Math.abs(pm - ppmNow) < 0.5;
      $('#stat').textContent = `预览 ${state.frame.w}×${state.frame.h}px · ${acc ? `${ppmNow}px/m` : `实际 ${pm.toFixed(1)}px/m（摘要${ppmNow}px/m）`} · 三角面 ${state.mesh.triCount.toLocaleString()} · ${Math.round(performance.now() - t0)}ms`;
    } else {
      const pm = state.frame.map && state.frame.map.ppm ? state.frame.map.ppm : 0;
      $('#stat').textContent = `${tag || '旋转'}预览 ${state.frame.w}×${state.frame.h}px · 实际 ${pm.toFixed(1)}px/m · 松手后按 ${state.city.render.ppm}px/m 出全图`;
    }
  }

  /* 俯角滑块：按住拖动时只出轻量相机帧（不筑城、不叠描边/画风），
   * 松手或停手后再补一张完整预览。俯角和转视角一样只动相机。 */
  let pitchDirty = false, pitchRAF = 0, pitchIdle = 0, pitchHeld = false;

  function pitchLightFrame() {
    if (pitchRAF) return;
    pitchRAF = requestAnimationFrame(() => {
      pitchRAF = 0;
      if (!pitchDirty) return;
      renderPreview(true, '俯角', true);
    });
  }

  function pitchCommit() {
    if (!pitchDirty) return;
    pitchDirty = false;
    if (pitchRAF) { cancelAnimationFrame(pitchRAF); pitchRAF = 0; }
    clearTimeout(pitchIdle); pitchIdle = 0;
    renderPreview(false);
  }

  function syncPitchUI() {
    const val = Math.round(state.city.render.pitch);
    const top = $('#pitchRange');
    if (top) top.value = val;
    if ($('#pitchVal')) $('#pitchVal').textContent = val;
    const rg = document.querySelector('input[data-k="render.pitch"]');
    if (rg) {
      rg.value = val;
      const valEl = rg.parentElement.querySelector('.val');
      if (valEl) valEl.textContent = val + '°';
    }
    setCamInfo();
  }

  function setPitch(v) {
    const val = Math.max(0, Math.min(90, Math.round(Number(v))));
    if (!isFinite(val)) return;
    state.city.render.pitch = val;
    syncPitchUI();
    pitchDirty = true;
    pitchLightFrame();
    clearTimeout(pitchIdle);
    pitchIdle = setTimeout(() => {
      if (!pitchHeld) pitchCommit();
    }, 260);
  }

  function bindPitchSlider(el) {
    if (!el) return;
    el.addEventListener('pointerdown', () => { pitchHeld = true; });
    el.addEventListener('change', () => { pitchHeld = false; pitchCommit(); });
  }
  window.addEventListener('pointerup', () => {
    if (!pitchHeld) return;
    pitchHeld = false;
    pitchCommit();
  });
  window.addEventListener('pointercancel', () => {
    if (!pitchHeld) return;
    pitchHeld = false;
    pitchCommit();
  });

  /* 顶部透视滑杆：拖动时轻量帧，松手补完整图 */
  let perspDirty = false, perspRAF = 0, perspIdle = 0, perspHeld = false;
  function syncPerspUI() {
    const v = Math.max(0, Math.min(1, Number(state.city.render.persp) || 0));
    const pct = Math.round(v * 100);
    if ($('#perspRange')) $('#perspRange').value = pct;
    if ($('#perspVal')) $('#perspVal').textContent = pct;
    const rg = document.querySelector('input[data-k="render.persp"]');
    if (rg) {
      rg.value = v;
      const valEl = rg.parentElement.querySelector('.val');
      if (valEl) valEl.textContent = String(Math.round(v * 100) / 100);
    }
    setCamInfo();
  }
  function perspLightFrame() {
    if (perspRAF) return;
    perspRAF = requestAnimationFrame(() => {
      perspRAF = 0;
      if (!perspDirty) return;
      renderPreview(true, '透视', true);
    });
  }
  function perspCommit() {
    if (!perspDirty) return;
    perspDirty = false;
    if (perspRAF) { cancelAnimationFrame(perspRAF); perspRAF = 0; }
    clearTimeout(perspIdle); perspIdle = 0;
    renderPreview(false);
  }
  function setPersp(v) {
    const val = Math.max(0, Math.min(1, Math.round(Number(v) * 100) / 100));
    if (!isFinite(val)) return;
    state.city.render.persp = val;
    syncPerspUI();
    perspDirty = true;
    perspLightFrame();
    clearTimeout(perspIdle);
    perspIdle = setTimeout(() => { if (!perspHeld) perspCommit(); }, 260);
  }
  function bindPerspSlider(el) {
    if (!el) return;
    el.addEventListener('pointerdown', () => { perspHeld = true; });
    el.addEventListener('change', () => { perspHeld = false; perspCommit(); });
  }
  window.addEventListener('pointerup', () => {
    if (!perspHeld) return;
    perspHeld = false;
    perspCommit();
  });
  window.addEventListener('pointercancel', () => {
    if (!perspHeld) return;
    perspHeld = false;
    perspCommit();
  });

  function rebuild(keepView) {
    if (state.busy) { state.pending = true; return; }
    state.busy = true;
    setBusy(true, '正在筑城…');
    setTimeout(() => {
      const t0 = performance.now();
      state.mesh = GF.buildCity(state.city);
      // 实时后端：几何建好就交 Three，跳过整帧软光栅（出图链路完全不受影响）
      if (state.live && state.viewer && typeof liveRebuild === 'function') {
        state.busy = false;
        setBusy(false, '');
        liveRebuild(t0);
        if (state.pending) { state.pending = false; rebuild(keepView); }
        return;
      }
      state.frame = GF.render(state.mesh, renderOpts(null, null, true));
      state.orbitStickPPM = 0; // 新 mesh 包围盒/取景已变，旧粘滞档位无意义
      state.pendingRender = false;
      rememberViewFrame();
      state.previewPpm = state.city.render.ppm;
      draw();
      if (!keepView) { state.panX = state.panY = 0; state.zoom = densityZoom(state.city.render.ppm); layout(); }
      $('#stat').textContent = `出图 ${state.frame.w}×${state.frame.h}px · 三角面 ${state.mesh.triCount.toLocaleString()} · ${Math.round(performance.now() - t0)}ms`;
      const info = state.mesh.cityInfo || {};
      const gateN = info.gates ? Object.values(info.gates).reduce((a, b) => a + b, 0) : 0;
      const exN = info.extras || 0;
      $('#cityStat').textContent = `${info.cells || state.city.cols * state.city.rows} 坊 · 城墙 ${state.city.wallH}m · ${gateN ? `坊门 ${gateN} 座 · ` : ''}${exN ? `古建 ${exN} 座 · ` : ''}${info.life ? `生活 ${info.life} 件 · ` : ''}种子 ${state.city.seed}`;
      if (extraCount()) {
        if (info.extrasSkipped) setAncientStatus(`已落位 ${exN} 座，${info.extrasSkipped} 座因城池太小未放入。`);
        else setAncientStatus(`已落位 ${exN} 座古建；换种子或扩坊可重新排布。`);
        renderAncientList();
      } else {
        setAncientStatus('导入的配方会按地块自动缩放。');
      }
      setBusy(false, '');
      state.busy = false;
      if (state.pending) { state.pending = false; rebuild(keepView); }
    }, 0);
  }

  let timer = 0, needRebuild = false, needRender = false;
  function onChange(path) {
    clearTimeout(timer);
    if (path && CAMERA_KEYS.has(path)) needRender = true;
    else needRebuild = true;
    const delay = needRebuild ? 160 : 80;
    timer = setTimeout(() => {
      const rb = needRebuild, rr = needRender;
      needRebuild = needRender = false;
      if (rb) rebuild(true);
      else if (rr) renderPreview(false);
    }, delay);
  }