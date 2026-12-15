'use strict';
  buildControls();
  tagRows();
  paintMode();
  syncControls();
  bind();
  bindAncient();
  rebuild();
  // 上次停在 WebGPU 档：开机先起设备并装补帧桥，失败如实退回 GPU
  if (state.backend === 'webgpu') {
    GF.webgpuInit().then((ok) => {
      if (!ok) {
        setBackend('gl');
        $('#stat').textContent = 'WebGPU 启动失败，已退回 GPU：' + ((GF.webgpuError && GF.webgpuError()) || '未知原因');
        rebuild();
      } else {
        installHifi();
        rebuild();
        $('#stat').textContent = 'WebGPU 已接管：静止后的预览帧与导出走 WebGPU';
      }
    });
  }