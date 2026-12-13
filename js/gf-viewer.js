'use strict';
/* ============================================================================
 * 国风古建像素工坊 · 实时视图内核（Three.js）
 * 把 GF.build 产出的 GF.Mesh 直接转成 BufferGeometry 做实时渲染：
 *   - 明暗与面级颗粒沿用 gf-render.js 的同一套公式（palette ramp + lam>0.66 分三档）
 *   - 像素感来自「低分辨率 RT + 最近邻放大」，像素密度直接取配方的 ppm
 * 对外只暴露 GF.Viewer，不污染全局。
 * ==========================================================================*/
(function (global) {
  const GF = (global.GF = global.GF || {});

  /* ---------- 粗盒开关：实时模式去掉 0.22m 的防横纹细分 ----------
   * 细分是给「软光栅逐像素采样」用的：把大面切成 0.22m 小块，避免斜视时
   * 大三角形插值出横条纹。Three 走的是光栅化 + 顶点色（面内颜色恒定），
   * 这套细分纯属浪费：四合院 21.2 万面 → 15.5 万面，重建 144ms → 87ms，
   * 观感几乎无差。出图模式必须切回来，否则导出会丢细节。
   * ------------------------------------------------------------ */
  let BOX_ORIG = null;
  let boxCoarse = false;
  function coarseBox(x0, x1, y0, y1, z0, z1, mat, tag) {
    if (x0 === x1 || y0 === y1 || z0 === z1) return;
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], mat, tag);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], mat, tag);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], mat, tag);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], mat, tag);
    this.quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], mat, tag);
    this.quad([x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], mat, tag);
  }
  GF.viewerCoarse = function (enable) {
    const P = GF.Mesh && GF.Mesh.prototype;
    if (!P) return false;
    if (!BOX_ORIG) BOX_ORIG = P.box;
    const want = !!enable;
    if (want !== boxCoarse) {
      P.box = want ? coarseBox : BOX_ORIG;
      boxCoarse = want;
    }
    return boxCoarse;
  };

  /* ---------- 转换器：GF.Mesh → BufferGeometry（顶点色烘明暗） ---------- */
  // 与 gf-render.js 的 GPU 路径同一套纹理映射：mason 砌缝 / plaster 抹灰 / wood 木纹 /
  // water 水波 / paving 铺砖。实时视图走同一套公式，1280px 下才和出图版一个观感。
  const MAT_PAT = {
    brick: 'mason', brickB: 'mason', stone: 'mason', stoneB: 'mason',
    stoneDark: 'mason', slab: 'mason', marble: 'mason', marbleB: 'mason',
    slabTop: 'paving', stoneBTop: 'paving',
    plaster: 'plaster',
    wood: 'wood', woodDark: 'wood', timber: 'wood', zhu: 'wood',
    water: 'water', waterB: 'water'
  };
  const PAT_NUM = { mason: 1, plaster: 2, wood: 3, water: 4, paving: 5 };

  // 共面优先级：同高度贴在一起的两层（地面/铺装、墙身/砖带）沿法线错开几毫米，
  // 谁在上由这张表定，深度缓冲就不用逐像素打架了（这是“闪烁点/乱纹”的根）
  // 优先级沿用「谁该在谁上面」的常识：铺装 > 砌体 > 夯土/草地 > 水 > 其他。
  // 错位量 priority*5mm，最大 1.5cm，城池尺度下看不出来，但足够压住深度抖动了。
  const LAYER_MAT = {
    slabTop: 3, stoneBTop: 3,
    slab: 2, stone: 2, stoneB: 2, stoneDark: 2, marble: 2, marbleB: 2,
    brick: 2, brickB: 2, plaster: 2,
    soil: 1, grass: 1, water: 0.8, waterB: 0.8,
    dark: 2.5
  };
  const LAYER_TAG = { 城内地面: 1, ground: 0.6, 街道: 3, 御道: 3, 门洞地板: 3 };

  // 材质序号：调色板里每种材质一个稳定序号，用于共面分层的次级排序
  const MAT_ORD = {};
  (function () {
    const pal = GF.palette('qingya');
    let i = 0;
    for (const k in pal.mats) MAT_ORD[k] = ++i;
  })();

  const RAMP_CACHE = new Map();
  function rampsFor(key) {
    if (RAMP_CACHE.has(key)) return RAMP_CACHE.get(key);
    const pal = GF.palette(key);
    const ramps = {};
    for (const k in pal.mats) {
      ramps[k] = pal.mats[k].map((c) => [c[0] / 255, c[1] / 255, c[2] / 255]);
    }
    const out = { ramps, light: pal.light, bg: pal.bg };
    RAMP_CACHE.set(key, out);
    return out;
  }

  GF.viewerConvert = function (mesh, opt) {
    opt = opt || {};
    const pal = rampsFor(opt.palette || 'qingya');
    const L = pal.light;
    const grain = opt.grain == null ? 0.06 : opt.grain;
    const tri = Math.floor(mesh.pos.length / 9);
    const POS = new Float32Array(mesh.pos);
    const NRM = new Float32Array(tri * 9);
    const COL = new Float32Array(tri * 9);
    const PAT = new Float32Array(tri * 3);
    const GND = new Float32Array(tri * 3);
    const LAY = new Float32Array(tri * 3);
    const fallback = pal.ramps.stone || [[0.5, 0.5, 0.5], [0.6, 0.6, 0.6], [0.7, 0.7, 0.7]];

    for (let t = 0; t < tri; t++) {
      const i3 = t * 3, i9 = t * 9;
      let nx = mesh.nrm[i3], ny = mesh.nrm[i3 + 1], nz = mesh.nrm[i3 + 2];
      if (!isFinite(nx) || !isFinite(ny) || !isFinite(nz)) {
        // 网格里有个别面法线是 NaN（原光栅链路只做比较，不会炸；这里要拿它算偏移和纹理，
        // 必须兜底，否则 NaN 会顺着位置属性污染整块几何）
        const ax = mesh.pos[i9 + 3] - mesh.pos[i9], ay = mesh.pos[i9 + 4] - mesh.pos[i9 + 1], az = mesh.pos[i9 + 5] - mesh.pos[i9 + 2];
        const bx = mesh.pos[i9 + 6] - mesh.pos[i9], byy = mesh.pos[i9 + 7] - mesh.pos[i9 + 1], bz = mesh.pos[i9 + 8] - mesh.pos[i9 + 2];
        const ccx = ay * bz - az * byy, ccy = az * bx - ax * bz, ccz = ax * byy - ay * bx;
        const len = Math.sqrt(ccx * ccx + ccy * ccy + ccz * ccz);
        nx = len > 1e-9 ? ccx / len : 0; ny = len > 1e-9 ? ccy / len : 1; nz = len > 1e-9 ? ccz / len : 0;
      }
      let lam = nx * L[0] + ny * L[1] + nz * L[2];
      if (lam < 0) lam = 0;
      let idx = lam > 0.66 ? 2 : lam > 0.30 ? 1 : 0;
      if (ny < -0.35) idx = 0;
      if (ny > 0.85 && lam > 0.5) idx = 2;

      const mName = mesh.mat[t];
      const tName = mesh.tag ? mesh.tag[t] : '';
      // 属性是「每顶点」的：一个三角形三个顶点，必须都写，否则 aPat 只有前 1/3 有效
      const pv = PAT_NUM[MAT_PAT[mName]] || 0;
      const gv = tName === 'ground' ? 1 : 0;
      PAT[t * 3] = pv; PAT[t * 3 + 1] = pv; PAT[t * 3 + 2] = pv;
      GND[t * 3] = gv; GND[t * 3 + 1] = gv; GND[t * 3 + 2] = gv;
      // 共面分层不再挪顶点（挪顶点会在接缝处露缝），改成片元里给一点深度偏置：
      // 层号 = 优先级*100 + 材质序号，渲染时按层号微调 gl_FragDepth
      const prio = LAYER_TAG[tName] != null ? LAYER_TAG[tName] : (LAYER_MAT[mName] != null ? LAYER_MAT[mName] : 0.4);
      const layV = prio * 100 + (MAT_ORD[mName] || 0);
      LAY[t * 3] = layV; LAY[t * 3 + 1] = layV; LAY[t * 3 + 2] = layV;
      const ramp = pal.ramps[mName] || fallback;
      let r = ramp[idx][0], g = ramp[idx][1], b = ramp[idx][2];
      // 面级颗粒只给「小面」用：颗粒是给逐像素采样做伪纹理的，一旦落到 171m 见方的大平面上，
      // 整块面被抬亮/压暗 6% 就成了画面里那些巨大的三角形色块。面积越大权重越小。
      const e1x = mesh.pos[i9 + 3] - mesh.pos[i9], e1y = mesh.pos[i9 + 4] - mesh.pos[i9 + 1], e1z = mesh.pos[i9 + 5] - mesh.pos[i9 + 2];
      const e2x = mesh.pos[i9 + 6] - mesh.pos[i9], e2y = mesh.pos[i9 + 7] - mesh.pos[i9 + 1], e2z = mesh.pos[i9 + 8] - mesh.pos[i9 + 2];
      const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
      const area = 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
      let grainK = 0;
      if (grain && area > 0.0001) {
        // 抹灰墙（白粉墙/院墙）不吃面级颗粒，和出图链路 js/gf-render.js 的 grainK 保持一致。
        // 墙身按 0.22m 细分，每小块各取一个亮度系数，在像素风下就成了一格一格的拼花，
        // 也就是"墙面像花屏"。
        if (mName !== 'plaster') {
          grainK = grain * Math.min(1, 1.2 / area);
          if (grainK < 0.004) grainK = 0;
        }
        if (grainK) {
        // 一个 quad（一块砖/一条瓦垄）共用一个系数：只按三角面各取一个，
        // 同一块的两个三角面会一深一浅，像素风下就是一道斜三角，墙面上非常显眼。
        // mesh.fid 由 GF.Mesh.quad() 打上（两个三角面同号），单独的 tri() 退回面中心哈希。
        let hs = -1;
        const fid = mesh.fid;
        if (fid && fid.length >= tri) {
          const fv = fid[t];
          if (fv >= 0) { const fh = (fv * 2654435761) | 0; hs = Math.abs(fh) % 997; }
        }
        if (hs < 0) {
          const ax = mesh.pos[i9] + mesh.pos[i9 + 3] + mesh.pos[i9 + 6];
          const az = mesh.pos[i9 + 2] + mesh.pos[i9 + 5] + mesh.pos[i9 + 8];
          const gx2 = Math.floor(ax * 37), gz2 = Math.floor(az * 53);
          let h0 = ((gx2 * 73856093) ^ (gz2 * 19349663)) | 0;
          hs = Math.abs(h0) % 997;
        }
        const k = 1 + ((hs / 997) - 0.5) * 2 * grainK;
        r *= k; g *= k; b *= k;
        }
      }
      for (let v = 0; v < 3; v++) {
        const o = i9 + v * 3;
        NRM[o] = nx; NRM[o + 1] = ny; NRM[o + 2] = nz;
        COL[o] = r; COL[o + 1] = g; COL[o + 2] = b;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(POS, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(NRM, 3));
    geo.setAttribute('aCol', new THREE.BufferAttribute(COL, 3));
    geo.setAttribute('aPat', new THREE.BufferAttribute(PAT, 1));
    geo.setAttribute('aGnd', new THREE.BufferAttribute(GND, 1));
    geo.setAttribute('aLayer', new THREE.BufferAttribute(LAY, 1));
    geo.computeBoundingBox();
    return { geometry: geo, tri: tri };
  };

  /* ---------- 视图 ---------- */
  GF.Viewer = function (canvasEl) {
    const T = global.THREE;
    if (!T) throw new Error('Three.js 未加载');
    T.ColorManagement.enabled = false;

    // 深度缓冲用普通透视/正交深度，不要开 logarithmicDepthBuffer：
    // 本机 Chrome/WebGL2 下网格材质走的是「顶点里改写 gl_Position.z」那条降级路径，
    // 171m 见方的地块三角形插值出来的深度会明显失真，把只抬高 8cm 的路面/铺装整条吞掉
    // （俯角越小、相机越远越严重，透视 4% 时街巷全消失）。普通深度 + 贴紧包围球的
    // near/far（见 look()）已经够 24 位精度分开这些贴面。
    const renderer = new T.WebGLRenderer({ canvas: canvasEl, antialias: false, alpha: false, logarithmicDepthBuffer: false });
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = T.LinearSRGBColorSpace;

    const scene = new T.Scene();
    const ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 10000);
    const persp = new T.PerspectiveCamera(30, 1, 0.1, 10000);

    const root = new T.Group();
    scene.add(root);

    // 逐面纹理（与出图链路同一套公式）：顶点只带「面级底色 + 材质号」，
    // 肌理在片元里按世界坐标算，所以 1px 块下也有砖缝/石板/水波，面数一点都不涨。
    const MAT = new T.ShaderMaterial({
      side: T.DoubleSide,
      depthTest: true,
      depthWrite: true,
      vertexShader: [
        '#include <common>',
        '#include <logdepthbuf_pars_vertex>',
        'attribute vec3 aCol;',
        'attribute float aPat;',
        'attribute float aLayer;',
        'attribute float aGnd;',
        'varying vec3 vPos;',
        'varying vec3 vNrm;',
        'varying vec3 vCol;',
        'varying float vPat;',
        'varying float vGnd;',
        'varying float vLayer;',
        'void main() {',
        '  vPos = position; vNrm = normal; vCol = aCol; vPat = aPat; vGnd = aGnd; vLayer = aLayer;',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '  #include <logdepthbuf_vertex>',
        '}'
      ].join('\n'),
      fragmentShader: [
        '#include <common>',
        '#include <logdepthbuf_pars_fragment>',
        'varying vec3 vPos;',
        'varying vec3 vNrm;',
        'varying vec3 vCol;',
        'varying float vPat;',
        'varying float vGnd;',
        'varying float vLayer;',
        'void main() {',
        '  #include <logdepthbuf_fragment>',
        '  // 不再往 gl_FragDepth 塞偏置：本工程走的是普通透视/正交深度，24 位精度足够分开',
        '  // 8cm 级的贴面（路面在 y=0.10、城内地面在 y=0.02），偏置反而会把路面推到地块后面。',
        '  vec3 c = vCol;',
        '  vec3 n = vNrm;',
        '  int pat = int(vPat + 0.5);',
        '  bool usePat = (pat == 1 || pat == 2) ? abs(n.y) < 0.62',
        '              : pat == 3 ? true',
        '              : pat == 4 ? abs(n.y) > 0.7',
        '              : pat == 5 ? abs(n.y) > 0.7 : false;',
        '  if (vGnd < 0.5 && usePat) {',
        '    float wx = vPos.x, wy = vPos.y, wz = vPos.z;',
        '    if (pat == 5) {',
        '      float gx = wx / 0.9, gz = wz / 0.6;',
        '      float fx = mod(gx + (mod(floor(gz), 2.0) > 0.5 ? 0.5 : 0.0), 1.0);',
        '      float fz = mod(gz, 1.0);',
        '      float dX = min(fx, 1.0 - fx) * 0.9, dZ = min(fz, 1.0 - fz) * 0.6;',
        '      if (dX < 0.03 || dZ < 0.03) c *= vec3(0.80, 0.80, 0.82);',
        '      else if (dX < 0.06 || dZ < 0.06) c *= vec3(0.94, 0.94, 0.95);',
        '    } else if (pat == 1) {',
        '      float hor = abs(n.x) >= abs(n.z) ? wz : wx;',
        '      float course = 0.33, jointW = 0.032, runW = 0.66;',
        '      float row = floor(wy / course);',
        '      float fy = wy / course - row;',
        '      float fx = mod((hor + (mod(row, 2.0) > 0.5 ? runW * 0.5 : 0.0)) / runW, 1.0);',
        '      float dY = min(fy, 1.0 - fy) * course;',
        '      float dX = min(fx, 1.0 - fx) * runW;',
        '      if (dY < jointW || dX < jointW) c *= vec3(0.80, 0.80, 0.82);',
        '      else if (dY < jointW * 2.2) c *= vec3(0.94, 0.94, 0.95);',
        '    } else if (pat == 2) {',
        '      if (mod(wy / 0.9, 1.0) < 0.012) c *= 0.95;',
        '      if (int(mod(floor(wx * 0.7) * 13.0 + floor(wy * 0.7) * 7.0, 5.0)) == 0) c *= 0.965;',
        '    } else if (pat == 3) {',
        '      float horW = abs(n.x) >= abs(n.z) ? wz : wx;',
        '      c *= 0.93 + 0.13 * mod(horW / 0.24, 1.0);',
        '    } else if (pat == 4) {',
        '      float phase = (wz * 1.15 + wx * 0.38 + sin(wx * 0.42) * 0.9) * 6.2831853;',
        '      float wv = 0.5 + 0.5 * sin(phase);',
        '      float k3 = 0.88 + 0.18 * wv;',
        '      c *= vec3(k3 * 0.98, k3, k3 * 1.04);',
        '      if (wv > 0.93) c += vec3(0.031, 0.039, 0.047);',
        '    }',
        '  }',
        '  if (vGnd > 0.5) {',
        '    c *= 0.98 + 0.02 * float(int(mod(floor(vPos.x * 0.8) * 7.0 + floor(vPos.z * 0.8) * 5.0, 3.0))) / 2.0;',
        '  }',
        '  gl_FragColor = vec4(c, 1.0);',
        '}'
      ].join('\n')
    });
    const mat = MAT;

    const grid = new T.GridHelper(200, 200, 0x8b7f6a, 0xc7bb9f);
    grid.material.transparent = true;
    grid.material.opacity = 0.32;
    grid.material.depthWrite = false;
    grid.visible = false;
    scene.add(grid);

    // 像素管线：低分辨率 RT + 最近邻放大
    let rt = null;
    const postScene = new T.Scene();
    const postCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const postMat = new T.MeshBasicMaterial({ toneMapped: false, depthTest: false });
    const postQuad = new T.Mesh(new T.PlaneGeometry(2, 2), postMat);
    postScene.add(postQuad);

    const S = {
      mesh: null, geo: null, tri: 0,
      yaw: 45, pitch: 30, zoom: 2, persp: 0,
      ppm: 8, span: 20, centerY: 0, palette: 'qingya', blockPx: 0,
      bx: 10, by: 5, bz: 10,
      // 屏幕平移：单位是「半视宽的倍数」，1 = 画面整宽
      panX: 0, panY: 0,
      fit: { x0: -10, x1: 10, y0: 0, y1: 10, z0: -10, z1: 10 },
      running: false, raf: 0, dirty: true,
      w: 1, h: 1, rtW: 1, rtH: 1, bpx: 1, bpy: 1,
      // 帧率：cap=0 表示不限；fps 是实测值（只统计真正画出来的帧）
      cap: 120, fps: 0, nextT: 0, frames: 0, fpsT0: 0, onFps: null
    };

    function dirVec(yaw, pitch) {
      // 与出图同一套俯角下限：有地面时 0° 会把地面压成一条线（见 GF.effPitch）
      const th = (yaw * Math.PI) / 180, ph = (GF.effPitch(pitch, S.mesh) * Math.PI) / 180;
      return _d.set(Math.sin(th) * Math.cos(ph), Math.sin(ph), Math.cos(th) * Math.cos(ph));
    }
    // 每帧复用的向量：120fps 下别每帧 new
    const _d = new T.Vector3(), _fwd = new T.Vector3(), _right = new T.Vector3(),
      _upc = new T.Vector3(), _c = new T.Vector3(), _WUP = new T.Vector3(0, 1, 0),
      _target = new T.Vector3(), _e = { u: 0, v: 0 };

    // 把包围盒 8 个角投影到相机平面，得到当前朝向下真正占屏的半宽/半高。
    // 这样「zoom=2」就是「正好装下」的取景，转任何角度都不会忽大忽小。
    function fitExtent() {
      const d = dirVec(S.yaw, S.pitch);
      _fwd.copy(d).multiplyScalar(-1);
      // 俯角逼近 90° 时 fwd 与世界上向量平行，叉积退化成 0 向量。
      // 原来用固定 (1,0,0) 兜底，等于在最高俯角悄悄把相机横滚了一下：
      // 取景的横/竖半宽换了一套基准，画面上就是「89->90 突然放大」。
      // 右向量的极限就是 (cosθ,0,-sinθ)，直接按 yaw 取，与 89.99° 完全连续。
      {
        const th = (S.yaw * Math.PI) / 180;
        _right.set(Math.cos(th), 0, -Math.sin(th));
      }
      _right.normalize();
      _upc.crossVectors(_right, _fwd).normalize();
      let maxU = 0, maxV = 0;
      const cx0 = S.fit.x0, cx1 = S.fit.x1, cy0 = S.fit.y0 - S.centerY, cy1 = S.fit.y1 - S.centerY,
        cz0 = S.fit.z0, cz1 = S.fit.z1;
      for (let sx = 0; sx < 2; sx++) {
        for (let sy = 0; sy < 2; sy++) {
          for (let sz = 0; sz < 2; sz++) {
            _c.set(sx ? cx1 : cx0, sy ? cy1 : cy0, sz ? cz1 : cz0);
            const u = Math.abs(_c.dot(_right));
            const v = Math.abs(_c.dot(_upc));
            if (u > maxU) maxU = u;
            if (v > maxV) maxV = v;
          }
        }
      }
      _e.u = maxU; _e.v = maxV;
      return _e;
    }

    function look() {
      const target = _target.set(0, S.centerY, 0);
      const d = dirVec(S.yaw, S.pitch);
      const e = fitExtent();
      // 平移：沿相机右/上方向把「看哪里」挪开，画面就整体平移（相机不动、目标点动）
      const shiftTarget = (halfW, halfH) => {
        if (!S.panX && !S.panY) return;
        target.addScaledVector(_right, S.panX * halfW).addScaledVector(_upc, S.panY * halfH);
      };
      const view = 1.06 * (2 / Math.max(0.2, S.zoom)); // zoom=2 → 1.06 倍余量正好装下
      const aspect = S.w / S.h;
      const usePersp = S.persp > 0.001;
      if (usePersp) {
        const fov = 11 + 34 * S.persp;
        const halfV = Math.max(e.v, e.u / aspect) * view;
        const dist = (halfV / Math.tan((fov * Math.PI) / 360)) * 1.02;
        // 近远裁面贴着包围球收紧：原来 0.1 / 10000 把 24 位深度的精度几乎全浪费，
        // 城里大量同高共面的贴面（城内地面 / 地板 / 街道）会深度打架，看到的就是闪烁
        shiftTarget(halfV * aspect, halfV);
        const R = Math.sqrt(S.bx * S.bx + S.by * S.by + S.bz * S.bz);
        persp.near = Math.max(0.5, dist - R * 1.6);
        persp.far = dist + R * 1.6 + 10;
        persp.fov = fov;
        persp.aspect = aspect;
        persp.position.copy(target).addScaledVector(d, dist);
        persp.lookAt(target);
        persp.updateProjectionMatrix();
        return persp;
      }
      const half = Math.max(e.v, e.u / aspect) * view;
      shiftTarget(half * aspect, half);
      ortho.left = -half * aspect; ortho.right = half * aspect;
      ortho.top = half; ortho.bottom = -half;
      {
        // 近远裁面必须跟着相机距离走。原来按 R 算 far（R*4+20），塔这种细高件
        // span 31m → 相机退到 93m，far 却只有 90m，模型的远端直接被远裁面切掉，
        // 于是五层塔只剩中间一坨（看着像叠罗汉的灯笼）。改成 dist ± R*1.8。
        const R = Math.sqrt(S.bx * S.bx + S.by * S.by + S.bz * S.bz);
        const dist = Math.max(S.span * 3, 30);
        ortho.near = Math.max(0.5, dist - R * 1.8);
        ortho.far = dist + R * 1.8 + 10;
        ortho.position.copy(target).addScaledVector(d, dist);
      }
      ortho.lookAt(target);
      ortho.updateProjectionMatrix();
      return ortho;
    }

    function rtSize() {
      // RT 尺寸必须「反算成画布宽的整数等分」，这是缩放不跳的关键：
      // 放大倍率一旦不是整数，最近邻采样会让块宽在 3px/4px 之间来回跳（闪烁）；
      // 而在 frame() 里用 ceil(画布宽/RT宽) 取整数倍，虽然块宽整齐，倍率却会随
      // RT 宽连续变化在 1.0~2.0 之间爬 —— 跨过整数阈值就从 1.99 掉回 1.0，
      // 画面上就是「滚轮滚到一半，整幅画突然缩小一半」。所以倍率得由这里定：
      // 先取整「一块占几个设备像素」，再由它反算 RT 宽 = 画布宽 / 块宽，倍率恒≈1。
      if (S.blockPx > 0) {
        // 块口径：画面像素块固定 n 个 CSS 像素（城池这种大场面用这个口径）
        // 用 ceil 而不是 round：保证每个块正好 n 个像素铺满画布，多出来的 1px 裁掉，
        // 否则 1154/3=384.7 这种非整除会让块宽在 2~3px 之间反复跳（也就是“闪烁”）
        let rw = Math.ceil(S.w / S.blockPx);
        let rh = Math.ceil(S.h / S.blockPx);
        rw = Math.max(48, Math.min(S.w, rw));
        rh = Math.max(40, Math.min(S.h, rh));
        S.bpx = Math.max(1, Math.round(S.w / rw));
        S.bpy = Math.max(1, Math.round(S.h / rh));
        return [rw, rh];
      }
      // 密度口径：按「每米多少像素」算期望 RT 宽，和出图口径同一把尺（单体古建用这个口径）
      let want = S.span * Math.max(0.5, S.ppm) * (Math.max(0.2, S.zoom) / 2);
      want = Math.max(24, Math.min(S.w, want));
      // 一块占几个设备像素，取整后反算 RT 宽 = 画布宽 / 块宽（向上取整，宁可多裁不到一块）
      let bpx = Math.max(1, Math.round(S.w / want));
      let rw = Math.ceil(S.w / bpx);
      rw = Math.max(24, Math.min(S.w, rw));
      bpx = Math.max(1, Math.ceil(S.w / rw));
      // 高度按画幅比例反算：像素块保持方形，画面不会被拉伸
      let rh = Math.round(rw * (S.h / S.w));
      rh = Math.max(20, Math.min(S.h, rh));
      S.bpx = bpx;
      S.bpy = Math.max(1, Math.ceil(S.h / rh));
      return [rw, rh];
    }

    function ensureRT() {
      const [rw, rh] = rtSize();
      if (rt && S.rtW === rw && S.rtH === rh) return;
      if (rt) rt.dispose();
      rt = new T.WebGLRenderTarget(rw, rh, {
        minFilter: T.NearestFilter, magFilter: T.NearestFilter,
        depthBuffer: true, stencilBuffer: false
      });
      rt.texture.colorSpace = T.LinearSRGBColorSpace;
      postMat.map = rt.texture;
      postMat.needsUpdate = true;
      S.rtW = rw; S.rtH = rh;
    }

    function frame(now) {
      S.raf = 0;
      if (!S.running) return;
      S.raf = requestAnimationFrame(frame);
      if (!S.geo || !rt) return;
      now = typeof now === 'number' ? now : performance.now();
      // 帧率上限：按时间戳排期，掉帧后不累积欠账（否则切换上限会连着补画好几帧）
      if (S.cap > 0) {
        const gap = 1000 / S.cap;
        if (!S.nextT) S.nextT = now;
        if (now < S.nextT - 0.4) return;
        S.nextT += gap;
        if (S.nextT < now) S.nextT = now + gap;
      } else {
        S.nextT = 0;
      }
      // 放大用精确整数倍：RT 尺寸已经在 rtSize() 里按「画布宽 / 整数块」反算好，
      // 这里直接乘回去，比例恒≈1（多出来的不到一块裁掉），块宽永远是整数，
      // 不会出现「倍率连续爬升、跨阈值突然掉回 1.0」那种大小跳变
      const px = S.bpx || 1, py = S.bpy || 1;
      postQuad.scale.set((S.rtW * px) / S.w, (S.rtH * py) / S.h, 1);
      renderer.setRenderTarget(rt);
      renderer.render(scene, look());
      renderer.setRenderTarget(null);
      renderer.render(postScene, postCam);
      // 实测帧率：只数真正画出来的帧，600ms 一个窗口，取整后再回调，避免每帧刷 DOM
      S.frames++;
      if (!S.fpsT0) S.fpsT0 = now;
      else if (now - S.fpsT0 >= 600) {
        const f = Math.round((S.frames * 1000) / (now - S.fpsT0));
        S.frames = 0; S.fpsT0 = now;
        if (f !== S.fps) { S.fps = f; if (S.onFps) S.onFps(f); }
      }
    }

    function request() { if (S.running && !S.raf) S.raf = requestAnimationFrame(frame); }

    const api = {
      state: S,
      mount(w, h) { this.resize(w, h); },
      resize(w, h) {
        S.w = Math.max(2, Math.round(w));
        S.h = Math.max(2, Math.round(h));
        renderer.setSize(S.w, S.h, false);
        canvasEl.style.width = S.w + 'px';
        canvasEl.style.height = S.h + 'px';
        ensureRT();
        request();
      },
      setMesh(mesh) {
        if (S.geo) { S.geo.dispose(); S.geo = null; }
        if (S.meshObj) { root.remove(S.meshObj); S.meshObj = null; }
        const conv = GF.viewerConvert(mesh, { palette: S.palette });
        const bb = conv.geometry.boundingBox;
        // 居中：XZ 平移到原点、底面对齐 y=0
        const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
        conv.geometry.translate(-cx, -bb.min.y, -cz);
        conv.geometry.computeBoundingBox();
        const b2 = conv.geometry.boundingBox;
        S.span = Math.max(b2.max.x - b2.min.x, b2.max.z - b2.min.z, (b2.max.y - b2.min.y) * 1.4, 4);
        S.centerY = (b2.max.y - b2.min.y) / 2;
        // 取景范围优先用「地面占地」而不是全顶点包围盒：城市网格里护城河/投影之类的东西
        // 会把包围盒撑大一圈，用全包围盒取景会让主体缩在中间一小块。
        const gb = (typeof mesh.bounds === 'function') ? mesh.bounds('ground') : null;
        const pad = 1.16;
        S.bx = gb ? Math.max(1, (gb.x1 - gb.x0) / 2) * pad : (b2.max.x - b2.min.x) / 2 * pad;
        S.bz = gb ? Math.max(1, (gb.z1 - gb.z0) / 2) * pad : (b2.max.z - b2.min.z) / 2 * pad;
        S.by = (b2.max.y - b2.min.y) / 2 * pad;
        // 取景框：XZ 用真实占地（城池用 ground，避免护城河把主体缩小），Y 用真实高度
        const fx0 = gb ? gb.x0 - cx : b2.min.x, fx1 = gb ? gb.x1 - cx : b2.max.x;
        const fz0 = gb ? gb.z0 - cz : b2.min.z, fz1 = gb ? gb.z1 - cz : b2.max.z;
        S.fit = {
          x0: fx0, x1: fx1, z0: fz0, z1: fz1,
          y0: b2.min.y, y1: b2.max.y
        };
        S.centerY = (b2.min.y + b2.max.y) / 2;
        S.geo = conv.geometry;
        S.tri = conv.tri;
        S.mesh = mesh;
        const mo = new T.Mesh(conv.geometry, mat);
        mo.frustumCulled = false;
        root.add(mo);
        S.meshObj = mo;
        // 栅格固定 200m / 200 格 = 1m，和 2D 画布的 1m 栅格同尺度
        request();
        return conv;
      },
      setPalette(key, skipRebuild) {
        const changed = S.palette !== key;
        S.palette = key;
        try { renderer.setClearColor(new T.Color(GF.palette(key).bg), 1); } catch (e) {}
        if (changed && !skipRebuild && S.mesh) this.setMesh(S.mesh);
        request();
      },
      setYaw(v) { S.yaw = v; request(); },
      setPitch(v) { S.pitch = Math.max(0, Math.min(90, v)); request(); },
      setZoom(v) { S.zoom = Math.max(0.3, Math.min(10, v)); ensureRT(); request(); },
      setPan(x, y) { S.panX = x || 0; S.panY = y || 0; request(); },
      setPersp(v) { S.persp = Math.max(0, Math.min(1, v)); request(); },
      setPpm(v) { S.ppm = Math.max(1, v); S.blockPx = 0; ensureRT(); request(); },
      setBlock(px) { S.blockPx = Math.max(0, px); ensureRT(); request(); },
      setCap(v) {
        S.cap = Math.max(0, Number(v) || 0);
        S.nextT = 0; S.frames = 0; S.fpsT0 = 0;
        request();
      },
      setGrid(on) { grid.visible = !!on; request(); },
      start() {
        if (S.running) return;
        S.running = true;
        if (!rt) ensureRT();
        request();
      },
      stop() {
        S.running = false;
        if (S.raf) { cancelAnimationFrame(S.raf); S.raf = 0; }
      },
      isRunning() { return S.running; },
      draw() { request(); },
      dispose() {
        this.stop();
        if (S.geo) S.geo.dispose();
        mat.dispose();
        if (rt) rt.dispose();
        renderer.dispose();
      }
    };
    return api;
  };
})(window);













