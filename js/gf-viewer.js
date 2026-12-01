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
    const fallback = pal.ramps.stone || [[0.5, 0.5, 0.5], [0.6, 0.6, 0.6], [0.7, 0.7, 0.7]];

    for (let t = 0; t < tri; t++) {
      const i3 = t * 3, i9 = t * 9;
      const nx = mesh.nrm[i3], ny = mesh.nrm[i3 + 1], nz = mesh.nrm[i3 + 2];
      let lam = nx * L[0] + ny * L[1] + nz * L[2];
      if (lam < 0) lam = 0;
      let idx = lam > 0.66 ? 2 : lam > 0.30 ? 1 : 0;
      if (ny < -0.35) idx = 0;
      if (ny > 0.85 && lam > 0.5) idx = 2;

      const ramp = pal.ramps[mesh.mat[t]] || fallback;
      let r = ramp[idx][0], g = ramp[idx][1], b = ramp[idx][2];
      if (grain) {
        // 与原光栅同一套面级颗粒哈希，保证同面同亮
        const ax = mesh.pos[i9] + mesh.pos[i9 + 3] + mesh.pos[i9 + 6];
        const az = mesh.pos[i9 + 2] + mesh.pos[i9 + 5] + mesh.pos[i9 + 8];
        const gx2 = Math.floor(ax * 37), gz2 = Math.floor(az * 53);
        let hs = ((gx2 * 73856093) ^ (gz2 * 19349663)) | 0;
        hs = Math.abs(hs) % 997;
        const k = 1 + ((hs / 997) - 0.5) * 2 * grain;
        r *= k; g *= k; b *= k;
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
    geo.setAttribute('color', new THREE.BufferAttribute(COL, 3));
    geo.computeBoundingBox();
    return { geometry: geo, tri: tri };
  };

  /* ---------- 视图 ---------- */
  GF.Viewer = function (canvasEl) {
    const T = global.THREE;
    if (!T) throw new Error('Three.js 未加载');
    T.ColorManagement.enabled = false;

    const renderer = new T.WebGLRenderer({ canvas: canvasEl, antialias: false, alpha: false });
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = T.LinearSRGBColorSpace;

    const scene = new T.Scene();
    const ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 10000);
    const persp = new T.PerspectiveCamera(30, 1, 0.1, 10000);

    const root = new T.Group();
    scene.add(root);

    const mat = new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide });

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
    postScene.add(new T.Mesh(new T.PlaneGeometry(2, 2), postMat));

    const S = {
      mesh: null, geo: null, tri: 0,
      yaw: 45, pitch: 30, zoom: 2, persp: 0,
      ppm: 8, span: 20, centerY: 0, palette: 'qingya', blockPx: 0,
      bx: 10, by: 5, bz: 10,
      running: false, raf: 0, dirty: true,
      w: 1, h: 1, rtW: 1, rtH: 1
    };

    function dirVec(yaw, pitch) {
      const th = (yaw * Math.PI) / 180, ph = (pitch * Math.PI) / 180;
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
      _right.crossVectors(_fwd, _WUP);
      if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0);
      _right.normalize();
      _upc.crossVectors(_right, _fwd).normalize();
      let maxU = 0, maxV = 0;
      for (let sx = -1; sx <= 1; sx += 2) {
        for (let sy = -1; sy <= 1; sy += 2) {
          for (let sz = -1; sz <= 1; sz += 2) {
            _c.set(sx * S.bx, sy * S.by, sz * S.bz);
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
      const view = 1.06 * (2 / Math.max(0.2, S.zoom)); // zoom=2 → 1.06 倍余量正好装下
      const aspect = S.w / S.h;
      const usePersp = S.persp > 0.001;
      if (usePersp) {
        const fov = 11 + 34 * S.persp;
        const halfV = Math.max(e.v, e.u / aspect) * view;
        const dist = (halfV / Math.tan((fov * Math.PI) / 360)) * 1.02;
        persp.fov = fov;
        persp.aspect = aspect;
        persp.position.copy(target).addScaledVector(d, dist);
        persp.lookAt(target);
        persp.updateProjectionMatrix();
        return persp;
      }
      const half = Math.max(e.v, e.u / aspect) * view;
      ortho.left = -half * aspect; ortho.right = half * aspect;
      ortho.top = half; ortho.bottom = -half;
      ortho.position.copy(target).addScaledVector(d, Math.max(S.span * 3, 30));
      ortho.lookAt(target);
      ortho.updateProjectionMatrix();
      return ortho;
    }

    function rtSize() {
      let rw, rh;
      if (S.blockPx > 0) {
        // 画面像素块固定 n 个 CSS 像素（城池这种大场面用这个口径）
        rw = Math.round(S.w / S.blockPx);
        rh = Math.round(S.h / S.blockPx);
      } else {
        // 按「每米多少像素」算，和出图口径同一把尺（单体古建用这个口径）
        const ppm = Math.max(0.5, S.ppm) * (Math.max(0.2, S.zoom) / 2);
        rw = Math.round(S.span * ppm);
        rh = Math.round(rw * (S.h / S.w));
      }
      rw = Math.max(48, Math.min(S.w, rw));
      rh = Math.max(40, Math.min(S.h, rh));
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

    function frame() {
      S.raf = 0;
      if (!S.running) return;
      S.raf = requestAnimationFrame(frame);
      if (!S.geo || !rt) return;
      renderer.setRenderTarget(rt);
      renderer.render(scene, look());
      renderer.setRenderTarget(null);
      renderer.render(postScene, postCam);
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
        conv.geometry.translate(
          -(bb.min.x + bb.max.x) / 2,
          -bb.min.y,
          -(bb.min.z + bb.max.z) / 2
        );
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
      setPitch(v) { S.pitch = Math.max(4, Math.min(88, v)); request(); },
      setZoom(v) { S.zoom = Math.max(0.3, Math.min(10, v)); ensureRT(); request(); },
      setPersp(v) { S.persp = Math.max(0, Math.min(1, v)); request(); },
      setPpm(v) { S.ppm = Math.max(1, v); S.blockPx = 0; ensureRT(); request(); },
      setBlock(px) { S.blockPx = Math.max(0, px); ensureRT(); request(); },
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


