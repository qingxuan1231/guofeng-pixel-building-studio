'use strict';
  /* ------------------------------ 拖动陈设 ------------------------------ */
  // 渲染器返回正交投影映射（ox/oy/ppm + 相机基向量），据此做屏幕拾取与地面反算
  function framePt(clientX, clientY) {
    const f = state.frame, r = canvas.getBoundingClientRect();
    return { fx: (clientX - r.left) * f.w / r.width, fy: (clientY - r.top) * f.h / r.height, rect: r };
  }
  function perspKAt(m, x, y, z) {
    if (!m || !m.persp || !m.camC || !m.camD) return 1;
    const depth = (x - m.camC[0]) * m.view[0] + (y - m.camC[1]) * m.view[1] + (z - m.camC[2]) * m.view[2];
    return 1 + (m.camD / Math.max(0.4, m.camD - depth) - 1) * m.persp;
  }
  // 地面网格 / 拾取都按当前相机投影；透视时和 3D 顶点用同一个 k 系数
  function projWorld(x, z) {
    const f = state.frame, m = f.map;
    const k = perspKAt(m, x, 0, z);
    const sx = (x * m.right[0] + z * m.right[2]) * k;
    const sy = (x * m.up[0] + z * m.up[2]) * k;
    return { fx: sx * m.ppm + m.ox, fy: -sy * m.ppm + m.oy };
  }
  function unproj(fx, fy) {
    return unprojM(state.frame.map, fx, fy);
  }
  // 拖拽建筑时相机映射会因重排而微调，用开始拖动那一刻的映射反算，抓取点才不跑
  function unprojM(m, fx, fy) {
    const px = m.ppm, right = m.right, up = m.up;
    const U = (fx - m.ox) / px, V = -(fy - m.oy) / px;
    const det = right[0] * up[2] - right[2] * up[0] || 1;
    const solve = (k) => {
      const sx = U / k, sy = V / k;
      return {
        x: (sx * up[2] - right[2] * sy) / det,
        z: (right[0] * sy - up[0] * sx) / det
      };
    };
    if (!m.persp || !m.camC || !m.camD) return solve(1);
    // 透视映射是非线性的：固定屏幕点，迭代求地面 (x, 0, z)
    let k = 1, q = solve(1);
    for (let i = 0; i < 12; i++) {
      const nk = perspKAt(m, q.x, 0, q.z);
      if (!isFinite(nk) || nk <= 0.05) break;
      if (Math.abs(nk - k) < 0.0005) { k = nk; break; }
      k = k * 0.65 + nk * 0.35;
      q = solve(k);
      if (!isFinite(q.x) || !isFinite(q.z)) break;
    }
    return q;
  }
  // 单体拾取：按这一栋的投影轮廓（地面四角 + 檐顶四角围成的凸包）判断，
  // 点房子身上任意处都算点中，不必对准一个看不见的锚点
  function hullHit(px, py, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if (((a.y > py) !== (b.y > py)) && (px < (b.x - a.x) * (py - a.y) / (b.y - a.y) + a.x)) inside = !inside;
    }
    return inside;
  }
  // 「底面四角 + 顶面四角」直接连成环是自交的八边形，射线法在物件中段会误判成外面。
  // 物件真正的剪影是这 8 个点的凸包，下面按凸包判点。
  function hullOf(pts) {
    const s = pts.slice().sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
    const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [], upper = [];
    for (const pt of s) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pt) <= 1e-9) lower.pop();
      lower.push(pt);
    }
    for (let i = s.length - 1; i >= 0; i--) {
      const pt = s[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pt) <= 1e-9) upper.pop();
      upper.push(pt);
    }
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }
  function inHull(px, py, h) {
    if (h.length < 3) return false;
    let pos = 0, neg = 0;
    for (let i = 0, j = h.length - 1; i < h.length; j = i++) {
      const a = h[j], b = h[i];
      const c = (b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x);
      if (c > 1e-9) pos++; else if (c < -1e-9) neg++;
    }
    return pos === 0 || neg === 0;
  }
  // 点是否落在剪影里（pad = 允许的容差，位图像素）
  function inHullPad(px, py, h, pad) {
    if (inHull(px, py, h)) return true;
    if (pad <= 0) return false;
    return inHull(px + pad, py, h) || inHull(px - pad, py, h) || inHull(px, py + pad, h) || inHull(px, py - pad, h);
  }
  function polyHit(px, py, pts, pad) {
    return inHullPad(px, py, hullOf(pts), pad);
  }
  // 重叠时怎么裁决：剪影面积越大越可能是「背景里的大树」，所以按
  // 「鼠标到这块剪影中心的距离 ÷ √面积」打分，小的、离得近的先中，
  // 这样点树下的石凳不会选中树，点树冠中间也不会选中旁边的石头。
  function hullScore(px, py, h, area) {
    let cx = 0, cy = 0;
    for (const q of h) { cx += q.x; cy += q.y; }
    cx /= h.length; cy /= h.length;
    return Math.hypot(px - cx, py - cy) / Math.sqrt(Math.max(1, area));
  }
  function pickUnitAt(clientX, clientY) {
    const us = bldUnits();
    const f = state.frame;
    if (!us || !f) return null;
    const p = framePt(clientX, clientY);
    const px = p.fx, py = p.fy, ppm = f.map.ppm;
    let best = null, bestA = Infinity;
    us.forEach((u) => {
      const swap = Math.abs(u.rot || 0) % 180 === 90;
      const hw = (swap ? u.D : u.W) / 2 + 0.5, hd = (swap ? u.W : u.D) / 2 + 0.5;
      const corners = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
      const bottom = corners.map(([x, z]) => {
        const q = projWorld(u.x + x, u.z + z);
        return { x: q.fx, y: q.fy };
      });
      const top = corners.map(([x, z]) => {
        const q = projWorld(u.x + x, u.z + z);
        return { x: q.fx, y: q.fy - Math.max(0.8, u.topY || 0) * ppm };
      });
      const poly = bottom.concat(top);
      if (!polyHit(px, py, poly, 0)) return;
      let area = 0;
      for (let i = 0; i < poly.length; i++) {
        const q = poly[i], w = poly[(i + 1) % poly.length];
        area += q.x * w.y - w.x * q.y;
      }
      area = Math.abs(area) / 2;
      if (area < bestA) { bestA = area; best = u; }
    });
    return best;
  }
  // 单栋建筑的整栋拾取：按整栋包围盒的投影（地面四角 + 顶面四角）判断
  function pickWholeAt(clientX, clientY) {
    const b = state.mesh && state.mesh.bldBox;
    const f = state.frame;
    if (!b || !f) return null;
    const p = framePt(clientX, clientY);
    const ppm = f.map.ppm;
    const corners = [[b.x0, b.z0], [b.x1, b.z0], [b.x1, b.z1], [b.x0, b.z1]];
    const bottom = corners.map(([x, z]) => { const q = projWorld(x, z); return { x: q.fx, y: q.fy }; });
    const top = corners.map(([x, z]) => { const q = projWorld(x, z); return { x: q.fx, y: q.fy - Math.max(0.8, b.y1) * ppm }; });
    const poly = bottom.concat(top);
    return polyHit(p.fx, p.fy, poly, 0) ? { key: 'bld', label: '建筑本体' } : null;
  }
  function pickMove(clientX, clientY) {
    const f = state.frame;
    if (!f || !state.moves) return null;
    const p = framePt(clientX, clientY);
    const ppm = f.map.ppm;
    const mk = pickKey(p.fx, p.fy);
    let near = null, bestD = 1e9;
    for (const mv of state.moves) {
      // 固定在院墙上的单位（院门等）只能随整栋建筑整体移动，不给单件锚点
      const ki = String(mv.key);
      if (ki.slice(0, 2) === 'u:') {
        const us = state.mesh && state.mesh.units;
        const u = us && us.find((x) => String(x.id) === ki.slice(2));
        if (u && u.fixed) continue;
      }
      // 编号图命中谁就是谁：只有点在它真实覆盖的像素上才算
      if (mk && mk === ki) return mv;
      if (itemBox(ki)) continue;   // 有备编号的件不再用锚点兜底
      const q = projWorld(mv.x, mv.z);
      const cy = q.fy - Math.min(2.2, mv.r) * ppm * 0.85; // 锚点抬到物体中部，好点中
      const d = Math.hypot(q.fx - p.fx, cy - p.fy);
      if (d < 16 * (f.w / p.rect.width) && d < bestD) { bestD = d; near = mv; }
    }
    return near;
  }
  // 拖动只平移物件：构建时每个可拖对象（建筑本体 / 院落单体 / 环境陈设 / 水池）
  // 都在 mesh._mo 里记了「三角面起止区间」，拖动时直接把区间顶点平移到配方位置，
  // 不重建整网、不动取景 —— 之前每次拖动都完整 GF.build + 画布重排，抖动就是它造成的。
  let dragCtx = null;   // 当前已落位的键与配方绝对坐标，逐帧累计出本帧该平移的量
  function currentDragOffset() {
    if (bldDrag) {
      if (bldDrag.whole) return { x: +(state.recipe.moveX || 0), z: +(state.recipe.moveZ || 0) };
      const u = state.recipe.units[bldDrag.id] || {};
      return { x: +(u.dx || 0), z: +(u.dz || 0) };
    }
    if (dragItem) {
      const it = envItems()[dragItem.i];
      return it ? { x: it.x, z: it.z } : null;
    }
    if (movingItem) {
      const mv = (state.recipe.env.move || {})[movingItem.key];
      return mv ? { x: mv.x, z: mv.z } : null;
    }
    return null;
  }
  function dragKey() {
    if (bldDrag) return bldDrag.whole ? 'bld' : 'u:' + bldDrag.id;
    if (dragItem) {
      const nAuto = (state.recipe.env.auto || []).length;
      return dragItem.i < nAuto ? 'auto' + dragItem.i : 'item' + (dragItem.i - nAuto);
    }
    if (movingItem) return movingItem.key;
    return null;
  }
  // 拖动开始时网格正用到的地方（各入口在 mousedown 记录），保证首帧平移量为 0、不跳
  function dragOrigin() {
    if (bldDrag) return { x: bldDrag.dx0, z: bldDrag.dz0 };
    if (dragItem) return dragItem.d0 || null;
    if (movingItem) return movingItem.d0 || null;
    return null;
  }
  // 把「配方位置 - 网格已带位置」这段增量平移到对应顶点区间
  function dragTransform() {
    const cur = currentDragOffset();
    const key = dragKey();
    const m = state.mesh;
    if (!cur || !key || !m) return;
    const range = (m._mo || {})[key];
    // 每次新手势都要重新对基线：同键重拖 / 换配方重排后，旧基线会让首帧凭空跳一截
    const owner = bldDrag || dragItem || movingItem;
    if (!dragCtx || dragCtx.key !== key || dragCtx.owner !== owner) {
      const o0 = dragOrigin();
      dragCtx = { key, owner, x: o0 ? o0.x : cur.x, z: o0 ? o0.z : cur.z };
    }
    const dx = cur.x - dragCtx.x, dz = cur.z - dragCtx.z;
    dragCtx.x = cur.x; dragCtx.z = cur.z;
    if (!dx && !dz) return;
    if (!range) {
      // 正常每类可拖对象都标了区间；万一漏标，最多在本次拖动手势里重建一次，
      // 绝不在连续帧里反复整网 GF.build + 重排（那正是窗口抖动的来源）
      if (!dragCtx.rebuilt) {
        dragCtx.rebuilt = true;
        state.mesh = GF.build(state.recipe, { ppm: state.recipe.render.ppm });
        state.moves = state.mesh.moves || state.moves;
      }
      return;
    }
    m.moveRange(range[0], range[1], dx, dz);
    m._pick = null;              // 顶点动了：拾取用的编号图必须重画，否则点在选择区外还中
    m._boxCache = null;
    m.geoV = (m.geoV || 0) + 1;  // 顶点已变：GPU / CPU 重新上传这份几何
    m.__shCache = null;          // 阴影跟着物体走，重新烘焙一帧
    // 可拾取的元数据同步平移，否则松手后再点会点错位置
    if (key === 'bld' && m.bldBox) {
      m.bldBox.x0 += dx; m.bldBox.x1 += dx; m.bldBox.z0 += dz; m.bldBox.z1 += dz;
    } else if (key.slice(0, 2) === 'u:') {
      const u = (m.units || []).find((x) => x.id === key.slice(2));
      if (u) { u.x += dx; u.z += dz; }
    }
    for (const mv of (m.moves || [])) if (mv.key === key) { mv.x += dx; mv.z += dz; }
    // 「拖动陈设」模式里整栋 / 单体的离地偏移跟着累计，重建后不会弹回原型坐标
    if (movingItem && m.moves) {
      const ki = String(movingItem.key);
      if (ki === 'bld') {
        state.recipe.moveX = +((+state.recipe.moveX || 0) + dx).toFixed(2);
        state.recipe.moveZ = +((+state.recipe.moveZ || 0) + dz).toFixed(2);
      } else if (ki.slice(0, 2) === 'u:' && state.recipe.units) {
        const us = state.recipe.units, idu = ki.slice(2);
        if (!us[idu]) us[idu] = {};
        us[idu].dx = +((+us[idu].dx || 0) + dx).toFixed(2);
        us[idu].dz = +((+us[idu].dz || 0) + dz).toFixed(2);
      }
    }
  }
  let dragRaf = 0;
  let dragPreviewDirty = false, dragPreviewHeld = false, dragIdle = 0;
  // 纯位移拖动（建筑 / 单体 / 陈设落位）：不重建网格，只平移顶点区间
  function dragRender() {
    if (dragRaf) return;
    dragRaf = requestAnimationFrame(() => {
      dragRaf = 0;
      try {
        dragTransform();
        if (!state.mesh) {
          state.mesh = GF.build(state.recipe, { ppm: state.recipe.render.ppm });
          state.moves = state.mesh.moves || state.moves;
        }
        const opts = previewOpts({ ppm: Math.min(state.recipe.render.ppm, 14), pad: 5 });
        state.frame = GF.render(state.mesh, opts);
        draw(true);
      } catch (e) { console.error(e); }
    });
  }
  // 改变了几何形状的滑条（尺寸 / 旋转 / 高度 / 规模…）：只能整网重建出新形态
  function dragRebuildRender() {
    if (dragRaf) { cancelAnimationFrame(dragRaf); dragRaf = 0; }
    try {
      state.mesh = GF.build(state.recipe, { ppm: state.recipe.render.ppm });
      state.moves = state.mesh.moves || state.moves;
      const opts = previewOpts({ ppm: Math.min(state.recipe.render.ppm, 14), pad: 5 });
      state.frame = GF.render(state.mesh, opts);
      draw(true);
    } catch (e) { console.error(e); }
  }
  // 陈设滑条：拖动时只出低像素预览，松手 / 停手后必须回到完整帧
  function compDragRender() {
    dragPreviewDirty = true;
    clearTimeout(dragIdle);
    dragIdle = setTimeout(() => { if (!dragPreviewHeld) commitDragPreview(); }, 260);
    dragRebuildRender();
  }
  function commitDragPreview() {
    if (!dragPreviewDirty) return;
    dragPreviewDirty = false;
    clearTimeout(dragIdle); dragIdle = 0;
    if (dragRaf) { cancelAnimationFrame(dragRaf); dragRaf = 0; }
    try {
      // 最后一次 input 可能还没被 rAF 画出来，收尾时按当前配方重建一次，再把完整帧补回来
      state.mesh = GF.build(state.recipe, { ppm: state.recipe.render.ppm });
      state.moves = state.mesh.moves || state.moves;
      renderFullPreview();
    } catch (e) { console.error(e); }
  }
  function bindCompSlider(el, fn) {
    bindRangeWheel(el);
    el.addEventListener('pointerdown', () => { dragPreviewHeld = true; });
    el.addEventListener('input', fn);
    const end = () => {
      if (!dragPreviewHeld) return;
      dragPreviewHeld = false;
      commitDragPreview();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('change', end);
  }
  window.addEventListener('pointerup', () => {
    if (!dragPreviewHeld) return;
    dragPreviewHeld = false;
    commitDragPreview();
  });
  window.addEventListener('pointercancel', () => {
    if (!dragPreviewHeld) return;
    dragPreviewHeld = false;
    commitDragPreview();
  });