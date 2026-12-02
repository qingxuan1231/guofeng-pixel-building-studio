/* ============================================================================
 * 国风古建像素工坊 · 界面与交互
 * ==========================================================================*/
'use strict';

  const state = {
    recipe: GF.getPreset('siheyuan'),
    mesh: null,
    frame: null,
    zoom: 2,
    panX: 0,
    panY: 0,
    view: 'all',
    refit: true,
    viewCenter: null,
    // 旋转轴心（世界坐标 x,y,z）。平移后转动视角绕的是画面正中那个点，不是包围盒中心
    pivot: null,
    pivotPending: false,
    playing: false,
    moves: [],
    moveMode: false,
    busy: false,
    selItem: null,
    selPart: null,
    barMode: 'env',
    compGroup: '树',
    grid: true,
    // 编辑面板折叠状态：false 展开 / true 收成标题条（点标题可再展开，不彻底消失）
    compFold: false
  };

  // 像素密度：统一默认 8px/m，打开工坊即回落到该默认值，不记忆用户上次的设置。
  // （如后续需要跨刷新保留，可另存其它键；此处刻意固定，保证“加载＝8px”。）
  state.recipe.render.ppm = 8;

  const $ = (s, el) => (el || document).querySelector(s);
  const canvas = $('#view');
  const ctx = canvas.getContext('2d');
  // 出图先落到离屏画布，再 drawImage 叠到主画布：主画布先画地面网格，图像透明处就能透出网格
  const frameCanvas = document.createElement('canvas');
  const frameCtx = frameCanvas.getContext('2d');
  // 栅格单独一张画布：按遮挡遮罩抠掉被物件压住的部分，再叠到成品上
  const gridCanvas = document.createElement('canvas');
  const gridCtx = gridCanvas.getContext('2d', { willReadFrequently: true });
  const wrap = $('#canvasWrap');
  // 选中特效的覆盖画布：与屏幕像素 1:1 的高清层。
  // 装饰若直接画在位图上，低位图（8px/m）被 CSS 放大数倍后文字/圆环只是几个位图像素被拉伸，必然模糊。
  // selOv 位图按「当前画布显示尺寸 × dpr」铺一层，始终以屏幕原始分辨率绘制，圆环字牌永远清晰锐利。
  const selOv = $('#selOv');
  const selRow = selOv.getContext('2d');

  // 位图坐标 → 覆盖层（屏幕）坐标的缩放系数：等于“画布显示宽度 ÷ 位图宽度”
  function selScale() {
    const f = state.frame;
    let disp = 0;
    if (canvas && canvas.style && canvas.style.width) disp = parseFloat(canvas.style.width) || 0;
    if (!disp && wrap) {
      // 首次绘制还没 layout：按 layout() 同款公式估算显示宽度
      disp = wrap.clientWidth * state.zoom / 2;
    }
    return (disp && f && f.w) ? disp / f.w : 1;
  }
  // 覆盖层尺寸跟随画布显示尺寸，内部分辨率乘 dpr，保证高分屏上也清晰
  function fitSelOv() {
    // 首次绘制还没 layout 时，按 layout() 同款公式估算显示尺寸
    let cw = canvas && canvas.style && canvas.style.width ? parseFloat(canvas.style.width) : 0;
    let ch = canvas && canvas.style && canvas.style.height ? parseFloat(canvas.style.height) : 0;
    if (!cw || !ch) {
      cw = (wrap.clientWidth || 1200) * state.zoom / 2;
      ch = (wrap.clientHeight || 800) * state.zoom / 2;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(4, Math.round(cw * dpr));
    const H = Math.max(4, Math.round(ch * dpr));
    if (selOv.width !== W) selOv.width = W;
    if (selOv.height !== H) selOv.height = H;
    selOv.style.width = cw + 'px';
    selOv.style.height = ch + 'px';
    // 与主画布同一套位移，两层严丝合缝地叠在一起
    selOv.style.transform = (canvas && canvas.style && canvas.style.transform) || '';
    selRow.setTransform(dpr, 0, 0, dpr, 0, 0);
    selRow.clearRect(0, 0, cw, ch);
  }
  // 尺寸换算兼容旧调用，内部已改为覆盖层坐标系
  function selPx(px) {
    return Number(px) || 0;
  }

  /* 渲染内核：GPU（WebGL2 硬件光栅） / CPU（软件光栅）。选择记在 localStorage，两页共用。 */
  state.gpu = (function () {
    let v = null;
    try { v = localStorage.getItem('gf.renderMode'); } catch (e) {}
    if (v === 'cpu') return false;
    if (v === 'gpu') return true;
    return GF.gpuAvailable ? GF.gpuAvailable() : false;
  })();
  // 画幅倍率：画布世界范围 = 主体包围 × K（K=1 刚好框住主体，1.5 四周多出一圈场地）
  state.canvasK = 1.5;
  state.grid = (function () {
    let v = null;
    try { v = localStorage.getItem('gf.grid'); } catch (e) {}
    return v === 'off' ? false : true;
  })();

  function paintMode() {
    const b = $('#btnMode');
    if (!b) return;
    const ok = GF.gpuAvailable ? GF.gpuAvailable() : false;
    if (!ok) state.gpu = false;
    const gi = ok && GF.gpuInfo ? GF.gpuInfo() : null;
    b.textContent = state.gpu ? 'GPU' : 'CPU';
    b.classList.toggle('ghost', !state.gpu);
    b.title = !ok
      ? '当前环境不支持 WebGL2，只能用 CPU'
      : state.gpu
        ? '当前：GPU 硬件光栅（' + (gi ? gi.renderer : 'WebGL2') + '）· 预览与导出都走它；点一下切到 CPU'
        : '当前：CPU 软件光栅；点一下切到 GPU';
  }

  /* ------------------------------ 地面网格 ------------------------------ */
  function paintGrid() {
    const b = $('#btnGrid');
    if (!b) return;
    b.classList.toggle('on', !!state.grid);
    b.title = state.grid
      ? '地面栅格：世界米制，按视距 1/2/5m 分档，5 格加重；左上角线段比例尺可读真实尺寸'
      : '地面栅格：关着。点一下打开';
  }