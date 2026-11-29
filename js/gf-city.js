/* 城池工坊 · 城布局生成（复用 core/parts/roof/build/render） */
(function (global) {
  'use strict';
  const GF = (global.GF = global.GF || {});

  const DEF_CITY = {
    type: 'city',
    seed: 20261123,
    w: 100, d: 88,
    realW: 0, realD: 0, scale: 1,
    wallH: 9.0, wallT: 4.6, gateW: 11, roadW: 9.5, moatW: 9,
    cols: 3, rows: 3, density: 0.9,
    moat: true, matta: true, tower: true, palace: true, gateTowerOn: true,
    river: false, riverW: 5.0,
    bastionGap: 26, blockWallH: 2.2, blockGateW: 3.6, blockWallOn: false, blockJit: 1, axisHalls: 1,
    wallTaper: 0.16, wallProfile: 'custom', gateArch: 'arch', streetMode: 'market',
    merlon: true, merlonStep: 1.8, merlonW: 1.0, merlonH: 0.95,
    parapet: false, parapetH: 0.8, mattaTower: true, mattaW: 8.0, mattaOut: 4.2,
    wengcheng: false, wengD: 10, wengW: 18, wengOffset: 0.35, arrowTower: true,
    drawbridge: false, bridgeUp: false,
    life: true, lifeDensity: 0.6, night: false, alleyW: 1.4,
    roofColor: 'grey', trimColor: 'green',
    render: {
      ppm: 8, pitch: 30, yaw: 35, palette: 'qingya',
      style: 'pixel', styleAmount: 0.7, outline: true, shadow: true,
      sunAz: null, shadowAngle: 1.1, transparent: true, persp: 1
    }
  };

  GF.cityDefault = function () { return JSON.parse(JSON.stringify(DEF_CITY)); };
  GF.cityNormalize = function (src) {
    const r = Object.assign({}, DEF_CITY, src || {});
    r.render = Object.assign({}, DEF_CITY.render, (src && src.render) || {});
    r.seed = Number(r.seed) || DEF_CITY.seed;
    // P1 城墙收分档：有高度链的档位由墙高反算底/顶；宫城锁底:顶；custom 保留滑块值。
    if (!GF.WALL_PROFILES || !GF.WALL_PROFILES[r.wallProfile]) r.wallProfile = 'custom';
    const sec = GF.wallProfileSection ? GF.wallProfileSection(r.wallProfile, r.wallH, r.wallT) : null;
    if (sec) {
      r.wallT = sec.base;
      r.wallTaper = +(1 - sec.top / sec.base).toFixed(4);
    } else {
      const wp = GF.WALL_PROFILES[r.wallProfile];
      r.wallTaper = (wp && wp.ratio)
        ? +(1 - 1 / wp.ratio).toFixed(4)
        : (GF.clamp ? GF.clamp(Number(r.wallTaper) || 0, 0, 0.5) : Number(r.wallTaper) || 0);
    }
    if (['arch', 'guijiao'].indexOf(r.gateArch) < 0) r.gateArch = 'arch';
    if (['ward', 'market'].indexOf(r.streetMode) < 0) r.streetMode = 'market';
    r.merlonStep = Math.max(0.8, Number(r.merlonStep) || DEF_CITY.merlonStep);
    r.merlonW = Math.max(0.3, Number(r.merlonW) || DEF_CITY.merlonW);
    r.merlonH = Math.max(0.2, Number(r.merlonH) || DEF_CITY.merlonH);
    r.wengD = Math.max(4, Number(r.wengD) || DEF_CITY.wengD);
    r.wengW = Math.max(8, Number(r.wengW) || DEF_CITY.wengW);
    r.lifeDensity = Math.max(0, Math.min(1, r.lifeDensity == null ? DEF_CITY.lifeDensity : Number(r.lifeDensity)));
    r.blockJit = Math.max(0, Math.min(1, r.blockJit == null ? DEF_CITY.blockJit : Number(r.blockJit)));
    r.render.persp = Math.max(0, Math.min(1, r.render.persp == null ? DEF_CITY.render.persp : Number(r.render.persp)));
    // 古建配方入城：数组里每项 { recipe, name?, rot?, ... }，由城池统一找地块落位
    r.extras = Array.isArray(r.extras) ? r.extras.filter((x) => x && (x.recipe || x.type)) : [];
    return r;
  };

  function pbox(mb, x0, x1, y0, y1, z0, z1, mat, tag) {
    mb.box(Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1),
      Math.min(z0, z1), Math.max(z0, z1), mat, tag);
  }
  /* 纯平面薄板：与实心薄的 pbox 等价的平面构件，但四角不再细分。
   * 只铺顶面(+y)与四侧缘；贴地的薄板侧缘会被地面压住，悬空板能盖住从侧面透底。
   * 杜绝大尺寸平板被 box 按 0.22m 步距细分推到百万面级。绕向与 Quad 顶面一致（法线朝上）。 */
  function pSlab(mb, x0, x1, y0, y1, z0, z1, mat, tag) {
    const a = [x0, y1, z0], b = [x1, y1, z0], c = [x1, y1, z1], d = [x0, y1, z1];
    mb.quad(a, b, c, d, mat, tag);
    const yb = y1 - 0.02;
    if (y1 > y0 + 0.05) {
      // 四个侧缘：沿底沿 y0 上抬 0.02，避免与室内地面/河床共面闪烁
      mb.quad([x0, y0, z0], [x1, y0, z0], [x1, yb, z0], [x0, yb, z0], mat, tag);
      mb.quad([x1, y0, z0], [x1, y0, z1], [x1, yb, z1], [x1, yb, z0], mat, tag);
      mb.quad([x1, y0, z1], [x0, y0, z1], [x0, yb, z1], [x1, yb, z1], mat, tag);
      mb.quad([x0, y0, z1], [x0, y0, z0], [x0, yb, z0], [x0, yb, z1], mat, tag);
    }
  }

  /* ———— R3 水系 —— 河骨 ——
   * planRiver 从确定性 rng 里挑一条东西向贯通的水渠：
   * 河道中心 zc 避开横向主街带与东西城门洞，优先选面积更大的南/北城区；
   * 河骨为 5 段折线（近岸平直、中部轻微蜿蜒），半宽 hw = riverW/2。
   * 返回 { hw, zc, nodes:[{x,z}], x0, x1 }，null 表示城太小不设河。 */
  function planRiver(o, rng) {
    const defW = Number(o.riverW) || 5.0;
    const hw = Math.max(1.6, Math.min(3.4, defW / 2));
    const T2 = o.wallT;
    const U0 = -o.d / 2 + T2, U1 = o.d / 2 - T2;      // 内城 z 可用带
    if (U1 - U0 < hw * 4 + 10) return null;
    const band = Math.max(o.roadW / 2, o.gateW / 2) + hw + 3.2;   // 禁带：横主街 + 门洞
    const palLo = o.palace ? -o.d * 0.42 - hw - 2 : -Infinity;
    const palHi = o.palace ? o.d * 0.24 + hw + 2 : Infinity;
    const zones = [];
    if (U0 + 1.8 + hw < -band - hw) zones.push([U0 + 1.8 + hw, -band - hw]);  // 南区
    if (U1 - 1.8 - hw > band + hw) {                                          // 北区
      const zLo = Math.max(band + hw, palHi), zHi = U1 - 1.8 - hw;
      if (zLo < zHi) zones.push([zLo, zHi]);
    }
    if (!zones.length) return null;
    let total = 0; const acc = zones.map((z) => { total += z[1] - z[0]; return total; });
    let p = rng.next() * total, zi = 0;
    while (acc[zi] < p) zi++;
    const zc = (zones[zi][0] + zones[zi][1]) / 2 + rng.range(-0.5, 0.5);
    const Wn = o.w, X0 = -Wn / 2 + o.wallT + 1, X1 = Wn / 2 - o.wallT - 1;
    if (X1 - X0 < 24) return null;
    const n = 5, nodes = [];
    for (let k = 0; k <= n; k++) {
      const x = X0 + (X1 - X0) * k / n;
      const sway = (k === 0 || k === n) ? 0 : rng.range(-hw * 0.6, hw * 0.6);
      nodes.push({ x, z: Math.max(U0 + 2.2, Math.min(U1 - 2.2, zc + sway)) });
    }
    const zMn = Math.min.apply(null, nodes.map((nn) => nn.z));
    const zMx = Math.max.apply(null, nodes.map((nn) => nn.z));
    const dg = hw + 1.1; // 水关券洞半带：门墩中心就在 zMn-dg / zMx+dg 上
    return { hw, zc, nodes, x0: X0 - 1, x1: X1 + 1, gateLo: zMn - dg - 0.8, gateHi: zMx + dg + 0.8 };
  }

  /* —— carveRiver：河道开挖 + 水面 + 驳岸 + 跨河主桥 + 东西墙水关券洞 ——
   * 统一标高：河床顶 -0.6 / 水面 -0.6..-0.02（与护城河同标高，防共面闪烁）；
   * 驳岸 stone 立 0.03..0.5，压住河滩土与河槽上缘；
   * 主街跨河段由桥面板（0.17..0.23）承接，高于主街路面（0.10）形成浅拱桥；
   * R4: 沿河中小跨河便桥在岸线两侧各架一座，接通南北城区。 */
  function carveRiver(mb, river, o, rng) {
    const { hw, nodes } = river;
    const zMn = Math.min.apply(null, nodes.map((nn) => nn.z));
    const zMx = Math.max.apply(null, nodes.map((nn) => nn.z));
    const d0 = zMn - hw - 0.85, d1 = zMx + hw + 0.85;
    pbox(mb, river.x0, river.x1, -1.05, -0.6, zMn - hw, zMx + hw, 'soil', '河床');
    for (let i = 0; i < nodes.length - 1; i++) {
      const pa = nodes[i], pb = nodes[i + 1];
      pbox(mb, pa.x, pb.x, -0.6, -0.02, (pa.z + pb.z) / 2 - hw, (pa.z + pb.z) / 2 + hw, 'water', '城内·河面');
    }
    pbox(mb, river.x0, river.x1, 0.03, 0.5, d0, d0 + 0.85, 'stone', '河·驳岸');
    pbox(mb, river.x0, river.x1, 0.03, 0.5, d1 - 0.85, d1, 'stone', '河·驳岸');
    // 跨河主桥：主街宽度跨河，桥面略高于路面，配两侧木护栏
    const half = o.roadW / 2;
    pbox(mb, -half - 0.7, half + 0.7, 0.17, 0.23, zMn - hw - 0.5, zMx + hw + 0.5, 'slabTop', '跨河·桥面');
    for (const s of [-1, 1]) {
      pbox(mb, s > 0 ? half + 0.15 : -half - 0.55, s > 0 ? half + 0.55 : -half - 0.15,
        0.35, 1.15, zMn - hw - 0.5, zMx + hw + 0.5, 'wood', '跨河·栏杆');
    }
    // 中小跨河便桥：避开主街桥位，东西两侧随机架设石拱小桥，接通南北两岸沿河街
    const bridges = []; // R6: 供水岸缝合避让便桥落点
    if (rng && o.ferryBridges !== 0) {
      const iWall = o.wallT + 6;
      const iSize = o.w - 2 * iWall;
      const nB = (o.ferryBridges == null ? 2 : Math.max(0, Math.floor(Number(o.ferryBridges) || 0)));
      const used = []; // 桥墩落点，保证互相留出间距
      for (let b = 0; b < nB; b++) {
        let xb = null;
        for (let tryIt = 0; tryIt < 8; tryIt++) {
          const cand = rng.range(-iSize / 2 + 4, iSize / 2 - 4);
          const clearOfMain = Math.abs(cand) - half - 2.5; // 与主街桥的最小间距
          const clearOfPrev = used.every((ux) => Math.abs(cand - ux) > 6);
          if (clearOfMain > 5 && clearOfPrev) { xb = cand; break; }
        }
        if (xb == null) continue;
        const bw = o.bridgeW || 3.6;
        pbox(mb, xb - bw / 2, xb + bw / 2, 0.17, 0.21, zMn - hw - 0.5, zMx + hw + 0.5, 'slabTop', '跨河·便桥面');
        for (const s of [-1, 1]) {
          pbox(mb, s > 0 ? xb + bw / 2 - 0.06 : xb - bw / 2, s > 0 ? xb + bw / 2 : xb - bw / 2 + 0.06,
            0.32, 0.95, zMn - hw - 0.5, zMx + hw + 0.5, 'wood', '跨河·桥栏杆');
        }
        used.push(xb);
        bridges.push(xb);
      }
    }
    river.bridges = bridges;
    // 东西墙水关：券洞南北两侧门墩 + 顶部楣 + 券顶，水从护城河经券洞入城
    const dg = hw + 1.1;
    for (const sx of [-1, 1]) {
      const X = sx > 0 ? o.w / 2 : -o.w / 2;
      const xA = sx > 0 ? X : X - 0.7, xB = sx > 0 ? X + 0.7 : X;
      for (const s of [-1, 1]) {
        const zc0 = s < 0 ? zMn - dg : zMx + dg;
        pbox(mb, xA, xB, 0, o.wallH * 0.62, zc0 - 0.45, zc0 + 0.45, 'brick', '水关·门墩');
      }
      pbox(mb, xA, xB, o.wallH * 0.58, o.wallH * 0.72, zMn - dg - 0.3, zMx + dg + 0.3, 'stoneDark', '水关·楣');
      // 券顶：按墙身厚度把券洞上方缺口补成拱形顶，与两侧墙段连成一体
      const t2 = o.wallT / 2;
      const xLo = Math.min(X - t2, X + t2), xHi = Math.max(X - t2, X + t2);
      pbox(mb, xLo + 0.15, xHi - 0.15, o.wallH * 0.72, o.wallH + 0.18, river.gateLo, river.gateHi, 'brick', '水关·券顶');
      pbox(mb, xLo + 0.15, xHi - 0.15, o.wallH * 0.72, o.wallH * 0.76, river.gateLo - 0.25, river.gateHi + 0.25, 'stoneDark', '水关·券额');
    }
    /* 券洞水面：城内河道在水关缺口与护城河之间没有水体，(±端) 悬空透底。
       从河道端节点补到护城河内沿，与城内河面/护城河同标高 -0.6..-0.02，水关下不再镂空 */
    const Xw = o.w / 2;
    pSlab(mb, -Xw, river.x0 + 1, -0.6, -0.02, river.gateLo, river.gateHi, 'water', '城内·河面');
    pSlab(mb, river.x1 - 1, Xw, -0.6, -0.02, river.gateLo, river.gateHi, 'water', '城内·河面');
  }

  /* —— R6 水岸缝合：沿河沿道铺柳树/山石/系船桩/石灯，水边放乌篷舟与水埠，让内河有生活感 ——
   * 只在河沿道（riverZ0/riverZ1）的水岸侧落位，避让主桥带、河上便桥与水关区；
   * 用独立 rng + seed 派生，不影响主 rng 流，同 seed 输出依旧确定。 */
  function riverLife(mb, river, o, rr) {
    const hw = river.hw;
    const Hw = o.w / 2, T2 = o.wallT;
    const bridges = river.bridges || [];
    const isClear = (x) => {
      if (Math.abs(x) < o.roadW / 2 + 3.2) return false;                 // 主街跨河大桥带
      if (Math.abs(x) > Hw - T2 - 6) return false;                       // 水关券洞区
      for (const xb of bridges) if (Math.abs(x - xb) < 3.8) return false; // 河上便桥带
      return true;
    };
    for (const side of [-1, 1]) {
      const zWalk = side < 0 ? river.zc - hw - 1.1 : river.zc + hw + 1.1; // 河沿道中心
      const wSide = side < 0 ? 1 : -1;                                    // 指向河道的水岸侧
      // 沿河沿道扫描放柳/石/桩/灯（水岸侧）
      const span = Hw - T2 - 8;
      let x = -span;
      while (x < span) {
        x += 4.5 + rr.next() * 5.5;
        x += rr.range(-0.8, 0.8);
        if (!isClear(x)) continue;
        const zItem = zWalk + wSide * rr.range(0.45, 0.95);
        const roll = rr.next();
        if (roll < 0.42) {
          GF.parts.tree(mb, x, zWalk + wSide * 0.15, 'willow', rr, 0.8 + rr.next() * 0.45, '河·柳');
        } else if (roll < 0.52) {
          GF.parts.tieMaZhuang(mb, x, zWalk + wSide * 0.1, 0.85 + rr.next() * 0.25, '河·系船桩');
        } else if (roll < 0.78) {
          GF.parts.rock(mb, x, zItem, 0.55 + rr.next() * 0.5, rr, '河·山石');
        } else if (roll < 0.88) {
          GF.parts.stoneLantern(mb, x, zWalk, 0.62 + rr.next() * 0.2, '河·石灯');
        } else {
          // 抛荒地补一丛芦苇似的断竹，压住水岸转角
          GF.parts.tree(mb, x, zWalk + wSide * 0.35, 'bamboo', rr, 0.5 + rr.next() * 0.2, '河·芦');
        }
      }
      // 水埠：石台 + 两级踏步入水（水岸侧）
      if (o.quay !== false) {
        for (let k = 0; k < 2; k++) {
          let qx = rr.range(-span, span), qTry = 0;
          while (!isClear(qx) && qTry++ < 20) qx = rr.range(-span, span);
          if (!isClear(qx)) continue;
          const z0 = zWalk + wSide * 0.85;
          pbox(mb, qx - 1.0, qx + 1.0, 0.03, 0.34, z0, z0 + 1.15, 'stone', '河·水埠');
          pbox(mb, qx - 0.72, qx + 0.72, -0.02, 0.18, z0 + 0.95, z0 + 1.6, 'stone', '河·踏步1');
          pbox(mb, qx - 0.45, qx + 0.45, -0.1, 0.08, z0 + 1.5, z0 + 2.1, 'stone', '河·踏步2');
          // 水埠边系一条乌篷舟
          if (rr.next() < 0.8) boat(mb, qx + rr.range(-0.5, 0.5), zWalk + wSide * (hw * 0.32 + 0.5), 0.9 + rr.next() * 0.25, '河·乌篷舟');
        }
      } else if (rr.next() < 0.5) {
        // 无埠时水面也偶有小舟
        let bx = rr.range(-span, span), qTry = 0;
        while (!isClear(bx) && qTry++ < 20) bx = rr.range(-span, span);
        if (isClear(bx) && rr.next() < 0.7) boat(mb, bx, zWalk + wSide * (hw * 0.35 + 0.6), 0.85 + rr.next() * 0.3, '河·乌篷舟');
      }
    }
  }

  // 乌篷小舟：盒体 + 翘艏艉 + 竹篷（水边小品，像素风够看）
  function boat(mb, x, z, s, tag) {
    s = s || 1;
    tag = tag || '乌篷舟';
    const L = 2.4 * s, W = 0.9 * s;
    mb.boxC(x, z, L, W, 0.02, 0.14, 'wood', tag + '·艇');
    GF.beamBetween(mb, [x - L / 2 + 0.12, 0.06, z], [x - L / 2 - 0.12, 0.2, z], 0.1, 0.14, 'wood', tag + '·艏');
    GF.beamBetween(mb, [x + L / 2 - 0.12, 0.06, z], [x + L / 2 + 0.12, 0.2, z], 0.1, 0.14, 'wood', tag + '·艉');
    mb.boxC(x, z, L * 0.52, W * 0.68, 0.14, 0.48, 'timber', tag + '·篷墙');
    mb.boxC(x, z, L * 0.58, W * 0.6, 0.48, 0.6, 'bamboo', tag + '·篷顶');
  }

  // 一段城墙：墙体收分 + 压顶 + 垛口 + 内侧女墙 + 马面（台上可起敌楼）
  function wallRun(mb, a, b, H, T, o) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.5) return;
    const alongX = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
    const cx = (a[0] + b[0]) / 2, cz = (a[1] + b[1]) / 2;
    const topT = T * (1 - (o.wallTaper == null ? 0 : o.wallTaper));
    const walkH = H + 0.18;

    if (alongX) mb.taper(cx, cz, len, T, len, topT, 0, H, o.wallMat || 'brick', '城墙');
    else mb.taper(cx, cz, T, len, topT, len, 0, H, o.wallMat || 'brick', '城墙');
    /* 墙基：城内地面只铺到 ±(墙厚的一半外侧)，墙身正下方其实悬空；
       补一条比墙底略宽、入地/入水的青石基，脚不再透白底 */
    if (alongX) mb.box(cx - len / 2, cx + len / 2, -0.5, 0.05, cz - (T + 0.8) / 2, cz + (T + 0.8) / 2, 'stone', '城墙·墙基');
    else mb.box(cx - (T + 0.8) / 2, cx + (T + 0.8) / 2, -0.5, 0.05, cz - len / 2, cz + len / 2, 'stone', '城墙·墙基');
    if (alongX) mb.box(cx - len / 2, cx + len / 2, H, walkH, cz - topT / 2 - 0.1, cz + topT / 2 + 0.1, 'stoneDark', '城墙·压顶');
    else mb.box(cx - topT / 2 - 0.1, cx + topT / 2 + 0.1, H, walkH, cz - len / 2, cz + len / 2, 'stoneDark', '城墙·压顶');

    const outSign = alongX ? (cz >= 0 ? 1 : -1) : (cx >= 0 ? 1 : -1);
    const mw = o.merlonW == null ? 1.0 : o.merlonW;
    const mh = o.merlonH == null ? 0.95 : o.merlonH;
    if (o.merlon !== false) {
      const step = Math.max(0.8, o.merlonStep || 1.8);
      const n = Math.max(2, Math.round(len / step));
      const edge = topT / 2 - 0.22;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
        if (alongX) {
          mb.boxC(x, z + outSign * edge, mw, 0.7, walkH, walkH + mh, 'brickB', '垛口');
          if (mh > 0.5) mb.boxC(x, z + outSign * (edge + 0.22), Math.min(0.18, mw * 0.25), 0.08, walkH + mh * 0.4, walkH + mh * 0.75, 'dark', '望孔');
        } else {
          mb.boxC(x + outSign * edge, z, 0.7, mw, walkH, walkH + mh, 'brickB', '垛口');
          if (mh > 0.5) mb.boxC(x + outSign * (edge + 0.22), z, 0.08, Math.min(0.18, mw * 0.25), walkH + mh * 0.4, walkH + mh * 0.75, 'dark', '望孔');
        }
      }
    }
    if (o.parapet) {
      const ph = o.parapetH == null ? 0.8 : o.parapetH;
      if (alongX) mb.box(cx - len / 2, cx + len / 2, walkH, walkH + ph, cz + outSign * (topT / 2 - 0.12), cz + outSign * (topT / 2 + 0.12), 'brickB', '内侧女墙');
      else mb.box(cx + outSign * (topT / 2 - 0.12), cx + outSign * (topT / 2 + 0.12), walkH, walkH + ph, cz - len / 2, cz + len / 2, 'brickB', '内侧女墙');
    }

    if (o.matta && len > (o.bastionGap || 26) * 0.6) {
      const gap = o.bastionGap || 26;
      const w = o.mattaW > 0 ? o.mattaW : topT + 4.6;
      const proj = o.mattaOut == null ? T / 2 + 1.9 : o.mattaOut;
      const m = Math.max(1, Math.floor(len / gap));
      for (let i = 1; i <= m; i++) {
        const t = i / (m + 1);
        const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
        const cxm = alongX ? x : x + outSign * (proj / 2);
        const czm = alongX ? z + outSign * (proj / 2) : z;
        /* 马面凸出墙外、脚下无地，补同款脚基防止从外侧透白底 */
        if (alongX) mb.boxC(cxm, czm, w + 0.4, proj + topT * 0.4 + 0.4, -0.5, 0.05, 'stone', '马面·基');
        else mb.boxC(cxm, czm, proj + topT * 0.4 + 0.4, w + 0.4, -0.5, 0.05, 'stone', '马面·基');
        if (alongX) {
          mb.taper(cxm, czm, w, proj + topT * 0.4, w * 0.94, (proj + topT * 0.4) * 0.94, 0, H, 'brick', '马面');
          mb.boxC(cxm, czm, w + 0.1, proj + topT * 0.4 + 0.1, H, walkH, 'stoneDark', '马面压顶');
        } else {
          mb.taper(cxm, czm, proj + topT * 0.4, w, (proj + topT * 0.4) * 0.94, w * 0.94, 0, H, 'brick', '马面');
          mb.boxC(cxm, czm, proj + topT * 0.4 + 0.1, w + 0.1, H, walkH, 'stoneDark', '马面压顶');
        }
        if (o.mattaTower !== false) {
          const bw = Math.min(3.6, w * 0.55), bd = Math.min(3.6, w * 0.55);
          // 铺舍直接坐在马面压顶上：先铺一层深色台明，再接柱身；不再用独立白台基。
          mb.boxC(cxm, czm, bw + 0.5, bd + 0.5, walkH, walkH + 0.08, 'stoneDark', '马面·铺舍台明');
          const sub = building({
            type: 'ge', bays: 1, bayW: bw, depth: bd, floors: 1,
            floorH: 2.5, baseH: 0, baseOn: false, steps: 0, wallMat: 'timber', colMat: 'timber',
            tileColor: o.roofColor, eave: 0.8, slope: 0.5, upturn: 0.4, roofType: 'gableHip'
          });
          sub.translate(cxm, walkH + 0.08, czm);
          mb.merge(sub);
        }
      }
    }
  }

  function building(o) {
    const r = Object.assign({
      type: 'house', bays: 3, bayW: 2.9, depth: 5.6, floors: 1, floorH: 2.9, baseH: 0.35, steps: 1,
      wallMat: 'plaster', colMat: 'wood', tileColor: 'grey', eave: 0.85, slope: 0.5,
      roofType: 'gable', upturn: 0.2, plaque: false, lanterns: false
    }, o);
    r.env = Object.assign({
      showGround: false, ground: 'none', groundSize: 0, trees: [], rocks: 0, pond: null,
      banners: 0, path: false, props: [], move: null
    }, o.env || {});
    return GF.build(r, { detail: 3 });
  }

  function gateHouse(mb, cx, cz, o, along) {
    const H = o.wallH, T = o.wallT, GW = o.gateW;
    const L = 16, TH = T + 1.6, leftW = (L - GW) / 2;
    // 门洞地板：城门正下方铺满石板（墙内沿 → 桥头），防止门洞底部悬空透出白底
    if (along === 'x') mb.box(cx - GW / 2 - 0.06, cx + GW / 2 + 0.06, 0, 0.1, cz - TH / 2, cz + TH / 2, 'stoneBTop', '门洞地板');
    else mb.box(cx - TH / 2, cx + TH / 2, 0, 0.1, cz - GW / 2 - 0.06, cz + GW / 2 + 0.06, 'stoneBTop', '门洞地板');
    for (const s of [-1, 1]) {
      if (along === 'x') mb.boxC(cx + s * (GW / 2 + leftW / 2), cz, leftW, TH, 0, H, 'brick', '城门墩');
      else mb.boxC(cx, cz + s * (GW / 2 + leftW / 2), TH, leftW, 0, H, 'brick', '城门墩');
    }
    if (along === 'x') mb.boxC(cx, cz, GW, TH, H - 1.4, H, 'brick', '城门过梁');
    else mb.boxC(cx, cz, TH, GW, H - 1.4, H, 'brick', '城门过梁');

    // P1 门洞：券门做半圆券脸；圭角门做平过梁 + 45° 抹角。两套都用切片把矩形门洞收成真实轮廓。
    const top = H - 1.4;
    const B = (u0, u1, v0, v1, y0, y1, mat, tag) => {
      if (along === 'x') mb.box(cx + u0, cx + u1, y0, y1, cz + v0, cz + v1, mat, tag);
      else mb.box(cx + v0, cx + v1, y0, y1, cz + u0, cz + u1, mat, tag);
    };
    const guijiao = o.gateArch === 'guijiao';
    const r = Math.min(GW / 2, top * 0.88);
    const q = Math.min(GW * 0.18, top * 0.22);
    const nx = Math.max(12, Math.round(GW / 0.6));
    const hAt = (u) => {
      if (guijiao) {
        const edge = Math.abs(u);
        const cut = Math.max(0, edge - (GW / 2 - q)) / Math.max(0.001, q);
        return top - Math.min(1, cut) * q;
      }
      const t = Math.min(1, Math.abs(u) / Math.max(0.001, r));
      return top - (1 - Math.sqrt(Math.max(0, 1 - t * t))) * r;
    };
    for (let i = 0; i < nx; i++) {
      const u0 = -GW / 2 + (GW * i) / nx, u1 = -GW / 2 + (GW * (i + 1)) / nx;
      const hh = hAt((u0 + u1) / 2);
      if (hh < top - 0.02) B(u0, u1, -TH / 2, TH / 2, hh, top, 'brick', '门洞肩部');
    }
    if (guijiao) {
      B(-GW / 2 - 0.3, GW / 2 + 0.3, -TH / 2 - 0.06, TH / 2 + 0.06, top - 0.26, top, 'stoneB', '圭角石·过梁');
      for (const s of [-1, 1]) B(s * (GW / 2 - q / 2) - q * 0.4, s * (GW / 2 - q / 2) + q * 0.4, -TH / 2 - 0.04, TH / 2 + 0.04, top - q, top - q + 0.22, 'stoneB', '圭角石·角');
    } else {
      for (const sz of [-1, 1]) {
        for (let k = 0; k <= 12; k++) {
          const a = Math.PI * k / 12;
          const u = Math.cos(a) * r;
          const y = top - r + Math.sin(a) * r;
          B(u - 0.2, u + 0.2, sz * TH / 2 - 0.05, sz * TH / 2 + 0.05, y - 0.2, y + 0.2, 'stoneB', '券脸石');
        }
      }
    }

    if (o.gateTowerOn === false) return;
    // 城楼坐在城门压顶上：深色台明 + 无独立台基；塔身底标高与城门墩顶齐平。
    if (along === 'x') mb.boxC(cx, cz, GW + 0.8, TH + 0.5, H, H + 0.1, 'stoneDark', '城楼·台明');
    else mb.boxC(cx, cz, TH + 0.5, GW + 0.8, H, H + 0.1, 'stoneDark', '城楼·台明');
    const sub = building({
      type: 'ge', bays: 3, bayW: 3.2, depth: 5.4, floors: 2, floorH: 3.0, baseH: 0, baseOn: false, steps: 0,
      wallMat: 'timber', colMat: 'timber', tileColor: o.roofColor, eave: 1.0, slope: 0.5,
      upturn: 0.45, roofType: 'gableHip', dougong: true, dgScale: 0.8,
      cut: { front: false, back: false, left: false, right: false, roof: false }
    });
    sub.rotateY(along === 'x' ? 0 : 90, 0, 0);
    sub.translate(cx, H + 0.1, cz);
    mb.merge(sub);
  }

  // 瓮城：门外一圈小城，正面屈曲开门，门上起箭楼；跨濠铺石台
  function barbican(mb, o, gx, gz, axis, sign) {
    const bw = o.wallT, H = o.wallH * 0.96, th = bw * 0.78;
    const Ww = o.wengW || 18, wd = o.wengD || 10;
    const off = (o.wengOffset == null ? 0.35 : o.wengOffset) * (Ww / 2);
    const gw = Math.max(2.0, o.gateW * 0.9);
    const gap = gw + 2.0;
    const face = sign * (bw / 2 + wd);
    const wo = Object.assign({}, o, { matta: false, wallH: H, wallT: bw, merlon: o.merlon !== false });
    const W2 = Ww / 2;

    if (axis === 'x') {
      // 跨濠石台
      pbox(mb, gx - W2 - 0.3, gx + W2 + 0.3, -0.35, 0.06, gz + sign * (bw / 2 - 0.1), gz + face + sign * th / 2, 'stone', '瓮城台基');
      wallRun(mb, [gx - W2, gz + sign * bw / 2], [gx - W2, gz + face], H, th, wo);
      wallRun(mb, [gx + W2, gz + sign * bw / 2], [gx + W2, gz + face], H, th, wo);
      wallRun(mb, [gx - W2 - th / 2, gz + face], [gx + off - gap / 2, gz + face], H, th, wo);
      wallRun(mb, [gx + off + gap / 2, gz + face], [gx + W2 + th / 2, gz + face], H, th, wo);
      gateHouse(mb, gx + off, gz + face, Object.assign({}, o, { wallH: H, wallT: th, gateW: gw, gateTowerOn: false }), 'x');
      if (o.arrowTower !== false) arrowTower(mb, gx + off, gz + face, gw + 4, 4.4, H, o, 'x');
    } else {
      pbox(mb, gx + sign * (bw / 2 - 0.1), gx + face + sign * th / 2, -0.35, 0.06, gz - W2 - 0.3, gz + W2 + 0.3, 'stone', '瓮城台基');
      wallRun(mb, [gx + sign * bw / 2, gz - W2], [gx + face, gz - W2], H, th, wo);
      wallRun(mb, [gx + sign * bw / 2, gz + W2], [gx + face, gz + W2], H, th, wo);
      wallRun(mb, [gx + face, gz - W2 - th / 2], [gx + face, gz + off - gap / 2], H, th, wo);
      wallRun(mb, [gx + face, gz + off + gap / 2], [gx + face, gz + W2 + th / 2], H, th, wo);
      gateHouse(mb, gx + face, gz + off, Object.assign({}, o, { wallH: H, wallT: th, gateW: gw, gateTowerOn: false }), 'z');
      if (o.arrowTower !== false) arrowTower(mb, gx + face, gz + off, 4.4, gw + 4, H, o, 'z');
    }
  }

  // 箭楼：两层砖墩楼，正面密排箭窗
  function arrowTower(mb, cx, cz, w, d, H, o, along) {
    const sub = building({
      type: 'ge', bays: 3, bayW: w / 3, depth: d, floors: 2, floorH: 2.6, baseH: 0.4, steps: 0,
      wallMat: 'brick', colMat: 'timber', tileColor: o.roofColor, eave: 1.0, slope: 0.5,
      upturn: 0.4, roofType: 'gableHip', dougong: true, dgScale: 0.7,
      cut: { front: false, back: false, left: false, right: false, roof: false }
    });
    sub.rotateY(along === 'x' ? 0 : 90, 0, 0);
    sub.translate(cx, H + 0.4, cz);
    mb.merge(sub);
  }

  // 街边摊：案台 + 四柱布棚 + 三色货物
  function streetStall(mb, x, z, axis, s) {
    const w = 3.2 * s, d = 1.5 * s;
    const X = (a) => (axis === 'x' ? x + a : x);
    const Z = (a) => (axis === 'x' ? z : z + a);
    const box = (a0, a1, y0, y1, b0, b1, mat, tag) => {
      if (axis === 'x') mb.box(x + a0, x + a1, y0, y1, z + b0, z + b1, mat, tag);
      else mb.box(x + b0, x + b1, y0, y1, z + a0, z + a1, mat, tag);
    };
    box(-w / 2, w / 2, 0.82, 0.9, -d / 2, d / 2, 'wood', '摊·案台');
    for (const a of [-w / 2 + 0.18, w / 2 - 0.18]) {
      for (const b of [-d / 2 + 0.18, d / 2 - 0.18]) {
        box(a - 0.07, a + 0.07, 0, 0.82, b - 0.07, b + 0.07, 'woodDark', '摊·案腿');
      }
    }
    for (const a of [-w / 2 + 0.12, w / 2 - 0.12]) {
      for (const b of [-d / 2 + 0.12, d / 2 - 0.12]) {
        box(a - 0.06, a + 0.06, 0, 2.3, b - 0.06, b + 0.06, 'woodDark', '摊·棚柱');
      }
    }
    // 布棚：条纹棚顶 + 前檐垂布，远看就是市集摊
    const stripes = 6, sw = (w + 0.5) / stripes;
    for (let i = 0; i < stripes; i++) {
      const a0 = -w / 2 - 0.25 + sw * i;
      box(a0, a0 + sw, 2.3, 2.38, -d / 2 - 0.28, d / 2 + 0.28,
        i % 2 ? 'paintBlue' : 'paper', '摊·布棚');
    }
    box(-w / 2 - 0.3, w / 2 + 0.3, 2.4, 2.46, -0.03, 0.03, 'woodDark', '摊·棚脊');
    box(-w / 2 - 0.25, w / 2 + 0.25, 2.14, 2.3, d / 2 + 0.18, d / 2 + 0.3, 'paintBlue', '摊·前檐');
    const goods = [['gold', -0.7], ['paintGreen', 0], ['cloth', 0.7]];
    for (const [mat, a] of goods) box(a - 0.35, a + 0.35, 0.9, 1.16, -d / 2 + 0.2, -d / 2 + 0.75, mat, '摊·货物');
    if (s > 0.9) GF.parts.lantern(mb, X(-w / 2 + 0.2), 2.0, Z(d / 2 - 0.2), 0.45, '摊·灯笼');
  }

  // 幌子 / 招牌：一根杆挑一块竖板，板面朝向街心
  function shopSign(mb, x, z, axis, mat, w, h) {
    w = w || 1.0; h = h || 1.9;
    mb.boxC(x, z, 0.1, 0.1, 0, 3.8, 'wood', '幌杆');
    mb.boxC(x, z, 0.24, 0.24, 3.8, 3.94, 'gold', '幌杆·顶');
    if (axis === 'x') mb.box(x - w / 2, x + w / 2, 1.9, 1.9 + h, z - 0.04, z + 0.04, mat, '幌子');
    else mb.box(x - 0.04, x + 0.04, 1.9, 1.9 + h, z - w / 2, z + w / 2, mat, '幌子');
  }

  // 街灯：一根木杆挑一盏灯笼
  function streetLamp(mb, x, z, s) {
    s = s || 0.72;
    mb.boxC(x, z, 0.1, 0.1, 0, 2.9, 'wood', '灯杆');
    mb.boxC(x, z, 0.6, 0.6, 2.86, 2.94, 'woodDark', '灯杆·横担');
    GF.parts.lantern(mb, x, 2.2, z, s, '街灯');
  }

  /* --------------------------------------------------------------------------
   * 古建配方入城
   * 城市里的“建筑群”优先取自古建工坊的 preset：主栋 + 可选厢房/牌坊，
   * 整组先量包围盒，只有真正塞得进地块才落位；外来 JSON 配方也走同一套。
   * ------------------------------------------------------------------------ */
  const HOUSE_KEYS = ['jiangnan', 'huizhou', 'hanMin', 'tangMin', 'songMin'];
  const SMALL_KEYS = ['ting', 'bajiaoting', 'yuandian', 'shuixie', 'paifang'];

  function presetSize(key) {
    if (!GF.getPreset) return { w: 10, d: 8 };
    const q = GF.getPreset(key);
    if (q.type === 'courtyard') return { w: (q.courtW || 20) + 1.6, d: (q.courtD || 18) + 1.6 };
    if (q.type === 'pagoda') {
      const w = Math.max(8.5, (q.tierR || 2) * 2 + 2.2);
      return { w, d: w };
    }
    if (q.type === 'archway') return { w: (q.bays || 3) * (q.bayW || 3) + 2.4, d: 3.4 };
    const w = (q.bays || 3) * (q.bayW || 3) + 2 * (q.eave || 1) + 2.4;
    const d = (q.depth || 6) + 2 * (q.eave || 1) + 2.2;
    return { w, d };
  }

  function cleanCityEnv(rec, city) {
    rec.env = Object.assign({}, rec.env || {}, {
      showGround: false, ground: 'none', groundSize: 0, trees: [], rocks: 0,
      pond: null, banners: 0, path: false, props: [], items: [], auto: [], move: null
    });
    // 城里用的是实体建筑，不是古建页的“剖切展示房”。古建配方默认会按
    // front/right 切掉前墙、右墙给内部看，转到侧后方就会像墙/屋面整块消失。
    // 入城统一关闭四个方向的剖切，前后左右墙、屋面都按完整高面数生成。
    rec.cut = { front: false, right: false, left: false, back: false, roof: false };
    rec.render = Object.assign({}, rec.render || {}, { transparent: true, ppm: city.render.ppm });
    return rec;
  }

  function buildPresetMesh(key, seed, city) {
    if (!GF.getPreset || !GF.build) return null;
    const rec = GF.getPreset(key);
    rec.seed = seed || rec.seed;
    cleanCityEnv(rec, city);
    try { return GF.build(rec, { ppm: city.render.ppm, detail: 3 }); } catch (e) { return null; }
  }

  function buildRecipeMesh(src, seed, city) {
    if (!src || !GF.build) return null;
    let rec;
    try { rec = GF.normalize(JSON.parse(JSON.stringify(src))); } catch (e) { return null; }
    if (!rec || rec.type === 'city') return null;
    rec.seed = seed || rec.seed || city.seed;
    cleanCityEnv(rec, city);
    try { return GF.build(rec, { ppm: city.render.ppm, detail: 3 }); } catch (e) { return null; }
  }

  function meshBox(m) {
    const b = m.bounds();
    return { x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1, w: b.x1 - b.x0, d: b.z1 - b.z0 };
  }

  function centerMesh(m) {
    const b = meshBox(m);
    m.translate(-(b.x0 + b.x1) / 2, 0, -(b.z0 + b.z1) / 2);
    return m;
  }

  function fitsArea(m, areaW, areaD, margin) {
    const b = meshBox(m);
    return b.w <= areaW - (margin || 0) && b.d <= areaD - (margin || 0);
  }

  function appendIfFits(base, piece, areaW, areaD, margin) {
    const a = meshBox(base), b = meshBox(piece);
    const x0 = Math.min(a.x0, b.x0), x1 = Math.max(a.x1, b.x1);
    const z0 = Math.min(a.z0, b.z0), z1 = Math.max(a.z1, b.z1);
    if (x1 - x0 > areaW - (margin || 0) || z1 - z0 > areaD - (margin || 0)) return false;
    base.merge(piece);
    centerMesh(base);
    return true;
  }

  function chooseClusterKey(areaW, areaD, rng) {
    const pool = [];
    const add = (keys, weight) => {
      for (const k of keys) {
        const s = presetSize(k);
        if (s.w <= areaW - 1.2 && s.d <= areaD - 1.2) {
          for (let i = 0; i < weight; i++) pool.push(k);
        }
      }
    };
    if (areaW >= 20 && areaD >= 20) {
      add(['siyuan'], 10); add(['daoguan'], 4); add(['langyuan'], 5); add(['yuanlin'], 4);
    }
    if (areaW >= 15 && areaD >= 13) { add(['siheyuan'], 12); add(['xiaoxiang'], 7); }
    if (areaW >= 13 && areaD >= 8) {
      add(['qing', 'tang', 'wujian'], 8); add(['xieshan', 'juanpeng', 'luding'], 7);
    }
    if (areaW >= 8.5 && areaD >= 6) {
      add(['fanlou', 'chongge', 'shizijia', 'fanhuaju', 'shilou', 'lou', 'tengwang', 'feiyun'], 7);
    }
    if (areaW >= 7.2 && areaD >= 4.6) { add(HOUSE_KEYS, 9); }
    if (areaW >= 9 && areaD >= 6.2) { add(['ta', 'muta', 'leifeng', 'yingxian'], 5); }
    if (areaW >= 8 && areaD >= 5.6) { add(SMALL_KEYS, 5); }
    if (!pool.length) { add(HOUSE_KEYS.concat(SMALL_KEYS), 1); }
    if (!pool.length) return null;
    return pool[rng.int(0, pool.length - 1)];
  }

  // 主栋取古建 preset，再按剩余地块加一栋厢房/牌坊，形成“建筑群”而不是单体
  function buildPresetCluster(key, city, seed, rng, areaW, areaD) {
    let main = buildPresetMesh(key, seed, city);
    if (!main || !main.triCount) return null;
    const rots = [0, 90, 180, 270];
    main.rotateY(rots[rng.int(0, 3)]);
    centerMesh(main);
    if (!fitsArea(main, areaW, areaD, 1.2)) {
      main = buildPresetMesh(key, seed, city);
      if (!main) return null;
      centerMesh(main);
      if (!fitsArea(main, areaW, areaD, 1.2)) return null;
    }

    const mbBox = meshBox(main);
    const isHouse = HOUSE_KEYS.indexOf(key) >= 0;
    const sideKey = HOUSE_KEYS[rng.int(0, HOUSE_KEYS.length - 1)];

    // 宅院/殿宇旁边补一栋厢房或民居，形成有主次的院落群
    if (areaW >= mbBox.w + 7.8 && areaD >= Math.max(5.8, mbBox.d * 0.62)) {
      const side = buildPresetMesh(sideKey, seed + 17, city);
      if (side) {
        side.rotateY(rng.next() < 0.5 ? 0 : 180);
        const sb = meshBox(side);
        const dir = rng.next() < 0.5 ? -1 : 1;
        side.translate(dir * (mbBox.w / 2 + 1.1 + sb.w / 2), 0, rng.range(-1.4, 1.4));
        appendIfFits(main, side, areaW, areaD, 0.8);
      }
    }

    // 主栋前留出牌坊/小亭，作为建筑群的门面
    const now = meshBox(main);
    if (areaD >= now.d + 6.2 && areaW >= 8.5) {
      const frontKey = isHouse ? (rng.next() < 0.55 ? 'paifang' : 'ting') : 'paifang';
      const front = buildPresetMesh(frontKey, seed + 31, city);
      if (front) {
        const fb = meshBox(front);
        const dir = rng.next() < 0.5 ? -1 : 1;
        front.translate(rng.range(-2.0, 2.0), 0, dir * (now.d / 2 + 1.0 + fb.d / 2));
        appendIfFits(main, front, areaW, areaD, 0.8);
      }
    }
    return main;
  }

  /* ————— R2：地块内错排扫描行落位 —————
   * 主轴锚定：地块长边即摆放主轴，所有单体先转置对齐主轴、再叠加
   * ±8° 朝向微扰，让微观群落方向随地块自然变化，而非全城同一个轴；
   * Footprint 实测（meshBox）驱动行内连续铺放，短轴方向逐行扫描，
   * 偶数行错缝半个单体宽 + 随机巷幅，形成“犬牙交错”的密集聚落。
   * 主栋（preset 群组）优先占位，剩余面积用民居/院落填充。 */
  function packLotBuildings(mb, cx, cz, areaW, areaD, city, rng, kinds, wardCount) {
    const alongX = areaW >= areaD;                    // 主轴是否沿 x
    const a = (alongX ? 0 : 90) + rng.range(-8, 8);   // 主轴角 + 微扰
    const W = Math.max(areaW, areaD) - 1.0;           // 主轴跨
    const D = Math.min(areaW, areaD) - 1.0;           // 短轴跨
    if (W < 4.6 || D < 4.6) return false;
    const sinA = Math.sin(a * Math.PI / 180), cosA = Math.cos(a * Math.PI / 180);
    // 单体长边先转贴本地 x 轴，再整体旋转到主轴角——主轴无论沿 x 还是沿 z
    // 都保证长边贴合主轴，避免竖向地块里建筑被转成垂直于主轴方向。
    const orient = (m) => {
      let b = meshBox(m);
      if (b.w < b.d) m.rotateY(90, 0, 0);
      m.rotateY(a, 0, 0);
      return meshBox(m);
    };

    // 候选单体池：主栋（preset 群组）优先，剩余用民居填充
    const items = [];
    const N = Math.min(7, Math.max(2, Math.round(areaW * areaD / 46)));
    const mainKey = (areaW >= 8.5 && areaD >= 6) ? chooseClusterKey(areaW, areaD, rng) : null;
    let mainUsed = !mainKey;
    for (let i = 0; i < N; i++) {
      let m = null;
      if (!mainUsed) {
        m = buildPresetCluster(mainKey, city, city.seed + wardCount * 131 + i * 7, rng, areaW, areaD);
        if (m && m.triCount) mainUsed = true;
      }
      if (!m || !m.triCount) {
        m = building(kinds[rng.int(0, kinds.length - 1)]);
        centerMesh(m);
        m.rotateY(rng.int(0, 3) * 90, 0, 0);
      }
      if (!m || !m.triCount) continue;
      const b = orient(m);
      if (b.w > W - 0.4 || b.d > D - 0.4) continue;   // 超地块单体直接丢弃，防越界穿墙
      items.push({ m, fw: b.w, fd: b.d });
    }
    if (!items.length) return false;

    // 错排扫描行：行内沿主轴连续铺放，短轴逐行推进，隔行错缝
    const gapU = rng.range(0.9, 1.8), gapV = rng.range(1.2, 2.2);
    let u = -W / 2, v = -D / 2, row = 0, rowDeep = 0;
    let placed = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (u + it.fw > W / 2 && rowDeep > 0) {
        v += rowDeep + gapV;
        row++;
        rowDeep = 0;
        u = -W / 2 + (row % 2 ? (items[i - 1] ? items[i - 1].fw * 0.5 : it.fw * 0.5) : 0);
        if (v + it.fd > D / 2) break;
      }
      const cu = u + it.fw / 2, cv = v + it.fd / 2;
      const gx = cx + (cu * cosA - cv * sinA);
      const gz = cz + (cu * sinA + cv * cosA);
      it.m.translate(gx, 0, gz);
      mb.merge(it.m);
      placed++;
      u += it.fw + gapU;
      rowDeep = Math.max(rowDeep, it.fd);
    }
    return placed > 0;
  }

  function placeExtraMesh(mb, ex, cx, cz, areaW, areaD, city, rng) {
    const src = ex.recipe || ex;
    const m = buildRecipeMesh(src, city.seed + (ex.seedOffset || 0), city);
    if (!m || !m.triCount) return false;
    const rot = Number(ex.rot);
    m.rotateY(isFinite(rot) ? rot : [0, 90, 180, 270][rng.int(0, 3)]);
    const b = meshBox(m);
    const s = Math.min(1, (areaW - 1.2) / Math.max(0.1, b.w), (areaD - 1.2) / Math.max(0.1, b.d));
    if (!(s >= 0.3)) return false;
    if (s < 0.995) m.scale(s);
    m.translate(cx, 0, cz);
    mb.merge(m);
    return true;
  }

  // 坊墙：四面围合，南面留坊门；只用于 streetMode='ward'，market 模式不生成。
  function wardWall(mb, o, x0, x1, z0, z1) {
    const w = x1 - x0, d = z1 - z0;
    if (w < 5.2 || d < 5.2) return null;
    const t = 0.28, wh = Math.max(1.4, Number(o.blockWallH) || 2.2);
    const gw = Math.min(3.8, Math.max(2.4, w * 0.3));
    const gx = (x0 + x1) / 2 + (o.seed % 2 ? w * 0.08 : -w * 0.08);
    pbox(mb, x0, x1, 0, wh, z0, z0 + t, 'plaster', '坊墙');
    pbox(mb, x0, x0 + t, 0, wh, z0, z1, 'plaster', '坊墙');
    pbox(mb, x1 - t, x1, 0, wh, z0, z1, 'plaster', '坊墙');
    // 南面留门洞
    pbox(mb, x0, gx - gw / 2, 0, wh, z1 - t, z1, 'plaster', '坊墙');
    pbox(mb, gx + gw / 2, x1, 0, wh, z1 - t, z1, 'plaster', '坊墙');
    // 坊门：门柱 + 横枋 + 门额
    for (const s of [-1, 1]) pbox(mb, gx + s * gw / 2 - 0.12, gx + s * gw / 2 + 0.12, 0, wh + 1.1, z1 - 0.5, z1 + 0.08, 'wood', '坊门·门柱');
    pbox(mb, gx - gw / 2, gx + gw / 2, wh + 0.7, wh + 0.94, z1 - 0.14, z1 + 0.1, 'woodDark', '坊门·横枋');
    pbox(mb, gx - 0.55, gx + 0.55, wh + 0.3, wh + 0.66, z1 + 0.02, z1 + 0.1, 'gold', '坊门·门额');
    return { x: gx, z: z1, axis: 'x', ox: 0, oz: 1, w: gw };
  }

  GF.buildCity = function (src) {
    const r = GF.cityNormalize(src);
    const rng = new GF.RNG(r.seed);
    const mb = new GF.Mesh();
    const HW = r.w / 2, HD = r.d / 2, H = r.wallH, T = r.wallT, GW = r.gateW;

    /* R3 城内水系：河骨规划（避开主街与宫城轴线）；有河则先挖河、后做地块，避免区块压水 */
    const river = r.river ? planRiver(r, rng) : null;
    const riverZ0 = river ? river.zc - river.hw - 1.1 : 0;
    const riverZ1 = river ? river.zc + river.hw + 1.1 : 0;

    /* 城内地面：夯土 + 沿墙砖铺；有河时地面沿河道带南北切分，露出河槽 */
    if (river) {
      pbox(mb, -HW + T, HW - T, -1.05, 0.02, -HD + T, riverZ0, 'soil', '城内地面');
      pbox(mb, -HW + T, HW - T, -1.05, 0.02, riverZ1, HD - T, 'soil', '城内地面');
    } else {
      pbox(mb, -HW + T, HW - T, -0.4, 0.02, -HD + T, HD - T, 'soil', '城内地面');
    }
    const bw = 3.0;
    for (const s of [-1, 1]) {
      pbox(mb, -HW + T, HW - T, 0, 0.03, s > 0 ? HD - T - bw : -HD + T, s > 0 ? HD - T : -HD + T + bw, 'brickB', '墙根');
      pbox(mb, s > 0 ? HW - T - bw : -HW + T, s > 0 ? HW - T : -HW + T + bw, 0, 0.03, -HD + T, HD - T, 'brickB', '墙根');
    }
    /* 沿墙环形补基：城墙墙基(±(T+0.8)/2 之内沿)与城内地面/墙根砖外缘之间还有约
       ((T+0.8)/2 - T) 的空带，四周一圈没有底面就成透白环；用与墙根同层砖带补上
       （同标高顶面 0.03 防共面闪烁；东西墙水关券洞段留给券洞水面承接）。 */
    {
      const s1 = (T + 0.8) / 2;        // 墙基内沿相对墙心的偏移
      const s0 = T - 0.05;             // 与墙根砖带外缘略重叠
      const ringZ = HD - s1 + 0.15;    // 南北向环带上缘（略盖住墙基内沿防接缝）
      const ewIn = s1 + 0.15;          // 东西向砖带外沿超出墙基内沿的量（镜像对称）
      const ovIn = 0.45;               // 砖带内沿向城内延伸的量：越过城内地面边界(HW-T/HD-T)消除边界光栅缝
      // 南北向（沿东西墙面的砖带）：x 贯穿城墙两侧（到墙身 ±HW 内沿），
      // 必须越过 ±(HW - s0=44.05) 多覆盖 0.5m，压住 (HW-s0..HW-s0+0.5] 与 [-(HW-s0)-0.5..-(HW-s0)) 的缝；
      // 不得超出墙身 ±HW，避免在护城河上空悬空；
      // z 内沿向城内推进 ovIn，越过城内地面南/北界 ±(HD-T)=±(HW-T-?)，消除与其边界间 0.05m 无覆盖窄带。
      for (const s of [-1, 1]) {
        pSlab(mb, -HW + 0.05, HW - 0.05, 0, 0.03, s > 0 ? HD - s0 - ovIn : -ringZ, s > 0 ? ringZ : -HD + s0 + ovIn, 'brickB', '沿墙砖带');
      }
      if (river) {
        // 东西向（沿南北墙面的砖带）：券洞段留空，由券洞水面承接；
        // 内沿镜像对称覆盖到 ±(HW - s0)（含 ±44.5 格），外沿到墙基外沿外侧；
        // x 内沿向城内推进 ovIn，越过城内地面东西界 ±(HW-T) 消除边界光栅缝
        const zSegs = [[-ringZ, river.gateLo], [river.gateHi, ringZ]];
        for (const s of [-1, 1]) {
          for (const zg of zSegs) {
            pSlab(mb, s > 0 ? HW - s0 - ovIn : -HW - ewIn, s > 0 ? HW + ewIn : -HW + s0 + ovIn, 0, 0.03, zg[0], zg[1], 'brickB', '沿墙砖带');
          }
        }
      } else {
        for (const s of [-1, 1]) {
          pSlab(mb, s > 0 ? HW - s0 - ovIn : -HW - ewIn, s > 0 ? HW + ewIn : -HW + s0 + ovIn, 0, 0.03, -ringZ, ringZ, 'brickB', '沿墙砖带');
        }
      }
    }

    /* 河道开挖：水面/河床与护城河同标高，防共面闪烁；随后接入跨河主桥与东西水关 */
    if (river) {
      carveRiver(mb, river, r, rng);
      /* R6 水岸缝合：沿河两岸铺柳/石/桩/灯、水埠与乌篷舟（独立rng，不影响主流程） */
      riverLife(mb, river, r, new GF.RNG(r.seed + 90001));
    }

    /* 护城河：四条水面 + 外驳岸 + 四门桥
     * 水面/驳岸均以 quad 大片直接铺设（mat 顶面绕向与 box/cslab 顶面一致，法线朝上），
     * 避开 box 按 0.22 m 步距细分把百平米级薄板推到百万面级的问题。 */
    if (r.moat) {
      const mw = r.moatW, hw2 = HW + mw, hd2 = HD + mw;
      // 四段水面：与城墙同轴整带，四角由驳岸交叠盖住
      mb.quad([-hw2, -0.02, hd2 - mw], [-hw2, -0.02, hd2], [hw2, -0.02, hd2], [hw2, -0.02, hd2 - mw], 'water', '护城河');
      mb.quad([-hw2, -0.02, -hd2], [-hw2, -0.02, -hd2 + mw], [hw2, -0.02, -hd2 + mw], [hw2, -0.02, -hd2], 'water', '护城河');
      mb.quad([-hw2, -0.02, -hd2], [-hw2, -0.02, hd2], [-hw2 + mw, -0.02, hd2], [-hw2 + mw, -0.02, -hd2], 'water', '护城河');
      mb.quad([hw2 - mw, -0.02, -hd2], [hw2 - mw, -0.02, hd2], [hw2, -0.02, hd2], [hw2, -0.02, -hd2], 'water', '护城河');
      // 四段驳岸：顶面 + 迎水侧立面（水面上半段可见），其余面被郊野地面/城墙根压住
      for (const s of [-1, 1]) {
        mb.quad([-hw2 - 0.9, 0.5, s > 0 ? hd2 : -hd2 - 0.9], [-hw2 - 0.9, 0.5, s > 0 ? hd2 + 0.9 : -hd2], [hw2 + 0.9, 0.5, s > 0 ? hd2 + 0.9 : -hd2], [hw2 + 0.9, 0.5, s > 0 ? hd2 : -hd2 - 0.9], 'stone', '驳岸');
        mb.quad([-hw2 - 0.9, -0.02, s > 0 ? hd2 : -hd2 - 0.9], [-hw2 - 0.9, 0.5, s > 0 ? hd2 : -hd2 - 0.9], [hw2 + 0.9, 0.5, s > 0 ? hd2 : -hd2 - 0.9], [hw2 + 0.9, -0.02, s > 0 ? hd2 : -hd2 - 0.9], 'stone', '驳岸');
        mb.quad([s > 0 ? hw2 : -hw2 - 0.9, -0.02, -hd2], [s > 0 ? hw2 : -hw2 - 0.9, 0.5, -hd2], [s > 0 ? hw2 + 0.9 : -hw2, 0.5, -hd2], [s > 0 ? hw2 + 0.9 : -hw2, -0.02, -hd2], 'stone', '驳岸');
        mb.quad([s > 0 ? hw2 : -hw2 - 0.9, -0.02, hd2], [s > 0 ? hw2 + 0.9 : -hw2, -0.02, hd2], [s > 0 ? hw2 + 0.9 : -hw2, 0.5, hd2], [s > 0 ? hw2 : -hw2 - 0.9, 0.5, hd2], 'stone', '驳岸');
      }
      // 四座门桥：石桥或吊桥；有瓮城时从瓮城正门起步
      {
        const GW2 = (GW / 2) * 0.85;
        const half = GW2;
        const mat = r.drawbridge ? 'wood' : 'slabTop';
        const wOff = r.wengcheng ? (r.wengOffset == null ? 0.35 : r.wengOffset) * (r.wengW / 2) : 0;
        const s0 = r.wengcheng ? T / 2 + (r.wengD || 10) : T / 2 + 0.8;
        const s1 = T / 2 + r.moatW + 0.8;
        if (s1 - s0 > 0.6) {
          const make = (axis, sign) => {
            const a0 = sign > 0 ? s0 : -s1, a1 = sign > 0 ? s1 : -s0;
            const c0 = wOff;
            if (r.drawbridge && r.bridgeUp) {
              if (axis === 'x') pbox(mb, c0 - half, c0 + half, 0, s1 - s0, sign > 0 ? HD + s0 : -HD - s0 - 0.22, sign > 0 ? HD + s0 + 0.22 : -HD - s0, 'woodDark', '吊桥·收起');
              else pbox(mb, sign > 0 ? HW + s0 : -HW - s0 - 0.22, sign > 0 ? HW + s0 + 0.22 : -HW - s0, 0, s1 - s0, c0 - half, c0 + half, 'woodDark', '吊桥·收起');
            } else {
              if (axis === 'x') pbox(mb, c0 - half, c0 + half, 0, 0.24, HD + a0, HD + a1, mat, r.drawbridge ? '吊桥' : '桥面');
              else pbox(mb, HW + a0, HW + a1, 0, 0.24, c0 - half, c0 + half, mat, r.drawbridge ? '吊桥' : '桥面');
              if (r.drawbridge) {
                for (const s of [-1, 1]) {
                  if (axis === 'x') {
                    pbox(mb, c0 + s * half - 0.08, c0 + s * half + 0.08, 0.24, 1.3, HD + a0, HD + a0 + 0.2, 'wood', '吊桥栏杆');
                    pbox(mb, c0 + s * half - 0.08, c0 + s * half + 0.08, 0.24, 1.3, HD + a1 - 0.2, HD + a1, 'wood', '吊桥栏杆');
                  } else {
                    pbox(mb, HW + a0, HW + a0 + 0.2, 0.24, 1.3, c0 + s * half - 0.08, c0 + s * half + 0.08, 'wood', '吊桥栏杆');
                    pbox(mb, HW + a1 - 0.2, HW + a1, 0.24, 1.3, c0 + s * half - 0.08, c0 + s * half + 0.08, 'wood', '吊桥栏杆');
                  }
                }
              }
            }
          };
          make('x', 1); make('x', -1); make('z', 1); make('z', -1);
        }
      }
    }

    /* 郊野地面：护城河/城墙外围铺一圈草坡，从驳岸外沿向外延伸，压住取景白底。
     * 环形条带避开水面（与护城河/城内河道互不重叠），标高与城内地面同层防共面闪烁。
     * 大平面不走 pbox（box 按 0.22 m 步距细分会把超大板推到百万面级），
     * 直接以 quad 出四条无边距整板，延伸 EXT 即覆盖全部取景/导出路径的安全边距。 */
    {
      const mw = r.moat ? r.moatW : 0;
      const inX = r.moat ? HW + mw + 0.9 : HW + T + 5.5;
      const inZ = r.moat ? HD + mw + 0.9 : HD + T + 5.5;
      const GY = 0.02, EXT = 20;
      const outX = inX + EXT, outZ = inZ + EXT;
      // 四条带状板（顶面绕向与 box 顶面一致，法线朝上）：
      // 南北两带横贯 ±outX，东西两带夹在中部 ── 四带合围成「回」字形郊野
      mb.quad([-outX, GY, inZ], [-outX, GY, outZ], [outX, GY, outZ], [outX, GY, inZ], 'grass', 'ground');
      mb.quad([-outX, GY, -outZ], [-outX, GY, -inZ], [outX, GY, -inZ], [outX, GY, -outZ], 'grass', 'ground');
      mb.quad([inX, GY, -inZ], [inX, GY, inZ], [outX, GY, inZ], [outX, GY, -inZ], 'grass', 'ground');
      mb.quad([-outX, GY, -inZ], [-outX, GY, inZ], [-inX, GY, inZ], [-inX, GY, -inZ], 'grass', 'ground');
    }

    /* 城墙（四面，门处断开）
     * 东西墙有水关时，在 river.gateLo..gateHi 之间让出券洞缺口，
     * 河经券洞流入城内；缺口上方由 carveRiver 的券顶与门墩封边。 */
    const seg = (a, b) => wallRun(mb, a, b, H, T, r);
    seg([-HW, HD], [-GW / 2, HD]); seg([GW / 2, HD], [HW, HD]);
    seg([-HW, -HD], [-GW / 2, -HD]); seg([GW / 2, -HD], [HW, -HD]);
    if (river) {
      // 东西墙沿 z 分三段：北段、券洞缺口、南段
      const zSegs = (x, zA, zB) => {
        const gLo = river.gateLo, gHi = river.gateHi;
        if (zB <= gLo || zA >= gHi) { seg([x, zA], [x, zB]); return; } // 未与水关相交
        if (zA < gLo) seg([x, zA], [x, gLo]);
        if (zB > gHi) seg([x, gHi], [x, zB]);
      };
      zSegs(HW, -HD, -GW / 2); zSegs(HW, GW / 2, HD);
      zSegs(-HW, -HD, -GW / 2); zSegs(-HW, GW / 2, HD);
    } else {
      seg([HW, -HD], [HW, -GW / 2]); seg([HW, GW / 2], [HW, HD]);
      seg([-HW, -HD], [-HW, -GW / 2]); seg([-HW, GW / 2], [-HW, HD]);
    }

    /* 四门城楼 + 四角角楼 */
    gateHouse(mb, 0, HD, r, 'x');
    gateHouse(mb, 0, -HD, r, 'x');
    gateHouse(mb, HW, 0, r, 'z');
    gateHouse(mb, -HW, 0, r, 'z');
    if (r.wengcheng) {
      barbican(mb, r, 0, HD, 'x', 1);
      barbican(mb, r, 0, -HD, 'x', -1);
      barbican(mb, r, HW, 0, 'z', 1);
      barbican(mb, r, -HW, 0, 'z', -1);
    }
    if (r.tower) {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const northW = r.northW > 0 ? r.northW / 2 : (r.cityShape === 'trapezoid' ? HW * 0.85 : HW);
        const cx = sx * (sz < 0 ? northW : HW), cz = sz * HD;
        // 角台：从地起砖石墩，接住角楼；角楼不再只靠墙顶一块薄板悬挑。
        mb.boxC(cx, cz, T + 2.0, T + 2.0, -0.5, 0.05, 'stone', '角台·基');
        mb.boxC(cx, cz, T + 1.2, T + 1.2, 0, 0.9, 'stone', '角台·石脚');
        mb.taper(cx, cz, T + 1.2, T + 1.2, T + 0.6, T + 0.6, 0.9, H - 0.22, 'brick', '角台·砖身');
        mb.boxC(cx, cz, T + 0.7, T + 0.7, H - 0.22, H, 'stoneDark', '角台·压顶');
        const sub = building({
          type: 'ge', bays: 2, bayW: 2.2, depth: 4.4, floors: 2,
          floorH: 2.4, baseH: 0, baseOn: false, steps: 0,
          wallMat: 'timber', colMat: 'timber', tileColor: r.roofColor, eave: 0.9, slope: 0.5,
          upturn: 0.5, roofType: 'gableHip', dougong: true, dgScale: 0.7
        });
        sub.translate(cx, H + 0.18, cz);
        mb.merge(sub);
      }
    }

    /* 街网：主街 + 随机宽度里坊（不再是一张等宽方格）
     * 路面单独抬高并分层，避免和城内地面、广场、御道共面打架：
     * 主街 0.10 / 里坊街 0.11 / 御道 0.12，差值只有几厘米，像素上看不出台阶。 */
    const road = (x0, x1, z0, z1, mat, tag, top) => pbox(mb, x0, x1, 0.03, top == null ? 0.10 : top, z0, z1, mat || 'slabTop', tag || '街道');
    const rw = r.roadW;
    // 竖向道路跨河时在河道带断开：让出水面与跨河桥（carveRiver 已铺桥面板承接南北两段）
    const zSeg = (x0, x1, zlo, zhi, mat, tag, top) => {
      if (!river || zhi <= riverZ0 || zlo >= riverZ1) { road(x0, x1, zlo, zhi, mat, tag, top); return; }
      if (zlo < riverZ0) road(x0, x1, zlo, riverZ0, mat, tag, top);
      if (zhi > riverZ1) road(x0, x1, riverZ1, zhi, mat, tag, top);
    };
    road(-HW + T, HW - T, -rw / 2, rw / 2);
    zSeg(-rw / 2, rw / 2, -HD + T, HD - T);
    // 御道：主街中间一条颜色更深的石带，宽约占主街四成
    const yd = rw * 0.22;
    road(-HW + T, HW - T, -yd, yd, 'stoneBTop', '御道', 0.12);
    zSeg(-yd, yd, -HD + T, HD - T, 'stoneBTop', '御道', 0.12);
    // 河沿道：沿河道南北岸各留一条步道，衔接两岸地块，避免水边悬空
    if (river) {
      road(-HW + T, HW - T, riverZ0 - 0.5, riverZ0 + 0.5, 'stoneBTop', '河沿道', 0.11);
      road(-HW + T, HW - T, riverZ1 - 0.5, riverZ1 + 0.5, 'stoneBTop', '河沿道', 0.11);
    }

    const usableX0 = -HW + T, usableX1 = HW - T;
    const usableZ0 = -HD + T, usableZ1 = HD - T;
    /* ———— R1: 面积约束递归二分 · 不规则地块 ————
     * 主干道十字把内城分成四个开放区；每个开放区从完整矩形出发，
     * 反复沿较长轴随机二分（每刀留一条随机宽街缝），直到单块面积
     * 与边长收敛。递归树的局部分支切分天然产生犬牙交错边界，
     * 地块大小错落、不再有全城对齐的等距网格——消除旧 grid 的“框感”。 */
    const lotMinSide = Math.max(6.0, rw * 0.45);
    const lots = [];
    const lotSeams = [];
    function cutRegion(x0, z0, x1, z1, dep) {
      const w = x1 - x0, h = z1 - z0;
      const gapMin = Math.max(2.0, rw * 0.30), gapMax = Math.max(gapMin, rw * 0.62);
      const tooBig = w * h > 200 && w >= lotMinSide * 1.6 && h >= lotMinSide * 1.6;
      if (!tooBig || dep >= 6) { lots.push({ x0, z0, x1, z1 }); return; }
      const splitH = rng.next() < (w / (w + h));
      const t = rng.range(0.30, 0.70);
      const gw = rng.range(gapMin, gapMax);
      if (splitH) {
        const cut = z0 + h * t;
        const zA = cut - gw / 2, zB = cut + gw / 2;
        if (zA - z0 < lotMinSide * 0.55 || z1 - zB < lotMinSide * 0.55) {
          lots.push({ x0, z0, x1, z1 }); return;
        }
        lotSeams.push({ x0, x1, z0: zA, z1: zB });
        cutRegion(x0, z0, x1, zA, dep + 1);
        cutRegion(x0, zB, x1, z1, dep + 1);
      } else {
        const cut = x0 + w * t;
        const xA = cut - gw / 2, xB = cut + gw / 2;
        if (xA - x0 < lotMinSide * 0.55 || x1 - xB < lotMinSide * 0.55) {
          lots.push({ x0, z0, x1, z1 }); return;
        }
        lotSeams.push({ x0: xA, x1: xB, z0, z1 });
        cutRegion(x0, z0, xA, z1, dep + 1);
        cutRegion(xB, z0, x1, z1, dep + 1);
      }
    }
    // 四个开放区各自沿河道带竖直拆开（分属上/下岸），河道横贯部分不再切地
    const zones = [];
    const zoneSpecs = [
      [usableX0, usableZ0, -rw / 2, -rw / 2],
      [rw / 2, usableZ0, usableX1, -rw / 2],
      [usableX0, rw / 2, -rw / 2, usableZ1],
      [rw / 2, rw / 2, usableX1, usableZ1]
    ];
    const pushZone = (z) => {
      if (z[1] >= z[3] - 0.1 || z[0] >= z[2] - 0.1) return;
      zones.push(z);
    };
    for (const z of zoneSpecs) {
      if (!river || z[3] <= riverZ0 || z[1] >= riverZ1) { pushZone(z); continue; }
      if (riverZ0 - z[1] > lotMinSide * 0.55) pushZone([z[0], z[1], z[2], riverZ0]);
      if (z[3] - riverZ1 > lotMinSide * 0.55) pushZone([z[0], riverZ1, z[2], z[3]]);
    }
    for (const z of zones) cutRegion(z[0], z[1], z[2], z[3], 0);
    // 街缝即坊巷：宽度随递归随机，偶发并坊处不铺街，留出大宅基
    for (const s of lotSeams) {
      road(s.x0, s.x1, s.z0, s.z1, 'stoneBTop', '里坊街', 0.11);
    }

    /* 地块：不设固定坊墙；建筑群优先从古建 preset 里取，塞不下才回落普通民居 */
    const nf = (v) => Math.round(v * 10) / 10;
    const kinds = [
      () => ({ type: 'house', bays: rng.int(2, 3), bayW: 2.3 + rng.next() * 0.6, depth: 4.4 + rng.next() * 1.2,
        floors: rng.int(1, 2), floorH: 2.7 + rng.next() * 0.3, baseH: 0.3, steps: 1, roofType: 'gable',
        tileColor: r.roofColor }),
      () => ({ type: 'hall', bays: 3, bayW: 2.8 + rng.next() * 0.4, depth: 6.0 + rng.next() * 1.2,
        floors: 1, floorH: 3.2, baseH: 0.5, steps: 2, roofType: 'gableHip', tileColor: r.roofColor,
        wallMat: 'plaster', colMat: 'timber', dougong: true, dgScale: 0.8 }),
      () => ({ type: 'ge', bays: 2, bayW: 2.8, depth: 5.4, floors: 2, floorH: 3.0, baseH: 0.5, steps: 1,
        roofType: 'gableHip', tileColor: r.roofColor, wallMat: 'timber', colMat: 'timber', pingzuo: true }),
      () => ({ type: 'pavilion', bays: 1, bayW: 3.2, depth: 3.2, floorH: 2.6, baseH: 0.3, steps: 1,
        roofType: 'pyramid', tileColor: r.roofColor, wallMat: 'timber', colMat: 'wood' })
    ];

    // 坊门只作为生活层的落点；没有固定坊墙后默认不生成，保留数组兼容旧逻辑
    const wardGates = [];
    const extras = (r.extras || []).slice();
    let extrasPlaced = 0, extrasSkipped = 0;
    let wardCount = 0;
    const emptyCells = [];

    /* R1 地块建筑落位：遍历不规则 lots（坐标即地块边界），保留原有
     * 四方向旋转 + 居中放置 + 大坊拆小院的落位逻辑；地块边界不再对齐
     * 全城网格，建筑群随地块形状自然错落，消除旧 grid 的“框感”。 */
    for (const lot of lots) {
      const jit = r.blockJit == null ? 1 : r.blockJit;
      const pad = rng.range(0.8, 1.2 + 2.0 * jit);
      const areaW = (lot.x1 - lot.x0) - pad * 2;
      const areaD = (lot.z1 - lot.z0) - pad * 2;
      if (areaW < 5.2 || areaD < 5.2) continue;

      const cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2;
      // 宫城只占中轴一段：按地块中心判断，别把整片北城都留空。
      // 被宫城占用的地块不能直接 continue 留裸土，否则俯视时就是一大块土黄空地；
      // 统一铺宫殿砖地，保证宫城范围内没有裸露地块。
      if (r.palace && Math.abs(cx) < 17 && cz > -HD * 0.42 && cz < HD * 0.24) {
        pbox(mb, lot.x0 + 0.2, lot.x1 - 0.2, 0.03, 0.065,
          lot.z0 + 0.2, lot.z1 - 0.2, 'slabTop', '宫城·铺地');
        continue;
      }
      wardCount++;
      // 坊制模式：地块外圈加坊墙与南坊门；街市模式保持开放街巷，不砌坊墙。
      if (r.streetMode === 'ward') {
        const wg = wardWall(mb, r, cx - areaW / 2, cx + areaW / 2, cz - areaD / 2, cz + areaD / 2);
        if (wg) wardGates.push(wg);
      }

      // 外部导入的古建配方优先落位：找得到地块就直接入城，替代本坊的随机建筑
      if (extras.length) {
        const ex = extras[0];
        if (placeExtraMesh(mb, ex, cx, cz, areaW, areaD, r, rng)) {
          extrasPlaced++;
          extras.shift();
          continue;
        }
      }

      if (rng.next() > r.density) {
        emptyCells.push({ cx, cz, areaW, areaD });
        continue;
      }

      // R2：地块内不再拆 2×2 小院、也不再砌固定院墙，交给 packLotBuildings——
      // 沿地块主轴错排扫描行铺放，单体长边转贴主轴并叠加 ±8° 朝向微扰，
      // Footprint 实测驱动行内连续铺放、短轴逐行推进，隔行错缝，
      // 主栋（preset 群组）优先占位、民居填充，形成犬牙交错的微观聚落。
      if (r.lotPack !== false) {
        packLotBuildings(mb, cx, cz, areaW, areaD, r, rng, kinds, wardCount);
      } else {
        /* 旧路径保留仅作开关切换时的快速回退（默认已切换 R2） */
        const nx = areaW > 14 ? 2 : 1, nz = areaD > 14 ? 2 : 1;
        const lotW = areaW / nx, lotD = areaD / nz;
        for (let ix = 0; ix < nx; ix++) {
          for (let iz = 0; iz < nz; iz++) {
            const lx = cx - areaW / 2 + lotW * (ix + 0.5);
            const lz = cz - areaD / 2 + lotD * (iz + 0.5);
            const rw = lotW / 2 - 0.25, rd = lotD / 2 - 0.25, wth = 0.28, why = 1.5;
            pbox(mb, lx - rw, lx + rw, 0.03, why, lz - rd, lz - rd + wth, 'brick', '院墙');
            pbox(mb, lx - rw, lx + rw, 0.03, why, lz + rd - wth, lz + rd, 'brick', '院墙');
            pbox(mb, lx - rw, lx - rw + wth, 0.03, why, lz - rd, lz + rd, 'brick', '院墙');
            pbox(mb, lx + rw - wth, lx + rw, 0.03, why, lz - rd, lz + rd, 'brick', '院墙');
            const key = chooseClusterKey(lotW, lotD, rng);
            let cluster = null;
            if (key) cluster = buildPresetCluster(key, r,
              r.seed + wardCount * 37 + rng.int(0, 29), rng, lotW, lotD);
            if (cluster) {
              cluster.translate(nf(lx), 0, nf(lz));
              mb.merge(cluster);
            } else {
              const cnt = lotW > 10 && lotD > 10 ? 2 : 1;
              for (let k = 0; k < cnt; k++) {
                const sub = building(kinds[rng.int(0, kinds.length - 1)]);
                sub.rotateY(rng.int(0, 3) * 90, 0, 0);
                sub.translate(nf(lx + rng.range(-lotW * 0.18, lotW * 0.18)), 0,
                  nf(lz + rng.range(-lotD * 0.18, lotD * 0.18)));
                mb.merge(sub);
              }
            }
          }
        }
      }
    }

    /* 空坊不能只是一块和地面同色的空白矩形，否则从高角度/低密度轻量帧看过去
     * 就像“整坊模型被相机裁掉了”。空坊统一补成有边界的园林：
     * 双块草地 + 石灯 + 树石；密度较高时再落一座小亭，保证任何视角都有实体轮廓。 */
    for (const ec of emptyCells) {
      const iw = ec.areaW - 2.2, id = ec.areaD - 2.2;
      if (iw > 4 && id > 4) {
        pbox(mb, ec.cx - iw * 0.5, ec.cx + iw * 0.14, 0.025, 0.055,
          ec.cz - id * 0.5, ec.cz + id * 0.5, 'grass', '空坊·草地');
        pbox(mb, ec.cx + iw * 0.22, ec.cx + iw * 0.5, 0.025, 0.055,
          ec.cz + id * 0.06, ec.cz + id * 0.32, 'grass', '空坊·草地');
      }
      const n = rng.int(1, ec.areaW > 12 ? 3 : 2);
      for (let i = 0; i < n; i++) {
        const kind = ['willow', 'pine', 'plum', 'gingko', 'bamboo'][rng.int(0, 4)];
        const px = ec.cx + rng.range(-ec.areaW * 0.34, ec.areaW * 0.34);
        const pz = ec.cz + rng.range(-ec.areaD * 0.34, ec.areaD * 0.34);
        GF.parts.tree(mb, px, pz, kind, rng, 0.9 + rng.next() * 0.4, '城树');
      }
      if (rng.next() < 0.45) GF.parts.rock(mb, ec.cx + rng.range(-2, 2), ec.cz + rng.range(-2, 2), 1.0 + rng.next() * 0.4, rng, '城石');
      // 高密度城池的空坊补一座小亭，避免一整格只剩铺地和树，被误读成“缺模型”
      if (r.density >= 0.55 && iw > 7 && id > 7) {
        const pv = building({
          type: 'pavilion', bays: 1, bayW: 3.0, depth: 3.0, floorH: 2.8, baseH: 0.32, steps: 1,
          roofType: 'pyramid', tileColor: r.roofColor, wallMat: 'timber', colMat: 'wood'
        });
        pv.rotateY(rng.int(0, 3) * 90, 0, 0);
        pv.translate(ec.cx - iw * 0.22, 0, ec.cz - id * 0.18);
        mb.merge(pv);
        GF.parts.stoneLantern(mb, ec.cx + iw * 0.30, ec.cz + id * 0.30, 0.8, '空坊·石灯');
      }
    }

    // 城太小、实在找不到地块的导入配方，统一记数，页面提示，不硬塞到街上
    extrasSkipped = extras.length;
    if (extrasSkipped) {
      const room = Math.max(10, Math.min(22, r.w * 0.18));
      for (const ex of extras) {
        if (placeExtraMesh(mb, ex, rng.range(-room, room), rng.range(-room, room), room * 2, room * 1.8, r, rng)) {
          extrasPlaced++; extrasSkipped--;
        }
      }
    }

    /* 中轴宫殿（axisHalls 决定纵深上排几座殿） */
    if (r.palace) {
      const halls = Math.max(1, Math.min(3, Math.round(r.axisHalls || 1)));
      const zTop = -HD * 0.34, zBot = HD * 0.06;
      const zMid = zTop + (zBot - zTop) * (halls === 1 ? 0.55 : 0.5);
      for (let i = 0; i < halls; i++) {
        const t = halls === 1 ? 0.55 : i / (halls - 1);
        const z = zTop + (zBot - zTop) * t;
        const bays = i === 0 ? 5 : (i === halls - 1 ? 5 : 3);
        const depth = i === 0 ? 10 : 8;
        const h = building({
          type: 'hall', bays, bayW: 3.6, depth, floors: 1,
          floorH: i === 0 ? 4.6 : 4.0, baseH: i === 0 ? 1.2 : 0.9, steps: 3,
          roofType: 'gableHip', tileColor: 'yellow', wallMat: 'zhu', colMat: 'timber',
          dougong: true, dgScale: 1.0, dgStyle: 'full', plaque: true, beasts: 5
        });
        h.translate(0, 0, z);
        mb.merge(h);
      }
      // 宫城不能只有中轴一殿，两侧补配殿，避免俯视时殿前是一整片空地
      for (const sx of [-10.6, 10.6]) {
        const side = building({
          type: 'hall', bays: 3, bayW: 3.0, depth: 6.0, floors: 1,
          floorH: 3.6, baseH: 0.6, steps: 2,
          roofType: 'gableHip', tileColor: 'yellow', wallMat: 'zhu', colMat: 'timber',
          dougong: true, dgScale: 0.8
        });
        side.rotateY(sx < 0 ? 90 : -90, 0, 0);
        side.translate(sx, 0, zMid);
        mb.merge(side);
      }
      // 殿后两侧再补两座小殿，填满宫城铺地，不留下整块土黄
      for (const sx of [-10.6, 10.6]) {
        const rear = building({
          type: 'hall', bays: 3, bayW: 2.8, depth: 5.0, floors: 1,
          floorH: 3.2, baseH: 0.5, steps: 2,
          roofType: 'gableHip', tileColor: 'yellow', wallMat: 'zhu', colMat: 'timber',
          dougong: true, dgScale: 0.75
        });
        rear.rotateY(sx < 0 ? 90 : -90, 0, 0);
        rear.translate(sx, 0, zMid + 7.2);
        mb.merge(rear);
      }
      const gate = building({
        type: 'gate', bays: 3, bayW: 3.2, depth: 4.4, floorH: 3.6, baseH: 0.8, steps: 2,
        roofType: 'gableHip', tileColor: 'yellow', wallMat: 'zhu', colMat: 'timber',
        dougong: true, dgScale: 0.9
      });
      gate.translate(0, 0, HD * 0.14);
      mb.merge(gate);
      pbox(mb, -14, 14, 0.03, 0.105, -HD * 0.42, HD * 0.22, 'slabTop', '宫殿广场');
    }

    /* 生活层：沿主街的摊、幌子、街灯；夜里灯多、招牌多 */
    let lifeCount = 0;
    if (r.life) {
      const dens = r.lifeDensity;
      const step = 7 + (1 - dens) * 7;
      const edge = rw / 2 - 1.0;
      const signs = ['cloth', 'paintBlue', 'paintGreen', 'gold'];
      const put = (x, z, axis) => {
        const roll = rng.next();
        if (roll > 0.12 + 0.8 * dens) return;
        const pick = rng.next();
        if (pick < (r.night ? 0.34 : 0.44)) {
          streetStall(mb, x, z, axis, 0.9 + rng.next() * 0.25);
        } else if (pick < (r.night ? 0.48 : 0.72)) {
          shopSign(mb, x, z, axis, signs[rng.int(0, signs.length - 1)], 0.8 + rng.next() * 0.5, 1.6 + rng.next() * 0.7);
        } else {
          streetLamp(mb, x, z, r.night ? 0.9 : 0.65);
        }
        lifeCount++;
      };
      for (const side of [-1, 1]) {
        for (let x = -HW + T + 7; x < HW - T - 7; x += step) {
          if (Math.abs(x) < (r.gateW || 11) * 1.5 || Math.abs(x) < 9) continue;
          if (side < 0 && Math.abs(x) < 17) continue; // 北侧中轴留给宫城
          put(x + rng.range(-1.5, 1.5), side * edge, 'x');
        }
        for (let z = -HD + T + 7; z < HD - T - 7; z += step) {
          if (Math.abs(z) < (r.gateW || 11) * 1.5 || Math.abs(z) < 9) continue;
          if (z > -HD * 0.45 && z < HD * 0.16) continue; // 中轴宫殿段
          if (river && z > riverZ0 - 2 && z < riverZ1 + 2) continue; // 河道带跨河处不摆摊
          put(side * edge, z + rng.range(-1.5, 1.5), 'z');
        }
      }
      // 坊门口的小市：按每坊实际开门方向摆，门在南/北就沿街横排，门在东/西就沿街纵排
      for (const g of wardGates) {
        const bx = g.x + g.ox * 2.0, bz = g.z + g.oz * 2.0;
        if (Math.abs(bx) > HW - T - 2 || Math.abs(bz) > HD - T - 2) continue;
        if (Math.abs(bx) < 6 && Math.abs(bz) < 6) continue;
        const alongX = g.axis === 'x';
        if (rng.next() < 0.4 + 0.5 * dens) {
          streetLamp(mb, bx - (alongX ? 2.4 : 0), bz - (alongX ? 0 : 2.4), r.night ? 0.8 : 0.65);
          streetLamp(mb, bx + (alongX ? 2.4 : 0), bz + (alongX ? 0 : 2.4), r.night ? 0.8 : 0.65);
          lifeCount += 2;
        }
        if (rng.next() < 0.35 + 0.55 * dens) {
          streetStall(mb, bx - (alongX ? 5.4 : 0), bz - (alongX ? 0 : 5.4), g.axis, 0.85 + rng.next() * 0.2);
          if (rng.next() < 0.7) streetStall(mb, bx + (alongX ? 5.4 : 0), bz + (alongX ? 0 : 5.4), g.axis, 0.85 + rng.next() * 0.2);
          lifeCount += 2;
          shopSign(mb, bx + (alongX ? 7.6 : 0), bz + (alongX ? 0 : 7.6), g.axis, signs[rng.int(0, signs.length - 1)], 0.8, 1.8);
          lifeCount++;
        }
      }
    }

    const gateStats = { south: 0, north: 0, east: 0, west: 0 };
    for (const g of wardGates) {
      if (g.axis === 'x') gateStats[g.oz > 0 ? 'south' : 'north']++;
      else gateStats[g.ox > 0 ? 'east' : 'west']++;
    }
    mb.cityInfo = { w: r.w, d: r.d, wallH: r.wallH, cells: wardCount, seed: r.seed,
      realW: r.realW, realD: r.realD, scale: r.scale,
      wengcheng: r.wengcheng ? 4 : 0, tapered: r.wallTaper, life: lifeCount,
      streetMode: r.streetMode, wallProfile: r.wallProfile, gateArch: r.gateArch,
      wardWalls: r.streetMode === 'ward' ? wardGates.length : 0,
      extras: extrasPlaced, extrasSkipped: extrasSkipped, gates: gateStats };
    return mb;
  };

  /* ---------------------------- 城池配方（chips 用） ---------------------------- */
  const PRESETS = [
    {
      key: 'standard', name: '标准城',
      recipe: { seed: 20261123, w: 100, d: 88, wallH: 9, wallT: 4.5, gateW: 11, roadW: 9.5,
        moatW: 9, cols: 3, rows: 3, density: 0.9, moat: true, matta: true, tower: true,
        palace: true, axisHalls: 1, roofColor: 'grey',
        wallProfile: 'county', gateArch: 'arch', streetMode: 'market' }
    },
    {
      key: 'capital', name: '都城·大城',
      recipe: { seed: 77102, w: 150, d: 128, wallH: 11, wallT: 5.5, gateW: 13, roadW: 11,
        moatW: 12, cols: 5, rows: 4, density: 0.95, matta: true, tower: true,
        palace: true, axisHalls: 3, bastionGap: 30, roofColor: 'grey',
        wallProfile: 'capital', gateArch: 'arch', streetMode: 'market' }
    },
    {
      key: 'water', name: '水城·护城河',
      recipe: { seed: 330517, w: 96, d: 84, wallH: 8, wallT: 4.0, gateW: 11, roadW: 8.5,
        moatW: 16, river: true, riverW: 5.5, cols: 3, rows: 3, density: 0.85, matta: false, tower: true,
        palace: false, bastionGap: 34, roofColor: 'celadon',
        wallProfile: 'county', gateArch: 'arch', streetMode: 'market' }
    },
    {
      key: 'pass', name: '关城·小城',
      recipe: { seed: 90211, w: 66, d: 58, wallH: 10, wallT: 5.0, gateW: 9, roadW: 7,
        moatW: 6, cols: 2, rows: 2, density: 0.8, matta: true, tower: true,
        palace: false, axisHalls: 1, bastionGap: 16, roofColor: 'grey', lifeDensity: 0.35,
        wallProfile: 'county', gateArch: 'arch', streetMode: 'market' }
    },
    {
      key: 'palace', name: '宫城·三殿',
      recipe: { seed: 551188, w: 118, d: 104, wallH: 10, wallT: 5.2, gateW: 12, roadW: 10,
        moatW: 10, cols: 3, rows: 3, density: 0.7, matta: true, tower: true,
        palace: true, axisHalls: 3, roofColor: 'yellow', life: false,
        wallProfile: 'palace', gateArch: 'arch', streetMode: 'market' }
    },
    {
      key: 'market', name: '坊市·密巷',
      recipe: { seed: 660122, w: 92, d: 80, wallH: 7.5, wallT: 3.75, gateW: 10, roadW: 7,
        moatW: 7, cols: 4, rows: 4, density: 1.0, matta: false, tower: false,
        palace: false, blockWallH: 1.8, bastionGap: 40, roofColor: 'grey',
        wallProfile: 'county', gateArch: 'arch', streetMode: 'market' }
    },
    /* ---- 名城四座：从古建工坊迁来（原 type:'city' 的 401–404），
       按城池参数重写，落到本页能直接出图 ---- */
    {
      key: 'tangchangan', name: '唐长安',
      recipe: { seed: 401, w: 172, d: 153, wallH: 9, wallT: 4.5, gateW: 14, roadW: 10.5,
        moatW: 9, cols: 6, rows: 6, density: 0.9, matta: true, tower: true, palace: true,
        axisHalls: 1, bastionGap: 34, blockWallH: 2.0, blockGateW: 4.0, roofColor: 'grey',
        wallProfile: 'capital', gateArch: 'guijiao', streetMode: 'ward',
        realW: 9721, realD: 8651, scale: 56.5 }
    },
    {
      key: 'luoyang', name: '洛阳',
      recipe: { seed: 402, w: 122, d: 121.6, wallH: 9, wallT: 4.5, gateW: 11, roadW: 10,
        moatW: 8, cols: 5, rows: 5, density: 0.85, matta: true, tower: true, palace: true,
        axisHalls: 2, bastionGap: 30, blockWallH: 2.0, blockGateW: 3.8, roofColor: 'grey',
        wallProfile: 'capital', gateArch: 'guijiao', streetMode: 'ward',
        realW: 7312, realD: 7290, scale: 59.9 }
    },
    {
      key: 'beijing', name: '明清北京',
      recipe: { seed: 403, w: 146, d: 146, wallH: 11, wallT: 5.5, gateW: 14, roadW: 11,
        moatW: 12, cols: 6, rows: 6, density: 0.95, matta: true, tower: true, palace: true,
        axisHalls: 3, bastionGap: 30, blockWallH: 2.2, blockGateW: 4.0, roofColor: 'yellow',
        wengcheng: true, wengD: 14, wengW: 26, wengOffset: 0.35, arrowTower: true,
        drawbridge: true, bridgeUp: false,
        wallProfile: 'capital', gateArch: 'arch', streetMode: 'market',
        realW: 6200, realD: 6200, scale: 42.5 }
    },
    {
      key: 'gugong', name: '紫禁城',
      recipe: { seed: 404, w: 76, d: 97, wallH: 6.5, wallT: 3.4, gateW: 10, roadW: 12,
        moatW: 11, cols: 2, rows: 3, density: 0.3, matta: true, tower: true, palace: true,
        axisHalls: 3, bastionGap: 60, blockWallOn: false, roofColor: 'yellow', life: false,
        wallProfile: 'palace', gateArch: 'arch', streetMode: 'market',
        realW: 753, realD: 961, scale: 9.91 }
    }
  ];

  // 补齐每个配方的默认值，便于 chips 一键切换
  PRESETS.forEach((p) => { p.recipe = GF.cityNormalize(p.recipe); });
  GF.cityList = PRESETS.map((p) => ({ key: p.key, name: p.name }));
  GF.getCityPreset = function (key) {
    const p = PRESETS.find((x) => x.key === key);
    return JSON.parse(JSON.stringify(p ? p.recipe : DEF_CITY));
  };
  // 城制结构审计：档位剖面、门洞、路网、尺度元数据逐项核对。
  GF.cityAudit = function (src) {
    const c = GF.cityNormalize(src || {});
    const issues = [];
    const bad = (k, msg) => issues.push({ level: 'error', key: k, msg });
    const warn = (k, msg) => issues.push({ level: 'warn', key: k, msg });
    const sec = GF.wallProfileSection ? GF.wallProfileSection(c.wallProfile, c.wallH, c.wallT) : null;
    if (sec) {
      if (Math.abs(c.wallT - sec.base) > 1e-4) bad('wallT', `底厚 ${c.wallT} ≠ 剖面 ${sec.base}`);
      const top = c.wallT * (1 - c.wallTaper);
      if (Math.abs(top - sec.top) > 1e-3) bad('wallTaper', `顶厚 ${top.toFixed(4)} ≠ 剖面 ${sec.top}`);
    }
    if (!(c.gateW < c.w / 2)) bad('gateW', `门洞宽 ${c.gateW} ≥ 城宽一半`);
    if (!(c.gateW < c.w - c.wallT * 2)) bad('gateW', '门洞吃掉城角');
    if (!(c.wallH > 0) || !(c.w > 0) || !(c.d > 0)) bad('size', '城宽/城深/墙高非正数');
    if (c.gateCount != null && [1, 3, 5].indexOf(Number(c.gateCount)) < 0) warn('gateCount', `门道数 ${c.gateCount} 非 1/3/5`);
    if (c.realW && c.scale && Math.abs(c.w / c.d - c.realW / c.realD) > 0.01) {
      warn('real', `工具长宽比 ${(c.w / c.d).toFixed(3)} 与实测 ${(c.realW / c.realD).toFixed(3)} 偏差 >1%`);
    }
    return { ok: issues.filter((x) => x.level === 'error').length === 0, issues };
  };
  GF.cityDefault = GF.cityDefault || function () { return JSON.parse(JSON.stringify(DEF_CITY)); };
})(typeof window !== 'undefined' ? window : globalThis);