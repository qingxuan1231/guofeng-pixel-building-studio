'use strict';
  /* ------------------------------ 启动 ------------------------------ */
  buildCompBar();
  buildBldBar();
  buildControls();
  bindUI();
  paintMode();
  paintGrid();
  syncControls();
  updateCamInfo();
  rebuild();
  // 上次停在 WebGPU 档：开机先真起设备并装好补帧桥，起不来就如实退回 GPU
  if (state.backend === 'webgpu') {
    GF.webgpuInit().then((ok) => {
      if (!ok) {
        setBackend('gl');
        setStat('WebGPU 启动失败，已退回 GPU：' + ((GF.webgpuError && GF.webgpuError()) || '未知原因'));
        rebuild();
      } else {
        installHifi();
        rebuild();
        setStat('WebGPU 已接管：静止后的预览帧与导出走 WebGPU');
      }
    });
  }
  window.addEventListener('resize', () => setTimeout(layout, 60));








