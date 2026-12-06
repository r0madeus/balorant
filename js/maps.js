// Map definitions (3 tactical maps + firing range), collision, crate-aware 3D LOS, and BFS pathfinding.
(function (root) {
  "use strict";

  var TS = (root.TS = root.TS || {});

  var T = 32;
  var CRH = 16; // Crate height
  var EH = 22;  // Standing eye height
  var CH_EYE = 13; // Crouching eye height
  var WH = 64;  // Wall height

  var CITY_ROWS = [
    "##################################################",
    "#####################.ddddddd.####################",
    "#####################.ddddddd.####################",
    "########################...#######################",
    "##.l.......l..........l....l..........l........l##",
    "##....c.....q.##....c............##.........##..##",
    "##.......o..c.##.........o....c..##.c...o...##c.##",
    "##q.............................................##",
    "########....l....q....l....####...####....q....q##",
    "###....#......##AAA..o.....#.#.......#.....CCC..##",
    "###....#......##AAA........#...BBB...#.....CCC..##",
    "###....#........AAA........#...BBB...#.....CCC..##",
    "###....#...........##......#...BBB...#........####",
    "####..##....qo.....##.q....####...####.....o..####",
    "##.l..................l...............l........l##",
    "##..##.c......##........##......##..........##.q##",
    "##..##...o....##...c....##...c..##..c.......##c.##",
    "##.....q.................o..............o.......##",
    "####..##....####..#####....####...####....##..####",
    "###....#....#........##....#.........#....#....###",
    "###....#....#........##....#.........#....#....###",
    "###....#....#........##....#.........#....#....###",
    "###....#....#........##....#.........#....#....###",
    "###....#....#........##....#.........#....#....###",
    "########....####..#####....####...####....########",
    "##.l..................l...............l........l##",
    "##..##........##..................##........##..##",
    "##..##c..o....##...c.....o..c.....##....c...##.c##",
    "##q.....................................o......q##",
    "########################...#######################",
    "####################.aaaaaaaaa.###################",
    "####################.aaaaaaaaa.###################",
    "####################.aaaaaaaaa.###################",
    "##################################################"
  ];

  // Classic 2-site desert base with long sniper mid, A ramp, and B courtyard
  var OASIS_ROWS = [
    "##################################################",
    "###################.dddddddddd.###################",
    "###################.dddddddddd.###################",
    "######################......######################",
    "##..l....c....q........l..l........q....c....l..##",
    "##..####......####..............####......####..##",
    "##..#..#..c...#..#......cc......#..#...c..#..#..##",
    "##..#..#......#..#..............#..#......#..#..##",
    "##.....#..AAA....###..l....l..###....BBB..#.....##",
    "##.c...#..AAA.c....#..........#....c.BBB..#...c.##",
    "##.....#..AAA......#....cc....#......BBB..#.....##",
    "##..####......###..#..........#..###......####..##",
    "##..q.....c.....#..####....####..#.....c.....q..##",
    "##..............#................#..............##",
    "######...####...#...l......l.....#...####...######",
    "##.......#..#.......c......c.........#..#.......##",
    "##..c....#..#....####......####......#..#....c..##",
    "##.......#..#....#............#......#..#.......##",
    "##..l............#.....cc.....#............l....##",
    "##.......####....#............#......####.......##",
    "######...#..#....####......####......#..#...######",
    "##.......#..#..........ll............#..#.......##",
    "##..o....#..#...c..............c.....#..#....o..##",
    "##..q........####..............####..........q..##",
    "##.....####..#..#....l....l....#..#..####.......##",
    "##..c..#..#..#..#......cc......#..#..#..#...c...##",
    "##.....#..#......c............c......#..#.......##",
    "##..l.......................................l...##",
    "##......q.....o........c..c........o.....q......##",
    "######################......######################",
    "###################.aaaaaaaaaa.###################",
    "###################.aaaaaaaaaa.###################",
    "###################.aaaaaaaaaa.###################",
    "##################################################"
  ];

  // Industrial CQB warehouse with tight lanes, pillars, and loading bays
  var FACTORY_ROWS = [
    "##################################################",
    "####################.dddddddd.####################",
    "####################.dddddddd.####################",
    "#######################....#######################",
    "##..l.......c..........l..l..........c.......l..##",
    "##....####....####..............####....####....##",
    "##..c.#..#....#..#...c......c...#..#....#..#.c..##",
    "##....####....####..............####....####....##",
    "##........l...........######...........l........##",
    "##..####..AAA...#.....#....#.....#...BBB..####..##",
    "##..#..#..AAA.c.#..c..#....#..c..#.c.BBB..#..#..##",
    "##..#..#..AAA...#.....#....#.....#...BBB..#..#..##",
    "##..####........###...##..##...###........####..##",
    "##.......c..o.....#............#.....o..c.......##",
    "####...######.....#...c....c...#.....######...####",
    "##.......#........#............#........#.......##",
    "##..l....#...c....####......####....c...#....l..##",
    "##.......#..............................#.......##",
    "##..c....#...####.....c..c.....####.....#....c..##",
    "##.......#...#..#..............#..#.....#.......##",
    "####...###...#..#....l....l....#..#.....###...####",
    "##...........####..............####.............##",
    "##..o....c............####............c....o....##",
    "##..####.......###....#..#....###.......####....##",
    "##..#..#..l....#.#....####....#.#....l..#..#....##",
    "##..####.......#.#............#.#.......####....##",
    "##.......c.....###...c....c...###.....c.........##",
    "##..l........................................l..##",
    "##.....q.....o........c..c........o.....q.......##",
    "#######################....#######################",
    "###################.aaaaaaaaaa.###################",
    "###################.aaaaaaaaaa.###################",
    "###################.aaaaaaaaaa.###################",
    "##################################################"
  ];

  var RANGE_ROWS = [
    "################################",
    "#l............#.......o.......l#",
    "#....q..o.....#................#",
    "#.............#...c............#",
    "#aaa......c....................#",
    "#aaa............l............q.#",
    "#aaa.........................q.#",
    "#aaa......c....................#",
    "#.............#...c............#",
    "#....q..o.....#................#",
    "#l............#.......o.......l#",
    "################################"
  ];

  var MAP_CATALOG = {
    city: {
      id: "city",
      n: "Şehir",
      desc: "3 bölge (A/B/C), dengeli şehir sokakları",
      defaultTheme: "sehir",
      sites: ["A", "B", "C"],
      rows: CITY_ROWS,
      callouts: [
        ["KUZEY CADDE", 16, 5.6], ["ANA CADDE", 16, 16], ["GÜNEY CADDE", 32, 26.9],
        ["MEYDAN", 17, 12.7], ["BANKA", 32, 9.2], ["OTOPARK", 44.5, 13.2],
        ["BELEDİYE", 25, 1.8], ["METRO", 25, 31.2], ["AVM", 32, 21.8],
        ["DÜKKÂN", 16.5, 21.8], ["OTOPARK 2", 44.5, 21.8], ["BULVAR", 24.5, 10]
      ]
    },
    oasis: {
      id: "oasis",
      n: "Çöl Üssü",
      desc: "2 bölge (A/B), uzun keskin nişancı orta hattı",
      defaultTheme: "col",
      sites: ["A", "B"],
      rows: OASIS_ROWS,
      callouts: [
        ["SAVUNMA", 25, 2], ["SALDIRI", 25, 31], ["A BÖLGESİ", 11.5, 9.5],
        ["B BÖLGESİ", 38.5, 9.5], ["ORTA AVLU", 25, 16.5], ["A GEÇİT", 8, 20],
        ["B GEÇİT", 42, 20], ["TÜNEL", 25, 24]
      ]
    },
    factory: {
      id: "factory",
      n: "Fabrika",
      desc: "2 bölge (A/B), yakın mesafe koridor ve sütunlar",
      defaultTheme: "gece",
      sites: ["A", "B"],
      rows: FACTORY_ROWS,
      callouts: [
        ["YÜKLEME", 25, 2], ["GİRİŞ", 25, 31], ["A DEPO", 11.5, 10.5],
        ["B DEPO", 38.5, 10.5], ["MERKEZ", 25, 16], ["SOL KORİDOR", 6, 18],
        ["SAĞ KORİDOR", 44, 18], ["ATÖLYE", 25, 24]
      ]
    },
    range: {
      id: "range",
      n: "Poligon",
      desc: "Atış talimi",
      defaultTheme: "sehir",
      sites: [],
      rows: RANGE_ROWS,
      callouts: []
    }
  };

  var State = {
    id: "city",
    n: "Şehir",
    sites: ["A", "B", "C"],
    CW: 50,
    CH: 34,
    T: T,
    CRH: CRH,
    EH: EH,
    CH_EYE: CH_EYE,
    WH: WH,
    MAP: [],
    TL: { a: [], d: [], A: [], B: [], C: [] },
    PROPS: [],
    callouts: [],
    DM: {}
  };

  function loadMap(id) {
    var def = MAP_CATALOG[id] || MAP_CATALOG.city;
    var rows = def.rows;
    State.id = def.id;
    State.n = def.n;
    State.sites = def.sites.slice();
    State.callouts = def.callouts;
    State.CW = rows[0].length;
    State.CH = rows.length;
    State.MAP = rows.map(function (r) {
      return r.padEnd(State.CW, "#").slice(0, State.CW);
    });
    State.TL = { a: [], d: [], A: [], B: [], C: [] };
    State.PROPS = [];
    State.DM = {};
    State.MAP.forEach(function (r, y) {
      for (var x = 0; x < State.CW; x++) {
        var c = r[x];
        if (State.TL[c]) State.TL[c].push([x, y]);
        if (c === "o" || c === "l" || c === "q") {
          State.PROPS.push({ x: x * T + T / 2, y: y * T + T / 2, t: c });
        }
      }
    });
    return State;
  }

  function wall(tx, ty) {
    var row = State.MAP[ty];
    if (!row) return true;
    var c = row[tx];
    return c === undefined || c === "#";
  }

  function isCrate(tx, ty) {
    var row = State.MAP[ty];
    return !!(row && row[tx] === "c");
  }

  function solid(tx, ty, z) {
    var row = State.MAP[ty];
    if (!row) return true;
    var c = row[tx];
    return c === undefined || c === "#" || (c === "c" && z < CRH - 1);
  }

  function hit(x, y, r, z) {
    if (
      wall((x - r) / T | 0, (y - r) / T | 0) ||
      wall((x + r) / T | 0, (y - r) / T | 0) ||
      wall((x - r) / T | 0, (y + r) / T | 0) ||
      wall((x + r) / T | 0, (y + r) / T | 0)
    ) {
      return true;
    }
    if (z < CRH - 1) {
      var tx = x / T | 0;
      var ty = y / T | 0;
      for (var a = -1; a < 2; a++) {
        for (var b = -1; b < 2; b++) {
          if (isCrate(tx + a, ty + b)) {
            var cx = (tx + a) * T + T / 2;
            var cy = (ty + b) * T + T / 2;
            if (Math.abs(x - cx) < 8 + r && Math.abs(y - cy) < 8 + r) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  function floorH(p) {
    var tx = p.x / T | 0;
    var ty = p.y / T | 0;
    for (var a = -1; a < 2; a++) {
      for (var b = -1; b < 2; b++) {
        if (isCrate(tx + a, ty + b)) {
          var cx = (tx + a) * T + T / 2;
          var cy = (ty + b) * T + T / 2;
          if (Math.abs(p.x - cx) < 17 && Math.abs(p.y - cy) < 17) {
            return CRH;
          }
        }
      }
    }
    return 0;
  }

  function zone(x, y) {
    if (y >= State.CH - 10) return 0;
    if (y <= 13) {
      if (x <= Math.floor(State.CW * 0.44)) return 1;
      if (x <= Math.floor(State.CW * 0.74)) return 2;
      return 3;
    }
    return 4;
  }

  // Check if a 3D point (px, py, pz) intersects a crate's AABB (center +/-8 in x/y, 0..CRH in z)
  function pointHitsCrate(px, py, pz) {
    if (pz >= CRH || pz < 0) return false;
    var tx = px / T | 0;
    var ty = py / T | 0;
    if (!isCrate(tx, ty)) return false;
    var cx = tx * T + T / 2;
    var cy = ty * T + T / 2;
    return Math.abs(px - cx) <= 8.5 && Math.abs(py - cy) <= 8.5;
  }

  // Crate-aware and smoke-aware 3D line-of-sight check.
  // Optional targetZ lets callers test sight to head (27) vs chest (18) vs eye.
  function los(a, b, smokes, targetZ) {
    var az = a.eye !== undefined ? (a.eye + (a.z || 0)) : (a.z !== undefined ? a.z : EH);
    var bz = targetZ !== undefined ? targetZ : (b.eye !== undefined ? (b.eye + (b.z || 0)) : (b.z !== undefined ? b.z : EH));
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var dz = bz - az;
    var dist = Math.hypot(dx, dy);
    var steps = Math.max(2, Math.ceil(dist / 6));
    var sm = smokes || [];
    for (var i = 1; i < steps; i++) {
      var f = i / steps;
      var px = a.x + dx * f;
      var py = a.y + dy * f;
      var pz = az + dz * f;
      if (wall(px / T | 0, py / T | 0)) return false;
      if (pointHitsCrate(px, py, pz)) return false;
      for (var j = 0; j < sm.length; j++) {
        var s = sm[j];
        if (Math.hypot(px - s.x, py - s.y) < s.r) return false;
      }
    }
    return true;
  }

  // Trace a 3D bullet ray against walls and crates; returns { dist, x, y, z, kind: "wall"|"crate"|null }
  function traceWorldRay(x, y, z, dx, dy, tanPit, maxDist) {
    var step = 4;
    var d = 4;
    while (d < maxDist) {
      var px = x + dx * d;
      var py = y + dy * d;
      var pz = z + tanPit * d;
      if (pz <= 0) {
        return { dist: d, x: px, y: py, z: 0, kind: "floor" };
      }
      if (pz >= WH) {
        return { dist: d, x: px, y: py, z: WH, kind: "sky" };
      }
      if (wall(px / T | 0, py / T | 0)) {
        return { dist: d, x: px, y: py, z: pz, kind: "wall" };
      }
      if (pointHitsCrate(px, py, pz)) {
        return { dist: d, x: px, y: py, z: pz, kind: "crate" };
      }
      d += step;
    }
    return { dist: maxDist, x: x + dx * maxDist, y: y + dy * maxDist, z: z + tanPit * maxDist, kind: null };
  }

  function dmap(tx, ty) {
    tx = Math.max(0, Math.min(State.CW - 1, tx | 0));
    ty = Math.max(0, Math.min(State.CH - 1, ty | 0));
    var k = tx + "," + ty;
    if (State.DM[k]) return State.DM[k];
    var d = [];
    for (var y = 0; y < State.CH; y++) {
      d.push(new Array(State.CW).fill(999));
    }
    var q = [[tx, ty]];
    d[ty][tx] = 0;
    var head = 0;
    var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (head < q.length) {
      var c = q[head++];
      for (var i = 0; i < 4; i++) {
        var nx = c[0] + dirs[i][0];
        var ny = c[1] + dirs[i][1];
        if (!solid(nx, ny, 0) && d[ny][nx] === 999) {
          d[ny][nx] = d[c[1]][c[0]] + 1;
          q.push([nx, ny]);
        }
      }
    }
    State.DM[k] = d;
    return d;
  }

  loadMap("city");

  TS.Maps = {
    CATALOG: MAP_CATALOG,
    PLAYABLE_IDS: ["city", "oasis", "factory"],
    State: State,
    loadMap: loadMap,
    wall: wall,
    isCrate: isCrate,
    solid: solid,
    hit: hit,
    floorH: floorH,
    zone: zone,
    pointHitsCrate: pointHitsCrate,
    los: los,
    traceWorldRay: traceWorldRay,
    dmap: dmap
  };
})(typeof window !== "undefined" ? window : globalThis);
