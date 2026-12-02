'use strict';
  /* ------------------------------ 渲染 ------------------------------ */
  function renderOpts(extra) {
    const r = state.recipe;
    return Object.assign({
      ppm: r.render.ppm,
      pitch: r.render.pitch,
      yaw: r.render.yaw,
      palette: r.render.palette,
      style: r.render.style,
      styleAmount: r.render.styleAmount,
      outline: r.render.outline,
      shadow: r.render.shadow,
      sunAz: r.render.sunAz,
      shadowAngle: r.render.shadowAngle,
      transparent: r.render.transparent,
      persp: r.render.persp == null ? 0 : Math.max(0, Math.min(1, Number(r.render.persp))),
      focus: !(r.env.showGround === true),
      seed: r.seed
    }, extra || {});
  }

  // 预览预算：画布在屏幕上就那么大，多出来的像素算出来也看不见（导出永远不传，全精度）
  const PREVIEW_MAX_PIXELS = 2600000;
  function previewBudget(zoom) {
    const w = wrap.clientWidth || 1600;
    const h = wrap.clientHeight || 900;
    const dpr = Math.min(1.25, window.devicePixelRatio || 1);
    const z = Math.min(2.2, Math.max(1, (zoom == null ? state.zoom : zoom) / 2));
    return Math.min(PREVIEW_MAX_PIXELS, w * h * dpr * dpr * z * z);
  }
  function fitExtentForPreview() {
    if (!state.mesh) return null;
    const r = state.recipe.render;
    // 不把 yaw 放进 key：取景框按 360° 扫掠的保守包围盒锁定（与城池页一致），
    // 绕 Y 轴旋转时画幅恒定，主体不再随朝向忽大忽小；只有俯角/透视/网格变化才重算。
    const key = [r.pitch, r.persp == null ? 0 : r.persp, state.mesh.triCount].join('|');
    if (state.fitKey !== key) {
      state.fitExtent = GF.fitExtents(state.mesh, { pitch: r.pitch, persp: r.persp == null ? 0 : r.persp, margin: 1.08 });
      state.fitKey = key;
    }
    return state.fitExtent;
  }
  function previewOpts(extra) {
    return renderOpts(Object.assign({
      preview: true,
      gpu: state.gpu,
      gridMask: !!state.grid,
      viewport: [wrap.clientWidth || 1200, wrap.clientHeight || 800],
      // 画幅：画布覆盖 1.5 倍主体的世界，四周留场地；像素上限压住显存/内存
      canvasK: state.canvasK || 1,
      maxPixels: 18000000,
      fitExtent: fitExtentForPreview(),
      // 视角中心一旦定下就锁住：拖动物体只改世界坐标，不再让相机跟着新包围盒重新居中
      centerPx: state.viewCenter,
      // 有轴心就交给内核每帧重投影：转动绕它，平移/缩放都不改它
      centerWorld: state.pivot || null
    }, extra || {}));
  }
  // 从当前帧反算“画面正中对应的投影坐标”，后续所有帧都以它为锚点
  function lockViewCenter(f) {
    if (state.viewCenter || !f || !f.map || !f.map.ppm) return;
    state.viewCenter = [
      (f.w * 0.5 - f.map.ox) / f.map.ppm,
      (f.h * 0.5 - f.map.oy) / f.map.ppm
    ];
  }

  // 记录完整预览的画幅比例，并预先算好交互轻量帧的固定画布尺寸。
  // 转动 / 调俯角时复用同一块 FBO，不会因取景包围盒差 1px 反复重建纹理。
  function rememberViewFrame() {
    if (!state.frame) return;
    state.orbitK = 1;
    const f = state.frame;
    state.viewAspect = f.w / f.h;
    const cap = 1300000;
    if (f.w * f.h <= cap) {
      // 完整预览已在轻量预算内，直接用同尺寸 FBO，拖动时不会重新分配
      state.lightFrame = [f.w, f.h];
    } else {
      const px = Math.min(previewBudget(), cap);
      const fw = Math.max(4, Math.floor(Math.sqrt(px * state.viewAspect) / 4) * 4);
      const fh = Math.max(4, Math.floor(px / fw / 4) * 4);
      state.lightFrame = [fw, fh];
    }
  }

  function orbitOpts() {
    return previewOpts({
      orbit: true,
      orbitFrame: state.lightFrame,
      viewport: null,
      outline: false,
      style: 'pixel',
      maxPixels: previewBudget()
    });
  }

  // 导出也走同一套内核：GPU 开着就用硬件光栅（全精度、不降像素），
  // 渲染失败会自动落回 CPU，所以这里只需要把开关透传下去。
  function exportOpts(extra) {
    return renderOpts(Object.assign({ gpu: state.gpu, preview: false }, extra || {}));
  }

  function rebuild(skipBld) {
    const r = state.recipe;
    if (state.playing) stopBuild(true);
    try {
      state.mesh = GF.build(r, { ppm: r.render.ppm });
      state.moves = state.mesh.moves || [];
      // 网格重建后占用/边缘可能已变（移动陈设、改尺寸等），取景缓存作废强制重算
      state.fitExtent = null; state.fitKey = '';
      // 画幅 / 像素密度变了，之前锁定的视角中心是「旧 ppm 下的帧像素」，沿用会整体偏出去
      state.viewCenter = null;
      // 实时后端：几何重建完就交给 Three，不做整帧软光栅（也不碰 2D 画布）
      if (state.live && state.viewer) {
        state.viewer.setPalette(r.render.palette, true);
        state.viewer.setPitch(r.render.pitch);
        state.viewer.setPersp(r.render.persp == null ? 0 : Number(r.render.persp));
        state.viewer.setMesh(state.mesh);
        if (state.selItem != null && !envItems()[state.selItem]) state.selItem = null;
        const lb = state.mesh.bounds('ground');
        const vs = state.viewer.state;
        $('#stat').textContent = `实时 · 三角面 ${state.mesh.triCount.toLocaleString()} · RT ${vs.rtW}×${vs.rtH}px · 占地 ${(lb.x1 - lb.x0).toFixed(1)}×${(lb.z1 - lb.z0).toFixed(1)}m`;
        paintCompPanel();
        buildCompBar();
        buildBldBar();
        if (!skipBld) paintBldPanel();
        return;
      }
      state.frame = GF.render(state.mesh, previewOpts());
      rememberViewFrame();
      draw();
      // build 展开（env.auto 已写入）之后再校验选中项是否仍有效，避免 build 前读 envItems() 把
      // 还没展开的 auto(null) 写成 []——那样 environment() 会误判已展开、跳过配方自带件展开。
      if (state.selItem != null && !envItems()[state.selItem]) state.selItem = null;
      const b = state.mesh.bounds('ground');
      $('#stat').textContent = `出图 ${state.frame.w}×${state.frame.h}px · 三角面 ${state.mesh.triCount.toLocaleString()} · 占地 ${(b.x1 - b.x0).toFixed(1)}×${(b.z1 - b.z0).toFixed(1)}m`;
      paintCompPanel();
      buildCompBar();
      buildBldBar();
      if (!skipBld) paintBldPanel();
    } catch (e) {
      console.error(e);
      $('#stat').textContent = '渲染出错：' + e.message;
    }
  }

  /* ------------------------- 旋转轴心与中心十字 ------------------------- */
  // 把「画面正中」反算成世界点：之后所有视角帧都以它为投影中心，转动就绕它转，
  // 而不是绕包围盒中心（平移过的画面一转就往外甩的根因）。
  function anchorPivot() {
    const f = state.frame;
    if (!f || !f.map || !f.map.ppm || !state.mesh) { state.pivot = null; return; }
    // 画布显示宽 = 舞台 × (zoom/2) × 画幅倍率 K：漏掉 K 会把「画面正中」取到 1.5 倍偏外处，
    // 右键一按轴心就跳到别处（看起来就是旋转中心变了）
    const disp = (wrap.clientWidth || 1200) * state.zoom / 2 * (state.canvasK || 1);
    const s = (f.w && disp) ? disp / f.w : 1;
    let w = null;
    try { w = unprojM(f.map, f.w / 2 - state.panX / s, f.h / 2 - state.panY / s); } catch (e) { w = null; }
    if (!w || !isFinite(w.x) || !isFinite(w.z)) { state.pivot = null; return; }
    // y 取反算出来的那一点（通常就是地面）：它和画面正中同一条视线，投影坐标一致，
    // 换帧时画面不会上下跳；若硬改成建筑腰高，投影会整体下移一大截。
    state.pivot = [w.x, isFinite(w.y) ? w.y : 0, w.z];
    state.panX = 0; state.panY = 0;
    pivotMark(true);
  }

  let pivotEl = null;
  function pivotMark(on) {
    if (!pivotEl) {
      const ink = 'rgba(38,36,32,.55)';
      const halo = '0 0 0 1px rgba(255,252,244,.85)';
      const arm = (x, y, w, h) => '<i style="position:absolute;left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;height:' + h + 'px;background:' + ink + ';box-shadow:' + halo + '"></i>';
      pivotEl = document.createElement('div');
      pivotEl.id = 'pivotMark';
      pivotEl.style.cssText = 'position:absolute;left:50%;top:50%;width:0;height:0;pointer-events:none;z-index:7;opacity:.5;transition:opacity .18s ease';
      pivotEl.innerHTML =
        '<b style="position:absolute;left:-27px;top:-27px;width:54px;height:54px;border:1px dashed ' + ink + ';border-radius:50%;box-shadow:' + halo + ';box-sizing:border-box"></b>' +
        arm(-21, -0.5, 12, 1) + arm(9, -0.5, 12, 1) + arm(-0.5, -21, 1, 12) + arm(-0.5, 9, 1, 12) +
        '<i style="position:absolute;left:-2px;top:-2px;width:4px;height:4px;border-radius:50%;background:#b0422f;box-shadow:0 0 0 1px rgba(255,252,244,.95)"></i>' +
        '<em style="position:absolute;left:-34px;top:32px;width:68px;font:10px/1.4 "Microsoft YaHei",sans-serif;font-style:normal;font-weight:400;letter-spacing:.08em;text-align:center;color:rgba(38,36,32,.6);text-shadow:0 0 2px rgba(255,252,244,.95),0 0 5px rgba(255,252,244,.85)">旋转中心</em>';
      wrap.appendChild(pivotEl);
    }
    pivotEl.style.opacity = on ? '0.95' : '0.5';
    return pivotEl;
  }
