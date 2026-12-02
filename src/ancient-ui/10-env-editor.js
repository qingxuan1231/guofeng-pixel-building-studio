'use strict';
  /* ------------------------------ 组件条 ------------------------------ */
  // 键位提示上方的一条组件选取条：把组件直接拖进画面落位（数量不再由配方写死），
  // 落位后即选中、画面上打高亮环，面板里可调高度 / 旋转 / 大小，也可删除。
  const COMPONENTS = [
    { g: '树', k: 'pine', t: '松' }, { g: '树', k: 'plum', t: '梅' }, { g: '树', k: 'bamboo', t: '竹' },
    { g: '树', k: 'willow', t: '柳' }, { g: '树', k: 'maple', t: '枫' }, { g: '树', k: 'gingko', t: '银杏' },
    { g: '树', k: 'leaf', t: '阔叶' }, { g: '树', k: 'misc', t: '杂树' }, { g: '树', k: 'banana', t: '芭蕉' },
    { g: '石', k: 'taihu', t: '太湖石' }, { g: '石', k: 'qianshi', t: '千层石' },
    { g: '陈设', k: 'stonelamp', t: '石灯' }, { g: '陈设', k: 'well', t: '井' },
    { g: '陈设', k: 'stele', t: '碑' }, { g: '陈设', k: 'bell', t: '钟' },
    { g: '陈设', k: 'drum', t: '鼓' }, { g: '陈设', k: 'penjing', t: '盆景' },
    { g: '陈设', k: 'tiema', t: '拴马桩' }, { g: '陈设', k: 'table', t: '石桌' },
    { g: '陈设', k: 'stool', t: '石凳' }, { g: '陈设', k: 'banner', t: '幡' }
  ];
  const COMP_GROUPS = ['树', '石', '陈设'];
  // 组件编辑面板看到的是两段合起来的清单：预设自带件（env.auto，首次构建时由 trees / rocks / props 展开）
  // 在前，组件条新落进来的自由件（env.items）在后；数组里存的是对象引用，改一处直接落到配方上。
  function envItems() {
    const e = state.recipe.env;
    // 只读合并，绝不回写：switch 配方的 build 前置校验若把 auto 从 null 写成 [],
    // environment() 会误判「已展开」而跳过配方自带件→切完配方树/石/陈设全丢。
    const auto = Array.isArray(e.auto) ? e.auto : [];
    const items = Array.isArray(e.items) ? e.items : [];
    return auto.concat(items);
  }
  function autoCount() {
    const e = state.recipe.env;
    return Array.isArray(e.auto) ? e.auto.length : 0;
  }
  // 按合并视图里的序号删一件，回写到它所属的那段
  function removeEnvItem(idx) {
    const e = state.recipe.env;
    const n = autoCount();
    if (idx < n) e.auto.splice(idx, 1);
    else e.items.splice(idx - n, 1);
  }
  function compLabel(k) {
    const c = COMPONENTS.filter((x) => x.k === k)[0];
    return c ? c.t : k;
  }

  // 两套栏共用一个位置：用一个「切换类型」按钮在 陈设组件 ⇄ 建筑本体 之间换，
  // 换过去时清掉另一套的选中，面板也跟着换，任何时候只有一套栏和一套编辑器在场。
  function setBarMode(m) {
    state.barMode = m;
    state.selItem = null;
    state.selPart = null;
    bldSel = null;
    buildCompBar();
    buildBldBar();
    paintCompPanel();
    paintBldPanel();
    draw();
  }
  function modeBtn(target, label) {
    const b = document.createElement('button');
    b.className = 'comp-chip comp-mode';
    b.textContent = '⇄ 切换到' + label;
    b.title = '在「陈设组件」与「建筑本体」两套选择栏之间切换';
    b.addEventListener('click', () => setBarMode(target));
    return b;
  }

  function buildCompBar() {
    const bar = $('#compBar');
    if (!bar) return;
    if (state.barMode === 'bld') { bar.style.display = 'none'; return; }
    bar.style.display = '';
    bar.innerHTML = '';
    bar.appendChild(modeBtn('bld', '建筑本体'));
    // 组件条「树 / 石 / 陈设」三类切换：同一时间只展示一类，点选中的类高亮
    const tabs = document.createElement('div');
    tabs.className = 'comp-tabs';
    COMP_GROUPS.forEach((g) => {
      const tb = document.createElement('button');
      tb.className = 'comp-chip comp-tab' + (state.compGroup === g ? ' on' : '');
      tb.textContent = g;
      tb.addEventListener('click', () => {
        state.compGroup = g;
        buildCompBar();
      });
      tabs.appendChild(tb);
    });
    bar.appendChild(tabs);
    // 只渲染当前激活类别下的组件卡
    COMPONENTS.filter((c) => c.g === state.compGroup).forEach((c) => {
      const chip = document.createElement('button');
      chip.className = 'comp-chip';
      chip.dataset.k = c.k;
      chip.draggable = true;
      // 同一款在配方里已有几件（预设展开件 + 自由件）：有就上角标，一眼知道配方自带 / 已放几件
      const n = envItems().filter((it) => it.k === c.k).length;
      chip.innerHTML = c.t + (n ? ' <i class="cb-n">' + n + '</i>' : '');
      chip.title = '按住拖进画面即可落一件' + c.t + '；不方便拖时点一下也会落在画面中心'
        + (n ? '（当前已有 ' + n + ' 件，编辑面板里可分别选中调整）' : '');
      chip.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/gf-comp', c.k);
        e.dataTransfer.effectAllowed = 'copy';
        bar.classList.add('dragging');
      });
      chip.addEventListener('dragend', () => bar.classList.remove('dragging'));
      // 点一下＝落在画面中心（不依赖 HTML5 拖拽，触控板 / 触屏也能用）
      chip.addEventListener('click', () => {
        // 落点按画布实测矩形算（画布是居中偏移的，用外框会把落点带偏）；
        // 取中轴偏下一点，落在建筑前方的场地上，不会直接插进屋顶里
        const rr = canvas.getBoundingClientRect();
        addItem(c.k, rr.left + rr.width * 0.5, rr.top + rr.height * 0.72);
      });
      bar.appendChild(chip);
    });
  }

  function addItem(k, clientX, clientY) {
    const p = framePt(clientX, clientY);
    const w = unproj(p.fx, p.fy);
    const env = state.recipe.env;
    if (!Array.isArray(env.items)) env.items = [];
    // 新增件只进 env.items，预设件仍留在 env.auto，两段在面板里合起来排
    env.items.push({ k, x: +w.x.toFixed(2), z: +w.z.toFixed(2), y: 0, rot: 0, s: 1 });
    state.selItem = autoCount() + env.items.length - 1;
    state.mesh = GF.build(state.recipe, { ppm: state.recipe.render.ppm });
    state.moves = state.mesh.moves || [];
    state.frame = GF.render(state.mesh, previewOpts());
    draw();
    paintCompPanel();
    setStat('已落位：' + compLabel(k) + '（共 ' + (autoCount() + env.items.length) + ' 件）· 拖动可移位，面板可调高度 / 旋转');
  }

  // 组件在合并网格里的定位键：预设件是 'auto<i>'，自由件是 'item<i>'（见 environment() 的 renderEntry）
  function itemMeshKey(i) {
    const n = autoCount();
    return i < n ? 'auto' + i : 'item' + (i - n);
  }
  // 这一件在世界里的真实包围盒（取自合并网格里它自己的三角区间）。
  // 拾取改成「点在它投影轮廓里才算点中」，不再靠画面上一个看不见的锚点 + 固定半径，
  // 所以鼠标离开物件就不会选中它。
  function itemBox(key) {
    const m = state.mesh;
    if (!m || !m.pos || !m._mo) return null;
    m._boxCache = m._boxCache || {};
    if (key in m._boxCache) return m._boxCache[key];
    const r = m._mo[key];
    if (!r) { m._boxCache[key] = null; return null; }
    const pos = m.pos;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let t = r[0]; t < r[1]; t++) {
      const o = t * 9;
      for (let v = 0; v < 3; v++) {
        const px = pos[o + v * 3], py = pos[o + v * 3 + 1], pz = pos[o + v * 3 + 2];
        if (px < x0) x0 = px; if (px > x1) x1 = px;
        if (py < y0) y0 = py; if (py > y1) y1 = py;
        if (pz < z0) z0 = pz; if (pz > z1) z1 = pz;
      }
    }
    const bb = isFinite(x0) ? { x0, x1, y0, y1, z0, z1 } : null;
    m._boxCache[key] = bb;
    return bb;
  }
  // 世界包围盒 → 屏幕轮廓（底面四角 + 顶面四角），和单体拾取同一套算法
  function boxPoly(bb, f) {
    const ppm = f.map.ppm;
    const corners = [[bb.x0, bb.z0], [bb.x1, bb.z0], [bb.x1, bb.z1], [bb.x0, bb.z1]];
    const bottom = corners.map(([x, z]) => { const q = projWorld(x, z); return { x: q.fx, y: q.fy }; });
    const topY = Math.max(0.25, bb.y1);
    const top = corners.map(([x, z]) => { const q = projWorld(x, z); return { x: q.fx, y: q.fy - topY * ppm }; });
    return bottom.concat(top.slice().reverse());
  }
  function polyArea(poly) {
    let a = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
    return Math.abs(a) / 2;
  }
  // ---- 精确拾取：把每件组件的三角面按当前相机投影画成一张「编号图」，
  // 点哪个像素就选中「画在那个像素上的那件」，和画面上看到的重合。
  // 包围盒 / 凸包都只是近似的剪影，树冠、幡、石灯的包围盒里有大片空气，
  // 点那点空气也会中——所以改成按真实三角面覆盖判定。
  // 图挂在 mesh 对象上（重建就是新 mesh，缓存自然失效），第一次点击时才画，拖滑条不受影响。
  const PICK_MAX = 640;
  function pickMask() {
    const m = state.mesh, f = state.frame;
    if (!m || !m.pos || !m._mo || !f || !f.map) return null;
    const mp = f.map;
    // 投影一改（转角度 / 滚轮缩放 / 拖滑条），这张图就作废。
    // 之前只按网格缓存，转完视角再用旧图，就会出现「点物体中心不中、点它原来的位置反而中」。
    const sig = [f.w, f.h, mp.ppm, mp.ox, mp.oy, mp.right[0], mp.right[2],
      mp.up[0], mp.up[1], mp.up[2], mp.persp || 0, mp.camD || 0, m.triCount, m.geoV || 0].join('~');
    if (m._pick && m._pick.sig === sig) return m._pick;
    const s = Math.min(1, PICK_MAX / Math.max(f.w, f.h));
    const w = Math.max(4, Math.round(f.w * s)), h = Math.max(4, Math.round(f.h * s));
    const ppm = mp.ppm * s, ox = mp.ox * s, oy = mp.oy * s;
    const view = mp.view || null;
    const ids = new Int16Array(w * h).fill(-1);
    const ids2 = new Int16Array(w * h).fill(-1);   // 被挡到一格不剩的组件：退回无遮挡剪影，免得变成死件
    const zz = new Float32Array(w * h).fill(-Infinity);  // 渲染器里 z 越大越靠前
    const keys = [];
    const pos = m.pos;
    const EPS = 0.55;
    function raster(r0, r1, id, anyDepth) {
      for (let t = r0; t < r1; t++) {
        const o = t * 9;
        const vx0 = pos[o], vy0 = pos[o + 1], vz0 = pos[o + 2];
        const vx1 = pos[o + 3], vy1 = pos[o + 4], vz1 = pos[o + 5];
        const vx2 = pos[o + 6], vy2 = pos[o + 7], vz2 = pos[o + 8];
        const k0 = perspKAt(mp, vx0, vy0, vz0), k1 = perspKAt(mp, vx1, vy1, vz1), k2 = perspKAt(mp, vx2, vy2, vz2);
        const A0 = (vx0 * mp.right[0] + vz0 * mp.right[2]) * k0 * ppm + ox;
        const A1 = -((vx0 * mp.up[0] + vy0 * mp.up[1] + vz0 * mp.up[2]) * k0) * ppm + oy;
        const B0 = (vx1 * mp.right[0] + vz1 * mp.right[2]) * k1 * ppm + ox;
        const B1 = -((vx1 * mp.up[0] + vy1 * mp.up[1] + vz1 * mp.up[2]) * k1) * ppm + oy;
        const C0 = (vx2 * mp.right[0] + vz2 * mp.right[2]) * k2 * ppm + ox;
        const C1 = -((vx2 * mp.up[0] + vy2 * mp.up[1] + vz2 * mp.up[2]) * k2) * ppm + oy;
        const x0 = Math.floor(Math.min(A0, B0, C0) - 0.6), x1 = Math.ceil(Math.max(A0, B0, C0) + 0.6);
        const y0 = Math.floor(Math.min(A1, B1, C1) - 0.6), y1 = Math.ceil(Math.max(A1, B1, C1) + 0.6);
        if (x1 < 0 || y1 < 0 || x0 > w - 1 || y0 > h - 1) continue;
        const cx0 = Math.max(0, x0), cx1 = Math.min(w - 1, x1);
        const cy0 = Math.max(0, y0), cy1 = Math.min(h - 1, y1);
        const z0 = view ? vx0 * view[0] + vy0 * view[1] + vz0 * view[2] : 0;
        const z1 = view ? vx1 * view[0] + vy1 * view[1] + vz1 * view[2] : 0;
        const z2 = view ? vx2 * view[0] + vy2 * view[1] + vz2 * view[2] : 0;
        const dAvg = (z0 + z1 + z2) / 3;
        const area = (B0 - A0) * (C1 - A1) - (B1 - A1) * (C0 - A0);
        if (Math.abs(area) < 1e-9) {
          const ix = Math.round(A0), iy = Math.round(A1);
          if (ix >= cx0 && ix <= cx1 && iy >= cy0 && iy <= cy1) {
            const q = iy * w + ix;
            if (anyDepth) { if (ids2[q] < 0) ids2[q] = id; }
            else if (dAvg > zz[q] + 1e-4) { zz[q] = dAvg; ids[q] = id; }
          }
          continue;
        }
        const sg = area >= 0 ? 1 : -1;
        const l0 = Math.hypot(C0 - B0, C1 - B1) || 1;
        const l1 = Math.hypot(A0 - C0, A1 - C1) || 1;
        const l2 = Math.hypot(B0 - A0, B1 - A1) || 1;
        for (let y = cy0; y <= cy1; y++) {
          for (let x = cx0; x <= cx1; x++) {
            const px = x + 0.5, py = y + 0.5;
            const w0 = ((C0 - B0) * (py - B1) - (C1 - B1) * (px - B0)) / l0;
            const w1 = ((A0 - C0) * (py - C1) - (A1 - C1) * (px - C0)) / l1;
            const w2 = ((B0 - A0) * (py - A1) - (B1 - A1) * (px - A0)) / l2;
            if (sg * w0 < -EPS || sg * w1 < -EPS || sg * w2 < -EPS) continue;
            const q = y * w + x;
            if (anyDepth) { if (ids2[q] < 0) ids2[q] = id; continue; }
            // 深度按像素在三角形内插值：171m 的大地块面若用平均值比较，会把远端本在前面的树石整片误判为被挡
            const wl0 = w0 * l0, wl1 = w1 * l1, wl2 = w2 * l2;
            const wsum = wl0 + wl1 + wl2;
            const zc = wsum > 1e-9 ? (wl0 * z0 + wl1 * z1 + wl2 * z2) / wsum : dAvg;
            if (zc > zz[q] + 1e-4) { zz[q] = zc; ids[q] = id; }
          }
        }
      }
    }
    const tItem = new Int16Array(m.triCount).fill(-1);
    const ranges = [];
    envItems().forEach((it, i) => {
      const key = itemMeshKey(i);
      const r = m._mo[key];
      if (!r) return;
      ranges.push({ r, id: keys.push(key) - 1 });
    });
    for (const g of ranges) for (let t = g.r[0]; t < g.r[1]; t++) tItem[t] = g.id;
    // 先让非组件的墙面/屋顶/地面占格：它们挡在前面时，后面那件不该被点中
    for (let t = 0; t < m.triCount; t++) if (tItem[t] < 0) raster(t, t + 1, -1, false);
    for (const g of ranges) raster(g.r[0], g.r[1], g.id, false);
    // 被挡到一格不剩的组件：再画一遍不看遮挡，落在空格里，别让它们变成死件
    const seen = new Uint8Array(keys.length);
    for (let q = 0; q < ids.length; q++) if (ids[q] >= 0) seen[ids[q]] = 1;
    for (const g of ranges) if (!seen[g.id]) raster(g.r[0], g.r[1], g.id, true);
    m._pick = { sig, s, w, h, ids, ids2, keys };
    return m._pick;
  }  // 取鼠标落点下面那一件（3×3 邻域兜一点手抖，不外扩）
  function pickKey(fx, fy) {
    const pm = pickMask();
    if (!pm) return null;
    const mx = Math.floor(fx * pm.s), my = Math.floor(fy * pm.s);
    const offs = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
    for (const [dx, dy] of offs) {
      const x = mx + dx, y = my + dy;
      if (x < 0 || y < 0 || x >= pm.w || y >= pm.h) continue;
      const id = pm.ids[y * pm.w + x];
      if (id >= 0) return pm.keys[id];
    }
    for (const [dx, dy] of offs) {
      const x = mx + dx, y = my + dy;
      if (x < 0 || y < 0 || x >= pm.w || y >= pm.h) continue;
      const id = pm.ids2[y * pm.w + x];
      if (id >= 0) return pm.keys[id];
    }
    return null;
  }
  function itemIndexByKey(key) {
    if (!key) return -1;
    const n = autoCount();
    if (key.slice(0, 4) === 'auto') { const i = +key.slice(4); return i >= 0 && i < n ? i : -1; }
    if (key.slice(0, 4) === 'item') { const i = +key.slice(4); return i >= 0 ? n + i : -1; }
    return -1;
  }
  function pickItem(clientX, clientY) {
    // 建筑编辑模式下画布归建筑段，环境件一概不拾取，免得点空处选中一棵树
    if (state.barMode !== 'env') return -1;
    const f = state.frame;
    if (!f) return -1;
    const items = envItems();
    if (!items.length) return -1;
    const p = framePt(clientX, clientY);
    // 正片：鼠标底下那个像素画的是哪一件，就是哪一件
    const hit = pickKey(p.fx, p.fy);
    const hitIdx = itemIndexByKey(hit);
    if (hitIdx >= 0 && hitIdx < items.length) return hitIdx;
    // 兜底只给「没有自己的三角区间」的整组构造（水池 / 曲桥）：锚点 + 小半径
    const ppm = f.map.ppm;
    let near = -1, bestD = 1e9;
    items.forEach((it, i) => {
      if (itemBox(itemMeshKey(i))) return;
      const q = projWorld(it.x, it.z);
      const cy = q.fy - ((it.y || 0) + 0.85) * ppm;
      const d = Math.hypot(q.fx - p.fx, cy - p.fy);
      if (d < 16 * (f.w / p.rect.width) && d < bestD) { bestD = d; near = i; }
    });
    return near;
  }

  // 组件可移动范围：场地（地面板）内缩 0.35 m。拖动时夹在这里，选中时在画面上画出虚线框。
  function moveRangeOf() {
    const m = state.mesh;
    let b = null;
    try { if (m && m.bounds) b = m.bounds('ground'); } catch (e) {}
    if (!b || !(b.x1 > b.x0) || !(b.z1 > b.z0)) b = { x0: -9, x1: 9, z0: -9, z1: 9 };
    const ins = 0.35;
    return { x0: b.x0 + ins, x1: b.x1 - ins, z0: b.z0 + ins, z1: b.z1 - ins };
  }
  function clampToRange(x, z, rg) {
    const r = rg || moveRangeOf();
    return [Math.min(r.x1, Math.max(r.x0, x)), Math.min(r.z1, Math.max(r.z0, z))];
  }

  function paintSelection() {
    const f = state.frame;
    if (!f) return;
    const items = envItems();
    const it = state.selItem != null ? items[state.selItem] : null;
    if (!it) return;
    const q = projWorld(it.x, it.z);
    const yy = q.fy - ((it.y || 0) + 0.95) * f.map.ppm;
    const s = selScale();
    // 位图像素锚点 → 覆盖层屏幕坐标
    const X = (v) => v * s, Y = (v) => v * s;
    const g = selRow;
    // 装饰尺寸直接按屏幕像素给定，覆盖层 1:1 不缩放，圆环/名字永远清晰
    const rad = 38;
    g.save();
    // 外圈：白色描边垫底，金色虚线压在上面，深浅背景都看得见
    g.lineWidth = 3.5;
    g.strokeStyle = 'rgba(255,253,243,.92)';
    g.beginPath();
    g.arc(X(q.fx), Y(yy), rad + 3, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 2.5;
    g.strokeStyle = '#c9962e';
    g.setLineDash([11, 7]);
    g.beginPath();
    g.arc(X(q.fx), Y(yy), rad + 3, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
    // 四角对焦框：对准物件，比单圈更明确
    const cs = rad * 0.86;
    g.strokeStyle = '#c9962e';
    g.lineWidth = 2;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const cx0 = X(q.fx) + sx * cs, cy0 = Y(yy) + sy * cs;
        g.beginPath();
        g.moveTo(cx0, cy0 - sy * cs * 0.34);
        g.lineTo(cx0, cy0);
        g.lineTo(cx0 - sx * cs * 0.34, cy0);
        g.stroke();
      }
    }
    // 名称牌：白底 + 金边 + 金字，压在选中件正上方
    const label = compLabel(it.k);
    g.font = '600 16px ui-sans-serif, system-ui, sans-serif';
    const tw = g.measureText(label).width;
    const bw = tw + 30, bh = 27;
    const bx = X(q.fx) - bw / 2, by = Y(yy) - rad - 38;
    g.fillStyle = '#fffdf3';
    g.strokeStyle = '#c9962e';
    g.lineWidth = 1.8;
    g.beginPath();
    if (g.roundRect) { g.roundRect(bx, by, bw, bh, 8); } else { g.rect(bx, by, bw, bh); }
    g.fill();
    g.stroke();
    g.fillStyle = '#8a5a18';
    g.fillText(label, bx + 15, by + 19);
    // 指示小三角：从牌子指向物件
    g.fillStyle = '#c9962e';
    g.beginPath();
    g.moveTo(X(q.fx) - 6, by + bh);
    g.lineTo(X(q.fx) + 6, by + bh);
    g.lineTo(X(q.fx), by + bh + 8);
    g.closePath();
    g.fill();
    // 可移动范围：整片可落位的场地，虚线框 + 角点，拖动时不会被拖出这块地
    (function () {
      const rg = moveRangeOf();
      const cs = [[rg.x0, rg.z0], [rg.x1, rg.z0], [rg.x1, rg.z1], [rg.x0, rg.z1]];
      const pts = cs.map((c) => { const q2 = projWorld(c[0], c[1]); return [X(q2.fx), Y(q2.fy)]; });
      g.lineWidth = 1.6;
      g.strokeStyle = 'rgba(201,150,46,.8)';
      g.setLineDash([9, 6]);
      g.beginPath();
      pts.forEach((p, i) => { if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); });
      g.lineTo(pts[0][0], pts[0][1]);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = 'rgba(201,150,46,.9)';
      for (const p of pts) { g.fillRect(p[0] - 2.5, p[1] - 2.5, 5, 5); }
      g.font = '600 13px ui-sans-serif, system-ui, sans-serif';
      g.fillStyle = 'rgba(122,78,20,.92)';
      g.fillText('可移动范围 ' + Math.round(rg.x1 - rg.x0) + '×' + Math.round(rg.z1 - rg.z0) + 'm',
        pts[3][0] + 6, pts[3][1] - 8);
    })();
    // 落点：地面上的十字 + 半透明影圈，说明它踩在哪
    g.fillStyle = 'rgba(201,150,46,.18)';
    g.beginPath();
    g.ellipse(X(q.fx), Y(q.fy), rad * 0.62, rad * 0.26, 0, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(201,150,46,.95)';
    g.lineWidth = 1.8;
    g.beginPath();
    g.moveTo(X(q.fx) - 8, Y(q.fy)); g.lineTo(X(q.fx) + 8, Y(q.fy));
    g.moveTo(X(q.fx), Y(q.fy) - 8); g.lineTo(X(q.fx), Y(q.fy) + 8);
    g.stroke();
    g.restore();
  }

  function paintCompPanel() {
    const panel = $('#compPanel');
    if (!panel) return;
    // 栏与编辑器同步：建筑模式下这台编辑器整块让位，选建筑那一段时也收起
    if (state.barMode !== 'env' || state.selPart) {
      panel.classList.remove('open');
      return;
    }
    const items = envItems();
    const it = state.selItem != null ? items[state.selItem] : null;
    // 面板常开：没选中时也列出已放物件，滑条置灰，别让人以为功能没做
    panel.classList.add('open');
    // 折叠状态：仅在没有选中物件时保持折叠条；一旦选中某件就自动展开
    if (!it && state.compFold) {
      panel.innerHTML = '<div class="cp-head"><b>组件编辑</b><span class="cp-tip">已收起 · 点右侧按钮展开</span>'
        + '<button class="cp-btn" id="cpUnfold">展开</button></div>';
      const unfold = $('#cpUnfold');
      if (unfold) unfold.addEventListener('click', () => { state.compFold = false; paintCompPanel(); });
      makeDraggable(panel);
      return;
    }
    const head = it
      ? '<div class="cp-head"><b>选中：' + compLabel(it.k) + '</b><span class="cp-tip">虚线框即当前件 · 拖标题可移面板</span>'
        + '<button class="cp-btn" id="cpClose">取消选中</button>'
        + '<button class="cp-btn danger" id="cpDel">删除</button></div>'
      : '<div class="cp-head"><b>组件编辑</b><span class="cp-tip">点画面里的物件即可选中 · 拖标题可移面板</span>'
        + '<button class="cp-btn" id="cpHide">收起</button></div>';
    const seen = {};   // 同一款多件时按出现顺序编号，面板与画布拾取都能对上号
    const list = '<div class="cp-list">' + (items.length
      ? items.map((x, i) => {
        const preset = i < autoCount();
        const nth = (seen[x.k] = (seen[x.k] || 0) + 1);
        const same = items.filter((y) => y.k === x.k).length;
        const tag = compLabel(x.k) + (same > 1 ? ' · ' + nth + '/' + same : '');
        return '<button class="cp-item' + (i === state.selItem ? ' on' : '') + (preset ? ' preset' : '') + '" data-i="' + i + '" title="' + (preset ? '配方自带件' : '新加件') + (same > 1 ? ' · 第 ' + nth + ' / ' + same + ' 件' : '') + '">'
          + tag + (preset ? '' : ' · 新') + '</button>';
      }).join('')
      : '<span class="cp-empty">还没有放置物件：从上面拖一件进来，或直接点组件卡</span>') + '</div>';
    const dis = it ? '' : ' disabled';
    const rows = '<label class="cp-row">高度<input type="range" id="cpY" min="-1" max="3" step="0.05" value="' + (it ? (it.y || 0) : 0) + '"' + dis + '><b id="cpYv">' + (it ? (it.y || 0).toFixed(2) : '—') + '</b></label>'
      + '<label class="cp-row">旋转<input type="range" id="cpR" min="0" max="360" step="5" value="' + (it ? (it.rot || 0) : 0) + '"' + dis + '><b id="cpRv">' + (it ? Math.round(it.rot || 0) + '°' : '—') + '</b></label>'
      + '<label class="cp-row">大小<input type="range" id="cpS" min="0.5" max="1.6" step="0.05" value="' + (it ? (it.s || 1) : 1) + '"' + dis + '><b id="cpSv">' + (it ? (it.s || 1).toFixed(2) : '—') + '</b></label>';
    panel.innerHTML = head + list + rows;
    panel.querySelectorAll('.cp-item').forEach((b) => {
      b.addEventListener('click', () => {
        state.selItem = +b.dataset.i;
        paintCompPanel();
        draw();
      });
    });
    const hide = $('#cpHide');
    if (hide) hide.addEventListener('click', () => { state.compFold = true; paintCompPanel(); });
    makeDraggable(panel);
    if (!it) return;
    bindCompSlider($('#cpY'), (e) => {
      it.y = +e.target.value;
      $('#cpYv').textContent = it.y.toFixed(2);
      compDragRender();
    });
    bindCompSlider($('#cpR'), (e) => {
      it.rot = +e.target.value;
      $('#cpRv').textContent = Math.round(it.rot) + '°';
      compDragRender();
    });
    bindCompSlider($('#cpS'), (e) => {
      it.s = +e.target.value;
      $('#cpSv').textContent = it.s.toFixed(2);
      compDragRender();
    });
    $('#cpDel').addEventListener('click', () => {
      removeEnvItem(state.selItem);
      state.selItem = null;
      rebuild();
      paintCompPanel();
      setStat('已删除该件（余 ' + envItems().length + ' 件）');
    });
    $('#cpClose').addEventListener('click', () => {
      state.selItem = null;
      paintCompPanel();
      draw();
    });
  }