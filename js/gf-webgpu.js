'use strict';
/* =========================================================================
 * WebGPU 渲染内核
 * -------------------------------------------------------------------------
 * 与 gf-render.js 的 WebGL2 内核同源：同一套投影、同一套三级色阶、同一套
 * 材质肌理与面级颗粒，画完把颜色 + 元信息两张图读回内存，交给
 * finishFrame() 做勾线与画风。这样三个后端（WebGPU / WebGL2 / CPU）出的
 * 像素是同一张，不会出现"出图干净、另一个后端花屏"的分叉。
 *
 * 为什么 WebGPU 单独一个文件：WebGPU 的设备初始化、管线编译、缓冲映射
 * 全是异步的，不能塞进 GF.render 的同步返回里。对外的入口是
 * GF.renderWebGPU(mesh, o) -> Promise<frame>，页面用 paintFrame() 包一层。
 * ========================================================================= */
(function () {
  const GF = window.GF || (window.GF = {});

  const GM = 48;                      // 材质上限，与 WebGL2 内核一致
  const S = {
    tried: false, device: null, adapter: null, err: '',
    pipe: null, bindLayout: null, uniBuf: null, uniData: null,
    texColor: null, texInfo: null, texDepth: null, W: 0, H: 0,
    shTex: null, shW: 0, shH: 0, dummySh: null,
    geo: null, geoKey: null, geoVer: -1,
    readColor: null, readInfo: null, readW: 0, readH: 0, readBPR: 0
  };

  const WGSL = `
struct Uni {
  right : vec4<f32>,
  up : vec4<f32>,
  view : vec4<f32>,
  camC : vec4<f32>,     // xyz = 相机中心, w = camD
  view2 : vec4<f32>,    // persp, ppm, ox, oy
  size : vec4<f32>,     // W, H, zmin, zmax
  light : vec4<f32>,    // xyz = 光向, w = grain
  sh : vec4<f32>,       // minX, minZ, cell, shadowOn
  sh2 : vec4<f32>,      // gw, gh, clipY, dbg
  ramps : array<vec4<f32>, ${GM * 3}>,
  pats : array<vec4<f32>, ${GM}>,
};
@group(0) @binding(0) var<uniform> U : Uni;
@group(0) @binding(1) var shTex : texture_2d<f32>;

struct VOut {
  @builtin(position) pos : vec4<f32>,
  @location(0) wpos : vec3<f32>,
  @location(1) @interpolate(flat) nrm : vec3<f32>,
  @location(2) @interpolate(flat) mat : f32,
  @location(3) @interpolate(flat) gnd : f32,
  @location(4) @interpolate(flat) gk : f32,
};

@vertex
fn vs(@location(0) a_pos : vec3<f32>,
      @location(1) a_nrm : vec3<f32>,
      @location(2) a_mat : f32,
      @location(3) a_gnd : f32,
      @location(4) a_gk : f32) -> VOut {
  var o : VOut;
  let depth = dot(a_pos - U.camC.xyz, U.view.xyz);
  let pk = 1.0 + (U.camC.w / max(0.4, U.camC.w - depth) - 1.0) * U.view2.x;
  let s = vec2<f32>(dot(a_pos, U.right.xyz), -dot(a_pos, U.up.xyz)) * pk;
  let pix = s * U.view2.y + vec2<f32>(U.view2.z, U.view2.w);
  let d = dot(a_pos, U.view.xyz);
  let zspan = max(1e-6, U.size.w - U.size.z);
  o.pos = vec4<f32>(pix.x / U.size.x * 2.0 - 1.0,
                    1.0 - pix.y / U.size.y * 2.0,
                    (d - U.size.z) / zspan, 1.0);
  o.wpos = a_pos;
  o.nrm = a_nrm;
  o.mat = a_mat;
  o.gnd = a_gnd;
  o.gk = a_gk;
  return o;
}

struct FOut {
  @location(0) col : vec4<f32>,
  @location(1) info : vec4<f32>,
};

// 阴影网格取样：网格外当无遮挡（0）。textureLoad 越界是未定义值，必须自己挡
fn shAt(ij : vec2<i32>) -> f32 {
  if (ij.x < 0 || ij.y < 0 || ij.x >= i32(U.sh2.x) || ij.y >= i32(U.sh2.y)) { return 0.0; }
  return textureLoad(shTex, ij, 0).r;
}

@fragment
fn fs(i : VOut) -> FOut {
  var out : FOut;
  // 落成演示：按世界高度裁掉还没长出来的部分
  if (i.wpos.y > U.sh2.z) { discard; }

  var n = i.nrm;
  if (dot(n, U.view.xyz) < 0.0) { n = -n; }
  let lam = max(dot(n, U.light.xyz), 0.0);
  var idx : i32 = select(select(0, 1, lam > 0.30), 2, lam > 0.66);
  if (n.y < -0.35) { idx = 0; }
  if (n.y > 0.85 && lam > 0.5) { idx = 2; }

  let mi : i32 = i32(i.mat);
  var c = U.ramps[mi * 3 + idx].rgb;
  if (U.light.w > 0.0) { c = c * i.gk; }

  let gnd = i.gnd > 0.5;
  let pat : i32 = i32(U.pats[mi].x);
  var usePat = false;
  if (pat == 1 || pat == 2) { usePat = abs(n.y) < 0.62; }
  else if (pat == 3) { usePat = true; }
  else if (pat == 4 || pat == 5) { usePat = abs(n.y) > 0.7; }

  let wx = i.wpos.x;
  let wy = i.wpos.y;
  let wz = i.wpos.z;
  if (!gnd && usePat) {
    if (pat == 5) {
      let gx = wx / 0.9;
      let gz = wz / 0.6;
      let fx = fract(gx + select(0.0, 0.5, fract(floor(gz) * 0.5) > 0.25));
      let fz = fract(gz);
      let dX = min(fx, 1.0 - fx) * 0.9;
      let dZ = min(fz, 1.0 - fz) * 0.6;
      if (dX < 0.03 || dZ < 0.03) { c = c * vec3<f32>(0.80, 0.80, 0.82); }
      else if (dX < 0.06 || dZ < 0.06) { c = c * vec3<f32>(0.94, 0.94, 0.95); }
    } else if (pat == 1) {
      let hor = select(wx, wz, abs(n.x) >= abs(n.z));
      let course = 0.33;
      let jointW = 0.032;
      let runW = 0.66;
      let row = floor(wy / course);
      let fy = wy / course - row;
      let fx = fract((hor + select(0.0, runW * 0.5, fract(row * 0.5) > 0.25)) / runW);
      let dY = min(fy, 1.0 - fy) * course;
      let dX = min(fx, 1.0 - fx) * runW;
      if (dY < jointW || dX < jointW) { c = c * vec3<f32>(0.80, 0.80, 0.82); }
      else if (dY < jointW * 2.2) { c = c * vec3<f32>(0.94, 0.94, 0.95); }
    } else if (pat == 2) {
      if (fract(wy / 0.9) < 0.012) { c = c * 0.95; }
      // GL 里是 gl_FragCoord.y（自下而上），WebGPU 是自上而下，换算回同一行
      let fyGL = U.size.y - i.pos.y;
      let h = fract((floor(i.pos.x) * 7.0 + floor(fyGL) * 13.0) / 23.0);
      if (h * 23.0 < 0.5) { c = c * 0.968; }
    } else if (pat == 3) {
      let horW = select(wx, wz, abs(n.x) >= abs(n.z));
      c = c * (0.93 + 0.13 * fract(horW / 0.24));
    } else if (pat == 4) {
      let phase = (wz * 1.15 + wx * 0.38 + sin(wx * 0.42) * 0.9) * 6.2831853;
      let wv = 0.5 + 0.5 * sin(phase);
      let k3 = 0.88 + 0.18 * wv;
      c = c * vec3<f32>(k3 * 0.98, k3, k3 * 1.04);
      if (wv > 0.93) { c = c + vec3<f32>(8.0, 10.0, 12.0); }
    }
  }

  if (gnd) {
    if (U.sh.w > 0.5) {
      // 双线性取遮挡率 0~1（与 GL/CPU 同式）：边沿摊开成半格渐变，不再按格边走出硬台阶
      let g2 = (vec2<f32>(wx, wz) - U.sh.xy) / U.sh.z - vec2<f32>(0.5, 0.5);
      let f2 = floor(g2);
      let t2 = g2 - f2;
      let i0 = vec2<i32>(i32(f2.x), i32(f2.y));
      let raw = mix(mix(shAt(i0), shAt(i0 + vec2<i32>(1, 0)), t2.x),
                    mix(shAt(i0 + vec2<i32>(0, 1)), shAt(i0 + vec2<i32>(1, 1)), t2.x), t2.y);
      // 与 GL/CPU 同一条收口曲线：只留约三分之一格的过渡，软边但不糊
      let sv = smoothstep(0.32, 0.68, raw);
      if (sv > 0.004) {
        let idx2 = max(0, idx - 1);
        let base = U.ramps[mi * 3 + idx2].rgb * vec3<f32>(0.86, 0.86, 0.88);
        c = mix(c, base, sv);
      }
    }
    let gh2 = fract((floor(wx * 0.8) * 7.0 + floor(wz * 0.8) * 5.0) / 3.0) * 3.0;
    c = c * (0.98 + 0.02 * floor(gh2) / 2.0);
  }

  out.col = vec4<f32>(c / 255.0, 1.0);
  // 与 GL 同式：16bit 深度压进 2 个通道，勾线阶段按整数比较
  let z = clamp(i.pos.z, 0.0, 0.99999);
  let v16 = floor(z * 65535.0);
  let gndFlag = select(0.0, 32.0, gnd);
  out.info = vec4<f32>((f32(mi) + 1.0 + gndFlag) / 255.0,
                       f32(idx) / 3.0,
                       (v16 - floor(v16 / 256.0) * 256.0) / 255.0,
                       floor(v16 / 256.0) / 255.0);
  return out;
}
`;

  // 与 WebGL2 内核同一张材质表映射
  const MAT_PAT = {
    stone: 'mason', brick: 'mason', brickB: 'mason',
    plaster: 'plaster', wood: 'wood', timber: 'wood',
    water: 'water', paving: 'paving'
  };
  const PAT_NUM = { mason: 1, plaster: 2, wood: 3, water: 4, paving: 5 };

  GF.webgpuAvailable = function () { return !!S.device; };
  GF.webgpuError = function () { return S.err; };
  GF.webgpuInfo = function () {
    if (!S.adapter) return null;
    const a = S.adapter.info || {};
    return {
      vendor: a.vendor || '', architecture: a.architecture || '',
      device: a.device || '', description: a.description || '',
      maxBuffer: S.device ? S.device.limits.maxBufferSize : 0,
      maxTexture: S.device ? S.device.limits.maxTextureDimension2D : 0
    };
  };

  // 初始化：只做一次，失败就把原因记下来，页面据此把按钮灰掉
  GF.webgpuInit = function () {
    if (S.tried) return S.ready || Promise.resolve(!!S.device);
    S.tried = true;
    S.ready = (async function () {
      try {
        if (!navigator.gpu) { S.err = '浏览器无 navigator.gpu'; return false; }
        const ad = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
        if (!ad) { S.err = 'requestAdapter 返回 null'; return false; }
        const dev = await ad.requestDevice();
        if (!dev) { S.err = 'requestDevice 返回 null'; return false; }
        dev.lost.then((info) => {
          S.device = null;
          S.err = '设备丢失：' + (info && info.message ? info.message : '');
        });
        S.adapter = ad;
        S.device = dev;
        S.uniData = new Float32Array(9 * 4 + GM * 3 * 4 + GM * 4);
        S.uniBuf = dev.createBuffer({ size: S.uniData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        S.bindLayout = dev.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } }
          ]
        });
        S.pipeLayout = dev.createPipelineLayout({ bindGroupLayouts: [S.bindLayout] });
        const mod = dev.createShaderModule({ code: WGSL });
        const ci = await mod.getCompilationInfo();
        const bad = (ci.messages || []).filter((m) => m.type === 'error');
        if (bad.length) { S.err = 'WGSL 编译失败：' + bad[0].message; S.device = null; return false; }
        S.pipe = dev.createRenderPipeline({
          layout: S.pipeLayout,
          vertex: {
            module: mod, entryPoint: 'vs',
            buffers: [
              { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
              {
                arrayStride: 28,
                attributes: [
                  { shaderLocation: 1, offset: 0, format: 'float32x3' },
                  { shaderLocation: 2, offset: 12, format: 'float32' },
                  { shaderLocation: 3, offset: 16, format: 'float32' },
                  { shaderLocation: 4, offset: 24, format: 'float32' }
                ]
              }
            ]
          },
          fragment: {
            module: mod, entryPoint: 'fs',
            targets: [{ format: 'rgba8unorm' }, { format: 'rgba8unorm' }]
          },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
          depthStencil: {
            format: 'depth32float', depthWriteEnabled: true,
            depthCompare: 'greater', depthBias: 0
          }
        });
        // 1×1 空阴影图：没开阴影时也要有绑定，省一套管线布局
        S.dummySh = dev.createTexture({
          size: [1, 1], format: 'r8unorm',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
        });
        dev.queue.writeTexture({ texture: S.dummySh }, new Uint8Array([0]), { bytesPerRow: 256 }, { width: 1, height: 1 });
        return true;
      } catch (e) {
        S.err = e && e.message ? e.message : String(e);
        S.device = null;
        return false;
      }
    })();
    return S.ready;
  };

  function ensureTargets(W, H) {
    if (S.W === W && S.H === H && S.texColor) return;
    const dev = S.device;
    [S.texColor, S.texInfo, S.texDepth].forEach((t) => t && t.destroy());
    S.texColor = dev.createTexture({
      size: [W, H], format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC
    });
    S.texInfo = dev.createTexture({
      size: [W, H], format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC
    });
    S.texDepth = dev.createTexture({
      size: [W, H], format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT
    });
    S.W = W; S.H = H;
  }

  // 几何上传：pos 一份、逐顶点属性一份，与 WebGL2 同布局
  function ensureGeo(mesh) {
    const dev = S.device;
    const ver = mesh.geoV | 0;
    if (S.geo && S.geoKey === mesh && S.geoVer === ver) return S.geo;
    const T = mesh.triCount, n = T * 3;
    const posArr = (mesh.pos instanceof Float32Array) ? mesh.pos : new Float32Array(mesh.pos);
    const extra = new Float32Array(n * 7);
    for (let t = 0; t < T; t++) {
      const i3 = t * 3;
      let nx = mesh.nrm[i3], ny = mesh.nrm[i3 + 1], nz = mesh.nrm[i3 + 2];
      if (!isFinite(nx) || !isFinite(ny) || !isFinite(nz)) {
        const i9 = t * 9;
        const ax = mesh.pos[i9 + 3] - mesh.pos[i9], ay = mesh.pos[i9 + 4] - mesh.pos[i9 + 1], az = mesh.pos[i9 + 5] - mesh.pos[i9 + 2];
        const bx = mesh.pos[i9 + 6] - mesh.pos[i9], by = mesh.pos[i9 + 7] - mesh.pos[i9 + 1], bz = mesh.pos[i9 + 8] - mesh.pos[i9 + 2];
        const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
        const len = Math.sqrt(cx * cx + cy * cy + cz * cz);
        nx = len > 1e-9 ? cx / len : 0; ny = len > 1e-9 ? cy / len : 1; nz = len > 1e-9 ? cz / len : 0;
      }
      const mi = S.matIndex[mesh.mat[t]] != null ? S.matIndex[mesh.mat[t]] : 0;
      const gnd = mesh.tag && mesh.tag[t] === 'ground' ? 1 : 0;
      const gk = GF.__grainK ? GF.__grainK(mesh, t, S.grainAmt) : 1;
      for (let k = 0; k < 3; k++) {
        const o = (t * 3 + k) * 7;
        extra[o] = nx; extra[o + 1] = ny; extra[o + 2] = nz;
        extra[o + 3] = mi; extra[o + 4] = gnd; extra[o + 5] = t; extra[o + 6] = gk;
      }
    }
    if (S.geo) S.geo.chunks.forEach((c) => { c.pos.destroy(); c.extra.destroy(); });
    // WebGPU 单缓冲 256MB 是硬上限：整城 3.88M 面 = 466MB，一次上传必被拒。
    // 按 3M 顶点（pos 36MB + extra 84MB）切片，多次 draw；每块属性从自己的 0 号顶点取，
    // 三角形索引在打包时就按全局 t 烘进 extra，所以切片不需要任何全局偏移。
    const PER_CHUNK = 3000000;
    const chunks = [];
    for (let v0 = 0; v0 < n; v0 += PER_CHUNK) {
      const v1 = Math.min(n, v0 + PER_CHUNK);
      const pv = posArr.subarray(v0 * 3, v1 * 3);
      const ev = extra.subarray(v0 * 7, v1 * 7);
      const pb = dev.createBuffer({ size: pv.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      dev.queue.writeBuffer(pb, 0, pv);
      const eb = dev.createBuffer({ size: ev.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      dev.queue.writeBuffer(eb, 0, ev);
      chunks.push({ pos: pb, extra: eb, count: v1 - v0 });
    }
    S.geo = { chunks: chunks, count: n, tooBig: chunks.length > 16 };
    S.geoKey = mesh; S.geoVer = ver;
    return S.geo;
  }

  function ensureShadow(sh) {
    if (!sh || !(sh.gw > 0)) return S.dummySh;
    const dev = S.device;
    if (!S.shTex || S.shW !== sh.gw || S.shH !== sh.gh) {
      if (S.shTex) S.shTex.destroy();
      S.shTex = dev.createTexture({
        size: [sh.gw, sh.gh], format: 'r8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
      });
      S.shW = sh.gw; S.shH = sh.gh;
    }
    const bpr = Math.ceil(sh.gw / 256) * 256;
    const buf = new Uint8Array(bpr * sh.gh);
    for (let y = 0; y < sh.gh; y++) buf.set(sh.grid.subarray(y * sh.gw, (y + 1) * sh.gw), y * bpr);
    dev.queue.writeTexture({ texture: S.shTex }, buf, { bytesPerRow: bpr, rowsPerImage: sh.gh }, { width: sh.gw, height: sh.gh });
    return S.shTex;
  }

  function packUniform(P, o) {
    const d = S.uniData;
    const { W, H, ppm, ox, oy, zmin, zmax, cam, ps, pal, light, preview } = P;
    d.fill(0);
    d.set(cam.right, 0); d.set(cam.up, 4); d.set(cam.view, 8);
    d[12] = ps ? ps.c[0] : 0; d[13] = ps ? ps.c[1] : 0; d[14] = ps ? ps.c[2] : 0;
    d[15] = ps ? ps.D : 1;
    d[16] = ps ? ps.p : 0; d[17] = ppm; d[18] = ox; d[19] = oy;
    d[20] = W; d[21] = H; d[22] = zmin; d[23] = zmax;
    d[24] = light[0]; d[25] = light[1]; d[26] = light[2];
    d[27] = o.grain === 0 ? 0 : (o.grain == null ? 0.06 : o.grain);
    S.grainAmt = d[27];
    d[28] = 0; d[29] = 0; d[30] = 1; d[31] = 0;   // shMeta / shadowOn 稍后覆盖
    d[32] = 0; d[33] = 0; d[34] = o.clipY == null ? 1e9 : o.clipY; d[35] = 0;
    const matKeys = Object.keys(pal.mats);
    for (let i = 0; i < Math.min(GM, matKeys.length); i++) {
      const rp = pal.mats[matKeys[i]] || pal.mats[matKeys[0]];
      for (let j = 0; j < 3; j++) {
        const base = 36 + (i * 3 + j) * 4;
        d[base] = rp[j][0]; d[base + 1] = rp[j][1]; d[base + 2] = rp[j][2];
      }
      d[36 + GM * 3 * 4 + i * 4] = PAT_NUM[MAT_PAT[matKeys[i]]] || 0;
    }
    return matKeys;
  }

  GF.renderWebGPU = async function (mesh, o) {
    o = o || {};
    if (!S.tried) await GF.webgpuInit();
    if (!S.device) return null;
    try {
      const P = GF.__planFrame(mesh, o);
      if (!P) return null;
      const { W, H, ps, cam, ppm, ox, oy, outline, shadowOn, transparent, preview, pal } = P;
      const dev = S.device;

      if (W > dev.limits.maxTextureDimension2D || H > dev.limits.maxTextureDimension2D) {
        console.warn('[webgpu] ' + W + 'x' + H + ' 超过纹理上限，回落');
        return null;
      }
      const palKeys = Object.keys(pal.mats);
      if (palKeys.length > GM) return null;
      S.matIndex = {};
      palKeys.forEach((k, i) => (S.matIndex[k] = i));

      ensureTargets(W, H);
      packUniform(P, o);          // 必须先于 ensureGeo：颗粒系数要用到 grainAmt
      const geo = ensureGeo(mesh);
      if (geo.tooBig) {
        console.warn('[webgpu] 场景过大（' + geo.count.toLocaleString() + ' 顶点 / ' + geo.chunks.length + ' 片），回落');
        return null;
      }

      let sh = null;
      if (shadowOn) {
        const light = P.light;
        const cell = preview ? GF.__shCell.p : GF.__shCell.f;
        const shKey = (preview ? 'P' : 'F') + '|' + light.join(',') + '|' + cell;
        const cache = mesh.__shCache;
        if (cache && cache.key === shKey) sh = cache.sh;
        else {
          sh = GF.__buildShadow(mesh, P.b, light, cell, preview);
          mesh.__shCache = { key: shKey, sh };
        }
      }
      const shTex = ensureShadow(sh);
      if (sh) {
        S.uniData[28] = sh.minX; S.uniData[29] = sh.minZ; S.uniData[30] = sh.cell; S.uniData[31] = 1;
        S.uniData[32] = sh.gw; S.uniData[33] = sh.gh;
      }
      dev.queue.writeBuffer(S.uniBuf, 0, S.uniData);

      const bind = dev.createBindGroup({
        layout: S.bindLayout,
        entries: [
          { binding: 0, resource: { buffer: S.uniBuf } },
          { binding: 1, resource: shTex.createView() }
        ]
      });

      const bg = transparent ? { r: 0, g: 0, b: 0, a: 0 } : (() => {
        const c = GF.hex2rgb(pal.bg || '#f6f2e6');
        return { r: c[0] / 255, g: c[1] / 255, b: c[2] / 255, a: 1 };
      })();

      const enc = dev.createCommandEncoder();
      const pass = enc.beginRenderPass({
        colorAttachments: [
          { view: S.texColor.createView(), clearValue: bg, loadOp: 'clear', storeOp: 'store' },
          { view: S.texInfo.createView(), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }
        ],
        depthStencilAttachment: {
          view: S.texDepth.createView(),
          depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'store'
        }
      });
      pass.setPipeline(S.pipe);
      pass.setBindGroup(0, bind);
      for (let ci = 0; ci < geo.chunks.length; ci++) {
        const c = geo.chunks[ci];
        pass.setVertexBuffer(0, c.pos);
        pass.setVertexBuffer(1, c.extra);
        pass.draw(c.count);
      }
      pass.end();

      // 读回：两张 RGBA8。bytesPerRow 必须是 256 的倍数，读回来再按行裁掉补白
      const bpr = Math.ceil((W * 4) / 256) * 256;
      const need = bpr * H;
      if (!S.readColor || S.readBPR !== bpr || S.readH !== H) {
        if (S.readColor) { S.readColor.destroy(); S.readInfo.destroy(); }
        S.readColor = dev.createBuffer({ size: need, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        S.readInfo = dev.createBuffer({ size: need, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        S.readBPR = bpr; S.readH = H;
      }
      enc.copyTextureToBuffer({ texture: S.texColor }, { buffer: S.readColor, bytesPerRow: bpr, rowsPerImage: H }, { width: W, height: H });
      enc.copyTextureToBuffer({ texture: S.texInfo }, { buffer: S.readInfo, bytesPerRow: bpr, rowsPerImage: H }, { width: W, height: H });
      dev.queue.submit([enc.finish()]);

      await S.readColor.mapAsync(GPUMapMode.READ);
      await S.readInfo.mapAsync(GPUMapMode.READ);
      const srcC = new Uint8Array(S.readColor.getMappedRange());
      const srcI = new Uint8Array(S.readInfo.getMappedRange());
      const N = W * H;
      const bufC = new Uint8Array(N * 4);
      const bufI = new Uint8Array(N * 4);
      const rowB = W * 4;
      if (bpr === rowB) {
        bufC.set(srcC.subarray(0, N * 4));
        bufI.set(srcI.subarray(0, N * 4));
      } else {
        for (let y = 0; y < H; y++) {
          bufC.set(srcC.subarray(y * bpr, y * bpr + rowB), y * rowB);
          bufI.set(srcI.subarray(y * bpr, y * bpr + rowB), y * rowB);
        }
      }
      S.readColor.unmap();
      S.readInfo.unmap();

      // 轨道帧：与 WebGL2 一样只回颜色，不读元信息、不做勾线画风
      if (o.orbit) {
        return {
          w: W, h: H, rgba: new Uint8ClampedArray(bufC.buffer, 0, N * 4), gpu: true, webgpu: true, orbit: true,
          map: { right: cam.right, up: cam.up, view: cam.view, camC: ps ? ps.c : null, camD: ps ? ps.D : 1, persp: ps ? ps.p : 0, ox: ox, oy: oy, ppm: ppm }
        };
      }

      // 行序已是自上而下，finishFrame 不再翻行
      const f = GF.__finishFrame({
        W: W, H: H, bufC: bufC, bufI: bufI, flip: false, cam: cam, ps: ps, ppm: ppm,
        ox: ox, oy: oy, zmin: P.zmin, zmax: P.zmax, pal: pal,
        outline: outline, preview: preview, o: o, dbg: null
      });
      f.gpu = true; f.webgpu = true;
      return f;
    } catch (e) {
      console.warn('[webgpu] 渲染失败，回落：' + (e && e.message ? e.message : e));
      return null;
    }
  };

  /* ------------------- 与页面协作：WebGPU 高清补帧 -------------------
     WebGPU 读回天生是异步的，而页面里 ~15 处 state.frame = GF.render(...) 都是同步赋值。
     做法：同步后端（WebGL2/CPU）先把这一帧画出来保证交互不卡，停手 140ms 后再用 WebGPU
     把同一组参数重算一遍替换掉——拖动过程不排队，只有静止后的那张"定稿"走 WebGPU。
     页面只需调一次 GF.hifi.install(apply) 并提供回填函数，所有调用点一行都不用改。 */
  const HF = { on: false, timer: 0, token: 0, busy: false, apply: null };

  function hifiEligible(mesh, o) {
    return HF.on && S.device && mesh && o && o.preview === true && !o.orbit && !o.cpu;
  }
  function hifiRun(tk, mesh, opts) {
    if (tk !== HF.token) return;
    // 上一张还在算（大场景首帧要传 466MB 几何）：等它回来再补，别把这次请求丢掉
    if (HF.busy) { HF.timer = setTimeout(() => hifiRun(tk, mesh, opts), 120); return; }
    HF.busy = true;
    GF.renderWebGPU(mesh, opts).then((f) => {
      HF.busy = false;
      if (!f || tk !== HF.token || !HF.apply) return;
      HF.apply(f);
    }).catch((e) => {
      HF.busy = false;
      console.warn('[webgpu] 补帧失败，保留同步帧：' + ((e && e.message) || e));
    });
  }
  function hifiQueue(mesh, o) {
    HF.token++;
    const tk = HF.token;
    clearTimeout(HF.timer);
    const opts = {};
    for (const k in o) if (k !== 'orbit' && k !== 'backend' && k !== 'gpu') opts[k] = o[k];
    HF.timer = setTimeout(() => hifiRun(tk, mesh, opts), 140);
  }

  GF.hifi = {
    install(apply) {
      HF.apply = apply;
      HF.on = true;
      if (GF.__renderWrapped) return;
      GF.__renderWrapped = true;
      const orig = GF.render;
      GF.render = function (mesh, o) {
        const f = orig(mesh, o);
        try { if (hifiEligible(mesh, o)) hifiQueue(mesh, o); } catch (e) {}
        return f;
      };
    },
    stop() { HF.on = false; HF.token++; clearTimeout(HF.timer); },
    get enabled() { return HF.on; },
    get busy() { return HF.busy; }
  };

  GF.__wgState = S;

  // 统一入口：调用方不用关心后端是同步还是异步
  GF.renderAsync = async function (mesh, o) {
    o = o || {};
    if (o.backend === 'webgpu' && S.device) {
      const r = await GF.renderWebGPU(mesh, o);
      if (r) return r;
    }
    return GF.render(mesh, Object.assign({}, o, { gpu: o.backend !== 'cpu' }));
  };
})();
