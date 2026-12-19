/* 城池工坊 · 页面逻辑：与古建工坊的控件体系、视图、导出保持一致 */
'use strict';
  const $ = (s) => document.querySelector(s);
  const wrap = $('#canvasWrap');
  const canvas = $('#view');

  const state = {
    city: GF.getCityPreset('water'),
    mesh: null, frame: null,
    zoom: 1, panX: 0, panY: 0,
    busy: false, pending: false, preset: 'water',
    pendingRender: false,
    orbitStickPPM: 0,
    // 实时三维视图开关（Three.js 直画，不走像素内核）；25-viewer 里切
    live: false
  };

  /* 渲染内核三档：webgpu（WebGPU） / gl（WebGL2 硬件光栅） / cpu（软件光栅）。与古建页共用同一个记忆。 */
  const MODES = ['cpu', 'gl', 'webgpu'];
  const MODE_LABEL = { cpu: 'CPU', gl: 'GPU', webgpu: 'WebGPU' };
  state.backend = (function () {
    let v = null;
    try { v = localStorage.getItem('gf.renderMode'); } catch (e) {}
    if (v === 'cpu') return 'cpu';
    if (v === 'gpu') return 'gl';
    if (v === 'webgpu') return 'webgpu';
    return (GF.gpuAvailable && GF.gpuAvailable()) ? 'gl' : 'cpu';
  })();
  state.gpu = state.backend !== 'cpu';

  function installHifi() {
    if (!GF.hifi) return;
    GF.hifi.install(function (f) {
      // 实时（Three）模式下面画布不是主角，迟到的补帧别往上糊
      if (state.live && state.viewer) return;
      state.frame = f;
      draw();
    });
  }
  function setBackend(b) {
    state.backend = MODES.indexOf(b) >= 0 ? b : 'cpu';
    state.gpu = state.backend !== 'cpu';
    state.gpuMiss = 0;
    try { localStorage.setItem('gf.renderMode', state.backend === 'gl' ? 'gpu' : state.backend); } catch (e) {}
    if (state.backend === 'webgpu') installHifi();
    else if (GF.hifi) GF.hifi.stop();
    paintMode();
  }

  function paintMode() {
    const b = $('#btnMode');
    if (!b) return;
    const glOk = GF.gpuAvailable ? GF.gpuAvailable() : false;
    if (!glOk && state.backend !== 'cpu') setBackend('cpu');
    const gi = glOk && GF.gpuInfo ? GF.gpuInfo() : null;
    const wi = GF.webgpuInfo ? GF.webgpuInfo() : null;
    // 实时档走 Three.js，不经过像素内核，这里如实显示，避免挂着 WebGPU 的牌子
    if (state.live) {
      b.textContent = 'Three.js';
      b.classList.add('ghost');
      b.title = '实时视图由 Three.js（WebGL）直接渲染，不经过像素内核；点「出图」回到像素画布，用 ' + (MODE_LABEL[state.backend] || 'CPU');
      return;
    }
    b.textContent = MODE_LABEL[state.backend] || 'CPU';
    b.classList.toggle('ghost', state.backend === 'cpu');
    b.title = state.backend === 'webgpu'
      ? '当前：WebGPU（' + (wi && wi.vendor ? wi.vendor + ' ' + wi.architecture : 'GPU') + '）· 静止后的预览帧与导出走 WebGPU，拖动过程中仍用 WebGL2 保流畅；点一下切回 CPU'
      : state.backend === 'gl'
        ? '当前：GPU 硬件光栅（' + (gi ? gi.renderer : 'WebGL2') + '）· 预览与导出都走它；点一下切到 WebGPU'
        : '当前：CPU 软件光栅；点一下切到 GPU（再点一下是 WebGPU）';
  }