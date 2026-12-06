// 2.5D raycaster renderer, procedural offscreen textures, 3D capsule characters,
// weapon viewmodels, volumetric smokes, 1st-person spectate, and tactical HUD.
(function (root) {
  "use strict";

  var TS = (root.TS = root.TS || {});

  var CANVAS_W = 960;
  var CANVAS_H = 600;
  var NR = 480;
  var ZB = new Array(NR);

  var COLOR_CACHE = {};
  var WBB = {};
  var TEX_CACHE = {};
  var SHOW_RUN_ID = 0;

  var ZONE_TINT_RGBA = [
    "rgba(79,211,154,0.11)",
    "rgba(255,70,85,0.11)",
    "rgba(74,163,223,0.11)",
    "rgba(176,124,255,0.11)",
    null
  ];

  var SITE_COLORS = {
    A: "#ff4655",
    B: "#5fb3e6",
    C: "#b07cff"
  };

  // --- Color & Math Helpers ---

  function clampByte(v, s) {
    return Math.max(0, Math.min(255, v * s)) | 0;
  }

  function rgbOf(hex) {
    var cached = COLOR_CACHE[hex];
    if (!cached) {
      var n = parseInt(hex.slice(1), 16);
      cached = COLOR_CACHE[hex] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    return cached;
  }

  function shadeColor(hex, factor) {
    var v = rgbOf(hex);
    return (
      "rgb(" +
      Math.min(255, (v[0] * factor) | 0) + "," +
      Math.min(255, (v[1] * factor) | 0) + "," +
      Math.min(255, (v[2] * factor) | 0) + ")"
    );
  }

  function rgbaOf(hex, alpha) {
    var v = rgbOf(hex);
    return "rgba(" + v[0] + "," + v[1] + "," + v[2] + "," + alpha + ")";
  }

  function wrapAngle(a) {
    while (a > Math.PI) a -= 6.2831853;
    while (a < -Math.PI) a += 6.2831853;
    return a;
  }

  function hash2D(x, y, seed) {
    var h = ((x * 374761393) ^ (y * 668265263) ^ ((seed || 0) * 1442695041)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    return (h ^ (h >>> 16)) >>> 0;
  }

  // --- State Access Helpers ---

  function isTabHeld(keys) {
    if (keys && keys.Tab) return true;
    if (TS.K && TS.K.Tab) return true;
    if (TS.Input && TS.Input.keys && TS.Input.keys.Tab) return true;
    return false;
  }

  function isTeamRevealed(R, viewerTeam) {
    if (!R || !R.reveal) return false;
    if (typeof R.reveal === "number") return R.reveal > 0;
    return (R.reveal[viewerTeam] || 0) > 0;
  }

  function getPlayerRecord(G, id) {
    if (!G || !G.players) return null;
    if (Array.isArray(G.players)) {
      for (var i = 0; i < G.players.length; i++) {
        if (G.players[i] && G.players[i].id === id) return G.players[i];
      }
      return null;
    }
    return G.players[id] || null;
  }

  function getUltPoints(G, entity) {
    if (!G || !entity) return 0;
    var rec = getPlayerRecord(G, entity.id);
    if (rec && typeof rec.ult === "number") return rec.ult;
    if (typeof entity.ult === "number") return entity.ult;
    if (typeof G.ult === "number" && entity.id === G.localId) return G.ult;
    return 0;
  }

  function getEntitySkin(e, wid) {
    if (!wid || !TS.CFG) return null;
    var G = TS.G;
    if (e && e.eq) return TS.CFG.skinOf(wid, e.eq);
    if (G && e && (e.id === G.localId || (e.human && (!TS.Net || !TS.Net.isOnline())))) {
      return TS.CFG.skinOf(wid, TS.PROF && TS.PROF.eq);
    }
    var rec = getPlayerRecord(G, e && e.id);
    if (rec && rec.eq) return TS.CFG.skinOf(wid, rec.eq);
    return null;
  }

  function getEntityWeaponName(e) {
    if (!e || !TS.CFG) return "-";
    var W = TS.CFG.WEAPONS;
    if (TS.Sim && TS.Sim.activeWeapon) {
      var aw = TS.Sim.activeWeapon(e);
      if (aw) return aw.n;
    }
    var id = e.primary || e.sidearm || "classic";
    return W[id] ? W[id].n : "Classic";
  }

  function siteCenter(MS, letter) {
    var list = MS.TL && MS.TL[letter];
    if (!list || !list.length) return null;
    var sx = 0;
    var sy = 0;
    for (var i = 0; i < list.length; i++) {
      sx += list[i][0];
      sy += list[i][1];
    }
    return [(sx / list.length) * MS.T + MS.T * 0.5, (sy / list.length) * MS.T + MS.T * 0.5];
  }

  // --- Procedural Offscreen Textures (32x32) ---

  function createOffscreen(size) {
    if (typeof document === "undefined") return null;
    var cv = document.createElement("canvas");
    cv.width = size;
    cv.height = size;
    return cv;
  }

  function makeWallTexture(baseRgb, accentHex, variant) {
    var cv = createOffscreen(32);
    if (!cv) return null;
    var c = cv.getContext("2d");
    var img = c.createImageData(32, 32);
    var d = img.data;
    var acc = rgbOf(accentHex || "#ffb25a");

    for (var y = 0; y < 32; y++) {
      for (var x = 0; x < 32; x++) {
        var idx = (y * 32 + x) * 4;
        var h = hash2D(x, y, variant * 17 + 3);
        var grain = ((h & 15) - 7) * 1.1;

        var r = baseRgb[0] + grain;
        var g = baseRgb[1] + grain;
        var b = baseRgb[2] + grain;

        // Top architectural trim band
        if (y <= 1) {
          r = r * 0.45 + acc[0] * 0.55;
          g = g * 0.45 + acc[1] * 0.55;
          b = b * 0.45 + acc[2] * 0.55;
        } else if (y === 2) {
          r *= 0.62;
          g *= 0.62;
          b *= 0.62;
        } else if (y >= 25) {
          // Darker concrete plinth at base
          var baseScale = y === 25 ? 0.68 : 0.82;
          r *= baseScale;
          g *= baseScale;
          b *= baseScale;
          if (y === 26) {
            r *= 1.12;
            g *= 1.12;
            b *= 1.12;
          }
        } else if (variant === 0) {
          // Variant 0: Staggered ashlar masonry panels with mortar joints
          var rowBand = y < 10 ? 0 : y < 18 ? 1 : 2;
          var isHorizSeam = y === 10 || y === 18;
          var isHorizHi = y === 11 || y === 19;
          var vOff = rowBand === 1 ? 8 : 0;
          var vx = (x + vOff) & 15;
          var isVertSeam = vx === 0;
          var isVertHi = vx === 1;

          if (isHorizSeam || isVertSeam) {
            r *= 0.66;
            g *= 0.66;
            b *= 0.66;
          } else if (isHorizHi || isVertHi) {
            r *= 1.1;
            g *= 1.1;
            b *= 1.1;
          }
        } else {
          // Variant 1: Fluted architectural cladding & horizontal dado rails
          var isRail = y === 10 || y === 20;
          var isRailHi = y === 11 || y === 21;
          var isPanelJoint = x === 0 || x === 16;
          var isPanelHi = x === 1 || x === 17;

          if (isRail || isPanelJoint) {
            r *= 0.64;
            g *= 0.64;
            b *= 0.64;
          } else if (isRailHi || isPanelHi) {
            r *= 1.12;
            g *= 1.12;
            b *= 1.12;
          } else if (y > 3 && y < 10 && (x & 3) === 2) {
            r *= 0.9;
            g *= 0.9;
            b *= 0.9;
          }
        }

        d[idx] = Math.max(0, Math.min(255, r | 0));
        d[idx + 1] = Math.max(0, Math.min(255, g | 0));
        d[idx + 2] = Math.max(0, Math.min(255, b | 0));
        d[idx + 3] = 255;
      }
    }

    c.putImageData(img, 0, 0);
    return cv;
  }

  function makeCrateTexture(baseRgb, lightRgb) {
    var cv = createOffscreen(32);
    if (!cv) return null;
    var c = cv.getContext("2d");
    var img = c.createImageData(32, 32);
    var d = img.data;

    for (var y = 0; y < 32; y++) {
      for (var x = 0; x < 32; x++) {
        var idx = (y * 32 + x) * 4;
        var h = hash2D(x, y, 91);
        var grain = ((h & 15) - 7) * 0.9;

        var r = baseRgb[0] + grain;
        var g = baseRgb[1] + grain;
        var b = baseRgb[2] + grain;

        // Horizontal plank/rib modulation
        if (y % 6 === 0) {
          r *= 0.86;
          g *= 0.86;
          b *= 0.86;
        }

        // Diagonal cross braces inside interior
        var inner = x >= 3 && x <= 28 && y >= 3 && y <= 28;
        if (inner) {
          var diag1 = Math.abs(x - y);
          var diag2 = Math.abs(x + y - 31);
          if (diag1 <= 1 || diag2 <= 1) {
            r = r * 0.72;
            g = g * 0.72;
            b = b * 0.72;
          } else if (diag1 === 2 || diag2 === 2) {
            r = r * 0.65 + lightRgb[0] * 0.35;
            g = g * 0.65 + lightRgb[1] * 0.35;
            b = b * 0.65 + lightRgb[2] * 0.35;
          }
        }

        // Center horizontal lock band
        if (y === 15 || y === 16) {
          r *= 0.74;
          g *= 0.74;
          b *= 0.74;
        }

        // Outer steel/timber frame border
        var border = x <= 2 || x >= 29 || y <= 2 || y >= 29;
        var bevel = !border && (x === 3 || y === 3 || x === 28 || y === 28);
        if (border) {
          r *= 0.66;
          g *= 0.66;
          b *= 0.66;
          if (x === 0 || y === 0 || x === 31 || y === 31) {
            r *= 0.75;
            g *= 0.75;
            b *= 0.75;
          }
        } else if (bevel) {
          r = r * 0.6 + lightRgb[0] * 0.4;
          g = g * 0.6 + lightRgb[1] * 0.4;
          b = b * 0.6 + lightRgb[2] * 0.4;
        }

        d[idx] = Math.max(0, Math.min(255, r | 0));
        d[idx + 1] = Math.max(0, Math.min(255, g | 0));
        d[idx + 2] = Math.max(0, Math.min(255, b | 0));
        d[idx + 3] = 255;
      }
    }

    c.putImageData(img, 0, 0);

    // Corner rivets/bolts
    var bolts = [[5, 5], [26, 5], [5, 26], [26, 26]];
    for (var i = 0; i < bolts.length; i++) {
      c.fillStyle = "rgba(0,0,0,0.55)";
      c.fillRect(bolts[i][0] - 1, bolts[i][1] - 1, 3, 3);
      c.fillStyle = "rgba(255,255,255,0.45)";
      c.fillRect(bolts[i][0], bolts[i][1], 1, 1);
    }

    return cv;
  }

  function buildTextures(themeKey) {
    var THEMES = TS.CFG && TS.CFG.THEMES;
    if (!THEMES) return null;
    var key = THEMES[themeKey] ? themeKey : "sehir";
    if (TEX_CACHE[key]) return TEX_CACHE[key];

    var th = THEMES[key];
    var pack = {
      walls: [
        makeWallTexture(th.w[0], th.c, 0),
        makeWallTexture(th.w[1], th.c, 1)
      ],
      crates: [
        makeCrateTexture([47, 163, 184], [120, 210, 225]),
        makeCrateTexture([201, 128, 58], [236, 170, 100])
      ]
    };
    TEX_CACHE[key] = pack;
    return pack;
  }

  function invalidateTextures() {
    TEX_CACHE = {};
    if (TS.GL3D && typeof TS.GL3D.invalidateTextures === "function") {
      TS.GL3D.invalidateTextures();
    }
  }

  // --- 2D Icon & Vector Primitives ---

  function ic(c, x, y, sc, col, fn) {
    c.save();
    c.translate(x, y);
    c.scale(sc, sc);
    c.strokeStyle = col;
    c.fillStyle = col;
    c.lineWidth = 1.6;
    c.lineCap = "round";
    c.lineJoin = "round";
    fn(c);
    c.restore();
  }

  function poly(c, pts, fill) {
    c.beginPath();
    for (var i = 0; i < pts.length; i++) {
      if (i) c.lineTo(pts[i][0], pts[i][1]);
      else c.moveTo(pts[i][0], pts[i][1]);
    }
    c.closePath();
    if (fill) c.fill();
    else c.stroke();
  }

  function bolt(c, k) {
    poly(c, [
      [2 * k, -10 * k], [-6 * k, 1 * k], [-1 * k, 1 * k],
      [-3 * k, 10 * k], [6 * k, -2 * k], [1 * k, -2 * k]
    ], 1);
  }

  function circ(c, x, y, r, fill) {
    c.beginPath();
    c.arc(x, y, r, 0, 6.2832);
    if (fill) c.fill();
    else c.stroke();
  }

  function cloud(c, k, ox, oy) {
    var x0 = ox || 0;
    var y0 = oy || 0;
    circ(c, -4 * k + x0, 2 * k + y0, 4 * k, 1);
    circ(c, 1 * k + x0, -2 * k + y0, 5 * k, 1);
    circ(c, 6 * k + x0, 2 * k + y0, 4 * k, 1);
    c.fillRect(-4 * k + x0, 2 * k + y0, 10 * k, 4 * k);
  }

  function eyeI(c, k) {
    c.beginPath();
    c.moveTo(-10 * k, 0);
    c.quadraticCurveTo(0, -9 * k, 10 * k, 0);
    c.quadraticCurveTo(0, 9 * k, -10 * k, 0);
    c.stroke();
    circ(c, 0, 0, 3 * k, 1);
  }

  function rays(c, n, r0, r1) {
    for (var i = 0; i < n; i++) {
      var a = (i * 6.2832) / n;
      c.beginPath();
      c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      c.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      c.stroke();
    }
  }

  var ICONS = {
    volt_q: function (c) { bolt(c, 1); },
    volt_e: function (c) { rays(c, 8, 4, 9.5); circ(c, 0, 0, 2.6, 1); },
    volt_u: function (c) { circ(c, 0, 0, 9, 0); bolt(c, 0.6); },
    sis_q: function (c) { cloud(c, 1); },
    sis_e: function (c) {
      cloud(c, 0.75, -2, -3);
      c.beginPath();
      c.moveTo(-6, 8); c.lineTo(8, 8);
      c.moveTo(4, 5); c.lineTo(8, 8); c.lineTo(4, 11);
      c.stroke();
    },
    sis_u: function (c) {
      cloud(c, 1.05);
      c.setLineDash([2, 2]);
      circ(c, 0, 0, 9.5, 0);
      c.setLineDash([]);
    },
    radar_q: function (c) {
      for (var i = 1; i <= 3; i++) {
        c.beginPath();
        c.arc(-6, 0, i * 4, -0.9, 0.9);
        c.stroke();
      }
      circ(c, -6, 0, 1.8, 1);
    },
    radar_e: function (c) {
      var p = [];
      for (var i = 0; i < 16; i++) {
        var a = (i * Math.PI) / 8;
        var r = i % 2 ? 4.5 : 10;
        p.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      poly(c, p, 1);
    },
    radar_u: function (c) {
      eyeI(c, 1);
      c.beginPath(); c.arc(0, 0, 9.5, 2.5, 3.8); c.stroke();
      c.beginPath(); c.arc(0, 0, 9.5, -0.65, 0.65); c.stroke();
    },
    kale_q: function (c) {
      c.fillRect(-9, -3, 3, 10);
      c.fillRect(6, -3, 3, 10);
      c.beginPath();
      c.moveTo(-6, 1); c.lineTo(-3, -3); c.lineTo(0, 1); c.lineTo(3, -3); c.lineTo(6, 1);
      c.stroke();
    },
    kale_e: function (c) {
      poly(c, [[-7, 9], [7, 9], [4, 3], [-4, 3]], 1);
      c.beginPath(); c.arc(0, 3, 4.5, Math.PI, 0); c.fill();
      c.fillRect(2, -5, 9, 3);
    },
    kale_u: function (c) {
      c.fillRect(-6, -1, 12, 10);
      c.beginPath(); c.arc(0, -2, 5, Math.PI, 0); c.stroke();
    },
    hayalet_q: function (c) {
      c.beginPath();
      c.moveTo(-8, -6); c.lineTo(-2, 0); c.lineTo(-8, 6);
      c.moveTo(0, -6); c.lineTo(6, 0); c.lineTo(0, 6);
      c.stroke();
    },
    hayalet_e: function (c) {
      eyeI(c, 0.9);
      c.beginPath(); c.moveTo(-9, 9); c.lineTo(9, -9); c.stroke();
    },
    hayalet_u: function (c) {
      var f = c.fillStyle;
      c.beginPath();
      c.moveTo(-7, 9); c.lineTo(-7, -2);
      c.arc(0, -2, 7, Math.PI, 0);
      c.lineTo(7, 9); c.lineTo(3.5, 6); c.lineTo(0, 9); c.lineTo(-3.5, 6);
      c.closePath(); c.fill();
      c.fillStyle = "#10161d";
      circ(c, -2.5, -2, 1.5, 1);
      circ(c, 2.5, -2, 1.5, 1);
      c.fillStyle = f;
    },
    sifa_q: function (c) {
      c.fillRect(-2.5, -9, 5, 18);
      c.fillRect(-9, -2.5, 18, 5);
    },
    sifa_e: function (c) {
      c.beginPath();
      c.moveTo(0, -10); c.lineTo(8, -6); c.lineTo(7, 3);
      c.quadraticCurveTo(5, 8, 0, 10);
      c.quadraticCurveTo(-5, 8, -7, 3);
      c.lineTo(-8, -6); c.closePath(); c.stroke();
      c.fillRect(-1.2, -4, 2.4, 8);
      c.fillRect(-4, -1.2, 8, 2.4);
    },
    sifa_u: function (c) {
      var f = c.fillStyle;
      c.beginPath();
      c.moveTo(0, 8);
      c.bezierCurveTo(-12, -1, -7, -9, 0, -3);
      c.bezierCurveTo(7, -9, 12, -1, 0, 8);
      c.fill();
      c.fillStyle = "#10161d";
      c.fillRect(-1, -2, 2, 6);
      c.fillRect(-3, 0, 6, 2);
      c.fillStyle = f;
    },
    kuyruk_q: function (c) {
      c.beginPath(); c.moveTo(-9, 9); c.lineTo(3, -3); c.stroke();
      poly(c, [[6, -6], [-1, -4], [4, 1]], 1);
      rays(c, 6, 4, 6);
    },
    kuyruk_e: function (c) {
      circ(c, 0, 0, 8.5, 0);
      c.beginPath(); c.moveTo(0, 0); c.lineTo(6, -6); c.stroke();
      circ(c, -3, 3, 1.3, 1);
      circ(c, 3, 4, 1.3, 1);
    },
    kuyruk_u: function (c) {
      circ(c, 0, 0, 8, 0);
      circ(c, 0, 0, 2.8, 0);
      c.beginPath();
      c.moveTo(0, -10); c.lineTo(0, -5);
      c.moveTo(0, 5); c.lineTo(0, 10);
      c.moveTo(-10, 0); c.lineTo(-5, 0);
      c.moveTo(5, 0); c.lineTo(10, 0);
      c.stroke();
    },
    perde_q: function (c) {
      c.beginPath(); c.ellipse(0, 0, 4.5, 9, 0, 0, 6.2832); c.fill();
    },
    perde_e: function (c) {
      c.beginPath();
      c.moveTo(0, -10);
      c.bezierCurveTo(8, 0, 8, 8, 0, 9);
      c.bezierCurveTo(-8, 8, -8, 0, 0, -10);
      c.fill();
      circ(c, 6, -6, 1.6, 0);
    },
    perde_u: function (c) {
      for (var i = 0; i < 3; i++) {
        var a = i * 2.0944 - 1.5708;
        circ(c, Math.cos(a) * 5.5, Math.sin(a) * 5.5, 3.8, 1);
      }
      circ(c, 0, 0, 9.5, 0);
    }
  };

  function drawIcon(c, id, x, y, sc, col) {
    var fn = ICONS[id];
    if (fn) ic(c, x, y, sc / 10, col, fn);
  }

  function skull(c, x, y, s, col) {
    c.fillStyle = col;
    c.beginPath();
    c.arc(x, y - s * 0.15, s * 0.55, 0, 6.2832);
    c.fill();
    c.fillRect(x - s * 0.32, y + s * 0.25, s * 0.64, s * 0.5);
    c.fillStyle = "#0b0f14";
    c.beginPath();
    c.arc(x - s * 0.22, y - s * 0.12, s * 0.15, 0, 6.2832);
    c.fill();
    c.beginPath();
    c.arc(x + s * 0.22, y - s * 0.12, s * 0.15, 0, 6.2832);
    c.fill();
    c.beginPath();
    c.moveTo(x, y + s * 0.02);
    c.lineTo(x - s * 0.08, y + s * 0.22);
    c.lineTo(x + s * 0.08, y + s * 0.22);
    c.fill();
    for (var i = -1; i <= 1; i++) {
      c.fillRect(x + i * s * 0.17 - s * 0.03, y + s * 0.5, s * 0.06, s * 0.25);
    }
  }

  // --- 3D Capsule Projection & Painter ---

  function PJ(M, x, y, z) {
    var dx = x - M.px;
    var dy = y - M.py;
    var an = wrapAngle(Math.atan2(dy, dx) - M.pa);
    var pd = Math.hypot(dx, dy) * Math.cos(an);
    if (pd < 1.5 || Math.abs(an) > 1.5) return null;
    return [
      (0.5 + an / M.FOV) * M.W,
      M.HZ + ((M.ez - z) * M.KZ) / pd,
      pd,
      Math.hypot(dx, dy, M.ez - z)
    ];
  }

  function pc(L, M, A, B, r0, r1, col) {
    var p = PJ(M, A[0], A[1], A[2]);
    var q = PJ(M, B[0], B[1], B[2]);
    if (!p || !q) return;
    L.push({
      k: 1,
      a: p,
      b: q,
      r0: (r0 * M.KZ) / p[2],
      r1: (r1 * M.KZ) / q[2],
      c: col,
      d: (p[3] + q[3]) * 0.5 - (r0 + r1) * 0.5
    });
  }

  function ps(L, M, A, r, col) {
    var p = PJ(M, A[0], A[1], A[2]);
    if (!p) return;
    L.push({
      k: 0,
      a: p,
      r0: (r * M.KZ) / p[2],
      c: col,
      d: p[3] - r
    });
  }

  function paintItems(c, L, fog, glow) {
    L.sort(function (p, q) {
      return q.d - p.d;
    });
    for (var i = 0; i < L.length; i++) {
      var it = L[i];
      var r = it.r0;
      var x = it.a[0];
      var y = it.a[1];
      if (!it.k) {
        if (r < 0.25) continue;
        var g = c.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.12, x, y, r);
        g.addColorStop(0, shadeColor(it.c, 1.4 * fog));
        g.addColorStop(0.6, shadeColor(it.c, 0.97 * fog));
        g.addColorStop(1, shadeColor(it.c, 0.5 * fog));
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, r, 0, 6.2832);
        c.fill();
        if (glow) {
          c.strokeStyle = glow;
          c.lineWidth = 1.5;
          c.stroke();
        }
        continue;
      }
      var x2 = it.b[0];
      var y2 = it.b[1];
      var r1 = it.r1;
      var dx = x2 - x;
      var dy = y2 - y;
      var len = Math.hypot(dx, dy) || 1;
      var nx = -dy / len;
      var ny = dx / len;
      var mx = (x + x2) * 0.5;
      var my = (y + y2) * 0.5;
      var rm = Math.max(0.5, (r + r1) * 0.5);
      var sg = nx * -0.6 + ny * -0.8 >= 0 ? 1 : -1;
      var g2 = c.createLinearGradient(
        mx + nx * rm * sg, my + ny * rm * sg,
        mx - nx * rm * sg, my - ny * rm * sg
      );
      g2.addColorStop(0, shadeColor(it.c, 1.35 * fog));
      g2.addColorStop(0.45, shadeColor(it.c, 0.98 * fog));
      g2.addColorStop(1, shadeColor(it.c, 0.5 * fog));
      c.fillStyle = g2;
      c.beginPath();
      c.moveTo(x + nx * r, y + ny * r);
      c.lineTo(x2 + nx * r1, y2 + ny * r1);
      c.lineTo(x2 - nx * r1, y2 - ny * r1);
      c.lineTo(x - nx * r, y - ny * r);
      c.closePath();
      c.fill();
      c.beginPath();
      c.arc(x, y, Math.max(0.25, r), 0, 6.2832);
      c.fill();
      c.beginPath();
      c.arc(x2, y2, Math.max(0.25, r1), 0, 6.2832);
      c.fill();
      if (glow) {
        c.strokeStyle = glow;
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(x + nx * r, y + ny * r);
        c.lineTo(x2 + nx * r1, y2 + ny * r1);
        c.moveTo(x - nx * r, y - ny * r);
        c.lineTo(x2 - nx * r1, y2 - ny * r1);
        c.stroke();
      }
    }
  }

  // --- Weapon Viewmodel & Previews ---

  function wpItems(D, pal, ox, oy, noHands) {
    var out = [];
    var parts = D.p;
    for (var i = 0; i < parts.length; i++) {
      var q = parts[i];
      if (noHands && (q.c === "k" || q.c === "g")) continue;
      var a = [ox + q.a[2] - 0.55 * q.a[0], oy - q.a[1] - 0.3 * q.a[0]];
      var it = {
        k: q.k,
        a: a,
        r0: q.r,
        c: pal[q.c] || q.c,
        d: q.k ? (q.a[0] + q.b[0]) * 0.5 : q.a[0]
      };
      if (q.k) {
        it.b = [ox + q.b[2] - 0.55 * q.b[0], oy - q.b[1] - 0.3 * q.b[0]];
        it.r1 = q.r1;
      }
      out.push(it);
    }
    return out;
  }

  function wMini(c, id, x, y, mw, mh, sk) {
    var WPD = TS.CFG && TS.CFG.WPD;
    if (!WPD || !WPD[id]) return;
    var items = wpItems(WPD[id], TS.CFG.palOf(id, sk), 0, 0, true);
    var bb = WBB[id];
    if (!bb) {
      var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (var i = 0; i < items.length; i++) {
        var q = items[i];
        var pts = q.b ? [q.a, q.b] : [q.a];
        for (var j = 0; j < pts.length; j++) {
          var p = pts[j];
          var r = j ? q.r1 : q.r0;
          if (p[0] - r < x0) x0 = p[0] - r;
          if (p[0] + r > x1) x1 = p[0] + r;
          if (p[1] - r < y0) y0 = p[1] - r;
          if (p[1] + r > y1) y1 = p[1] + r;
        }
      }
      bb = WBB[id] = { x0: x0, x1: x1, y0: y0, y1: y1 };
    }
    var bw = Math.max(1, bb.x1 - bb.x0);
    var bh = Math.max(1, bb.y1 - bb.y0);
    var sc = Math.min(mw / bw, mh / bh);
    c.save();
    c.translate(x + (mw - bw * sc) * 0.5 - bb.x0 * sc, y + (mh - bh * sc) * 0.5 - bb.y0 * sc);
    c.scale(sc, sc);
    paintItems(c, items, 1, sk ? sk.g : null);
    c.restore();
  }

  function wpPreview(cv, wid, sk) {
    if (!cv || !TS.CFG || !TS.CFG.WPD[wid]) return;
    var c = cv.getContext("2d");
    var items = wpItems(TS.CFG.WPD[wid], TS.CFG.palOf(wid, sk), 0, 0, true);
    var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var pts = it.b ? [it.a, it.b] : [it.a];
      for (var j = 0; j < pts.length; j++) {
        var p = pts[j];
        var r = j ? it.r1 : it.r0;
        if (p[0] - r < x0) x0 = p[0] - r;
        if (p[0] + r > x1) x1 = p[0] + r;
        if (p[1] - r < y0) y0 = p[1] - r;
        if (p[1] + r > y1) y1 = p[1] + r;
      }
    }
    var sc = Math.min((cv.width - 24) / Math.max(1, x1 - x0), (cv.height - 24) / Math.max(1, y1 - y0));
    c.clearRect(0, 0, cv.width, cv.height);
    c.fillStyle = "#0f1923";
    c.fillRect(0, 0, cv.width, cv.height);
    c.save();
    c.translate(
      12 - x0 * sc + ((cv.width - 24) - (x1 - x0) * sc) * 0.5,
      12 - y0 * sc + ((cv.height - 24) - (y1 - y0) * sc) * 0.5
    );
    c.scale(sc, sc);
    paintItems(c, items, 1, sk ? sk.g : null);
    c.restore();
  }

  function shopPrev() {
    if (typeof document === "undefined" || !TS.CFG) return;
    var SKINS = TS.CFG.SKINS;
    var cvs = [].slice.call(document.querySelectorAll("canvas[data-w]"));
    for (var i = 0; i < cvs.length; i++) {
      var cv = cvs[i];
      var sk = null;
      for (var j = 0; j < SKINS.length; j++) {
        if (SKINS[j].id === cv.dataset.s) {
          sk = SKINS[j];
          break;
        }
      }
      wpPreview(cv, cv.dataset.w, sk);
    }
  }

  function viewModel(c, cam, W, H) {
    var knife = TS.Sim && TS.Sim.isKnife ? TS.Sim.isKnife(cam) : cam.activeSlot === 3;
    var w = TS.Sim && TS.Sim.activeWeapon ? TS.Sim.activeWeapon(cam) : null;
    var id = knife || !w ? "knife" : w.id;
    var D = TS.CFG && TS.CFG.WPD[id];
    if (!D) return;

    var sk = knife || !w ? null : getEntitySkin(cam, w.id);
    var pal = TS.CFG.palOf(id, sk);
    var bob = cam.bob || 0;
    var vk = cam.vk || 0;
    var ox = W * 0.5 + 215 + Math.sin(bob) * 5 - vk * 10;
    var oy = H + 10 + Math.abs(Math.cos(bob)) * 4 + vk * 16;

    if (!knife && w && cam.rl > 0) {
      var f = Math.sin(Math.min(1, (w.rl - cam.rl) / Math.max(0.01, w.rl)) * Math.PI);
      oy += 100 * f;
      ox += 30 * f;
    }
    if (knife && cam.kt > 0) {
      var sl = Math.sin((1 - cam.kt / 0.3) * Math.PI);
      ox -= sl * (cam.kh ? 90 : 170);
      oy -= sl * (cam.kh ? 20 : 60);
    }

    paintItems(c, wpItems(D, pal, ox, oy, false), 1, sk ? sk.g : null);

    if (!knife && cam.mf > 0) {
      var mz = D.mz;
      var mx = ox + mz[2] - 0.55 * mz[0];
      var my = oy - mz[1] - 0.3 * mz[0];
      var mg = c.createRadialGradient(mx, my, 2, mx, my, 22);
      mg.addColorStop(0, "rgba(255,255,255,0.98)");
      mg.addColorStop(0.45, "rgba(255,224,138,0.92)");
      mg.addColorStop(1, "rgba(255,150,50,0)");
      c.fillStyle = mg;
      c.beginPath();
      c.arc(mx, my, 22, 0, 6.2832);
      c.fill();
    }
  }

  function scopeOv(c, cam, W, H) {
    var w = TS.Sim && TS.Sim.activeWeapon ? TS.Sim.activeWeapon(cam) : null;
    var isSniper = !!(w && w.cat === "Keskin nişancı");
    var R0 = isSniper ? 210 : 175;
    var cx = W * 0.5;
    var cy = H * 0.5;

    c.fillStyle = "rgba(0,0,0,0.95)";
    c.beginPath();
    c.rect(0, 0, W, H);
    c.arc(cx, cy, R0, 0, 6.2832, true);
    c.fill("evenodd");

    if (isSniper) {
      c.strokeStyle = "rgba(0,0,0,0.9)";
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(cx - R0, cy); c.lineTo(cx - 10, cy);
      c.moveTo(cx + 10, cy); c.lineTo(cx + R0, cy);
      c.moveTo(cx, cy - R0); c.lineTo(cx, cy - 10);
      c.moveTo(cx, cy + 10); c.lineTo(cx, cy + R0);
      c.stroke();
      c.fillStyle = "rgba(0,0,0,0.9)";
      for (var i = -3; i <= 3; i++) {
        if (i) {
          c.fillRect(cx + i * 28 - 1, cy - 3, 2, 6);
          c.fillRect(cx - 3, cy + i * 28 - 1, 6, 2);
        }
      }
      c.fillStyle = "#ff4655";
      c.fillRect(cx - 1.5, cy - 1.5, 3, 3);
    } else {
      c.strokeStyle = "rgba(255,70,85,0.9)";
      c.lineWidth = 2;
      c.beginPath();
      c.arc(cx, cy, 16, 0, 6.2832);
      c.stroke();
      c.fillStyle = "#ff4655";
      c.fillRect(cx - 2, cy - 2, 4, 4);
    }

    c.strokeStyle = "rgba(120,160,200,0.5)";
    c.lineWidth = 3;
    c.beginPath();
    c.arc(cx, cy, R0, 0, 6.2832);
    c.stroke();

    if (cam && cam.zoom > 1.1) {
      c.font = "700 13px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.textAlign = "right";
      c.fillStyle = "rgba(180,210,235,0.75)";
      c.fillText(cam.zoom.toFixed(1) + "x", cx + R0 - 16, cy + R0 - 12);
    }
  }

  // --- 3D Capsule Character Builder & Showcase ---

  function buildChar(e, M, viewerTeam) {
    var L = [];
    var live = e.hp > 0;
    var a = e.a || 0;
    var fx = Math.cos(a);
    var fy = Math.sin(a);
    var sx = -fy;
    var sy = fx;
    var x = e.x;
    var y = e.y;
    var ez0 = e.z || 0;
    var crouch = live && e.eye !== undefined && e.eye < 18 ? 0.72 : 1;
    var CHAR_PAL = TS.CFG.CHAR_PAL;
    var P = CHAR_PAL[e.agid] || CHAR_PAL.volt;
    var ST = TS.ST;
    var vTeam = viewerTeam !== undefined ? viewerTeam : 0;
    var tc = e.team === vTeam ? ST.ally : ST.enemy;
    var sw = e.sw || 0;
    var ph = e.ph || 0;
    var ls = Math.sin(ph) * 6 * sw;
    var as = Math.sin(ph) * 5 * sw;
    var bob = Math.abs(Math.sin(ph)) * 0.9 * sw;
    var bw = P.bw || 4.8;
    var vx = M.px - x;
    var vy = M.py - y;
    var vl = Math.hypot(vx, vy) || 1;
    vx /= vl;
    vy /= vl;
    var vf = Math.abs(vx * fx + vy * fy);
    var vs = Math.abs(vx * sx + vy * sy);
    var front = vx * fx + vy * fy;

    function ap(w, dp) {
      return Math.sqrt(w * w * vf * vf + dp * dp * vs * vs);
    }
    function C(A, B, r0, r1, col) {
      pc(L, M, A, B, r0, r1, col);
    }
    function Sp(A, r, col) {
      ps(L, M, A, r, col);
    }

    if (!live) {
      C([x - fx * 7, y - fy * 7, ez0 + 3], [x + fx * 4, y + fy * 4, ez0 + 3], 3.6, 3.2, P.top);
      C([x - fx * 7, y - fy * 7, ez0 + 2.2], [x - fx * 17, y - fy * 17, ez0 + 2], 2.3, 2, P.pt);
      Sp([x + fx * 8, y + fy * 8, ez0 + 3.2], 3, P.sk);
      return L;
    }

    var zScale = crouch;
    var lz = ez0 + (14 + bob) * zScale;
    var sides = [-1, 1];
    for (var si = 0; si < 2; si++) {
      var sd = sides[si];
      var hx = x + sx * sd * 2.4;
      var hy = y + sy * sd * 2.4;
      var w2 = ls * sd;
      var fox = hx + fx * w2;
      var foy = hy + fy * w2;
      var lift = Math.max(0, -Math.sin(ph) * sd) * 2 * sw;
      var kx = hx + fx * w2 * 0.55 + fx * Math.max(0, w2) * 0.25;
      var ky = hy + fy * w2 * 0.55 + fy * Math.max(0, w2) * 0.25;
      C([hx, hy, lz], [kx, ky, ez0 + (7.4 + lift * 0.5) * zScale], 2.2, 1.8, P.pt);
      C([kx, ky, ez0 + (7.4 + lift * 0.5) * zScale], [fox, foy, ez0 + 1.7 + lift], 1.8, 1.4, P.pt);
      C([fox, foy, ez0 + 1.5 + lift], [fox + fx * 2.9, foy + fy * 2.9, ez0 + 1.2 + lift], 1.7, 1.45, "#1b1b1f");
    }

    var hipZ = ez0 + (13.4 + bob) * zScale;
    var chestTopZ = ez0 + (22.2 + bob) * zScale;
    if (P.coat) {
      C([x, y, ez0 + (13.5 + bob) * zScale], [x, y, ez0 + (6.5 + bob) * zScale], ap(bw + 0.4, 3.2), ap(bw + 0.9, 3.4), P.top);
    }
    C([x, y, hipZ], [x, y, chestTopZ], ap(bw * 0.82, 2.8), ap(bw, 3), P.top);
    C([x, y, hipZ], [x, y, hipZ + 1.0 * zScale], ap(bw * 0.84, 2.9), ap(bw * 0.84, 2.9), "#222222");
    C([x, y, ez0 + (17.2 + bob) * zScale], [x, y, ez0 + (18.6 + bob) * zScale], ap(bw * 0.93 + 0.2, 3.1), ap(bw * 0.93 + 0.2, 3.1), tc);

    if (e.hasSpike) {
      C(
        [x - fx * 3.8, y - fy * 3.8, ez0 + (15.5 + bob) * zScale],
        [x - fx * 3.8, y - fy * 3.8, ez0 + (20.2 + bob) * zScale],
        1.8, 1.6, "#ffd23f"
      );
    }

    var shz = ez0 + (21.6 + bob) * zScale;
    var rsx = x + sx * (bw + 0.6);
    var rsy = y + sy * (bw + 0.6);
    var lsx = x - sx * (bw + 0.6);
    var lsy = y - sy * (bw + 0.6);
    Sp([rsx, rsy, shz], 2.3, P.top);
    Sp([lsx, lsy, shz], 2.3, P.top);

    var rex = rsx + fx * 3 - sx * 0.5;
    var rey = rsy + fy * 3 - sy * 0.5;
    var rhx = rsx + fx * 8 - sx * 1.6;
    var rhy = rsy + fy * 8 - sy * 1.6;
    var rArmZ = ez0 + (18.6 + bob * 0.2) * zScale;
    C([rsx, rsy, shz], [rex, rey, ez0 + (17.4 + bob * 0.3) * zScale], 2, 1.7, P.top);
    C([rex, rey, ez0 + (17.4 + bob * 0.3) * zScale], [rhx, rhy, rArmZ], 1.7, 1.4, P.top);
    Sp([rhx, rhy, rArmZ], 1.6, P.sk);

    var gunZ = rArmZ + 0.7;
    C([rhx - fx * 3, rhy - fy * 3, gunZ], [rhx + fx * 11, rhy + fy * 11, gunZ], 0.95, 0.85, "#2a2e34");
    C([rhx - fx * 3.5, rhy - fy * 3.5, gunZ - 0.6], [rhx - fx * 1.5, rhy - fy * 1.5, gunZ - 0.7], 0.95, 0.95, "#2a2e34");
    if (e.mf > 0) {
      Sp([rhx + fx * 12.5, rhy + fy * 12.5, gunZ], 2.6, "#ffe9a6");
    }

    var lex = lsx + fx * as * 0.45;
    var ley = lsy + fy * as * 0.45;
    var lhx = lsx + fx * as;
    var lhy = lsy + fy * as;
    C([lsx, lsy, shz], [lex, ley, ez0 + (17.8 + bob * 0.3) * zScale], 2, 1.7, P.top);
    C([lex, ley, ez0 + (17.8 + bob * 0.3) * zScale], [lhx, lhy, ez0 + 14.8 * zScale], 1.7, 1.4, P.top);
    Sp([lhx, lhy, ez0 + 14.2 * zScale], 1.6, P.sk);

    C([x, y, chestTopZ], [x, y, ez0 + (24.6 + bob) * zScale], 1.5, 1.5, P.sk);
    var hz = ez0 + (27.6 + bob) * zScale;
    if (P.hs === 0) Sp([x - fx * 0.7, y - fy * 0.7, hz + 0.9], 3.5, P.hd);
    if (P.hs === 1) Sp([x - fx * 0.6, y - fy * 0.6, hz + 1.0], 3.7, P.hd);
    if (P.hs === 2) Sp([x - fx * 1.1, y - fy * 1.1, hz + 0.4], 3.9, P.hd);
    if (P.hs === 3) Sp([x - fx * 0.5, y - fy * 0.5, hz + 1.3], 3.4, P.hd);
    if (P.lh) C([x - fx * 2.3, y - fy * 2.3, hz + 0.5], [x - fx * 2.7, y - fy * 2.7, hz - 6], 1.9, 1.5, P.hd);
    Sp([x, y, hz], 3.1, P.sk);
    if (P.hs === 3) C([x + fx * 2.8, y + fy * 2.8, hz + 1.4], [x + fx * 5, y + fy * 5, hz + 1.1], 0.9, 0.7, P.hd);
    if (P.vz) {
      C([x + fx * 2.9 - sx * 2.2, y + fy * 2.9 - sy * 2.2, hz + 0.2], [x + fx * 2.9 + sx * 2.2, y + fy * 2.9 + sy * 2.2, hz + 0.2], 1, 1, P.vz);
    } else if (front > 0.2) {
      Sp([x + fx * 2.9 + sx * 1.2, y + fy * 2.9 + sy * 1.2, hz + 0.2], 0.55, "#0d0d10");
      Sp([x + fx * 2.9 - sx * 1.2, y + fy * 2.9 - sy * 1.2, hz + 0.2], 0.55, "#0d0d10");
    }

    return L;
  }

  // Faceted low-poly 3D box renderer for crisp Home/Agents character showcases (zero extra WebGL contexts)
  function showChar(cv, agid, t) {
    if (!cv) return;
    var c = cv.getContext("2d");
    var W = cv.width;
    var H = cv.height;
    c.clearRect(0, 0, W, H);
    if (cv.dataset.ag !== "fav") {
      var g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, "#162230");
      g.addColorStop(1, "#090e15");
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    }

    var CFG = TS.CFG;
    var P = (CFG && CFG.CHAR_PAL && CFG.CHAR_PAL[agid]) || (CFG && CFG.CHAR_PAL && CFG.CHAR_PAL.volt) || {
      sk: "#e0a86d", top: "#f5c542", pt: "#2b2f3a", hd: "#3a2a1a", hs: 0
    };
    var accent = (CFG && CFG.AGENT_COLORS && CFG.AGENT_COLORS[agid]) || "#4aa3df";
    var yaw = Math.PI + t * 0.72;
    var cy = Math.cos(yaw);
    var sy = Math.sin(yaw);
    var ph = t * 2.8;
    var legSw = Math.sin(ph) * 0.24;
    var armSw = Math.sin(ph) * 0.16;
    var bob = Math.abs(Math.sin(ph)) * 0.6;
    var bw = P.bw ? P.bw * 1.05 : 5.2;

    // Camera positioned in front looking toward origin (Y up)
    var camZ = -58;
    var camY = 17.5;
    var fl = H * 1.48;
    var cx = W * 0.5;
    var cyScr = H * 0.52;
    var light = [0.48, 0.72, -0.50];

    var faces = [];

    function pushBox(ox, oy, oz, sx, syH, sz, col, pitchX, rollZ, emissive) {
      var hx = sx * 0.5;
      var hy = syH * 0.5;
      var hz = sz * 0.5;
      var cp = Math.cos(pitchX || 0);
      var sp = Math.sin(pitchX || 0);
      var cr = Math.cos(rollZ || 0);
      var sr = Math.sin(rollZ || 0);

      var verts = [
        [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
        [-hx, -hy, hz],  [hx, -hy, hz],  [hx, hy, hz],  [-hx, hy, hz]
      ];
      var world = [];
      for (var i = 0; i < 8; i++) {
        var vx = verts[i][0];
        var vy = verts[i][1];
        var vz = verts[i][2];
        // Local roll Z then pitch X
        var rx = vx * cr - vy * sr;
        var ry = vx * sr + vy * cr;
        var rz = vz;
        var py = ry * cp - rz * sp;
        var pz = ry * sp + rz * cp;
        // Translate to character local space
        var lx = rx + ox;
        var ly = py + oy;
        var lz = pz + oz;
        // Rotate around character Y axis (yaw)
        var wx = lx * cy + lz * sy;
        var wy = ly;
        var wz = -lx * sy + lz * cy;
        world.push([wx, wy, wz]);
      }

      var quads = [
        [0, 1, 2, 3], [5, 4, 7, 6],
        [4, 0, 3, 7], [1, 5, 6, 2],
        [3, 2, 6, 7], [4, 5, 1, 0]
      ];
      for (var q = 0; q < 6; q++) {
        var idx = quads[q];
        var p0 = world[idx[0]];
        var p1 = world[idx[1]];
        var p2 = world[idx[2]];
        var p3 = world[idx[3]];
        var ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
        var vx2 = p2[0] - p0[0], vy2 = p2[1] - p0[1], vz2 = p2[2] - p0[2];
        var nx = uy * vz2 - uz * vy2;
        var ny = uz * vx2 - ux * vz2;
        var nz = ux * vy2 - uy * vx2;
        var nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        // View vector from face center to camera (0, camY, camZ)
        var mx = (p0[0] + p1[0] + p2[0] + p3[0]) * 0.25;
        var my = (p0[1] + p1[1] + p2[1] + p3[1]) * 0.25;
        var mz = (p0[2] + p1[2] + p2[2] + p3[2]) * 0.25;
        var vxCam = -mx;
        var vyCam = camY - my;
        var vzCam = camZ - mz;
        if (nx * vxCam + ny * vyCam + nz * vzCam <= 0) continue;

        var pts = [];
        var avgDepth = 0;
        var behind = false;
        for (var k = 0; k < 4; k++) {
          var wp = world[idx[k]];
          var dz = wp[2] - camZ;
          if (dz < 2) { behind = true; break; }
          avgDepth += dz;
          pts.push([cx + (wp[0] * fl) / dz, cyScr - ((wp[1] - camY) * fl) / dz]);
        }
        if (behind) continue;
        var ndl = Math.max(0, nx * light[0] + ny * light[1] + nz * light[2]);
        var shade = emissive ? 1.18 : (0.48 + ndl * 0.72 + (ny > 0 ? ny * 0.14 : 0));
        faces.push({ d: avgDepth * 0.25, pts: pts, col: shadeColor(col, shade), em: !!emissive });
      }
    }

    // Ground glow shadow
    var gfY = cyScr - ((0 - camY) * fl) / (0 - camZ);
    var sg = c.createRadialGradient(cx, gfY, 2, cx, gfY, H * 0.19);
    sg.addColorStop(0, "rgba(0,0,0,0.52)");
    sg.addColorStop(0.65, "rgba(0,0,0,0.22)");
    sg.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = sg;
    c.beginPath();
    c.ellipse(cx, gfY, H * 0.2, H * 0.048, 0, 0, 6.2832);
    c.fill();

    // Articulated tactical legs & boots
    [-1, 1].forEach(function (side) {
      var lx = side * 2.3;
      var ang = legSw * side;
      var fz = Math.sin(ang) * 3.8;
      var lift = Math.max(0, -Math.sin(ph) * side) * 1.1;
      pushBox(lx, 10.6 + bob, fz * 0.4, 3.1, 6.4, 3.3, P.pt, ang, 0);
      pushBox(lx, 4.9 + lift, fz * 0.85, 2.7, 5.6, 3.0, P.pt, -ang * 0.5, 0);
      pushBox(lx, 1.3 + lift, fz + 0.9, 2.9, 2.5, 4.8, "#181d24", 0, 0);
    });

    // Long tactical coat for Perde
    if (P.coat) {
      pushBox(0, 10.2 + bob, -0.5, bw * 1.72, 7.6, 5.4, P.top, 0, 0);
    }

    // Utility belt & tactical armored torso + chestplate
    pushBox(0, 13.8 + bob, 0, bw * 1.56, 1.8, 5.1, "#1b2028", 0, 0);
    pushBox(0, 18.6 + bob, 0, bw * 1.68, 8.6, 5.2, P.top, 0, 0);
    pushBox(0, 19.2 + bob, 2.55, bw * 1.25, 5.6, 1.1, "#1e2630", 0, 0);
    pushBox(0, 19.6 + bob, 3.1, bw * 0.88, 1.6, 0.5, accent, 0, 0, true);
    // Back tactical pack
    pushBox(0, 18.8 + bob, -3.1, bw * 0.95, 5.4, 1.8, "#232a34", 0, 0);

    // Angled shoulder pauldrons
    pushBox(-bw * 1.02, 22.0 + bob, 0, 3.2, 2.7, 4.2, accent, 0, 0.16);
    pushBox(bw * 1.02, 22.0 + bob, 0, 3.2, 2.7, 4.2, accent, 0, -0.16);

    // Right arm holding tactical rifle
    pushBox(bw * 1.06, 18.6 + bob, 1.5, 2.4, 5.8, 2.6, P.top, -0.45, 0);
    pushBox(bw * 0.82, 17.5 + bob, 5.2, 2.1, 2.1, 5.4, "#242b34", 0, 0);
    // Faceted 3D tactical rifle in hands
    pushBox(bw * 0.55, 18.0 + bob, 8.8, 1.5, 2.1, 12.2, "#232931", 0, 0);
    pushBox(bw * 0.55, 19.2 + bob, 7.6, 1.2, 0.9, 6.2, accent, 0, 0);
    pushBox(bw * 0.55, 18.3 + bob, 16.4, 0.85, 0.85, 5.2, "#7d8896", 0, 0);
    pushBox(bw * 0.55, 15.6 + bob, 9.5, 1.1, 3.4, 1.8, "#181d24", 0.2, 0);

    // Left arm
    pushBox(-bw * 1.06, 18.0 + bob, -armSw * 4, 2.4, 5.6, 2.5, P.top, armSw, 0);
    pushBox(-bw * 1.06, 13.6 + bob, armSw * 4 + 0.8, 2.0, 4.8, 2.1, P.sk, -0.25, 0);

    // Neck & faceted head
    pushBox(0, 23.6 + bob, 0, 2.4, 1.8, 2.4, P.sk, 0, 0);
    var headY = 27.2 + bob;
    pushBox(0, headY, 0, 5.4, 5.6, 5.4, P.sk, 0, 0);

    // Agent-specific tactical headgear & visor
    if (P.hs === 0) {
      pushBox(0, headY + 2.7, -0.3, 5.8, 2.1, 6.0, P.hd, 0, 0);
      pushBox(0, headY + 1.5, -2.5, 5.6, 3.4, 1.6, P.hd, 0, 0);
    } else if (P.hs === 1) {
      // Tactical helmet
      pushBox(0, headY + 2.2, -0.2, 6.3, 3.2, 6.4, P.hd, 0, 0);
      pushBox(0, headY + 0.9, 2.8, 5.8, 0.8, 1.2, "#1c222b", 0, 0);
    } else if (P.hs === 2) {
      // Tactical hood (Hayalet)
      pushBox(0, headY + 1.2, -0.8, 6.8, 6.6, 6.6, P.hd, 0, 0);
      pushBox(0, headY + 0.2, 2.5, 4.4, 2.6, 1.0, "#12131c", 0, 0);
      pushBox(-1.1, headY + 0.5, 3.05, 1.1, 0.65, 0.3, "#c49dff", 0, 0, true);
      pushBox(1.1, headY + 0.5, 3.05, 1.1, 0.65, 0.3, "#c49dff", 0, 0, true);
    } else if (P.hs === 3) {
      // Tactical cap
      pushBox(0, headY + 2.4, -0.2, 5.9, 2.2, 6.0, P.hd, 0, 0);
      pushBox(0, headY + 1.6, 3.4, 5.2, 0.7, 2.6, P.hd, 0.1, 0);
    }
    if (P.lh) {
      pushBox(0, headY - 1.2, -3.5, 2.4, 6.4, 2.0, P.hd, 0.2, 0);
    }
    if (P.vz) {
      pushBox(0, headY + 0.4, 2.85, 4.9, 1.4, 0.7, P.vz, 0, 0, true);
    } else if (P.hs !== 2) {
      pushBox(-1.2, headY + 0.4, 2.8, 0.95, 0.7, 0.35, "#10141a", 0, 0);
      pushBox(1.2, headY + 0.4, 2.8, 0.95, 0.7, 0.35, "#10141a", 0, 0);
    }

    // Painter's depth sort & crisp facet draw
    faces.sort(function (a, b) { return b.d - a.d; });
    for (var fi = 0; fi < faces.length; fi++) {
      var f = faces[fi];
      c.fillStyle = f.col;
      c.beginPath();
      c.moveTo(f.pts[0][0], f.pts[0][1]);
      c.lineTo(f.pts[1][0], f.pts[1][1]);
      c.lineTo(f.pts[2][0], f.pts[2][1]);
      c.lineTo(f.pts[3][0], f.pts[3][1]);
      c.closePath();
      c.fill();
      c.strokeStyle = f.em ? "rgba(255,255,255,0.28)" : "rgba(0,0,0,0.18)";
      c.lineWidth = 0.8;
      c.stroke();
    }
  }

  function stopShow() {
    SHOW_RUN_ID++;
  }

  function startShow() {
    if (typeof document === "undefined") return;
    var cvs = [].slice.call(document.querySelectorAll("canvas[data-ag]"));
    if (!cvs.length) return;
    var id = ++SHOW_RUN_ID;
    var t0 = performance.now();
    var lastDraw = -1000;

    function loop(ts) {
      if (id !== SHOW_RUN_ID) return;
      var scr = TS.G && TS.G.scr;
      if (scr && scr !== "home" && scr !== "chars" && scr !== "sel" && scr !== "lobby") return;
      if (ts - lastDraw >= 38) {
        lastDraw = ts;
        var t = (ts - t0) / 1000;
        for (var i = 0; i < cvs.length; i++) {
          var cv = cvs[i];
          var ag = cv.dataset.ag === "fav" ? (TS.PROF ? TS.PROF.fav : "volt") : cv.dataset.ag;
          showChar(cv, ag, t);
        }
      }
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
  }

  // --- Depth Span Helper for Z-Buffer Clipping ---

  function computeVisibleSpans(i0, i1, limitDist) {
    var spans = [];
    var allv = true;
    var anyv = false;
    var st = -1;
    var start = Math.max(0, i0);
    var end = Math.min(NR - 1, i1);
    for (var i = start; i <= end; i++) {
      if (ZB[i] > limitDist) {
        anyv = true;
        if (st < 0) st = i;
      } else {
        allv = false;
        if (st >= 0) {
          spans.push([st, i - 1]);
          st = -1;
        }
      }
    }
    if (st >= 0) spans.push([st, end]);
    return { spans: spans, allv: allv, anyv: anyv };
  }

  // --- 3D World Entity Renderers ---

  function drawChar(c, e, M, o, viewerTeam, R, T) {
    var isAlly = e.team === viewerTeam;
    var live = e.hp > 0;

    // Handle Hayalet invisibility
    var charAlpha = 1;
    if (live && e.invis > 0) {
      if (!isAlly) {
        if (o.d >= T * 3) return;
        charAlpha = Math.max(0.18, 0.48 * (1 - o.d / (T * 3)));
      } else {
        charAlpha = 0.55;
      }
    }

    var L = buildChar(e, M, viewerTeam);
    if (!L.length) return;

    var x = e.x;
    var y = e.y;
    var ez0 = e.z || 0;
    var ST = TS.ST;
    var tc = isAlly ? ST.ally : ST.enemy;
    var bob = Math.abs(Math.sin(e.ph || 0)) * 0.9 * (e.sw || 0);
    var thru = live && !isAlly && isTeamRevealed(R, viewerTeam);

    var minx = 1e9;
    var maxx = -1e9;
    for (var i = 0; i < L.length; i++) {
      var f = L[i];
      if (f.a[0] - f.r0 < minx) minx = f.a[0] - f.r0;
      if (f.a[0] + f.r0 > maxx) maxx = f.a[0] + f.r0;
      if (f.k) {
        if (f.b[0] - f.r1 < minx) minx = f.b[0] - f.r1;
        if (f.b[0] + f.r1 > maxx) maxx = f.b[0] + f.r1;
      }
    }

    var vis = computeVisibleSpans(minx >> 1, maxx >> 1, o.pd - 6);
    if (!vis.anyv && !thru) return;

    var fog = Math.max(0.6, 1 - o.d / (T * 24));
    if (live) {
      var sh0 = PJ(M, x, y, ez0);
      if (sh0 && vis.anyv) {
        c.fillStyle = "rgba(0,0,0," + (0.3 * charAlpha).toFixed(2) + ")";
        var sr = sh0[2] > 0 ? (M.KZ * 3.2) / sh0[2] : 8;
        c.beginPath();
        c.ellipse(sh0[0], sh0[1], sr, sr * 0.3, 0, 0, 6.2832);
        c.fill();
      }
    }

    if (thru && !vis.allv) {
      c.save();
      c.globalAlpha = 0.45 * charAlpha;
      paintItems(c, L.slice(), fog, "#ff4655");
      c.restore();
    }

    if (vis.anyv) {
      c.save();
      c.globalAlpha = charAlpha;
      if (!vis.allv) {
        c.beginPath();
        for (var s = 0; s < vis.spans.length; s++) {
          var sp = vis.spans[s];
          c.rect(sp[0] * 2, 0, (sp[1] - sp[0] + 1) * 2, M.H);
        }
        c.clip();
      }
      paintItems(c, L, fog, e.ultT > 0 ? "#ffd23f" : null);
      c.restore();
    }

    if (live && (isAlly || thru)) {
      var hp = PJ(M, x, y, ez0 + 34 + bob);
      if (hp) {
        var ix = Math.min(NR - 1, Math.max(0, hp[0] >> 1));
        if (ZB[ix] > o.pd - 6 || thru) {
          var fs = Math.max(11, Math.min(18, ((M.KZ * T) / o.pd) * 0.32));
          c.font = "700 " + (fs | 0) + "px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
          c.textAlign = "center";
          c.fillStyle = "rgba(0,0,0,0.6)";
          c.fillText(e.name, hp[0] + 1, hp[1] - 7);
          c.fillStyle = tc;
          c.fillText(e.name, hp[0], hp[1] - 8);
          if (isAlly) {
            var bw = Math.max(22, Math.min(44, fs * 2.4));
            c.fillStyle = "rgba(0,0,0,0.65)";
            c.fillRect(hp[0] - bw * 0.5, hp[1] - 4, bw, 3.5);
            c.fillStyle = e.hp < 35 ? "#ff4655" : "#4fd39a";
            c.fillRect(hp[0] - bw * 0.5, hp[1] - 4, bw * Math.max(0, Math.min(1, e.hp / 100)), 3.5);
          }
        }
      }
    }
  }

  function drawSpike(c, o, M, R, T, isDropped, viewerTeam) {
    var sp = isDropped ? R.droppedSpike : R.spike;
    if (!sp) return;
    var x = sp.x;
    var y = sp.y;
    var L = [];
    var tm = R.tm || 0;
    var on = !isDropped && !!sp.on;
    var tt = sp.t || 40;
    var pulse = 0.5 + 0.5 * Math.sin(tm * (isDropped ? 5.5 : tt < 10 ? 18 : tt < 20 ? 10 : 6));
    var bl = on ? Math.sin(tm * (tt < 10 ? 18 : tt < 20 ? 10 : 6)) > 0 : false;
    var gl = isDropped ? (pulse > 0.5 ? "#ffd23f" : "#4fd39a") : (on ? (bl ? "#ff4655" : "#7a2530") : "#4fd39a");

    function C(a, b, r0, r1, col) { pc(L, M, a, b, r0, r1, col); }
    function S_(a, r, col) { ps(L, M, a, r, col); }

    C([x, y, 0.6], [x, y, 8.6], 5.4, 4.8, "#3b4249");
    C([x, y, 2.0], [x, y, 3.2], 5.8, 5.8, "#1b1f24");
    C([x, y, 5.6], [x, y, 6.9], 5.5, 5.5, gl);
    S_([x, y, 8.8], 4.5, "#4b535d");
    S_([x, y, 11.3], 2.4, gl);
    C([x, y, 12.4], [x, y, 14.2], 0.5, 0.5, "#8a929c");
    for (var k = 0; k < 3; k++) {
      var an = k * 2.0944 + 0.5;
      C(
        [x + Math.cos(an) * 4.5, y + Math.sin(an) * 4.5, 0.8],
        [x + Math.cos(an) * 6.8, y + Math.sin(an) * 6.8, 0.8],
        1.2, 1.2, "#23272d"
      );
    }

    var pj = PJ(M, x, y, 6);
    if (!pj || !L.length) return;
    var ix = Math.min(NR - 1, Math.max(0, pj[0] >> 1));
    if (ZB[ix] < o.pd - 5) return;

    if (isDropped) {
      var fgnd = PJ(M, x, y, 0.5);
      if (fgnd) {
        var rRing = (M.KZ * (8 + pulse * 3.5)) / fgnd[2];
        c.strokeStyle = "rgba(255,210,63," + (0.35 + pulse * 0.45).toFixed(2) + ")";
        c.lineWidth = 2;
        c.beginPath();
        c.ellipse(fgnd[0], fgnd[1], rRing, rRing * 0.34, 0, 0, 6.2832);
        c.stroke();
      }
    }

    paintItems(c, L, Math.max(0.6, 1 - o.d / (T * 24)), isDropped ? "#ffd23f" : null);

    var cj = PJ(M, x, y, 11.3);
    if (cj) {
      if (on && bl) {
        var rr = (M.KZ * 9) / cj[2];
        var g = c.createRadialGradient(cj[0], cj[1], 1, cj[0], cj[1], rr);
        g.addColorStop(0, "rgba(255,70,85,0.58)");
        g.addColorStop(1, "rgba(255,70,85,0)");
        c.fillStyle = g;
        c.beginPath();
        c.arc(cj[0], cj[1], rr, 0, 6.2832);
        c.fill();
      } else if (isDropped) {
        var dr = (M.KZ * (7 + pulse * 3)) / cj[2];
        var dg = c.createRadialGradient(cj[0], cj[1], 1, cj[0], cj[1], dr);
        dg.addColorStop(0, "rgba(255,210,63,0.62)");
        dg.addColorStop(0.5, "rgba(79,211,154,0.28)");
        dg.addColorStop(1, "rgba(255,210,63,0)");
        c.fillStyle = dg;
        c.beginPath();
        c.arc(cj[0], cj[1], dr, 0, 6.2832);
        c.fill();

        if (viewerTeam === R.atkT && o.d < T * 14) {
          c.font = "700 13px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
          c.textAlign = "center";
          c.fillStyle = "rgba(8,12,17,0.72)";
          c.fillRect(cj[0] - 26, cj[1] - 28, 52, 16);
          c.fillStyle = "#ffd23f";
          c.fillText("SPIKE", cj[0], cj[1] - 16);
        }
      }
    }
  }

  function drawCrate(c, o, cam, HZ, KZ, T, CRH, textures) {
    var k = KZ;
    var ze = (cam.eye !== undefined ? cam.eye : 22) + (cam.z || 0);
    var q = (((o.x / T) | 0) + ((o.y / T) | 0)) & 1;
    var F = q ? [201, 128, 58] : [47, 163, 184];
    var Tp = q ? [236, 170, 100] : [120, 210, 225];
    var crateTex = textures && textures.crates ? textures.crates[q] : null;
    var ls;

    c.imageSmoothingEnabled = false;
    var hits = o.hits;
    for (var i = 0; i < hits.length; i++) {
      var h = hits[i];
      var cs = Math.cos(h.ra - cam.a);
      var df = Math.max(2, h.t * cs);
      var db = Math.max(2, h.t2 * cs);
      var fg = Math.max(0.32, 1 - h.t / (T * 18));
      var sd = h.s ? 0.78 : 1;
      var col = h.i * 2;
      var yf0 = HZ + (ze * k) / df;
      var yf1 = HZ + ((ze - CRH) * k) / df;
      var yb = HZ + ((ze - CRH) * k) / db;
      var fh = yf0 - yf1;

      if (fh > 0.5) {
        if (crateTex) {
          var tx = (Math.floor((h.u || 0) * 32) & 31);
          c.drawImage(crateTex, tx, 0, 1, 32, col, yf1, 2, fh);
          var darkA = Math.max(0, Math.min(0.78, 1 - fg * sd));
          if (darkA > 0.01) {
            c.fillStyle = "rgba(8,12,18," + darkA.toFixed(2) + ")";
            c.fillRect(col, yf1, 2, fh);
          }
        } else {
          c.fillStyle = "rgb(" + clampByte(F[0], fg * sd) + "," + clampByte(F[1], fg * sd) + "," + clampByte(F[2], fg * sd) + ")";
          c.fillRect(col, yf1, 2, fh);
          c.fillStyle = "rgba(0,0,0,0.28)";
          c.fillRect(col, yf1 + fh * 0.46, 2, Math.max(1, fh * 0.06));
          c.fillRect(col, yf0 - Math.max(1, fh * 0.08), 2, Math.max(1, fh * 0.08));
        }

        if (ls !== undefined && ls !== h.s) {
          c.fillStyle = "rgba(0,0,0,0.52)";
          c.fillRect(col, yf1, 2, fh);
        }
      }
      ls = h.s;

      if (yb < yf1) {
        c.fillStyle = "rgb(" + clampByte(Tp[0], fg) + "," + clampByte(Tp[1], fg) + "," + clampByte(Tp[2], fg) + ")";
        c.fillRect(col, yb, 2, yf1 - yb);
        if (yf1 - yb > 4 && (h.i & 3) === 0) {
          c.fillStyle = "rgba(0,0,0,0.08)";
          c.fillRect(col, yb + 1, 2, yf1 - yb - 2);
        }
      }
      c.fillStyle = "rgba(255,255,255,0.35)";
      c.fillRect(col, yf1, 2, 1);
    }
    c.imageSmoothingEnabled = true;
  }

  function drawVolumetricCloud(c, o, sx, fy, h, H, T, tm) {
    var w = (h * 2.1 * o.r) / T;
    var i0 = Math.floor((sx - w * 0.55) / 2);
    var i1 = Math.ceil((sx + w * 0.55) / 2);
    var vis = computeVisibleSpans(i0, i1, o.pd);
    if (!vis.anyv) return;

    c.save();
    if (!vis.allv) {
      c.beginPath();
      for (var s = 0; s < vis.spans.length; s++) {
        var sp = vis.spans[s];
        c.rect(sp[0] * 2, 0, (sp[1] - sp[0] + 1) * 2, H);
      }
      c.clip();
    }

    var seed = ((o.x | 0) * 31 + (o.y | 0) * 17) & 1023;
    var cloudH = h * (o.kind === "blast" ? 1.05 : 1.25);
    var cyBase = fy - cloudH * 0.48;

    if (o.kind === "blast") {
      var br = Math.max(8, w * 0.52);
      var col = o.col || "rgba(255,190,90,0.75)";
      var bg = c.createRadialGradient(sx, cyBase, br * 0.08, sx, cyBase, br);
      bg.addColorStop(0, "rgba(255,255,255,0.85)");
      bg.addColorStop(0.35, col);
      bg.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = bg;
      c.beginPath();
      c.arc(sx, cyBase, br, 0, 6.2832);
      c.fill();
      c.restore();
      return;
    }

    var isPoison = o.kind === "cloud";
    // Multi-puff radial cloud composition: lower shadow puffs, core body, upper lit crown
    var puffs = [
      { ox: -0.26, oy: 0.14, rx: 0.36, shade: 0.84, ph: 0.2 },
      { ox: 0.26, oy: 0.16, rx: 0.35, shade: 0.84, ph: 1.7 },
      { ox: 0.0, oy: 0.12, rx: 0.42, shade: 0.90, ph: 3.1 },
      { ox: -0.22, oy: -0.14, rx: 0.36, shade: 1.00, ph: 4.3 },
      { ox: 0.22, oy: -0.12, rx: 0.34, shade: 1.02, ph: 5.2 },
      { ox: 0.0, oy: -0.26, rx: 0.38, shade: 1.08, ph: 2.4 }
    ];

    for (var p = 0; p < puffs.length; p++) {
      var pf = puffs[p];
      var driftX = Math.sin(tm * 0.9 + pf.ph + seed * 0.05) * w * 0.035;
      var driftY = Math.cos(tm * 0.75 + pf.ph + seed * 0.03) * cloudH * 0.03;
      var px = sx + pf.ox * w + driftX;
      var py = cyBase + pf.oy * cloudH + driftY;
      var pr = Math.max(6, Math.max(w, cloudH) * pf.rx);

      var g = c.createRadialGradient(px - pr * 0.18, py - pr * 0.2, pr * 0.08, px, py, pr);
      if (isPoison) {
        var r0 = Math.min(255, (92 * pf.shade) | 0);
        var g0 = Math.min(255, (226 * pf.shade) | 0);
        var b0 = Math.min(255, (118 * pf.shade) | 0);
        g.addColorStop(0, "rgba(" + r0 + "," + g0 + "," + b0 + ",0.58)");
        g.addColorStop(0.52, "rgba(" + ((r0 * 0.6) | 0) + "," + ((g0 * 0.78) | 0) + "," + ((b0 * 0.6) | 0) + ",0.36)");
        g.addColorStop(1, "rgba(24,78,42,0)");
      } else {
        var sR = Math.min(255, (196 * pf.shade) | 0);
        var sG = Math.min(255, (206 * pf.shade) | 0);
        var sB = Math.min(255, (218 * pf.shade) | 0);
        g.addColorStop(0, "rgba(" + sR + "," + sG + "," + sB + ",0.84)");
        g.addColorStop(0.55, "rgba(" + ((sR * 0.82) | 0) + "," + ((sG * 0.84) | 0) + "," + ((sB * 0.87) | 0) + ",0.62)");
        g.addColorStop(1, "rgba(110,124,138,0)");
      }
      c.fillStyle = g;
      c.beginPath();
      c.arc(px, py, pr, 0, 6.2832);
      c.fill();
    }

    c.restore();
  }

  function drawDrop(c, o, CM, cam, p, T, tm, bestPickupRef) {
    var drop = o.drop;
    var wid = drop.wid || drop.w || (drop.wp && drop.wp.id) || drop.id;
    var W = TS.CFG && TS.CFG.WEAPONS;
    var wObj = W && W[wid];
    if (!wObj) return;

    var pj = PJ(CM, drop.x, drop.y, 2.5);
    if (!pj) return;
    var ix = Math.min(NR - 1, Math.max(0, pj[0] >> 1));
    if (ZB[ix] < o.pd - 4) return;

    var pulse = 0.5 + 0.5 * Math.sin(tm * 4.5 + (drop.x + drop.y) * 0.05);
    var accent = (TS.CFG.WEAPON_COLORS && TS.CFG.WEAPON_COLORS[wid]) || "#ffd23f";

    // Subtle glowing floor ring
    var gnd = PJ(CM, drop.x, drop.y, 0.6);
    if (gnd) {
      var rx = Math.max(6, (CM.KZ * (7.5 + pulse * 1.8)) / gnd[2]);
      c.fillStyle = rgbaOf(accent, (0.14 + pulse * 0.1).toFixed(2));
      c.beginPath();
      c.ellipse(gnd[0], gnd[1], rx, rx * 0.34, 0, 0, 6.2832);
      c.fill();
      c.strokeStyle = rgbaOf(accent, (0.45 + pulse * 0.3).toFixed(2));
      c.lineWidth = 1.4;
      c.stroke();
    }

    // Floating mini-weapon model
    var rw = Math.max(20, Math.min(110, (CM.KZ * 15) / pj[2]));
    var rh = rw * 0.36;
    var bobY = Math.sin(tm * 3.2 + drop.x * 0.1) * Math.min(4, rh * 0.12);
    wMini(c, wid, pj[0] - rw * 0.5, pj[1] - rh * 0.65 + bobY, rw, rh, drop.sk || null);

    // Track closest weapon drop in pickup range for floating [F] prompt
    if (p && cam && cam.id === p.id && p.hp > 0 && o.d < T * 2.8 && Math.abs(o.an) < 0.42) {
      var score = Math.abs(o.an) * 40 + o.d / T;
      if (!bestPickupRef.item || score < bestPickupRef.score) {
        bestPickupRef.score = score;
        bestPickupRef.item = { sx: pj[0], sy: pj[1] - rh * 0.85, name: wObj.n, accent: accent };
      }
    }
  }

  function drawDecals(c, R, CM, T, onlyCrate) {
    if (!R.decals || !R.decals.length) return;
    for (var i = 0; i < R.decals.length; i++) {
      var dec = R.decals[i];
      var isCrateDec = dec.kind === "crate";
      if (!!onlyCrate !== isCrateDec) continue;
      var pj = PJ(CM, dec.x, dec.y, dec.z !== undefined ? dec.z : 18);
      if (!pj) continue;
      var ix = Math.min(NR - 1, Math.max(0, pj[0] >> 1));
      if (ZB[ix] < pj[2] - 10) continue;

      var rad = Math.max(1.2, Math.min(6.5, (CM.KZ * 1.15) / pj[2]));
      var fade = dec.t !== undefined && dec.t < 1.5 ? Math.max(0, dec.t / 1.5) : 1;
      var distFade = Math.max(0.25, 1 - pj[3] / (T * 20));
      var alpha = fade * distFade;
      if (alpha <= 0.03) continue;

      c.fillStyle = "rgba(220,228,236," + (0.38 * alpha).toFixed(2) + ")";
      c.beginPath();
      c.arc(pj[0], pj[1], rad * 1.35, 0, 6.2832);
      c.fill();
      c.fillStyle = "rgba(12,14,18," + (0.9 * alpha).toFixed(2) + ")";
      c.beginPath();
      c.arc(pj[0], pj[1], rad * 0.85, 0, 6.2832);
      c.fill();
    }
  }

  function drawParticles(c, R, CM) {
    if (!R.particles || !R.particles.length) return;
    for (var i = 0; i < R.particles.length; i++) {
      var pt = R.particles[i];
      var pj = PJ(CM, pt.x, pt.y, pt.z !== undefined ? pt.z : 18);
      if (!pj) continue;
      var ix = Math.min(NR - 1, Math.max(0, pj[0] >> 1));
      if (ZB[ix] < pj[2] - 6) continue;

      var rad = Math.max(1, Math.min(5.5, (CM.KZ * (pt.r || pt.size || 1.2)) / pj[2]));
      var alpha = pt.t !== undefined ? Math.min(1, Math.max(0, pt.t * 3.5)) : 0.9;
      if (alpha <= 0.02) continue;
      c.save();
      c.globalAlpha = alpha;
      c.fillStyle = pt.col || pt.c || "#ffd23f";
      c.beginPath();
      c.arc(pj[0], pj[1], rad, 0, 6.2832);
      c.fill();
      c.restore();
    }
  }

  // --- DDA Raycaster ---

  function castRay(x, y, a, MS) {
    var T = MS.T;
    var MAP = MS.MAP;
    var wall = TS.Maps.wall;
    var dx = Math.cos(a);
    var dy = Math.sin(a);
    if (Math.abs(dx) < 1e-9) dx = 1e-9;
    if (Math.abs(dy) < 1e-9) dy = 1e-9;

    var px = x / T;
    var py = y / T;
    var mx = px | 0;
    var my = py | 0;
    var ddx = Math.abs(1 / dx);
    var ddy = Math.abs(1 / dy);
    var sx, sy, sdx, sdy;
    var side = 0;
    var n = 0;
    var cr = [];

    if (dx < 0) {
      sx = -1;
      sdx = (px - mx) * ddx;
    } else {
      sx = 1;
      sdx = (mx + 1 - px) * ddx;
    }
    if (dy < 0) {
      sy = -1;
      sdy = (py - my) * ddy;
    } else {
      sy = 1;
      sdy = (my + 1 - py) * ddy;
    }

    while (n++ < 96) {
      if (sdx < sdy) {
        sdx += ddx;
        mx += sx;
        side = 0;
      } else {
        sdy += ddy;
        my += sy;
        side = 1;
      }
      if (MAP[my] && MAP[my][mx] === "c") {
        var cx = mx * T + T * 0.5;
        var cy = my * T + T * 0.5;
        var t1 = (cx - 8 - x) / dx;
        var t2 = (cx + 8 - x) / dx;
        var u1 = (cy - 8 - y) / dy;
        var u2 = (cy + 8 - y) / dy;
        var mnx = Math.min(t1, t2);
        var mny = Math.min(u1, u2);
        var tn = Math.max(mnx, mny);
        var tf = Math.min(Math.max(t1, t2), Math.max(u1, u2));
        if (tn < tf && tf > 0) {
          var tHit = Math.max(tn, 0.5);
          var cside = mnx > mny ? 0 : 1;
          var chx = x + dx * tHit;
          var chy = y + dy * tHit;
          var cu = cside === 0 ? (chy - (cy - 8)) / 16 : (chx - (cx - 8)) / 16;
          if (cu < 0) cu = 0;
          else if (cu > 0.999) cu = 0.999;
          cr.push({
            t: tHit,
            t2: tf,
            s: cside,
            u: cu,
            k: mx + "," + my,
            x: cx,
            y: cy
          });
        }
      }
      if (wall(mx, my)) break;
    }

    var td = Math.max(0.01, side ? sdy - ddy : sdx - ddx);
    var hx = px + dx * td;
    var hy = py + dy * td;
    return {
      d: td * T,
      s: side,
      a: (mx + my) & 1,
      mx: mx,
      my: my,
      cr: cr,
      u: side ? hx - Math.floor(hx) : hy - Math.floor(hy)
    };
  }

  // --- Tactical Top-Down View ---

  function topView(c, fog) {
    var MS = TS.Maps && TS.Maps.State;
    var R = TS.R;
    var G = TS.G;
    var ST = TS.ST;
    var CFG = TS.CFG;
    if (!MS || !R || !CFG) return;

    var CW = MS.CW;
    var CH = MS.CH;
    var T = MS.T;
    var MAP = MS.MAP;
    var PROPS = MS.PROPS;
    var ZF = CFG.ZONE_FLOOR;
    var ZA = CFG.ZONE_ACCENT;
    var TH = CFG.THEMES[ST.theme] || CFG.THEMES.sehir;
    var localTeam = G ? (G.localTeam || 0) : 0;
    var cam = TS.Sim && TS.Sim.getCameraEntity ? TS.Sim.getCameraEntity() : null;
    var viewerTeam = cam ? cam.team : localTeam;
    var sc = Math.min(CANVAS_W / (CW * T), CANVAS_H / (CH * T));
    var tm = R.tm || 0;

    c.save();
    c.fillStyle = "#080c11";
    c.fillRect(0, 0, CANVAS_W, CANVAS_H);
    c.translate((CANVAS_W - CW * T * sc) * 0.5, (CANVAS_H - CH * T * sc) * 0.5);
    c.scale(sc, sc);

    for (var y = 0; y < CH; y++) {
      for (var x = 0; x < CW; x++) {
        var ch = MAP[y][x];
        var z = TS.Maps.zone(x, y);
        c.fillStyle =
          ch === "#" ? "#33475c" :
          ch === "A" ? "#6b2f3a" :
          ch === "B" ? "#2f4f7a" :
          ch === "C" ? "#4a2f6b" :
          ch === "a" ? "#1e4a3a" :
          ch === "d" ? "#4a3a2a" : ZF[z];
        c.fillRect(x * T, y * T, T, T);

        if ((ch === "." || ch === "c") && ((x + y) & 1)) {
          c.fillStyle = "rgba(255,255,255,0.035)";
          c.fillRect(x * T, y * T, T, T);
        }
        if (ch === "#") {
          c.fillStyle = ZA[z] || TH.c;
          c.fillRect(x * T, y * T, T, 3);
        }
        if (ch === "c") {
          c.fillStyle = ((x + y) & 1) ? "#c9803a" : "#2fa3b8";
          c.fillRect(x * T + 8, y * T + 8, 16, 16);
          c.strokeStyle = "rgba(0,0,0,0.5)";
          c.lineWidth = 2;
          c.strokeRect(x * T + 8, y * T + 8, 16, 16);
          c.beginPath();
          c.moveTo(x * T + 8, y * T + 8);
          c.lineTo(x * T + 24, y * T + 24);
          c.moveTo(x * T + 24, y * T + 8);
          c.lineTo(x * T + 8, y * T + 24);
          c.stroke();
        }
      }
    }

    for (var pi = 0; pi < PROPS.length; pi++) {
      var q = PROPS[pi];
      c.fillStyle = q.t === "o" ? "#4a6a8a" : q.t === "l" ? "#ffe08a" : "#3fae5a";
      c.beginPath();
      c.arc(q.x, q.y, q.t === "l" ? 5 : 8, 0, 6.2832);
      c.fill();
      if (q.t === "l") {
        c.fillStyle = "rgba(255,224,138,0.22)";
        c.beginPath();
        c.arc(q.x, q.y, 16, 0, 6.2832);
        c.fill();
      }
    }

    if (MS.callouts && MS.callouts.length) {
      c.font = "700 20px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.textAlign = "center";
      c.fillStyle = "rgba(255,255,255,0.34)";
      for (var ci = 0; ci < MS.callouts.length; ci++) {
        var co = MS.callouts[ci];
        c.fillText(co[0], co[1] * T, co[2] * T);
      }
    }

    c.font = "700 36px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
    c.textAlign = "center";
    for (var si = 0; si < MS.sites.length; si++) {
      var sl = MS.sites[si];
      var scPos = siteCenter(MS, sl);
      if (scPos) {
        c.fillStyle = SITE_COLORS[sl] || "#ff4655";
        c.fillText(sl, scPos[0], scPos[1] + 12);
      }
    }

    if (R.spike) {
      var sPulse = 0.5 + 0.5 * Math.sin(tm * 10);
      c.fillStyle = R.spike.on ? "rgba(255,70,85," + (0.25 + sPulse * 0.35).toFixed(2) + ")" : "rgba(79,211,154,0.35)";
      c.beginPath();
      c.arc(R.spike.x, R.spike.y, 20 + sPulse * 8, 0, 6.2832);
      c.fill();
      c.fillStyle = R.spike.on ? "#ffd23f" : "#4fd39a";
      c.fillRect(R.spike.x - 8, R.spike.y - 8, 16, 16);
    }

    if (R.droppedSpike) {
      var dPulse = 0.5 + 0.5 * Math.sin(tm * 6);
      c.strokeStyle = "rgba(255,210,63," + (0.5 + dPulse * 0.5).toFixed(2) + ")";
      c.lineWidth = 4;
      c.beginPath();
      c.arc(R.droppedSpike.x, R.droppedSpike.y, 14 + dPulse * 10, 0, 6.2832);
      c.stroke();
      c.fillStyle = "#ffd23f";
      c.beginPath();
      c.moveTo(R.droppedSpike.x, R.droppedSpike.y - 11);
      c.lineTo(R.droppedSpike.x + 11, R.droppedSpike.y);
      c.lineTo(R.droppedSpike.x, R.droppedSpike.y + 11);
      c.lineTo(R.droppedSpike.x - 11, R.droppedSpike.y);
      c.closePath();
      c.fill();
    }

    if (R.drops) {
      for (var di = 0; di < R.drops.length; di++) {
        var dr = R.drops[di];
        c.fillStyle = "rgba(255,210,63,0.75)";
        c.fillRect(dr.x - 4, dr.y - 4, 8, 8);
      }
    }

    if (R.smokes) {
      for (var smi = 0; smi < R.smokes.length; smi++) {
        var sm = R.smokes[smi];
        var sg = c.createRadialGradient(sm.x, sm.y, sm.r * 0.15, sm.x, sm.y, sm.r);
        sg.addColorStop(0, "rgba(200,210,222,0.88)");
        sg.addColorStop(0.75, "rgba(170,182,196,0.68)");
        sg.addColorStop(1, "rgba(130,145,160,0.08)");
        c.fillStyle = sg;
        c.beginPath();
        c.arc(sm.x, sm.y, sm.r, 0, 6.2832);
        c.fill();
      }
    }

    if (R.clouds) {
      for (var cli = 0; cli < R.clouds.length; cli++) {
        var cld = R.clouds[cli];
        var cg = c.createRadialGradient(cld.x, cld.y, cld.r * 0.15, cld.x, cld.y, cld.r);
        cg.addColorStop(0, "rgba(100,230,125,0.62)");
        cg.addColorStop(1, "rgba(40,150,70,0.08)");
        c.fillStyle = cg;
        c.beginPath();
        c.arc(cld.x, cld.y, cld.r, 0, 6.2832);
        c.fill();
      }
    }

    if (R.traps) {
      for (var tri = 0; tri < R.traps.length; tri++) {
        var trp = R.traps[tri];
        if (fog && trp.team !== undefined && trp.team !== viewerTeam) continue;
        c.fillStyle = "#ff4655";
        c.fillRect(trp.x - 6, trp.y - 6, 12, 12);
      }
    }

    if (R.turrets) {
      for (var tui = 0; tui < R.turrets.length; tui++) {
        var tur = R.turrets[tui];
        if (fog && tur.team !== undefined && tur.team !== viewerTeam) continue;
        c.fillStyle = "#4aa3df";
        c.fillRect(tur.x - 9, tur.y - 9, 18, 18);
      }
    }

    if (!fog && R.tr) {
      for (var ti = 0; ti < R.tr.length; ti++) {
        var tr = R.tr[ti];
        var trTeam = tr.team !== undefined ? tr.team : tr.m;
        c.strokeStyle = trTeam === viewerTeam ? "#bfe3ff" : "#ffb3ba";
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(tr.x, tr.y);
        c.lineTo(tr.x2, tr.y2);
        c.stroke();
      }
    }

    var localId = G ? G.localId : null;
    for (var ei = 0; ei < R.e.length; ei++) {
      var e = R.e[ei];
      var isAlly = e.team === viewerTeam;
      if (fog && !isAlly && (e.hp <= 0 || !(TS.Sim && TS.Sim.seen(e, viewerTeam)))) continue;
      if (e.hp <= 0) {
        c.fillStyle = "rgba(255,255,255,0.22)";
        c.fillRect(e.x - 8, e.y - 8, 16, 16);
        continue;
      }
      c.fillStyle = isAlly ? ST.ally : ST.enemy;
      c.beginPath();
      c.arc(e.x, e.y, 13, 0, 6.2832);
      c.fill();
      if (e.id === localId || (cam && e.id === cam.id)) {
        c.strokeStyle = "#ffffff";
        c.lineWidth = 4;
        c.stroke();
      }
      c.strokeStyle = "#ffffff";
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(e.x, e.y);
      c.lineTo(e.x + Math.cos(e.a) * 24, e.y + Math.sin(e.a) * 24);
      c.stroke();

      c.fillStyle = "#000000";
      c.fillRect(e.x - 16, e.y - 24, 32, 5);
      c.fillStyle = "#4fd39a";
      c.fillRect(e.x - 16, e.y - 24, (32 * Math.max(0, e.hp)) / 100, 5);
      c.font = "700 22px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.textAlign = "center";
      c.fillStyle = "#ffffff";
      c.fillText(e.name, e.x, e.y + 34);
    }

    c.restore();
  }

  // --- HUD Renderers ---

  function drawTop(c, W, H, localTeam, R, G, cam, p) {
    var ST = TS.ST;
    var AGC = TS.CFG.AGENT_COLORS;
    var cx = W * 0.5;
    var spikeOn = !!(R.spike && R.spike.on);
    var tm = spikeOn ? Math.ceil(Math.max(0, R.spike.t)) : Math.ceil(Math.max(0, R.t));
    var scores = (G && G.scores) ? G.scores : [0, 0];
    var myScore = scores[localTeam] || 0;
    var oppScore = scores[1 - localTeam] || 0;
    var mine = [];
    var opp = [];

    for (var i = 0; i < R.e.length; i++) {
      if (R.e[i].team === localTeam) mine.push(R.e[i]);
      else opp.push(R.e[i]);
    }

    // Center clock & score plates
    c.fillStyle = "rgba(8,12,17,0.84)";
    c.fillRect(cx - 56, 6, 112, 50);
    c.fillStyle = spikeOn ? "#ff4655" : "rgba(255,255,255,0.16)";
    c.fillRect(cx - 56, 6, 112, 2);

    c.globalAlpha = 0.92;
    c.fillStyle = ST.ally;
    c.fillRect(cx - 110, 6, 54, 50);
    c.fillStyle = ST.enemy;
    c.fillRect(cx + 56, 6, 54, 50);
    c.globalAlpha = 1;

    c.textAlign = "center";
    c.font = "700 36px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
    c.fillStyle = "#ffffff";
    c.fillText(myScore, cx - 83, 44);
    c.fillText(oppScore, cx + 83, 44);

    c.font = "700 26px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
    c.fillStyle = spikeOn || tm <= 10 ? "#ff4655" : "#ece8e1";
    c.fillText(Math.floor(tm / 60) + ":" + ("0" + (tm % 60)).slice(-2), cx, 35);

    var sideLabel = R.atkT === localTeam ? "SALDIRI" : "SAVUNMA";
    c.font = "700 12px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
    c.fillStyle = spikeOn ? "#ffd23f" : "#9aa4ae";
    c.fillText((spikeOn ? "SPIKE · " : "") + sideLabel + " · TUR " + (G ? G.r : 1), cx, 51);

    function drawTeamIcons(list, dir, col) {
      for (var j = 0; j < list.length; j++) {
        var e = list[j];
        var x = cx + dir * (138 + j * 40);
        var y = 32;
        var dead = e.hp <= 0;
        var isLocal = G && e.id === G.localId;
        var isSpec = !!(p && p.hp <= 0 && cam && cam.id === e.id);

        c.fillStyle = "rgba(8,12,17,0.82)";
        circ(c, x, y, 17, 1);

        if (dead) {
          skull(c, x, y - 1, 12, "#59626c");
        } else {
          c.fillStyle = AGC[e.agid] || "#8a9bb0";
          circ(c, x, y, 14, 1);
          c.fillStyle = "#0b0f14";
          c.font = "700 16px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
          c.fillText(TS.CFG.agentInitial(e.agid), x, y + 5);
          c.fillStyle = "#000000";
          c.fillRect(x - 14, y + 20, 28, 4);
          c.fillStyle = col;
          c.fillRect(x - 14, y + 20, (28 * Math.max(0, e.hp)) / 100, 4);

          if (dir < 0 && e.hasSpike) {
            c.fillStyle = "#ffd23f";
            c.beginPath();
            c.moveTo(x + 13, y - 16);
            c.lineTo(x + 18, y - 11);
            c.lineTo(x + 13, y - 6);
            c.lineTo(x + 8, y - 11);
            c.closePath();
            c.fill();
          }
        }

        c.strokeStyle = isSpec ? "#ffd23f" : isLocal ? "#ffffff" : col;
        c.lineWidth = isSpec || isLocal ? 2.8 : 1.5;
        circ(c, x, y, 17, 0);

        if (dir < 0) {
          c.font = "700 11px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
          c.fillStyle = dead ? "#6b7580" : isSpec ? "#ffd23f" : "#cfd6de";
          c.fillText(e.name.slice(0, 9), x, y + 38);
        }
      }
    }

    drawTeamIcons(mine, -1, ST.ally);
    drawTeamIcons(opp, 1, ST.enemy);

    // Online P2P room/ping pill
    if (TS.Net && TS.Net.isOnline && TS.Net.isOnline()) {
      var ping = TS.Net.getPing ? TS.Net.getPing() : null;
      var host = TS.Net.isHost ? TS.Net.isHost() : false;
      var rc = TS.Net.getRoomCode ? TS.Net.getRoomCode() : TS.Net.roomCode;
      var code = rc ? " · " + rc : "";
      var label = ping !== null && ping !== undefined
        ? "P2P · " + Math.round(ping) + "ms" + code
        : "P2P · " + (host ? "HOST" : "BAĞLI") + code;

      c.font = "700 13px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      var tw = c.measureText(label).width;
      var pw = tw + 26;
      c.fillStyle = "rgba(8,12,17,0.78)";
      c.fillRect(10, 10, pw, 22);
      c.strokeStyle = "rgba(255,255,255,0.14)";
      c.lineWidth = 1;
      c.strokeRect(10, 10, pw, 22);

      var dotCol = ping === null || ping === undefined ? "#4fd39a" : ping < 70 ? "#4fd39a" : ping < 140 ? "#ffd23f" : "#ff4655";
      c.fillStyle = dotCol;
      circ(c, 21, 21, 3.5, 1);
      c.textAlign = "left";
      c.fillStyle = "#dfe6ee";
      c.fillText(label, 30, 25);
    }
  }

  function drawBottom(c, W, H, cam, G) {
    if (!cam) return;
    var cx = W * 0.5;
    var cy = H - 50;
    var bw = 62;
    var gap = 10;
    var tw = bw * 3 + gap * 2;
    var x0 = cx - tw * 0.5;
    var ACC = "#ece8e1";
    var agid = cam.agid || "volt";
    var ultPts = getUltPoints(G, cam);
    var slots = [
      { key: "Q", charges: cam.qc || 0, icon: agid + "_q", ult: false },
      { key: "E", charges: cam.ec || 0, icon: agid + "_e", ult: false },
      { key: "X", charges: ultPts >= 7 ? 1 : 0, icon: agid + "_u", ult: true }
    ];

    // Center ability tray
    c.fillStyle = "rgba(8,12,17,0.76)";
    c.fillRect(x0 - 12, cy - bw * 0.5 - 12, tw + 24, bw + 34);

    for (var i = 0; i < slots.length; i++) {
      var sl = slots[i];
      var x = x0 + i * (bw + gap) + bw * 0.5;
      var ready = sl.charges > 0;
      var activeUlt = sl.ult && cam.ultT > 0;

      c.fillStyle = activeUlt ? "rgba(255,210,63,0.22)" : ready ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.05)";
      c.fillRect(x - bw * 0.5, cy - bw * 0.5, bw, bw);
      c.strokeStyle = activeUlt || (sl.ult && ready) ? "#ffd23f" : ready ? ACC : "#4a525c";
      c.lineWidth = activeUlt || (sl.ult && ready) ? 2.5 : 1.5;
      c.strokeRect(x - bw * 0.5, cy - bw * 0.5, bw, bw);

      c.globalAlpha = ready || activeUlt ? 1 : 0.32;
      drawIcon(c, sl.icon, x, cy - 3, bw * 0.36, sl.ult ? "#ffd23f" : ACC);
      c.globalAlpha = 1;

      c.fillStyle = "#0b0f14";
      c.fillRect(x - bw * 0.5, cy + bw * 0.5 - 17, 22, 17);
      c.fillStyle = ACC;
      c.font = "700 15px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.textAlign = "center";
      c.fillText(sl.key, x - bw * 0.5 + 11, cy + bw * 0.5 - 4);

      if (sl.ult) {
        for (var k = 0; k < 7; k++) {
          c.fillStyle = k < ultPts || activeUlt ? "#ffd23f" : "#3a4048";
          c.fillRect(x - bw * 0.5 + k * (bw / 7) + 1, cy + bw * 0.5 + 5, bw / 7 - 2, 5);
        }
      } else {
        c.fillStyle = ready ? "#7fe0ff" : "#3a4048";
        circ(c, x + bw * 0.5 - 9, cy + bw * 0.5 - 9, 4, 1);
        if (sl.charges > 1) {
          c.font = "700 12px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
          c.fillStyle = "#7fe0ff";
          c.fillText("x" + sl.charges, x + bw * 0.5 - 12, cy - bw * 0.5 + 13);
        }
      }
    }

    // Left block: Health + Armor
    var hx = x0 - 24;
    c.fillStyle = "rgba(8,12,17,0.68)";
    c.fillRect(hx - 144, cy - 42, 152, 92);

    c.textAlign = "right";
    c.font = "700 54px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
    c.fillStyle = cam.hp < 30 ? "#ff4655" : "#ece8e1";
    c.fillText(Math.ceil(Math.max(0, cam.hp)), hx - 2, cy + 12);

    if (cam.sh > 0) {
      c.font = "700 22px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.fillStyle = "#5fb3e6";
      c.fillText("+" + Math.ceil(cam.sh), hx - 92, cy + 10);
    }

    // HP bar + Armor bar
    c.fillStyle = "#1c2430";
    c.fillRect(hx - 134, cy + 20, 132, 6);
    c.fillStyle = cam.hp < 30 ? "#ff4655" : "#4fd39a";
    c.fillRect(hx - 134, cy + 20, 132 * Math.max(0, Math.min(1, cam.hp / 100)), 6);

    c.fillStyle = "#1c2430";
    c.fillRect(hx - 134, cy + 28, 132, 5);
    c.fillStyle = "#5fb3e6";
    c.fillRect(hx - 134, cy + 28, 132 * Math.max(0, Math.min(1, (cam.sh || 0) / 50)), 5);

    c.font = "700 12px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
    c.fillStyle = "#9aa4ae";
    c.fillText("SAĞLIK · ZIRH", hx - 2, cy + 45);

    // Right block: Ammo + Reload + Active Weapon Mini
    var ax = x0 + tw + 24;
    var knife = TS.Sim && TS.Sim.isKnife ? TS.Sim.isKnife(cam) : cam.activeSlot === 3;
    var aw = TS.Sim && TS.Sim.activeWeapon ? TS.Sim.activeWeapon(cam) : null;
    var curAmmo = TS.Sim && TS.Sim.currentAmmo ? TS.Sim.currentAmmo(cam) : (cam.activeSlot === 2 ? cam.ammo2 : cam.ammo1);

    c.fillStyle = "rgba(8,12,17,0.68)";
    c.fillRect(ax - 8, cy - 42, 162, 92);

    c.textAlign = "left";
    if (!knife && aw) {
      var ammoText = cam.rl > 0 ? "..." : "" + (curAmmo || 0);
      c.font = "700 52px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.fillStyle = curAmmo <= Math.max(2, Math.floor(aw.mag * 0.2)) && cam.rl <= 0 ? "#ff4655" : "#ece8e1";
      c.fillText(ammoText, ax, cy + 12);
      var nw = c.measureText(ammoText).width;
      c.font = "700 22px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.fillStyle = "#9aa4ae";
      c.fillText("/ " + aw.mag, ax + nw + 6, cy + 12);

      if (cam.rl > 0) {
        var prog = Math.max(0, Math.min(1, 1 - cam.rl / Math.max(0.01, aw.rl)));
        c.fillStyle = "#2a323c";
        c.fillRect(ax, cy - 35, 144, 5);
        c.fillStyle = "#ffd23f";
        c.fillRect(ax, cy - 35, 144 * prog, 5);
      }
    } else {
      c.font = "700 30px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.fillStyle = "#ece8e1";
      c.fillText("BIÇAK", ax, cy + 8);
    }

    var wId = knife || !aw ? "knife" : aw.id;
    wMini(c, wId, ax, cy + 19, 138, 26, knife || !aw ? null : getEntitySkin(cam, aw.id));

    // Far-right compact 3-slot loadout strip + Spike carrier badge
    var lx = W - 172;
    var ly = H - 84;
    var lw = 160;
    var WEAPONS = TS.CFG.WEAPONS;
    var primW = cam.primary && WEAPONS[cam.primary] ? WEAPONS[cam.primary].n : "—";
    var sideW = cam.sidearm && WEAPONS[cam.sidearm] ? WEAPONS[cam.sidearm].n : "—";
    var activeSlot = cam.activeSlot || (cam.primary ? 1 : cam.sidearm ? 2 : 3);

    if (cam.hasSpike) {
      c.fillStyle = "rgba(255,210,63,0.18)";
      c.fillRect(lx, ly - 24, lw, 20);
      c.strokeStyle = "#ffd23f";
      c.lineWidth = 1.5;
      c.strokeRect(lx, ly - 24, lw, 20);
      c.fillStyle = "#ffd23f";
      c.font = "700 13px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.textAlign = "center";
      c.fillText("◆ SPIKE TAŞIYORSUN [F]", lx + lw * 0.5, ly - 10);
    }

    var loadRows = [
      { num: "1", name: primW, on: activeSlot === 1, empty: !cam.primary },
      { num: "2", name: sideW, on: activeSlot === 2, empty: !cam.sidearm },
      { num: "3", name: "Bıçak", on: activeSlot === 3, empty: false }
    ];

    for (var li = 0; li < loadRows.length; li++) {
      var row = loadRows[li];
      var ry = ly + li * 25;
      c.fillStyle = row.on ? "rgba(255,255,255,0.16)" : "rgba(8,12,17,0.72)";
      c.fillRect(lx, ry, lw, 22);
      if (row.on) {
        c.fillStyle = "#ff4655";
        c.fillRect(lx, ry, 3, 22);
      }
      c.font = "700 13px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.textAlign = "left";
      c.fillStyle = row.on ? "#ffd23f" : "#6b7580";
      c.fillText("[" + row.num + "]", lx + 8, ry + 15);
      c.fillStyle = row.empty ? "#525b66" : row.on ? "#ffffff" : "#b8c1ca";
      c.fillText(row.name.toUpperCase(), lx + 34, ry + 15);
    }
  }

  function drawBoard(c, W, H, localTeam, R, G) {
    if (R.range) return;
    var ST = TS.ST;
    var AGC = TS.CFG.AGENT_COLORS;
    var online = !!(TS.Net && TS.Net.isOnline && TS.Net.isOnline()) || (G && G.mode === "online");
    var scores = (G && G.scores) ? G.scores : [0, 0];

    var mine = [];
    var opp = [];
    for (var i = 0; i < R.e.length; i++) {
      if (R.e[i].team === localTeam) mine.push(R.e[i]);
      else opp.push(R.e[i]);
    }

    var pw = Math.min(W - 60, 790);
    var x0 = (W - pw) * 0.5;
    var y0 = 80;
    var rh = 30;
    var teams = [
      { list: mine, col: ST.ally, title: "TAKIMIN", ally: true },
      { list: opp, col: ST.enemy, title: "RAKİP TAKIM", ally: false }
    ];
    var totalRows = Math.max(mine.length, 1) + Math.max(opp.length, 1);
    var ph = 64 + teams.length * 38 + totalRows * rh;

    c.fillStyle = "rgba(8,12,17,0.92)";
    c.fillRect(x0, y0, pw, ph);
    c.fillStyle = "#ff4655";
    c.fillRect(x0, y0, pw, 3);

    c.textAlign = "center";
    c.font = "700 24px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
    c.fillStyle = "#ece8e1";
    c.fillText("SKOR TABLOSU   " + (scores[localTeam] || 0) + " – " + (scores[1 - localTeam] || 0), W * 0.5, y0 + 32);

    var y = y0 + 50;
    for (var t = 0; t < teams.length; t++) {
      var tm = teams[t];
      c.font = "700 15px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.textAlign = "left";
      c.fillStyle = tm.col;
      c.fillText(tm.title, x0 + 16, y + 16);
      c.fillStyle = "#9aa4ae";
      c.textAlign = "center";
      c.fillText("OYUNCU", x0 + pw * 0.24, y + 16);
      c.fillText("SİLAH", x0 + pw * 0.54, y + 16);
      c.fillText("Ö", x0 + pw * 0.69, y + 16);
      c.fillText("ÖL", x0 + pw * 0.78, y + 16);
      c.fillText("AS", x0 + pw * 0.87, y + 16);
      y += 26;

      for (var j = 0; j < tm.list.length; j++) {
        var e = tm.list[j];
        var st = (G && G.st && G.st[e.id]) || { k: 0, d: 0, a: 0 };
        var dead = e.hp <= 0;
        var isLocal = !!(G && e.id === G.localId);
        var my = y + (rh - 4) * 0.5;

        c.fillStyle = isLocal ? "rgba(255,255,255,0.13)" : "rgba(255,255,255,0.04)";
        c.fillRect(x0 + 8, y, pw - 16, rh - 4);
        c.fillStyle = tm.col;
        c.fillRect(x0 + 8, y, 4, rh - 4);

        c.fillStyle = dead ? "#3a4048" : (AGC[e.agid] || "#8a9bb0");
        circ(c, x0 + 34, my, 10, 1);
        if (dead) {
          skull(c, x0 + 34, my - 1, 8, "#8d99a6");
        } else {
          c.fillStyle = "#0b0f14";
          c.font = "700 13px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
          c.textAlign = "center";
          c.fillText(TS.CFG.agentInitial(e.agid), x0 + 34, my + 4);
        }

        c.font = "700 17px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
        c.textAlign = "left";
        c.fillStyle = dead ? "#6b7580" : "#ece8e1";
        var nameStr = e.name + (isLocal ? " (sen)" : "");
        c.fillText(nameStr, x0 + 54, y + 19);

        var nw = c.measureText(nameStr).width;
        if (online) {
          c.font = "700 11px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
          if (e.human) {
            c.fillStyle = "rgba(79,211,154,0.22)";
            c.fillRect(x0 + 62 + nw, y + 6, 44, 14);
            c.fillStyle = "#4fd39a";
            c.fillText("OYUNCU", x0 + 66 + nw, y + 17);
          } else {
            c.fillStyle = "rgba(154,164,174,0.16)";
            c.fillRect(x0 + 62 + nw, y + 6, 26, 14);
            c.fillStyle = "#7d8792";
            c.fillText("BOT", x0 + 66 + nw, y + 17);
          }
        }
        if (tm.ally && e.hasSpike && !dead) {
          var sxOff = x0 + 62 + nw + (online ? 50 : 0);
          c.fillStyle = "#ffd23f";
          c.font = "700 12px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
          c.fillText("◆ SPIKE", sxOff, y + 18);
        }

        c.font = "700 16px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
        c.textAlign = "center";
        c.fillStyle = dead ? "#6b7580" : "#bfc7cf";
        c.fillText(getEntityWeaponName(e), x0 + pw * 0.54, y + 19);
        c.fillStyle = dead ? "#6b7580" : "#ece8e1";
        c.fillText(st.k, x0 + pw * 0.69, y + 19);
        c.fillText(st.d, x0 + pw * 0.78, y + 19);
        c.fillText(st.a, x0 + pw * 0.87, y + 19);

        y += rh;
      }
      y += 12;
    }
  }

  function drawCrosshair(c, W, H, cam, p, R, scoped) {
    if (scoped || !cam) return;
    var ST = TS.ST;
    var cx = W * 0.5;
    var cy = H * 0.5;
    var knife = TS.Sim && TS.Sim.isKnife ? TS.Sim.isKnife(cam) : cam.activeSlot === 3;
    var hm = (p && p.hm > 0) ? p.hm : (R && R.hm > 0 ? R.hm : 0);

    if (knife) {
      c.fillStyle = "rgba(0,0,0,0.65)";
      circ(c, cx, cy, 3, 1);
      c.fillStyle = ST.xh || "#ffffff";
      circ(c, cx, cy, 1.8, 1);
    } else {
      var gp = 4 + Math.min(cam.burst || 0, 8) * 1.6 + (cam.mvf || 0) * 9;
      var len = 9;
      var col = hm > 0 ? "#ff4655" : (ST.xh || "#ffffff");

      // Dark subtle outline for high contrast on bright skies/walls
      c.strokeStyle = "rgba(0,0,0,0.65)";
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(cx - gp - len, cy); c.lineTo(cx - gp, cy);
      c.moveTo(cx + gp, cy); c.lineTo(cx + gp + len, cy);
      c.moveTo(cx, cy - gp - len); c.lineTo(cx, cy - gp);
      c.moveTo(cx, cy + gp); c.lineTo(cx, cy + gp + len);
      c.stroke();

      c.strokeStyle = col;
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(cx - gp - len, cy); c.lineTo(cx - gp, cy);
      c.moveTo(cx + gp, cy); c.lineTo(cx + gp + len, cy);
      c.moveTo(cx, cy - gp - len); c.lineTo(cx, cy - gp);
      c.moveTo(cx, cy + gp); c.lineTo(cx, cy + gp + len);
      c.stroke();

      if ((cam.mvf || 0) < 0.2 && (cam.burst || 0) < 1) {
        c.fillStyle = col;
        c.fillRect(cx - 1, cy - 1, 2, 2);
      }
    }

    // Crisp red hitmarker ticks
    if (hm > 0) {
      var hmA = Math.min(1, hm * 5);
      var h0 = 5 + (1 - hmA) * 3;
      var h1 = h0 + 7;
      c.strokeStyle = "rgba(255,70,85," + hmA.toFixed(2) + ")";
      c.lineWidth = 2.2;
      c.beginPath();
      c.moveTo(cx - h1, cy - h1); c.lineTo(cx - h0, cy - h0);
      c.moveTo(cx + h1, cy - h1); c.lineTo(cx + h0, cy - h0);
      c.moveTo(cx - h1, cy + h1); c.lineTo(cx - h0, cy + h0);
      c.moveTo(cx + h1, cy + h1); c.lineTo(cx + h0, cy + h0);
      c.stroke();
    }
  }

  function drawMinimap(c, W, MS, R, cam, viewerTeam, FOV) {
    var ST = TS.ST;
    var CW = MS.CW;
    var CH = MS.CH;
    var T = MS.T;
    var MAP = MS.MAP;
    var m = Math.min(4, Math.max(2, Math.floor(204 / CW)));
    var mw = CW * m;
    var mh = CH * m;
    var ox = W - mw - 10;
    var oy = 74;
    var tm = R.tm || 0;

    c.fillStyle = "rgba(8,12,17,0.72)";
    c.fillRect(ox - 3, oy - 3, mw + 6, mh + 6);
    c.strokeStyle = "rgba(255,255,255,0.16)";
    c.lineWidth = 1;
    c.strokeRect(ox - 3, oy - 3, mw + 6, mh + 6);

    for (var y = 0; y < CH; y++) {
      for (var x = 0; x < CW; x++) {
        var ch = MAP[y][x];
        if (ch !== "." && ch !== "o" && ch !== "l" && ch !== "q") {
          c.fillStyle =
            ch === "c" ? "#c9803a" :
            ch === "#" ? "#5b7288" :
            ch === "A" ? "#8a3a47" :
            ch === "B" ? "#345985" :
            ch === "C" ? "#5a3c85" : "#2c3f50";
          c.fillRect(ox + x * m, oy + y * m, m, m);
        }
      }
    }

    // Site letters
    c.font = "700 10px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
    c.textAlign = "center";
    for (var si = 0; si < MS.sites.length; si++) {
      var sl = MS.sites[si];
      var scPos = siteCenter(MS, sl);
      if (scPos) {
        c.fillStyle = "rgba(255,255,255,0.72)";
        c.fillText(sl, ox + (scPos[0] / T) * m, oy + (scPos[1] / T) * m + 3);
      }
    }

    // Smokes and poison clouds
    if (R.smokes) {
      for (var smi = 0; smi < R.smokes.length; smi++) {
        var sm = R.smokes[smi];
        c.fillStyle = "rgba(195,208,220,0.55)";
        c.beginPath();
        c.arc(ox + (sm.x / T) * m, oy + (sm.y / T) * m, (sm.r / T) * m, 0, 6.2832);
        c.fill();
      }
    }
    if (R.clouds) {
      for (var cli = 0; cli < R.clouds.length; cli++) {
        var cld = R.clouds[cli];
        c.fillStyle = "rgba(95,220,120,0.45)";
        c.beginPath();
        c.arc(ox + (cld.x / T) * m, oy + (cld.y / T) * m, (cld.r / T) * m, 0, 6.2832);
        c.fill();
      }
    }

    // Camera view cone
    if (cam) {
      var cx = ox + (cam.x / T) * m;
      var cy = oy + (cam.y / T) * m;
      var coneR = 26;
      c.fillStyle = "rgba(255,255,255,0.14)";
      c.beginPath();
      c.moveTo(cx, cy);
      c.arc(cx, cy, coneR, cam.a - FOV * 0.5, cam.a + FOV * 0.5);
      c.closePath();
      c.fill();
    }

    // Entities
    for (var ei = 0; ei < R.e.length; ei++) {
      var e = R.e[ei];
      if (e.hp <= 0) continue;
      var isAlly = e.team === viewerTeam;
      if (!isAlly && !(TS.Sim && TS.Sim.seen(e, viewerTeam))) continue;
      var ex = ox + (e.x / T) * m;
      var ey = oy + (e.y / T) * m;
      c.fillStyle = cam && e.id === cam.id ? "#ffffff" : isAlly ? ST.ally : ST.enemy;
      c.beginPath();
      c.arc(ex, ey, cam && e.id === cam.id ? 2.8 : 2.3, 0, 6.2832);
      c.fill();
    }

    // Planted Spike
    if (R.spike) {
      var sx = ox + (R.spike.x / T) * m;
      var sy = oy + (R.spike.y / T) * m;
      var spP = 0.5 + 0.5 * Math.sin(tm * 10);
      c.strokeStyle = R.spike.on ? "rgba(255,70,85," + (0.4 + spP * 0.6).toFixed(2) + ")" : "#4fd39a";
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(sx, sy, 3.5 + spP * 3, 0, 6.2832);
      c.stroke();
      c.fillStyle = R.spike.on ? "#ffd23f" : "#4fd39a";
      c.fillRect(sx - 2, sy - 2, 4, 4);
    }

    // Dropped Spike pulsing gold beacon
    if (R.droppedSpike) {
      var dx = ox + (R.droppedSpike.x / T) * m;
      var dy = oy + (R.droppedSpike.y / T) * m;
      var dp = 0.5 + 0.5 * Math.sin(tm * 7);
      c.strokeStyle = "rgba(255,210,63," + (0.45 + dp * 0.55).toFixed(2) + ")";
      c.lineWidth = 1.6;
      c.beginPath();
      c.arc(dx, dy, 4 + dp * 4.5, 0, 6.2832);
      c.stroke();
      c.fillStyle = "#ffd23f";
      c.beginPath();
      c.moveTo(dx, dy - 3.5);
      c.lineTo(dx + 3.5, dy);
      c.lineTo(dx, dy + 3.5);
      c.lineTo(dx - 3.5, dy);
      c.closePath();
      c.fill();
    }

    // Camera facing tick
    if (cam) {
      var fx = ox + (cam.x / T) * m;
      var fy = oy + (cam.y / T) * m;
      c.strokeStyle = "#ffffff";
      c.lineWidth = 1.2;
      c.beginPath();
      c.moveTo(fx, fy);
      c.lineTo(fx + Math.cos(cam.a) * 10, fy + Math.sin(cam.a) * 10);
      c.stroke();
    }
  }

  function drawMultiKillBanner(c, W, H, p, R) {
    var mb = (p && p.multiBanner && p.multiBanner.t > 0)
      ? p.multiBanner
      : (R && R.multiBanner && R.multiBanner.t > 0 ? R.multiBanner : null);
    if (!mb) return;
    var streak = mb.streak || mb.n || mb.count || 0;
    var label;
    if (streak >= 5) label = "ACE!";
    else if (streak === 4) label = "4K DÖRTLÜ";
    else if (streak === 3) label = "3K ÜÇLÜ";
    else if (streak === 2) label = "2K ÇİFTE";
    else label = mb.text || mb.label || "2K ÇİFTE";

    var alpha = Math.min(1, mb.t * 2.2);
    var pop = mb.t > 1.7 ? 1 + (mb.t - 1.7) * 0.45 : 1;
    var isAce = label.indexOf("ACE") !== -1 || streak >= 5;
    var accent = isAce ? "#ffd23f" : "#ff4655";

    c.save();
    c.globalAlpha = alpha;
    c.translate(W * 0.5, H * 0.5 + 58);
    c.scale(pop, pop);

    c.font = "700 26px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
    var tw = c.measureText(label).width;
    var bw = Math.max(132, tw + 44);
    var bh = 34;

    c.fillStyle = "rgba(10,14,20,0.86)";
    c.beginPath();
    c.moveTo(-bw * 0.5 + 10, -bh * 0.5);
    c.lineTo(bw * 0.5, -bh * 0.5);
    c.lineTo(bw * 0.5 - 10, bh * 0.5);
    c.lineTo(-bw * 0.5, bh * 0.5);
    c.closePath();
    c.fill();

    c.strokeStyle = accent;
    c.lineWidth = 2.2;
    c.stroke();

    c.fillStyle = accent;
    c.textAlign = "center";
    c.fillText(label, 0, 9);
    c.restore();
  }

  function drawSpectateBanner(c, W, text, accentCol) {
    c.save();
    c.font = "700 16px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
    var tw = c.measureText(text).width;
    var bw = tw + 34;
    var bx = (W - bw) * 0.5;
    var by = 64;

    c.fillStyle = "rgba(8,12,17,0.82)";
    c.fillRect(bx, by, bw, 26);
    c.fillStyle = accentCol || "#ffd23f";
    c.fillRect(bx, by, 3, 26);
    c.fillRect(bx + bw - 3, by, 3, 26);
    c.textAlign = "center";
    c.fillStyle = "#ece8e1";
    c.fillText(text, W * 0.5, by + 18);
    c.restore();
  }

  // Project a 3D world point (simX, simZ, simY) using the exact camera basis as TS.GL3D
  function project3DToHud(wx, wy, wz, camPos, fwd, right, up, tanHalfX, tanHalfY, W, H) {
    var dx = wx - camPos[0];
    var dy = wy - camPos[1];
    var dz = wz - camPos[2];
    var zCam = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
    if (zCam < 1.5) return null;
    var xCam = dx * right[0] + dy * right[1] + dz * right[2];
    var yCam = dx * up[0] + dy * up[1] + dz * up[2];
    var ndcX = xCam / (zCam * tanHalfX);
    var ndcY = yCam / (zCam * tanHalfY);
    if (ndcX < -1.2 || ndcX > 1.2 || ndcY < -1.2 || ndcY > 1.2) return null;
    return [(0.5 + ndcX * 0.5) * W, (0.5 - ndcY * 0.5) * H, zCam];
  }

  function draw3DOverlayLabels(c, W, H, cam, R, MS, CFG, ST, viewerTeam) {
    var T = MS.T;
    var zoom = cam.zoom && cam.zoom > 0 ? cam.zoom : 1;
    var hfov = (((ST.fov || 66) * Math.PI) / 180) / zoom;
    var aspect = W / H;
    var tanHalfX = Math.tan(hfov * 0.5);
    var tanHalfY = tanHalfX / aspect;
    var kickVal = cam.kick !== undefined ? cam.kick : (cam.kickY || 0);
    var a = cam.a || 0;
    var pit = Math.max(-1.35, Math.min(1.35, (cam.pit || 0) + kickVal));
    var fx = Math.cos(a) * Math.cos(pit);
    var fy = Math.sin(pit);
    var fz = Math.sin(a) * Math.cos(pit);
    var rx = -fz, rz = fx;
    var rl = Math.hypot(rx, rz) || 1;
    rx /= rl; rz /= rl;
    var fwd = [fx, fy, fz];
    var right = [rx, 0, rz];
    var up = [-rz * fy, rz * fx - rx * fz, rx * fy];
    var camEye = (cam.eye !== undefined ? cam.eye : MS.EH) + (cam.z || 0);
    var camPos = [cam.x, camEye, cam.y];

    var revealed = false;
    if (R.reveal) {
      revealed = typeof R.reveal === "number" ? R.reveal > 0 : (R.reveal[viewerTeam] || 0) > 0;
    }

    // Floating site markers (A / B / C) when visible
    var siteCols = { A: "#ff4655", B: "#4aa3df", C: "#b07cff" };
    var sites = ["A", "B", "C"];
    for (var si = 0; si < sites.length; si++) {
      var sKey = sites[si];
      var sList = MS.TL && MS.TL[sKey];
      if (!sList || !sList.length) continue;
      var stTile = sList[Math.floor(sList.length * 0.5)] || sList[0];
      var sxW = stTile[0] * T + T * 0.5;
      var szW = stTile[1] * T + T * 0.5;
      if (TS.Maps && TS.Maps.los && !TS.Maps.los(cam, { x: sxW, y: szW, z: 42 }, R.smokes, 42)) continue;
      var sp = project3DToHud(sxW, 46, szW, camPos, fwd, right, up, tanHalfX, tanHalfY, W, H);
      if (sp) {
        var fsS = Math.max(14, Math.min(34, (650 / sp[2]) | 0));
        c.font = "700 " + fsS + "px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
        c.textAlign = "center";
        c.fillStyle = "rgba(8,12,17,0.68)";
        c.fillText(sKey, sp[0] + 1, sp[1] + 1);
        c.fillStyle = siteCols[sKey] || "#ff4655";
        c.fillText(sKey, sp[0], sp[1]);
      }
    }

    // Ally & revealed enemy nameplates
    if (R.e) {
      for (var ei = 0; ei < R.e.length; ei++) {
        var e = R.e[ei];
        if (e === cam || e.hp <= 0) continue;
        var isAlly = e.team === viewerTeam;
        if (!isAlly && !revealed) continue;
        if (isAlly && TS.Maps && TS.Maps.los && !TS.Maps.los(cam, e, R.smokes)) continue;
        var np = project3DToHud(e.x, (e.z || 0) + 35, e.y, camPos, fwd, right, up, tanHalfX, tanHalfY, W, H);
        if (!np) continue;
        var fs = Math.max(11, Math.min(18, (2400 / np[2]) | 0));
        c.font = "700 " + fs + "px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
        c.textAlign = "center";
        c.fillStyle = "rgba(0,0,0,0.65)";
        c.fillText(e.name, np[0] + 1, np[1] + 1);
        c.fillStyle = isAlly ? ST.ally : ST.enemy;
        c.fillText(e.name, np[0], np[1]);
      }
    }

    // Floating [F] weapon pickup prompt
    if (R.drops && R.drops.length && cam.hp > 0) {
      var best = null;
      var bestDist = 1e9;
      for (var di = 0; di < R.drops.length; di++) {
        var dr = R.drops[di];
        var d2 = Math.hypot(dr.x - cam.x, dr.y - cam.y);
        if (d2 > T * 2.2) continue;
        var dp = project3DToHud(dr.x, 12, dr.y, camPos, fwd, right, up, tanHalfX, tanHalfY, W, H);
        if (!dp) continue;
        var offC = Math.abs(dp[0] - W * 0.5);
        if (offC < 150 && d2 < bestDist) {
          bestDist = d2;
          var wDef = CFG.WEAPONS[dr.wid];
          best = {
            name: wDef ? wDef.n : dr.wid,
            accent: (CFG.WEAPON_COLORS && CFG.WEAPON_COLORS[dr.wid]) || "#ffd23f",
            sx: dp[0],
            sy: dp[1]
          };
        }
      }
      if (best) {
        var pkText = "[F] " + best.name;
        c.font = "700 15px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
        var ptw = c.measureText(pkText).width;
        var pbw = ptw + 20;
        var pbx = Math.max(10, Math.min(W - pbw - 10, best.sx - pbw * 0.5));
        var pby = Math.max(70, Math.min(H - 120, best.sy - 26));
        c.fillStyle = "rgba(8,12,17,0.84)";
        c.fillRect(pbx, pby, pbw, 22);
        c.strokeStyle = best.accent;
        c.lineWidth = 1.4;
        c.strokeRect(pbx, pby, pbw, 22);
        c.textAlign = "center";
        c.fillStyle = "#ece8e1";
        c.fillText(pkText, pbx + pbw * 0.5, pby + 16);
      }
    }
  }

  // --- Main Frame Renderer ---

  function draw(keys, swayX, swayY) {
    if (typeof document === "undefined") return;
    var cv = document.getElementById("cv");
    if (!cv) return;
    var glcv = document.getElementById("glcv");
    var R = TS.R;
    var G = TS.G;
    var MS = TS.Maps && TS.Maps.State;
    var CFG = TS.CFG;
    var ST = TS.ST;
    if (!R || !MS || !CFG || !ST) return;

    var c = cv.getContext("2d");
    var W = CANVAS_W;
    var H = CANVAS_H;
    var T = MS.T;
    var WH = MS.WH;
    var CRH = MS.CRH;
    var p = TS.Sim && TS.Sim.getLocalPlayer ? TS.Sim.getLocalPlayer() : null;
    var cam = TS.Sim && TS.Sim.getCameraEntity ? TS.Sim.getCameraEntity() : p;
    var localTeam = G && G.localTeam !== undefined ? G.localTeam : (p ? p.team : 0);
    var isDead = !p || p.hp <= 0;
    var hasLivingAlly = false;
    for (var ai = 0; ai < R.e.length; ai++) {
      if (R.e[ai].team === localTeam && R.e[ai].hp > 0) {
        hasLivingAlly = true;
        break;
      }
    }
    var useTopDown = !cam || (isDead && !!R.topDownSpectate);
    var viewerTeam = cam ? cam.team : localTeam;
    var tm = R.tm || 0;

    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, cv.width, cv.height);
    c.scale(cv.width / W, cv.height / H);

    var did3D = false;
    if (useTopDown) {
      if (glcv) glcv.style.visibility = "hidden";
      var fogTop = isDead && hasLivingAlly && !!(TS.Net && TS.Net.isOnline && TS.Net.isOnline());
      topView(c, fogTop);
    } else {
      var zoom = cam.zoom && cam.zoom > 0 ? cam.zoom : 1;
      var FOV = ((ST.fov * Math.PI) / 180) / zoom;
      var camKnife = TS.Sim && TS.Sim.isKnife ? TS.Sim.isKnife(cam) : cam.activeSlot === 3;
      var camW = TS.Sim && TS.Sim.activeWeapon ? TS.Sim.activeWeapon(cam) : null;
      var scoped = zoom > 1.12 && !!(camW && camW.zoom) && !camKnife;

      var want3D = (ST.gfx || "3d") !== "2d" && !!(TS.GL3D && glcv);
      if (want3D) {
        did3D = !!TS.GL3D.renderFrame(glcv, {
          cam: cam,
          p: p,
          R: R,
          G: G,
          viewerTeam: viewerTeam,
          scoped: scoped,
          swayX: swayX || 0,
          swayY: swayY || 0,
          skinOf: CFG.skinOf
        });
      }
      if (glcv) {
        glcv.style.visibility = did3D ? "visible" : "hidden";
      }

      if (did3D) {
        draw3DOverlayLabels(c, W, H, cam, R, MS, CFG, ST, viewerTeam);
      } else {
      var TH = CFG.THEMES[ST.theme] || CFG.THEMES.sehir;
      var textures = buildTextures(ST.theme);
      var KZ = 0.9 * H * zoom;
      var kickVal = cam.kick !== undefined ? cam.kick : (cam.kickY || 0);
      var HZ = H * 0.5 + (((cam.pit || 0) + kickVal) * W) / FOV;
      var camEye = (cam.eye !== undefined ? cam.eye : MS.EH) + (cam.z || 0);

      // Sky & floor gradients
      var gSky = c.createLinearGradient(0, HZ - 260, 0, HZ);
      gSky.addColorStop(0, TH.sky[0]);
      gSky.addColorStop(1, TH.sky[1]);
      c.fillStyle = gSky;
      c.fillRect(0, 0, W, H);

      var gFl = c.createLinearGradient(0, HZ, 0, HZ + 260);
      gFl.addColorStop(0, TH.fl[0]);
      gFl.addColorStop(1, TH.fl[1]);
      c.fillStyle = gFl;
      c.fillRect(0, Math.max(0, HZ), W, H);

      // Perspective floor distance lines
      for (var fd = T; fd < T * 26; fd += T) {
        var fy2 = HZ + (camEye * KZ) / fd;
        if (fy2 > 0 && fy2 < H) {
          c.fillStyle = "rgba(255,255,255," + (0.06 * (1 - fd / (T * 26))).toFixed(3) + ")";
          c.fillRect(0, fy2, W, 1);
        }
      }

      var CRO = {};
      var CM = {
        px: cam.x, py: cam.y, pa: cam.a, ez: camEye,
        FOV: FOV, W: W, H: H, HZ: HZ, KZ: KZ
      };
      var ZA = CFG.ZONE_ACCENT;
      var ZT = CFG.ZONE_TINT;

      // Raycast walls with procedural 32x32 textures
      c.imageSmoothingEnabled = false;
      for (var i = 0; i < NR; i++) {
        var ra = cam.a + (i / NR - 0.5) * FOV;
        var r = castRay(cam.x, cam.y, ra, MS);
        var d = Math.max(1, r.d * Math.cos(ra - cam.a));
        ZB[i] = d;

        for (var ci = 0; ci < r.cr.length; ci++) {
          var q = r.cr[ci];
          q.i = i;
          q.ra = ra;
          if (!CRO[q.k]) {
            CRO[q.k] = { k: "b", x: q.x, y: q.y, hits: [] };
          }
          CRO[q.k].hits.push(q);
        }

        var h = (KZ * WH) / d;
        var sh = Math.max(0.2, 1 - d / (T * 17)) * (r.s ? 0.78 : 1);
        var zn = TS.Maps.zone(r.mx, r.my);
        var y0 = HZ + ((camEye - WH) * h) / WH;
        var X = i * 2;
        var u = r.u;
        var hs = ((r.mx * 73856093) ^ (r.my * 19349663)) >>> 0;

        var wallTex = textures && textures.walls ? textures.walls[r.a] : null;
        if (wallTex) {
          var tx = Math.floor(u * 32) & 31;
          c.drawImage(wallTex, tx, 0, 1, 32, X, y0, 2, h);
          if (ZONE_TINT_RGBA[zn]) {
            c.fillStyle = ZONE_TINT_RGBA[zn];
            c.fillRect(X, y0, 2, h);
          }
        } else {
          var b = TH.w[r.a];
          var zt = ZT[zn];
          c.fillStyle = "rgb(" + clampByte(b[0] + zt[0], sh) + "," + clampByte(b[1] + zt[1], sh) + "," + clampByte(b[2] + zt[2], sh) + ")";
          c.fillRect(X, y0, 2, h);
        }

        // Architectural landmark details (windows, warm sconces, recessed doors)
        if (hs % 5 === 0 && u > 0.2 && u < 0.8) {
          c.fillStyle = "rgba(35,62,92,0.85)";
          c.fillRect(X, y0 + h * 0.36, 2, h * 0.2);
          if (((u * 10) | 0) % 2 === 0) {
            c.fillStyle = "rgba(180,224,255,0.34)";
            c.fillRect(X, y0 + h * 0.36, 2, h * 0.07);
          }
        } else if (hs % 7 === 1 && u > 0.42 && u < 0.58) {
          c.fillStyle = "rgba(255,225,150,0.95)";
          c.fillRect(X, y0 + h * 0.18, 2, h * 0.075);
        } else if (hs % 11 === 3 && u > 0.25 && u < 0.75) {
          c.fillStyle = "rgba(14,16,22,0.58)";
          c.fillRect(X, y0 + h * 0.3, 2, h * 0.7);
          if (u < 0.29 || u > 0.71) {
            c.fillStyle = "rgba(255,255,255,0.18)";
            c.fillRect(X, y0 + h * 0.3, 2, h * 0.7);
          }
        }

        // Distance fog & directional side shading
        if (wallTex) {
          var fogA = Math.max(0, Math.min(0.84, 1 - sh));
          if (fogA > 0.01) {
            c.fillStyle = "rgba(8,12,18," + fogA.toFixed(2) + ")";
            c.fillRect(X, y0, 2, h);
          }
        }

        // Zone trim bands
        c.fillStyle = ZA[zn] || TH.c;
        c.globalAlpha = sh;
        c.fillRect(X, y0, 2, Math.max(2, h * 0.045));
        c.globalAlpha = 0.45 * sh;
        c.fillRect(X, y0 + h * 0.955, 2, Math.max(2, h * 0.045));
        c.globalAlpha = 1;
      }
      c.imageSmoothingEnabled = true;

      // Wall decals (drawn after walls, occluded by closer crates/characters)
      drawDecals(c, R, CM, T, false);

      // Build depth-sorted sprite & object list
      var S = [];
      for (var ei = 0; ei < R.e.length; ei++) {
        var ent = R.e[ei];
        if (ent !== cam) S.push({ x: ent.x, y: ent.y, k: "e", e: ent });
      }
      if (R.spike) S.push({ x: R.spike.x, y: R.spike.y, k: "s" });
      if (R.droppedSpike && !R.spike) S.push({ x: R.droppedSpike.x, y: R.droppedSpike.y, k: "ds" });

      if (R.drops) {
        for (var dri = 0; dri < R.drops.length; dri++) {
          S.push({ x: R.drops[dri].x, y: R.drops[dri].y, k: "drop", drop: R.drops[dri] });
        }
      }
      if (R.smokes) {
        for (var smi = 0; smi < R.smokes.length; smi++) {
          S.push({ x: R.smokes[smi].x, y: R.smokes[smi].y, k: "m", kind: "smoke", r: R.smokes[smi].r });
        }
      }
      if (R.clouds) {
        for (var cli = 0; cli < R.clouds.length; cli++) {
          S.push({ x: R.clouds[cli].x, y: R.clouds[cli].y, k: "m", kind: "cloud", r: R.clouds[cli].r });
        }
      }
      if (R.blasts) {
        for (var bli = 0; bli < R.blasts.length; bli++) {
          S.push({ x: R.blasts[bli].x, y: R.blasts[bli].y, k: "m", kind: "blast", r: R.blasts[bli].r, col: R.blasts[bli].col });
        }
      }
      if (R.flashes) {
        for (var fli = 0; fli < R.flashes.length; fli++) {
          S.push({ x: R.flashes[fli].x, y: R.flashes[fli].y, k: "m", kind: "blast", r: 18, col: "rgba(255,248,210,0.95)" });
        }
      }
      if (R.traps) {
        for (var tri = 0; tri < R.traps.length; tri++) {
          S.push({ x: R.traps[tri].x, y: R.traps[tri].y, k: "o", ww: 10, hh: 4, c1: "#ff4655", c2: "#ffd23f", tf: 0.5 });
        }
      }
      if (R.turrets) {
        for (var tui = 0; tui < R.turrets.length; tui++) {
          S.push({ x: R.turrets[tui].x, y: R.turrets[tui].y, k: "o", ww: 14, hh: 14, c1: "#4aa3df", c2: "#bfe3ff", tf: 0.4 });
        }
      }
      var PR = CFG.PROPS_DEF;
      for (var pi = 0; pi < MS.PROPS.length; pi++) {
        var pm = MS.PROPS[pi];
        var pq = PR[pm.t];
        if (pq) S.push({ x: pm.x, y: pm.y, k: "o", ww: pq.ww, hh: pq.hh, c1: pq.c1, c2: pq.c2, tf: pq.tf });
      }
      var croKeys = Object.keys(CRO);
      for (var ck = 0; ck < croKeys.length; ck++) {
        S.push(CRO[croKeys[ck]]);
      }
      for (var si = 0; si < MS.sites.length; si++) {
        var sl = MS.sites[si];
        var scPos = siteCenter(MS, sl);
        if (scPos) S.push({ x: scPos[0], y: scPos[1], k: "t", l: sl });
      }

      var filtered = [];
      for (var oi = 0; oi < S.length; oi++) {
        var o = S[oi];
        var dx = o.x - cam.x;
        var dy = o.y - cam.y;
        var an = wrapAngle(Math.atan2(dy, dx) - cam.a);
        o.an = an;
        o.d = Math.hypot(dx, dy);
        o.pd = o.d * Math.cos(an);
        if (
          o.k === "b" ||
          (o.k === "e" ? (o.pd > 1.5 && Math.abs(o.an) < FOV * 0.5 + 0.9) :
            o.k === "m" ? (o.pd > 4 && Math.abs(o.an) < FOV * 0.5 + 1.1) :
            (o.pd > 4 && Math.abs(o.an) < FOV * 0.5 + 0.65))
        ) {
          filtered.push(o);
        }
      }
      filtered.sort(function (a, b) {
        return b.d - a.d;
      });

      var bestPickupRef = { item: null, score: 1e9 };
      for (var fi = 0; fi < filtered.length; fi++) {
        var item = filtered[fi];
        if (item.k === "b") {
          drawCrate(c, item, cam, HZ, KZ, T, CRH, textures);
          continue;
        }
        if (item.k === "e") {
          drawChar(c, item.e, CM, item, viewerTeam, R, T);
          continue;
        }
        if (item.k === "s") {
          drawSpike(c, item, CM, R, T, false, viewerTeam);
          continue;
        }
        if (item.k === "ds") {
          drawSpike(c, item, CM, R, T, true, viewerTeam);
          continue;
        }
        if (item.k === "drop") {
          drawDrop(c, item, CM, cam, p, T, tm, bestPickupRef);
          continue;
        }

        var shSprite = (KZ * T) / item.pd;
        var sx = (0.5 + item.an / FOV) * W;
        var fy = HZ + (camEye * shSprite) / T;

        if (item.k === "t") {
          var tidx = Math.min(NR - 1, Math.max(0, (sx / 2) | 0));
          if (sx > 0 && sx < W && ZB[tidx] > item.pd) {
            c.font = "700 " + (Math.min(90, Math.max(12, shSprite * 0.5)) | 0) + "px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
            c.textAlign = "center";
            c.fillStyle = rgbaOf(SITE_COLORS[item.l] || "#ff4655", 0.85);
            c.fillText(item.l, sx, fy - shSprite * 1.6);
          }
          continue;
        }

        if (item.k === "m") {
          drawVolumetricCloud(c, item, sx, fy, shSprite, H, T, tm);
          continue;
        }

        if (item.k === "o") {
          var ow = (item.ww * shSprite) / T;
          var oh = (item.hh * shSprite) / T;
          var propAlpha = Math.max(0.55, 1 - item.d / (T * 18));
          c.globalAlpha = propAlpha;
          for (var col = Math.floor(sx - ow * 0.5); col < sx + ow * 0.5; col += 2) {
            var idx = col >> 1;
            if (idx < 0 || idx >= NR || ZB[idx] <= item.pd) continue;
            c.fillStyle = item.c1;
            c.fillRect(col, fy - oh, 2, oh);
            c.fillStyle = item.c2;
            c.fillRect(col, fy - oh, 2, Math.max(1, oh * item.tf));
            c.fillStyle = "rgba(0,0,0,0.2)";
            c.fillRect(col, fy - oh * 0.5, 2, 1);
          }
          c.globalAlpha = 1;
        }
      }
      c.globalAlpha = 1;

      // Crate decals & hit particles
      drawDecals(c, R, CM, T, true);
      drawParticles(c, R, CM);

      // Floating weapon pickup prompt
      if (bestPickupRef.item) {
        var pk = bestPickupRef.item;
        var pkText = "[F] " + pk.name;
        c.font = "700 15px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
        var ptw = c.measureText(pkText).width;
        var pbw = ptw + 20;
        var pbx = Math.max(10, Math.min(W - pbw - 10, pk.sx - pbw * 0.5));
        var pby = Math.max(70, Math.min(H - 120, pk.sy - 26));
        c.fillStyle = "rgba(8,12,17,0.82)";
        c.fillRect(pbx, pby, pbw, 22);
        c.strokeStyle = pk.accent;
        c.lineWidth = 1.4;
        c.strokeRect(pbx, pby, pbw, 22);
        c.textAlign = "center";
        c.fillStyle = "#ece8e1";
        c.fillText(pkText, pbx + pbw * 0.5, pby + 16);
      }

      // Bullet tracers
      if (R.tr) {
        for (var ti = 0; ti < R.tr.length; ti++) {
          var tr = R.tr[ti];
          if (tr.h || tr.t <= 0) continue;
          var a1 = PJ(CM, tr.x, tr.y, tr.z !== undefined ? tr.z : 19.4);
          var a2 = PJ(CM, tr.x2, tr.y2, tr.z2 !== undefined ? tr.z2 : 19.4);
          if (!a1 || !a2) continue;
          var trTeam = tr.team !== undefined ? tr.team : tr.m;
          c.strokeStyle =
            trTeam === viewerTeam
              ? "rgba(190,225,255," + Math.min(1, tr.t * 8).toFixed(2) + ")"
              : "rgba(255,170,110," + Math.min(1, tr.t * 8).toFixed(2) + ")";
          c.lineWidth = 2.2;
          c.beginPath();
          c.moveTo(a1[0], a1[1]);
          c.lineTo(a2[0], a2[1]);
          c.stroke();
        }
      }
      } // end 2.5D CPU fallback

      // Atmospheric immersion veil when camera stands inside smoke or poison cloud
      if (R.smokes) {
        for (var is = 0; is < R.smokes.length; is++) {
          if (Math.hypot(cam.x - R.smokes[is].x, cam.y - R.smokes[is].y) < R.smokes[is].r * 0.96) {
            c.fillStyle = "rgba(165,178,192,0.78)";
            c.fillRect(0, 0, W, H);
            break;
          }
        }
      }
      if (R.clouds) {
        for (var icl = 0; icl < R.clouds.length; icl++) {
          if (Math.hypot(cam.x - R.clouds[icl].x, cam.y - R.clouds[icl].y) < R.clouds[icl].r * 0.96) {
            c.fillStyle = "rgba(55,175,85,0.34)";
            c.fillRect(0, 0, W, H);
            break;
          }
        }
      }

      // 1st-person scope overlay (or 2D viewmodel only in 2.5D fallback)
      if (scoped || !did3D) {
        var vmScale = W / 768;
        c.save();
        c.scale(vmScale, vmScale);
        if (scoped) scopeOv(c, cam, 768, 480);
        else viewModel(c, cam, 768, 480);
        c.restore();
      }

      // Directional damage indicator arc
      var isLocalCam = !!(p && cam && cam.id === p.id);
      var dd = (cam.dd && cam.dd.t > 0)
        ? cam.dd
        : (isLocalCam && R.dd && R.dd.t > 0 ? R.dd : null);
      if (dd && dd.t > 0) {
        var dan = Math.atan2(dd.y - cam.y, dd.x - cam.x) - cam.a;
        c.strokeStyle = "rgba(255,50,60," + Math.min(0.9, dd.t * 1.5).toFixed(2) + ")";
        c.lineWidth = 12;
        c.beginPath();
        c.arc(W * 0.5, H * 0.5, Math.min(W, H) * 0.38, dan - Math.PI * 0.5 - 0.3, dan - Math.PI * 0.5 + 0.3);
        c.stroke();
      }

      // Screen tints (damage, flash/blind, heal)
      var dmgTint = Math.max(cam.dm || 0, isLocalCam ? (R.dm || 0) : 0);
      if (dmgTint > 0) {
        c.fillStyle = "rgba(255,40,50," + Math.min(0.5, dmgTint).toFixed(2) + ")";
        c.fillRect(0, 0, W, H);
      }
      var flashAmt = Math.max(cam.fl || 0, cam.blind || 0, isLocalCam ? (R.fl || 0) : 0);
      if (flashAmt > 0) {
        c.fillStyle = "rgba(255,255,255," + Math.min(1, flashAmt).toFixed(2) + ")";
        c.fillRect(0, 0, W, H);
      }
      var healAmt = Math.max(cam.heal || 0, cam.healFx || 0, isLocalCam ? (R.heal || 0) : 0);
      if (healAmt > 0) {
        c.fillStyle = "rgba(80,230,140," + Math.min(0.35, healAmt * 0.4).toFixed(2) + ")";
        c.fillRect(0, 0, W, H);
      }

      // Dynamic crosshair & hitmarker
      drawCrosshair(c, W, H, cam, p, R, scoped);

      // Tactical minimap
      drawMinimap(c, W, MS, R, cam, viewerTeam, FOV);
    }

    // Fullscreen tactical map overlay (M key when alive)
    if (!isDead && R.mapOpen) {
      c.fillStyle = "rgba(8,12,17,0.92)";
      c.fillRect(0, 0, W, H);
      topView(c, true);
    }

    // Top bar (Poligon stats or Match scoreboard bar)
    c.textAlign = "center";
    if (R.range) {
      var rs = R.rs || { shots: 0, hits: 0, heads: 0, kills: 0 };
      var acc = rs.shots ? Math.round((rs.hits / rs.shots) * 100) : 0;
      var rk = rs.kills !== undefined ? rs.kills : (R.kills || 0);
      c.fillStyle = "rgba(10,16,22,0.78)";
      c.fillRect(0, 0, W, 28);
      c.font = "700 18px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.fillStyle = "#ece8e1";
      c.fillText(
        "POLİGON · İsabet %" + acc + " · Kafa " + (rs.heads || 0) + " · Öldürme " + rk + " · N/B silah değiştir · 1-3 slot · P çık",
        W * 0.5, 20
      );
    } else {
      drawTop(c, W, H, localTeam, R, G, cam, p);
    }

    // Bottom tactical HUD (for alive player OR 1st-person spectated teammate)
    if (!useTopDown && cam) {
      drawBottom(c, W, H, cam, G);
    }

    // Spectate mode banner
    if (isDead && !R.range) {
      if (!useTopDown && cam && (!p || cam.id !== p.id)) {
        var specAg = CFG.agentById(cam.agid);
        drawSpectateBanner(
          c, W,
          "İZLENİYOR: " + cam.name + " (" + (specAg ? specAg.n : "") + ") · [Boşluk] Değiştir · [M] Kuşbakışı",
          "#ffd23f"
        );
      } else if (hasLivingAlly) {
        drawSpectateBanner(
          c, W,
          "KUŞBAKIŞI İZLEME · [M] 1. Şahıs · [Boşluk] Oyuncu Değiştir",
          "#4aa3df"
        );
      } else {
        drawSpectateBanner(c, W, "ÖLDÜN · KUŞBAKIŞI İZLİYORSUN", "#ff4655");
      }
    }

    // Killfeed (top-left, below online pill if online)
    var feedY0 = (TS.Net && TS.Net.isOnline && TS.Net.isOnline()) ? 56 : 46;
    c.font = "700 17px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
    if (R.feed) {
      var feedSlice = R.feed.slice(0, 5);
      for (var fdi = 0; fdi < feedSlice.length; fdi++) {
        var f = feedSlice[fdi];
        var fyFeed = feedY0 + fdi * 24;
        c.textAlign = "left";
        if (typeof f === "string") {
          c.fillStyle = "#ffd23f";
          c.fillText(f, 12, fyFeed);
          continue;
        }
        var w1 = c.measureText(f.k).width;
        var w2 = c.measureText(f.v).width;
        c.fillStyle = "rgba(10,16,22,0.65)";
        c.fillRect(8, fyFeed - 17, w1 + w2 + 54, 23);
        c.fillStyle = f.kt === localTeam ? ST.ally : ST.enemy;
        c.fillText(f.k, 14, fyFeed);
        skull(c, 14 + w1 + 18, fyFeed - 6, 11, f.hs ? "#ff4655" : "#ece8e1");
        c.fillStyle = f.vt === localTeam ? ST.ally : ST.enemy;
        c.fillText(f.v, 14 + w1 + 34, fyFeed);
      }
    }

    // Multi-kill banner & kill skull confirmation
    if (p && p.hp > 0) {
      drawMultiKillBanner(c, W, H, p, R);
      var skullT = p.skull > 0 ? p.skull : (R.skull || 0);
      var skInfo = p.sk || R.sk;
      if (skullT > 0 && skInfo) {
        var skAlpha = Math.min(1, skullT * 1.5);
        var pu = 1 + 0.12 * Math.sin(skullT * 14);
        c.save();
        c.globalAlpha = skAlpha;
        skull(c, W * 0.5, H * 0.5 + 112, 30 * pu, "#ff4655");
        c.restore();
        c.textAlign = "center";
        c.font = "700 22px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
        c.fillStyle = "rgba(255,255,255," + skAlpha.toFixed(2) + ")";
        c.fillText(skInfo.n + (skInfo.hs ? "  ·  KAFADAN" : ""), W * 0.5, H * 0.5 + 162);
      }
      var msgT = p.mt > 0 ? p.mt : (R.mt || 0);
      var msgText = p.msg || R.msg;
      if (msgT > 0 && msgText) {
        c.textAlign = "center";
        c.font = "700 22px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
        c.fillStyle = "rgba(255,255,255," + Math.min(1, msgT).toFixed(2) + ")";
        c.fillText(msgText, W * 0.5, H - 135);
      }
    }

    // Center round banners (freeze / round over / plant & defuse progress)
    c.textAlign = "center";
    if (R.freeze > 0) {
      c.font = "700 42px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.fillStyle = "#ffffff";
      c.fillText("Başlıyor " + Math.ceil(R.freeze), W * 0.5, H * 0.5 - 40);
    } else if (R.over >= 0) {
      var wonRound = R.over === localTeam;
      c.font = "700 42px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.fillStyle = wonRound ? "#4fd39a" : "#ff4655";
      c.fillText(wonRound ? "TUR SENİN" : "TUR KAYBEDİLDİ", W * 0.5, H * 0.5 - 50);
      c.font = "700 20px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
      c.fillStyle = "#ece8e1";
      c.fillText(R.why || "", W * 0.5, H * 0.5 - 22);
    } else if (cam && cam.hp > 0) {
      var actText = cam.pp > 0
        ? "Spike kuruluyor " + ((cam.pp / 3) * 100 | 0) + "%"
        : cam.dp > 0
          ? "Etkisizleştiriliyor " + ((cam.dp / 4) * 100 | 0) + "%"
          : "";
      if (actText) {
        var frac = cam.pp > 0 ? Math.min(1, cam.pp / 3) : Math.min(1, cam.dp / 4);
        c.fillStyle = "rgba(8,12,17,0.78)";
        c.fillRect(W * 0.5 - 110, 102, 220, 34);
        c.fillStyle = "#25303d";
        c.fillRect(W * 0.5 - 98, 126, 196, 5);
        c.fillStyle = "#ffd23f";
        c.fillRect(W * 0.5 - 98, 126, 196 * frac, 5);
        c.font = "700 18px Bahnschrift,'DIN Condensed','Arial Narrow','Segoe UI',sans-serif";
        c.fillStyle = "#ffd23f";
        c.fillText(actText, W * 0.5, 120);
      }
    }

    // Scoreboard overlay (Tab)
    if (isTabHeld(keys)) {
      drawBoard(c, W, H, localTeam, R, G);
    }

    c.restore();
  }

  TS.Render = {
    draw: draw,
    topView: topView,
    showChar: showChar,
    startShow: startShow,
    stopShow: stopShow,
    shopPrev: shopPrev,
    wpPreview: wpPreview,
    wMini: wMini,
    skull: skull,
    drawIcon: drawIcon,
    invalidateTextures: invalidateTextures
  };
})(typeof window !== "undefined" ? window : globalThis);
