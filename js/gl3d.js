// Zero-dependency offline WebGL 3D rendering engine for Tactical FPS (WebGL2/WebGL1, GLSL ES 1.00).
// Coordinate mapping (1:1 with TS.Sim & TS.Maps):
//   World X = sim.x, World Y = sim.z (up), World Z = sim.y.
(function (root) {
  "use strict";

  var TS = (root.TS = root.TS || {});

  // --- Color & Deterministic Hash Helpers ---

  var HEX_CACHE = {};

  function hexToRgb(hex) {
    if (!hex || typeof hex !== "string") return [1, 1, 1];
    var c = HEX_CACHE[hex];
    if (c) return c;
    var s = hex.charAt(0) === "#" ? hex.slice(1) : hex;
    if (s.length === 3) {
      s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    }
    var n = parseInt(s, 16);
    if (isNaN(n)) return [1, 1, 1];
    c = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    HEX_CACHE[hex] = c;
    return c;
  }

  function parseRgbaStr(str, fallback) {
    if (!str || typeof str !== "string") return fallback || [1, 0.72, 0.32, 0.8];
    if (str.charAt(0) === "#") {
      var h = hexToRgb(str);
      return [h[0], h[1], h[2], 0.85];
    }
    var m = str.match(/rgba?\s*\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (!m) return fallback || [1, 0.72, 0.32, 0.8];
    return [
      Math.min(1, parseFloat(m[1]) / 255),
      Math.min(1, parseFloat(m[2]) / 255),
      Math.min(1, parseFloat(m[3]) / 255),
      m[4] !== undefined ? Math.min(1, parseFloat(m[4])) : 0.85
    ];
  }

  function shadeRgb(rgb, f) {
    return [
      Math.min(1, Math.max(0, rgb[0] * f)),
      Math.min(1, Math.max(0, rgb[1] * f)),
      Math.min(1, Math.max(0, rgb[2] * f))
    ];
  }

  function mixRgb(a, b, t) {
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t
    ];
  }

  function hash2D(x, y, seed) {
    var h = ((x * 374761393) ^ (y * 668265263) ^ ((seed || 0) * 1442695041)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    return (h ^ (h >>> 16)) >>> 0;
  }

  function hashFloat(x, y, seed) {
    return (hash2D(x, y, seed) & 65535) / 65535;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  // --- Compact Matrix Math (Zero-GC Scratch Buffers) ---

  function mat4Create() {
    var m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  }

  function mat4Identity(out) {
    out[0] = 1; out[1] = 0; out[2] = 0; out[3] = 0;
    out[4] = 0; out[5] = 1; out[6] = 0; out[7] = 0;
    out[8] = 0; out[9] = 0; out[10] = 1; out[11] = 0;
    out[12] = 0; out[13] = 0; out[14] = 0; out[15] = 1;
    return out;
  }

  function mat4Copy(out, a) {
    for (var i = 0; i < 16; i++) out[i] = a[i];
    return out;
  }

  function mat4Multiply(out, a, b) {
    var a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    var a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    var a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    var a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

    var b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3];
    out[0] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
    out[1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
    out[2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
    out[3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

    b0 = b[4]; b1 = b[5]; b2 = b[6]; b3 = b[7];
    out[4] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
    out[5] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
    out[6] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
    out[7] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

    b0 = b[8]; b1 = b[9]; b2 = b[10]; b3 = b[11];
    out[8] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
    out[9] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
    out[10] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
    out[11] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

    b0 = b[12]; b1 = b[13]; b2 = b[14]; b3 = b[15];
    out[12] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
    out[13] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
    out[14] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
    out[15] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
    return out;
  }

  function mat4Perspective(out, fovyRad, aspect, near, far) {
    var f = 1.0 / Math.tan(fovyRad * 0.5);
    var nf = 1.0 / (near - far);
    out[0] = f / aspect; out[1] = 0; out[2] = 0; out[3] = 0;
    out[4] = 0; out[5] = f; out[6] = 0; out[7] = 0;
    out[8] = 0; out[9] = 0; out[10] = (far + near) * nf; out[11] = -1;
    out[12] = 0; out[13] = 0; out[14] = 2 * far * near * nf; out[15] = 0;
    return out;
  }

  function mat4LookAtDir(out, ex, ey, ez, fx, fy, fz) {
    // Up is (0, 1, 0); right = normalize(cross(forward, up)) = normalize(-fz, 0, fx)
    var rx = -fz;
    var ry = 0;
    var rz = fx;
    var rl = Math.hypot(rx, rz) || 1;
    rx /= rl;
    rz /= rl;

    // Camera up = cross(right, forward)
    var ux = ry * fz - rz * fy;
    var uy = rz * fx - rx * fz;
    var uz = rx * fy - ry * fx;

    // zAxis = -forward
    var zx = -fx;
    var zy = -fy;
    var zz = -fz;

    out[0] = rx; out[1] = ux; out[2] = zx; out[3] = 0;
    out[4] = ry; out[5] = uy; out[6] = zy; out[7] = 0;
    out[8] = rz; out[9] = uz; out[10] = zz; out[11] = 0;
    out[12] = -(rx * ex + ry * ey + rz * ez);
    out[13] = -(ux * ex + uy * ey + uz * ez);
    out[14] = -(zx * ex + zy * ey + zz * ez);
    out[15] = 1;
    return out;
  }

  function mat4Translate(out, x, y, z) {
    out[12] += out[0] * x + out[4] * y + out[8] * z;
    out[13] += out[1] * x + out[5] * y + out[9] * z;
    out[14] += out[2] * x + out[6] * y + out[10] * z;
    out[15] += out[3] * x + out[7] * y + out[11] * z;
    return out;
  }

  function mat4Scale(out, sx, sy, sz) {
    out[0] *= sx; out[1] *= sx; out[2] *= sx; out[3] *= sx;
    out[4] *= sy; out[5] *= sy; out[6] *= sy; out[7] *= sy;
    out[8] *= sz; out[9] *= sz; out[10] *= sz; out[11] *= sz;
    return out;
  }

  function mat4RotateX(out, rad) {
    var s = Math.sin(rad), c = Math.cos(rad);
    var a10 = out[4], a11 = out[5], a12 = out[6], a13 = out[7];
    var a20 = out[8], a21 = out[9], a22 = out[10], a23 = out[11];
    out[4] = a10 * c + a20 * s;
    out[5] = a11 * c + a21 * s;
    out[6] = a12 * c + a22 * s;
    out[7] = a13 * c + a23 * s;
    out[8] = a20 * c - a10 * s;
    out[9] = a21 * c - a11 * s;
    out[10] = a22 * c - a12 * s;
    out[11] = a23 * c - a13 * s;
    return out;
  }

  function mat4RotateY(out, rad) {
    var s = Math.sin(rad), c = Math.cos(rad);
    var a00 = out[0], a01 = out[1], a02 = out[2], a03 = out[3];
    var a20 = out[8], a21 = out[9], a22 = out[10], a23 = out[11];
    out[0] = a00 * c - a20 * s;
    out[1] = a01 * c - a21 * s;
    out[2] = a02 * c - a22 * s;
    out[3] = a03 * c - a23 * s;
    out[8] = a00 * s + a20 * c;
    out[9] = a01 * s + a21 * c;
    out[10] = a02 * s + a22 * c;
    out[11] = a03 * s + a23 * c;
    return out;
  }

  function mat4RotateZ(out, rad) {
    var s = Math.sin(rad), c = Math.cos(rad);
    var a00 = out[0], a01 = out[1], a02 = out[2], a03 = out[3];
    var a10 = out[4], a11 = out[5], a12 = out[6], a13 = out[7];
    out[0] = a00 * c + a10 * s;
    out[1] = a01 * c + a11 * s;
    out[2] = a02 * c + a12 * s;
    out[3] = a03 * c + a13 * s;
    out[4] = a10 * c - a00 * s;
    out[5] = a11 * c - a01 * s;
    out[6] = a12 * c - a02 * s;
    out[7] = a13 * c - a03 * s;
    return out;
  }

  // Inverse-transpose of upper-left 3x3 for accurate normals under non-uniform scaling.
  function normalMat3FromMat4(out3, m) {
    var a00 = m[0], a01 = m[1], a02 = m[2];
    var a10 = m[4], a11 = m[5], a12 = m[6];
    var a20 = m[8], a21 = m[9], a22 = m[10];

    var b01 = a22 * a11 - a12 * a21;
    var b11 = -a22 * a10 + a12 * a20;
    var b21 = a21 * a10 - a11 * a20;
    var det = a00 * b01 + a01 * b11 + a02 * b21;
    if (Math.abs(det) < 1e-8) {
      out3[0] = 1; out3[1] = 0; out3[2] = 0;
      out3[3] = 0; out3[4] = 1; out3[5] = 0;
      out3[6] = 0; out3[7] = 0; out3[8] = 1;
      return out3;
    }
    var inv = 1.0 / det;
    out3[0] = b01 * inv;
    out3[1] = b11 * inv;
    out3[2] = b21 * inv;
    out3[3] = (-a22 * a01 + a02 * a21) * inv;
    out3[4] = (a22 * a00 - a02 * a20) * inv;
    out3[5] = (-a21 * a00 + a01 * a20) * inv;
    out3[6] = (a12 * a01 - a02 * a11) * inv;
    out3[7] = (-a12 * a00 + a02 * a10) * inv;
    out3[8] = (a11 * a00 - a01 * a10) * inv;
    return out3;
  }

  // --- Curated Theme Lighting & Atmosphere ---

  var THEME_LIGHT = {
    sehir: {
      sunDir: [0.52, 0.62, -0.58],
      sunCol: [1.05, 0.88, 0.72],
      skyCol: [0.44, 0.56, 0.76],
      groundCol: [0.24, 0.21, 0.20],
      skyZenith: [0.09, 0.16, 0.34],
      skyMid: [0.28, 0.38, 0.56],
      skyHorizon: [0.94, 0.62, 0.42],
      sunDisc: [1.0, 0.94, 0.78],
      sunHalo: [1.0, 0.65, 0.36],
      fogCol: [0.68, 0.50, 0.44],
      fogNear: 260,
      fogFar: 1380,
      winGlow: [1.0, 0.80, 0.46],
      winGlowAlt: [0.55, 0.82, 0.98],
      lampCol: [1.1, 0.82, 0.44],
      skylineCol: [0.24, 0.27, 0.36],
      stars: 0.0,
      cloudCol: [0.96, 0.75, 0.60]
    },
    gece: {
      sunDir: [-0.45, 0.64, 0.62],
      sunCol: [0.52, 0.68, 0.92],
      skyCol: [0.22, 0.33, 0.48],
      groundCol: [0.10, 0.13, 0.18],
      skyZenith: [0.03, 0.05, 0.10],
      skyMid: [0.07, 0.12, 0.20],
      skyHorizon: [0.14, 0.22, 0.33],
      sunDisc: [0.88, 0.94, 1.0],
      sunHalo: [0.35, 0.54, 0.85],
      fogCol: [0.10, 0.16, 0.24],
      fogNear: 200,
      fogFar: 1120,
      winGlow: [1.0, 0.84, 0.48],
      winGlowAlt: [0.46, 0.80, 1.0],
      lampCol: [1.35, 0.96, 0.48],
      skylineCol: [0.09, 0.13, 0.19],
      stars: 0.95,
      cloudCol: [0.22, 0.31, 0.44]
    },
    col: {
      sunDir: [0.60, 0.72, -0.35],
      sunCol: [1.14, 0.98, 0.76],
      skyCol: [0.58, 0.62, 0.70],
      groundCol: [0.38, 0.28, 0.18],
      skyZenith: [0.19, 0.30, 0.48],
      skyMid: [0.54, 0.56, 0.60],
      skyHorizon: [0.89, 0.71, 0.50],
      sunDisc: [1.0, 0.97, 0.84],
      sunHalo: [1.0, 0.78, 0.48],
      fogCol: [0.76, 0.61, 0.45],
      fogNear: 280,
      fogFar: 1450,
      winGlow: [1.0, 0.76, 0.42],
      winGlowAlt: [0.95, 0.66, 0.38],
      lampCol: [1.15, 0.82, 0.42],
      skylineCol: [0.45, 0.34, 0.24],
      stars: 0.0,
      cloudCol: [0.95, 0.84, 0.68]
    },
    neon: {
      sunDir: [-0.52, 0.56, -0.64],
      sunCol: [0.85, 0.54, 1.08],
      skyCol: [0.34, 0.18, 0.54],
      groundCol: [0.12, 0.10, 0.22],
      skyZenith: [0.05, 0.01, 0.12],
      skyMid: [0.16, 0.05, 0.30],
      skyHorizon: [0.42, 0.12, 0.52],
      sunDisc: [1.0, 0.55, 0.88],
      sunHalo: [0.82, 0.22, 0.95],
      fogCol: [0.22, 0.08, 0.32],
      fogNear: 210,
      fogFar: 1180,
      winGlow: [0.28, 0.96, 1.0],
      winGlowAlt: [1.0, 0.28, 0.82],
      lampCol: [0.48, 0.96, 1.35],
      skylineCol: [0.14, 0.06, 0.24],
      stars: 0.75,
      cloudCol: [0.58, 0.24, 0.68]
    },
    orman: {
      sunDir: [0.46, 0.68, 0.56],
      sunCol: [0.96, 1.02, 0.84],
      skyCol: [0.38, 0.58, 0.50],
      groundCol: [0.15, 0.24, 0.16],
      skyZenith: [0.06, 0.18, 0.16],
      skyMid: [0.16, 0.36, 0.29],
      skyHorizon: [0.38, 0.62, 0.48],
      sunDisc: [0.98, 1.0, 0.84],
      sunHalo: [0.64, 0.88, 0.66],
      fogCol: [0.24, 0.40, 0.32],
      fogNear: 220,
      fogFar: 1220,
      winGlow: [0.98, 0.86, 0.48],
      winGlowAlt: [0.48, 0.94, 0.70],
      lampCol: [1.15, 0.95, 0.52],
      skylineCol: [0.11, 0.22, 0.16],
      stars: 0.15,
      cloudCol: [0.66, 0.82, 0.72]
    }
  };

  function getThemeLight(themeKey) {
    var tl = THEME_LIGHT[themeKey] || THEME_LIGHT.sehir;
    var d = tl.sunDir;
    var l = Math.hypot(d[0], d[1], d[2]) || 1;
    return {
      sunDir: [d[0] / l, d[1] / l, d[2] / l],
      sunCol: tl.sunCol,
      skyCol: tl.skyCol,
      groundCol: tl.groundCol,
      skyZenith: tl.skyZenith,
      skyMid: tl.skyMid,
      skyHorizon: tl.skyHorizon,
      sunDisc: tl.sunDisc,
      sunHalo: tl.sunHalo,
      fogCol: tl.fogCol,
      fogNear: tl.fogNear,
      fogFar: tl.fogFar,
      winGlow: tl.winGlow,
      winGlowAlt: tl.winGlowAlt,
      lampCol: tl.lampCol,
      skylineCol: tl.skylineCol,
      stars: tl.stars,
      cloudCol: tl.cloudCol
    };
  }

  // --- GLSL ES 1.00 Shaders (Universal WebGL1 + WebGL2) ---

  var LIT_VS = [
    "attribute vec3 aPos;",
    "attribute vec3 aNorm;",
    "attribute vec2 aUV;",
    "attribute vec4 aCol;",
    "uniform mat4 uProj;",
    "uniform mat4 uView;",
    "uniform mat4 uModel;",
    "uniform mat3 uNormMat;",
    "varying vec3 vWorldPos;",
    "varying vec3 vWorldNorm;",
    "varying vec2 vUV;",
    "varying vec4 vCol;",
    "void main() {",
    "  vec4 wp = uModel * vec4(aPos, 1.0);",
    "  vWorldPos = wp.xyz;",
    "  vWorldNorm = normalize(uNormMat * aNorm);",
    "  vUV = aUV;",
    "  vCol = aCol;",
    "  gl_Position = uProj * uView * wp;",
    "}"
  ].join("\n");

  var LIT_FS = [
    "#ifdef GL_FRAGMENT_PRECISION_HIGH",
    "precision highp float;",
    "#else",
    "precision mediump float;",
    "#endif",
    "uniform sampler2D uTex;",
    "uniform vec4 uTint;",
    "uniform float uEmissive;",
    "uniform vec3 uSunDir;",
    "uniform vec3 uSunCol;",
    "uniform vec3 uSkyCol;",
    "uniform vec3 uGroundCol;",
    "uniform vec3 uFogCol;",
    "uniform float uFogNear;",
    "uniform float uFogFar;",
    "uniform vec3 uCamPos;",
    "uniform float uSpec;",
    "uniform int uLightCount;",
    "uniform vec3 uLightPos[10];",
    "uniform vec3 uLightCol[10];",
    "varying vec3 vWorldPos;",
    "varying vec3 vWorldNorm;",
    "varying vec2 vUV;",
    "varying vec4 vCol;",
    "void main() {",
    "  vec4 tex = texture2D(uTex, vUV);",
    "  vec4 base = tex * vCol * uTint;",
    "  if (base.a < 0.02) discard;",
    "  vec3 N = normalize(vWorldNorm);",
    "  vec3 toCam = uCamPos - vWorldPos;",
    "  float dist = length(toCam);",
    "  vec3 V = toCam / max(dist, 0.001);",
    "  float hemi = N.y * 0.5 + 0.5;",
    "  vec3 ambient = mix(uGroundCol, uSkyCol, hemi);",
    "  float ndl = max(dot(N, uSunDir), 0.0);",
    "  float backFill = max(dot(N, -uSunDir), 0.0) * 0.14;",
    "  vec3 diff = uSunCol * (ndl * 0.85 + backFill);",
    "  vec3 H = normalize(uSunDir + V);",
    "  float specTerm = pow(max(dot(N, H), 0.0), 28.0) * uSpec;",
    "  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.2) * (0.12 + uSpec * 0.25);",
    "  vec3 pts = vec3(0.0);",
    "  for (int i = 0; i < 10; i++) {",
    "    if (i >= uLightCount) break;",
    "    vec3 ld = uLightPos[i] - vWorldPos;",
    "    float d2 = dot(ld, ld);",
    "    float invD = inversesqrt(max(d2, 0.25));",
    "    float pndl = max(dot(N, ld * invD), 0.0) * 0.82 + 0.18;",
    "    float atten = 1.0 / (1.0 + 0.00018 * d2);",
    "    pts += uLightCol[i] * (pndl * atten);",
    "  }",
    "  vec3 lit = base.rgb * (ambient + diff + pts) + uSunCol * specTerm + uSkyCol * rim;",
    "  vec3 emCol = base.rgb * (1.0 + uEmissive * 0.35);",
    "  vec3 col = mix(lit, emCol, clamp(uEmissive, 0.0, 1.0));",
    "  float fogF = clamp((dist - uFogNear) / max(1.0, uFogFar - uFogNear), 0.0, 1.0);",
    "  fogF = fogF * fogF * (3.0 - 2.0 * fogF);",
    "  col = mix(col, uFogCol, fogF * (1.0 - clamp(uEmissive * 0.45, 0.0, 0.45)));",
    "  gl_FragColor = vec4(col, base.a);",
    "}"
  ].join("\n");

  var SKY_VS = [
    "attribute vec2 aPos;",
    "varying vec2 vNDC;",
    "void main() {",
    "  vNDC = aPos;",
    "  gl_Position = vec4(aPos, 0.9999, 1.0);",
    "}"
  ].join("\n");

  var SKY_FS = [
    "#ifdef GL_FRAGMENT_PRECISION_HIGH",
    "precision highp float;",
    "#else",
    "precision mediump float;",
    "#endif",
    "uniform vec3 uCamFwd;",
    "uniform vec3 uCamRight;",
    "uniform vec3 uCamUp;",
    "uniform float uTanX;",
    "uniform float uTanY;",
    "uniform vec3 uSunDir;",
    "uniform vec3 uSkyZenith;",
    "uniform vec3 uSkyMid;",
    "uniform vec3 uSkyHorizon;",
    "uniform vec3 uSunDisc;",
    "uniform vec3 uSunHalo;",
    "uniform vec3 uCloudCol;",
    "uniform float uStars;",
    "uniform float uTime;",
    "varying vec2 vNDC;",
    "void main() {",
    "  vec3 dir = normalize(uCamFwd + uCamRight * (vNDC.x * uTanX) + uCamUp * (vNDC.y * uTanY));",
    "  float h = clamp(dir.y, -0.35, 1.0);",
    "  vec3 col;",
    "  if (h >= 0.0) {",
    "    float t1 = smoothstep(0.0, 0.24, h);",
    "    float t2 = smoothstep(0.18, 0.85, h);",
    "    col = mix(uSkyHorizon, uSkyMid, t1);",
    "    col = mix(col, uSkyZenith, t2);",
    "  } else {",
    "    col = mix(uSkyHorizon, uSkyHorizon * 0.35, clamp(-h * 3.0, 0.0, 1.0));",
    "  }",
    "  // Subtle atmospheric horizon glow band",
    "  float hBand = exp(-abs(dir.y) * 9.0) * 0.22;",
    "  col += uSunHalo * hBand;",
    "  // Stylized layered clouds in upper hemisphere",
    "  if (dir.y > 0.02) {",
    "    vec2 p = dir.xz / (dir.y + 0.22);",
    "    float w1 = sin(p.x * 1.4 + uTime * 0.04) * cos(p.y * 1.3 - uTime * 0.025);",
    "    float w2 = sin(p.x * 3.1 - p.y * 2.2 + uTime * 0.06) * 0.5;",
    "    float w3 = cos(p.x * 5.7 + p.y * 4.6) * 0.25;",
    "    float cl = smoothstep(0.28, 0.92, (w1 + w2 + w3) * 0.55 + 0.38);",
    "    float fade = smoothstep(0.02, 0.16, dir.y) * (1.0 - smoothstep(0.55, 0.96, dir.y));",
    "    col = mix(col, uCloudCol, cl * fade * 0.36);",
    "  }",
    "  // Subtle stars for night/neon themes",
    "  if (uStars > 0.01 && dir.y > 0.08) {",
    "    vec2 sp = floor((dir.xz / (dir.y + 0.35)) * 110.0);",
    "    float st = fract(sin(dot(sp, vec2(127.1, 311.7))) * 43758.5453);",
    "    float tw = 0.65 + 0.35 * sin(uTime * 2.4 + st * 40.0);",
    "    float starMask = step(0.992, st) * smoothstep(0.08, 0.32, dir.y);",
    "    col += vec3(0.85, 0.92, 1.0) * (starMask * tw * uStars * 0.85);",
    "  }",
    "  // Sun/moon disc and halo",
    "  float sd = max(dot(dir, uSunDir), 0.0);",
    "  float halo = pow(sd, 9.0) * 0.42 + pow(sd, 48.0) * 0.55;",
    "  float disc = smoothstep(0.9972, 0.9991, sd);",
    "  col += uSunHalo * halo + uSunDisc * disc;",
    "  gl_FragColor = vec4(col, 1.0);",
    "}"
  ].join("\n");

  var FX_VS = [
    "attribute vec2 aCorner;",
    "attribute vec2 aUV;",
    "uniform mat4 uProj;",
    "uniform mat4 uView;",
    "uniform vec3 uCenter;",
    "uniform vec3 uRight;",
    "uniform vec3 uUp;",
    "uniform vec2 uSize;",
    "uniform float uRot;",
    "varying vec2 vUV;",
    "varying vec3 vWorldPos;",
    "void main() {",
    "  float c = cos(uRot);",
    "  float s = sin(uRot);",
    "  vec2 rc = vec2(aCorner.x * c - aCorner.y * s, aCorner.x * s + aCorner.y * c);",
    "  vec3 wp = uCenter + uRight * (rc.x * uSize.x) + uUp * (rc.y * uSize.y);",
    "  vWorldPos = wp;",
    "  vUV = aUV;",
    "  gl_Position = uProj * uView * vec4(wp, 1.0);",
    "}"
  ].join("\n");

  var FX_FS = [
    "#ifdef GL_FRAGMENT_PRECISION_HIGH",
    "precision highp float;",
    "#else",
    "precision mediump float;",
    "#endif",
    "uniform sampler2D uTex;",
    "uniform vec4 uColor;",
    "uniform vec3 uFogCol;",
    "uniform float uFogNear;",
    "uniform float uFogFar;",
    "uniform vec3 uCamPos;",
    "varying vec2 vUV;",
    "varying vec3 vWorldPos;",
    "void main() {",
    "  vec4 tex = texture2D(uTex, vUV);",
    "  vec4 col = tex * uColor;",
    "  if (col.a < 0.01) discard;",
    "  float dist = length(uCamPos - vWorldPos);",
    "  float fogF = clamp((dist - uFogNear) / max(1.0, uFogFar - uFogNear), 0.0, 1.0);",
    "  col.rgb = mix(col.rgb, uFogCol, fogF * 0.55);",
    "  gl_FragColor = col;",
    "}"
  ].join("\n");

  // --- Static & Unit Geometry Builder ---

  function MeshBuilder() {
    this.data = [];
    this.count = 0;
  }

  MeshBuilder.prototype.pushVert = function (x, y, z, nx, ny, nz, u, v, r, g, b, a) {
    this.data.push(x, y, z, nx, ny, nz, u, v, r, g, b, a);
    this.count++;
  };

  MeshBuilder.prototype.pushQuad = function (p0, p1, p2, p3, nx, ny, nz, u0, v0, u1, v1, c0, c1, c2, c3) {
    var k0 = c0 || [1, 1, 1, 1];
    var k1 = c1 || k0;
    var k2 = c2 || k0;
    var k3 = c3 || k0;
    this.pushVert(p0[0], p0[1], p0[2], nx, ny, nz, u0, v0, k0[0], k0[1], k0[2], k0[3] !== undefined ? k0[3] : 1);
    this.pushVert(p1[0], p1[1], p1[2], nx, ny, nz, u1, v0, k1[0], k1[1], k1[2], k1[3] !== undefined ? k1[3] : 1);
    this.pushVert(p2[0], p2[1], p2[2], nx, ny, nz, u1, v1, k2[0], k2[1], k2[2], k2[3] !== undefined ? k2[3] : 1);

    this.pushVert(p0[0], p0[1], p0[2], nx, ny, nz, u0, v0, k0[0], k0[1], k0[2], k0[3] !== undefined ? k0[3] : 1);
    this.pushVert(p2[0], p2[1], p2[2], nx, ny, nz, u1, v1, k2[0], k2[1], k2[2], k2[3] !== undefined ? k2[3] : 1);
    this.pushVert(p3[0], p3[1], p3[2], nx, ny, nz, u0, v1, k3[0], k3[1], k3[2], k3[3] !== undefined ? k3[3] : 1);
  };

  MeshBuilder.prototype.pushBox = function (cx, cy, cz, sx, sy, sz, col, topCol, botCol, uRep, vRep) {
    var hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
    var x0 = cx - hx, x1 = cx + hx;
    var y0 = cy - hy, y1 = cy + hy;
    var z0 = cz - hz, z1 = cz + hz;
    var c = col || [1, 1, 1, 1];
    var ct = topCol || c;
    var cb = botCol || c;
    var ur = uRep || 1;
    var vr = vRep || 1;

    // +Z
    this.pushQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1, 0, vr, ur, 0, cb, cb, ct, ct);
    // -Z
    this.pushQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0, 0, -1, 0, vr, ur, 0, cb, cb, ct, ct);
    // +X
    this.pushQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1, 0, 0, 0, vr, ur, 0, cb, cb, ct, ct);
    // -X
    this.pushQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], -1, 0, 0, 0, vr, ur, 0, cb, cb, ct, ct);
    // +Y
    this.pushQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, 1, 0, 0, 1, 1, 0, ct, ct, ct, ct);
    // -Y
    this.pushQuad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, -1, 0, 0, 1, 1, 0, cb, cb, cb, cb);
  };

  MeshBuilder.prototype.pushOctPrism = function (cx, y0, cz, r0, r1, h, sideCol, capCol) {
    var segs = 8;
    var y1 = y0 + h;
    var sc = sideCol || [1, 1, 1, 1];
    var cc = capCol || sc;
    var a, a2, c0, s0, c1, s1, nx, nz, nl;
    for (var i = 0; i < segs; i++) {
      a = (i * Math.PI * 2) / segs;
      a2 = ((i + 1) * Math.PI * 2) / segs;
      c0 = Math.cos(a); s0 = Math.sin(a);
      c1 = Math.cos(a2); s1 = Math.sin(a2);
      nx = c0 + c1;
      nz = s0 + s1;
      nl = Math.hypot(nx, nz) || 1;
      nx /= nl; nz /= nl;

      // Side quad (CCW seen from outside)
      this.pushQuad(
        [cx + c1 * r0, y0, cz + s1 * r0],
        [cx + c0 * r0, y0, cz + s0 * r0],
        [cx + c0 * r1, y1, cz + s0 * r1],
        [cx + c1 * r1, y1, cz + s1 * r1],
        nx, 0, nz,
        i / segs, 1, (i + 1) / segs, 0,
        sc, sc, sc, sc
      );

      // Top cap triangle
      if (r1 > 0.001) {
        this.pushVert(cx, y1, cz, 0, 1, 0, 0.5, 0.5, cc[0], cc[1], cc[2], cc[3] !== undefined ? cc[3] : 1);
        this.pushVert(cx + c1 * r1, y1, cz + s1 * r1, 0, 1, 0, 0.5 + c1 * 0.5, 0.5 + s1 * 0.5, cc[0], cc[1], cc[2], cc[3] !== undefined ? cc[3] : 1);
        this.pushVert(cx + c0 * r1, y1, cz + s0 * r1, 0, 1, 0, 0.5 + c0 * 0.5, 0.5 + s0 * 0.5, cc[0], cc[1], cc[2], cc[3] !== undefined ? cc[3] : 1);
      }
      // Bottom cap triangle
      if (r0 > 0.001) {
        this.pushVert(cx, y0, cz, 0, -1, 0, 0.5, 0.5, sc[0], sc[1], sc[2], sc[3] !== undefined ? sc[3] : 1);
        this.pushVert(cx + c0 * r0, y0, cz + s0 * r0, 0, -1, 0, 0.5 + c0 * 0.5, 0.5 + s0 * 0.5, sc[0], sc[1], sc[2], sc[3] !== undefined ? sc[3] : 1);
        this.pushVert(cx + c1 * r0, y0, cz + s1 * r0, 0, -1, 0, 0.5 + c1 * 0.5, 0.5 + s1 * 0.5, sc[0], sc[1], sc[2], sc[3] !== undefined ? sc[3] : 1);
      }
    }
  };

  MeshBuilder.prototype.pushPyramid = function (cx, y0, cz, rx, rz, h, col, topCol) {
    var c = col || [1, 1, 1, 1];
    var ct = topCol || c;
    var apex = [cx, y0 + h, cz];
    var pts = [
      [cx - rx, y0, cz + rz],
      [cx + rx, y0, cz + rz],
      [cx + rx, y0, cz - rz],
      [cx - rx, y0, cz - rz]
    ];
    for (var i = 0; i < 4; i++) {
      var a = pts[i];
      var b = pts[(i + 1) & 3];
      var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      var vx = apex[0] - a[0], vy = apex[1] - a[1], vz = apex[2] - a[2];
      var nx = uy * vz - uz * vy;
      var ny = uz * vx - ux * vz;
      var nz = ux * vy - uy * vx;
      var nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      this.pushVert(a[0], a[1], a[2], nx, ny, nz, 0, 1, c[0], c[1], c[2], c[3] !== undefined ? c[3] : 1);
      this.pushVert(b[0], b[1], b[2], nx, ny, nz, 1, 1, c[0], c[1], c[2], c[3] !== undefined ? c[3] : 1);
      this.pushVert(apex[0], apex[1], apex[2], nx, ny, nz, 0.5, 0, ct[0], ct[1], ct[2], ct[3] !== undefined ? ct[3] : 1);
    }
    this.pushQuad(pts[3], pts[2], pts[1], pts[0], 0, -1, 0, 0, 1, 1, 0, c, c, c, c);
  };

  MeshBuilder.prototype.upload = function (gl) {
    if (!this.count) return { vbo: null, count: 0 };
    var vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.data), gl.STATIC_DRAW);
    return { vbo: vbo, count: this.count };
  };

  // --- Engine State ---

  var gl = null;
  var activeCanvas = null;
  var anisoExt = null;
  var maxAniso = 1;

  var litProg = null;
  var skyProg = null;
  var fxProg = null;

  var unitBox = null;
  var unitOct = null;
  var unitPyr = null;
  var unitQuad = null;
  var skyVbo = null;
  var fxVbo = null;

  var whiteTex = null;
  var smokeTex = null;
  var flareTex = null;
  var themeTexCache = {};
  var texturesDirty = false;

  var bakedMapId = null;
  var bakedThemeKey = null;
  var baked = null;

  // Scratch matrices to eliminate per-frame allocations
  var M_PROJ = mat4Create();
  var M_VIEW = mat4Create();
  var M_IDENT = mat4Create();
  var M_VM_PROJ = mat4Create();
  var M_MODEL = mat4Create();
  var M_STACK = [
    mat4Create(), mat4Create(), mat4Create(), mat4Create(),
    mat4Create(), mat4Create(), mat4Create(), mat4Create()
  ];
  var M_STACK_TOP = 0;
  var M_NORM = new Float32Array(9);
  var IDENT_NORM = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  var LIGHT_POS_ARR = new Float32Array(30);
  var LIGHT_COL_ARR = new Float32Array(30);

  // --- Shader Compilation ---

  function compileShader(type, src) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      if (typeof console !== "undefined" && console.error) {
        console.error("GL3D shader compile error:", gl.getShaderInfoLog(sh));
      }
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function linkProgram(vsSrc, fsSrc, attribs, uniforms) {
    var vs = compileShader(gl.VERTEX_SHADER, vsSrc);
    var fs = compileShader(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return null;
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      if (typeof console !== "undefined" && console.error) {
        console.error("GL3D program link error:", gl.getProgramInfoLog(prog));
      }
      gl.deleteProgram(prog);
      return null;
    }
    var out = { prog: prog, a: {}, u: {} };
    for (var i = 0; i < attribs.length; i++) {
      out.a[attribs[i]] = gl.getAttribLocation(prog, attribs[i]);
    }
    for (var j = 0; j < uniforms.length; j++) {
      out.u[uniforms[j]] = gl.getUniformLocation(prog, uniforms[j]);
    }
    return out;
  }

  // --- Procedural 256x256 Mipmapped Textures ---

  function makeCanvas(w, h) {
    if (typeof document === "undefined") return null;
    var cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    return cv;
  }

  function uploadTexture(source, clampEdge, mipmap) {
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    var wrap = clampEdge ? gl.CLAMP_TO_EDGE : gl.REPEAT;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (mipmap) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (anisoExt && maxAniso > 1) {
        gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, maxAniso));
      }
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    return tex;
  }

  function createSolidWhiteTex() {
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    var px = new Uint8Array([255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  function createSmokeTex() {
    var cv = makeCanvas(128, 128);
    if (!cv) return whiteTex;
    var c = cv.getContext("2d");
    c.clearRect(0, 0, 128, 128);

    // Multi-lobe soft wispy cloud puffs
    var lobes = [
      [64, 64, 52, 0.62],
      [48, 56, 38, 0.44],
      [80, 58, 36, 0.42],
      [58, 76, 38, 0.40],
      [74, 74, 34, 0.36],
      [64, 46, 34, 0.42],
      [42, 70, 28, 0.28],
      [86, 68, 28, 0.28]
    ];
    for (var i = 0; i < lobes.length; i++) {
      var l = lobes[i];
      var g = c.createRadialGradient(l[0], l[1], l[2] * 0.08, l[0], l[1], l[2]);
      g.addColorStop(0, "rgba(255,255,255," + l[3] + ")");
      g.addColorStop(0.55, "rgba(245,248,252," + (l[3] * 0.55).toFixed(3) + ")");
      g.addColorStop(1, "rgba(230,236,242,0)");
      c.fillStyle = g;
      c.beginPath();
      c.arc(l[0], l[1], l[2], 0, Math.PI * 2);
      c.fill();
    }

    // Subtle organic noise modulation so edges look wispy
    var img = c.getImageData(0, 0, 128, 128);
    var d = img.data;
    for (var y = 0; y < 128; y++) {
      for (var x = 0; x < 128; x++) {
        var idx = (y * 128 + x) * 4;
        var a = d[idx + 3];
        if (a > 0) {
          var dx = (x - 64) / 60;
          var dy = (y - 64) / 60;
          var r = Math.hypot(dx, dy);
          var edgeMask = clamp(1 - Math.max(0, (r - 0.58) / 0.42), 0, 1);
          var wave = 0.88 + 0.12 * Math.sin(x * 0.17 + y * 0.11) * Math.cos(y * 0.19 - x * 0.09);
          d[idx + 3] = Math.min(255, (a * edgeMask * wave) | 0);
        }
      }
    }
    c.putImageData(img, 0, 0);
    return uploadTexture(cv, true, true);
  }

  function createFlareTex() {
    var cv = makeCanvas(128, 128);
    if (!cv) return whiteTex;
    var c = cv.getContext("2d");
    c.clearRect(0, 0, 128, 128);

    // Core glow
    var g = c.createRadialGradient(64, 64, 2, 64, 64, 60);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.22, "rgba(255,244,205,0.88)");
    g.addColorStop(0.55, "rgba(255,190,95,0.34)");
    g.addColorStop(1, "rgba(255,140,40,0)");
    c.fillStyle = g;
    c.beginPath();
    c.arc(64, 64, 60, 0, Math.PI * 2);
    c.fill();

    // 6-point tactical muzzle starburst spikes
    c.save();
    c.translate(64, 64);
    for (var i = 0; i < 6; i++) {
      c.rotate(Math.PI / 3);
      var sg = c.createLinearGradient(-58, 0, 58, 0);
      sg.addColorStop(0, "rgba(255,220,140,0)");
      sg.addColorStop(0.45, "rgba(255,252,235,0.85)");
      sg.addColorStop(0.5, "rgba(255,255,255,1)");
      sg.addColorStop(0.55, "rgba(255,252,235,0.85)");
      sg.addColorStop(1, "rgba(255,220,140,0)");
      c.fillStyle = sg;
      c.beginPath();
      c.moveTo(-58, 0);
      c.lineTo(0, -6.5);
      c.lineTo(58, 0);
      c.lineTo(0, 6.5);
      c.closePath();
      c.fill();
    }
    c.restore();

    return uploadTexture(cv, true, true);
  }

  function makeWallCanvas(baseRgb, accentHex, variant) {
    var S = 256;
    var cv = makeCanvas(S, S);
    if (!cv) return null;
    var c = cv.getContext("2d");
    var acc = hexToRgb(accentHex || "#ffb25a");
    var ar = (acc[0] * 255) | 0, ag = (acc[1] * 255) | 0, ab = (acc[2] * 255) | 0;

    // Base architectural concrete fill
    c.fillStyle = "rgb(" + baseRgb[0] + "," + baseRgb[1] + "," + baseRgb[2] + ")";
    c.fillRect(0, 0, S, S);

    // Pixel grain & subtle concrete aggregate
    var img = c.getImageData(0, 0, S, S);
    var d = img.data;
    for (var y = 0; y < S; y++) {
      for (var x = 0; x < S; x++) {
        var idx = (y * S + x) * 4;
        var h1 = hash2D(x >> 1, y >> 1, variant * 31 + 7);
        var h2 = hash2D(x, y, variant * 13 + 19);
        var macro = (((h1 & 31) - 15) * 0.55);
        var fine = (((h2 & 15) - 7) * 0.75);
        // Subtle vertical architectural weathering streaks
        var streak = Math.sin(x * 0.19 + (h1 & 7) * 0.2) * (y / S) * 4.5;
        var delta = macro + fine - streak;
        d[idx] = clamp(d[idx] + delta, 0, 255) | 0;
        d[idx + 1] = clamp(d[idx + 1] + delta, 0, 255) | 0;
        d[idx + 2] = clamp(d[idx + 2] + delta, 0, 255) | 0;
      }
    }
    c.putImageData(img, 0, 0);

    // Architectural paneling
    if (variant === 0) {
      // Staggered architectural ashlar stone/concrete blocks
      var rows = [24, 78, 134, 192];
      for (var ri = 0; ri < rows.length; ri++) {
        var ry = rows[ri];
        var nextY = ri + 1 < rows.length ? rows[ri + 1] : 206;
        var off = (ri & 1) ? 64 : 0;
        for (var col = -1; col < 3; col++) {
          var bx = col * 128 + off;
          var shade = (hash2D(col + 5, ri + 3, 77) & 15) - 7;
          c.fillStyle = shade >= 0
            ? "rgba(255,255,255," + (shade * 0.008).toFixed(3) + ")"
            : "rgba(0,0,0," + (-shade * 0.011).toFixed(3) + ")";
          c.fillRect(bx + 2, ry + 2, 124, nextY - ry - 4);
          // Vertical mortar joint + bevel highlight
          c.fillStyle = "rgba(10,14,20,0.42)";
          c.fillRect(bx, ry, 3, nextY - ry);
          c.fillStyle = "rgba(255,255,255,0.16)";
          c.fillRect(bx + 3, ry + 2, 2, nextY - ry - 4);
        }
        // Horizontal mortar seam + lip highlight
        c.fillStyle = "rgba(10,14,20,0.46)";
        c.fillRect(0, ry, S, 3);
        c.fillStyle = "rgba(255,255,255,0.18)";
        c.fillRect(0, ry + 3, S, 2);
      }
      // Subtle anchor bolt holes on concrete panels
      c.fillStyle = "rgba(12,16,22,0.45)";
      for (var by = 48; by < 185; by += 56) {
        for (var bx2 = 20; bx2 < 256; bx2 += 64) {
          c.fillRect(bx2, by, 4, 4);
        }
      }
    } else {
      // Variant 1: Industrial architectural cladding & fluted concrete ribs
      for (var rx = 0; rx < S; rx += 32) {
        c.fillStyle = "rgba(0,0,0,0.12)";
        c.fillRect(rx, 24, 4, 182);
        c.fillStyle = "rgba(255,255,255,0.09)";
        c.fillRect(rx + 4, 24, 3, 182);
      }
      // Bold vertical panel joints
      for (var px = 0; px < S; px += 128) {
        c.fillStyle = "rgba(8,12,18,0.52)";
        c.fillRect(px, 22, 4, 184);
        c.fillStyle = "rgba(255,255,255,0.16)";
        c.fillRect(px + 4, 22, 2, 184);
      }
      // Horizontal dado rails
      var rails = [78, 152];
      for (var k = 0; k < rails.length; k++) {
        c.fillStyle = "rgba(10,14,20,0.52)";
        c.fillRect(0, rails[k], S, 5);
        c.fillStyle = "rgba(255,255,255,0.20)";
        c.fillRect(0, rails[k] + 5, S, 2);
      }
    }

    // Top steel cornice trim + theme accent bar
    c.fillStyle = "rgba(18,24,32,0.72)";
    c.fillRect(0, 0, S, 22);
    c.fillStyle = "rgba(" + ar + "," + ag + "," + ab + ",0.78)";
    c.fillRect(0, 3, S, 6);
    c.fillStyle = "rgba(255,255,255,0.28)";
    c.fillRect(0, 2, S, 2);
    c.fillStyle = "rgba(0,0,0,0.55)";
    c.fillRect(0, 20, S, 4);

    // Dark plinth base + smooth baked floor-contact AO gradient
    c.fillStyle = "rgba(14,18,24,0.34)";
    c.fillRect(0, 204, S, 52);
    c.fillStyle = "rgba(255,255,255,0.18)";
    c.fillRect(0, 204, S, 3);
    c.fillStyle = "rgba(0,0,0,0.45)";
    c.fillRect(0, 201, S, 3);

    var ao = c.createLinearGradient(0, 198, 0, 256);
    ao.addColorStop(0, "rgba(0,0,0,0)");
    ao.addColorStop(0.55, "rgba(0,0,0,0.28)");
    ao.addColorStop(1, "rgba(0,0,0,0.62)");
    c.fillStyle = ao;
    c.fillRect(0, 198, S, 58);

    return cv;
  }

  function makeTowerCanvas(baseRgb, tl, themeKey) {
    var S = 256;
    var cv = makeCanvas(S, S);
    if (!cv) return null;
    var c = cv.getContext("2d");

    // Darker architectural concrete facade for tall skyline/perimeter structures
    var dr = Math.max(24, (baseRgb[0] * 0.78) | 0);
    var dg = Math.max(24, (baseRgb[1] * 0.78) | 0);
    var db = Math.max(28, (baseRgb[2] * 0.82) | 0);
    c.fillStyle = "rgb(" + dr + "," + dg + "," + db + ")";
    c.fillRect(0, 0, S, S);

    // Structural horizontal floor slabs & vertical concrete piers
    for (var y = 0; y < S; y += 64) {
      c.fillStyle = "rgba(0,0,0,0.38)";
      c.fillRect(0, y, S, 10);
      c.fillStyle = "rgba(255,255,255,0.14)";
      c.fillRect(0, y + 10, S, 3);
    }
    for (var x = 0; x < S; x += 64) {
      c.fillStyle = "rgba(0,0,0,0.28)";
      c.fillRect(x, 0, 8, S);
      c.fillStyle = "rgba(255,255,255,0.10)";
      c.fillRect(x + 8, 0, 3, S);
    }

    // Architectural window grid (4 cols x 4 rows per 256px tile)
    var w1 = tl.winGlow;
    var w2 = tl.winGlowAlt;
    var isNeon = themeKey === "neon";
    for (var row = 0; row < 4; row++) {
      for (var col = 0; col < 4; col++) {
        var wx = col * 64 + 14;
        var wy = row * 64 + 17;
        var ww = 42;
        var wh = 36;
        var h = hash2D(col, row, themeKey.charCodeAt(0) * 19 + 5);
        var lit = (h % 10) < (themeKey === "gece" || isNeon ? 6 : 4);

        // Recessed window frame
        c.fillStyle = "rgba(8,12,18,0.85)";
        c.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);

        if (lit) {
          var wc = (h & 4) ? w1 : w2;
          var br = 0.65 + ((h & 3) * 0.11);
          var wr = Math.min(255, (wc[0] * 255 * br) | 0);
          var wg = Math.min(255, (wc[1] * 255 * br) | 0);
          var wb = Math.min(255, (wc[2] * 255 * br) | 0);
          var wgGrad = c.createLinearGradient(wx, wy, wx, wy + wh);
          wgGrad.addColorStop(0, "rgb(" + wr + "," + wg + "," + wb + ")");
          wgGrad.addColorStop(1, "rgb(" + ((wr * 0.55) | 0) + "," + ((wg * 0.55) | 0) + "," + ((wb * 0.6) | 0) + ")");
          c.fillStyle = wgGrad;
          c.fillRect(wx, wy, ww, wh);
        } else {
          // Dark reflective architectural glass
          var gGrad = c.createLinearGradient(wx, wy, wx + ww, wy + wh);
          gGrad.addColorStop(0, "rgb(36,54,74)");
          gGrad.addColorStop(0.5, "rgb(20,30,44)");
          gGrad.addColorStop(1, "rgb(14,20,30)");
          c.fillStyle = gGrad;
          c.fillRect(wx, wy, ww, wh);
          // Diagonal glass reflection glint
          c.fillStyle = "rgba(180,220,255,0.16)";
          c.beginPath();
          c.moveTo(wx, wy + 12);
          c.lineTo(wx + 16, wy);
          c.lineTo(wx + 24, wy);
          c.lineTo(wx, wy + 22);
          c.closePath();
          c.fill();
        }

        // Window mullions
        c.fillStyle = "rgba(10,14,20,0.75)";
        c.fillRect(wx + (ww >> 1) - 1, wy, 2, wh);
        c.fillRect(wx, wy + (wh >> 1) - 1, ww, 2);
      }
    }

    // Subtle neon accent strip for neon theme
    if (isNeon) {
      c.fillStyle = "rgba(65,245,255,0.65)";
      c.fillRect(0, 62, S, 3);
      c.fillStyle = "rgba(255,70,210,0.65)";
      c.fillRect(0, 190, S, 3);
    }

    return cv;
  }

  function makeFloorCanvas(flHex0, flHex1, themeKey) {
    var S = 256;
    var cv = makeCanvas(S, S);
    if (!cv) return null;
    var c = cv.getContext("2d");
    var c0 = hexToRgb(flHex0 || "#3b3f47");
    var c1 = hexToRgb(flHex1 || "#1c1f26");
    // Lift floor brightness slightly so lighting & baked AO read richly
    var base = mixRgb(c0, c1, 0.25);
    var br = clamp(base[0] * 1.48 + 0.08, 0.12, 0.85) * 255;
    var bg = clamp(base[1] * 1.48 + 0.08, 0.12, 0.85) * 255;
    var bb = clamp(base[2] * 1.48 + 0.08, 0.12, 0.85) * 255;

    c.fillStyle = "rgb(" + (br | 0) + "," + (bg | 0) + "," + (bb | 0) + ")";
    c.fillRect(0, 0, S, S);

    // 4x4 paving tiles with subtle tonal variation
    var tile = 64;
    for (var ty = 0; ty < 4; ty++) {
      for (var tx = 0; tx < 4; tx++) {
        var hv = (hash2D(tx, ty, 401 + themeKey.charCodeAt(0)) & 31) - 15;
        c.fillStyle = hv >= 0
          ? "rgba(255,255,255," + (hv * 0.005).toFixed(3) + ")"
          : "rgba(0,0,0," + (-hv * 0.007).toFixed(3) + ")";
        c.fillRect(tx * tile + 2, ty * tile + 2, tile - 4, tile - 4);
      }
    }

    // Asphalt/sandstone aggregate speckles
    var img = c.getImageData(0, 0, S, S);
    var d = img.data;
    for (var y = 0; y < S; y++) {
      for (var x = 0; x < S; x++) {
        var idx = (y * S + x) * 4;
        var h = hash2D(x, y, 503);
        var sp = ((h & 31) - 15) * 0.9;
        if ((h & 255) === 0) sp += 18;
        d[idx] = clamp(d[idx] + sp, 0, 255) | 0;
        d[idx + 1] = clamp(d[idx + 1] + sp, 0, 255) | 0;
        d[idx + 2] = clamp(d[idx + 2] + sp, 0, 255) | 0;
      }
    }
    c.putImageData(img, 0, 0);

    // Crisp grout seams + subtle bevels
    for (var g = 0; g < S; g += tile) {
      c.fillStyle = "rgba(0,0,0,0.34)";
      c.fillRect(0, g, S, 2);
      c.fillRect(g, 0, 2, S);
      c.fillStyle = "rgba(255,255,255,0.11)";
      c.fillRect(0, g + 2, S, 1);
      c.fillRect(g + 2, 0, 1, S);
    }

    // Subtle tactical wear/scuff marks
    c.strokeStyle = "rgba(0,0,0,0.12)";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(22, 40); c.lineTo(54, 48);
    c.moveTo(148, 172); c.lineTo(192, 160);
    c.stroke();

    return cv;
  }

  function makeCrateCanvas(baseRgb, lightRgb) {
    var S = 256;
    var cv = makeCanvas(S, S);
    if (!cv) return null;
    var c = cv.getContext("2d");

    // Recessed inner panel background
    c.fillStyle = "rgb(" + baseRgb[0] + "," + baseRgb[1] + "," + baseRgb[2] + ")";
    c.fillRect(0, 0, S, S);

    // Horizontal reinforced slats
    for (var sy = 26; sy < S - 26; sy += 26) {
      c.fillStyle = "rgba(0,0,0,0.22)";
      c.fillRect(22, sy, S - 44, 3);
      c.fillStyle = "rgba(255,255,255,0.10)";
      c.fillRect(22, sy + 3, S - 44, 2);
    }

    // Fine surface texture grain
    var img = c.getImageData(0, 0, S, S);
    var d = img.data;
    for (var y = 0; y < S; y++) {
      for (var x = 0; x < S; x++) {
        var idx = (y * S + x) * 4;
        var h = hash2D(x, y, 811);
        var gr = ((h & 15) - 7) * 0.9;
        d[idx] = clamp(d[idx] + gr, 0, 255) | 0;
        d[idx + 1] = clamp(d[idx + 1] + gr, 0, 255) | 0;
        d[idx + 2] = clamp(d[idx + 2] + gr, 0, 255) | 0;
      }
    }
    c.putImageData(img, 0, 0);

    // Bold diagonal X-braces with shadow + bevel
    c.save();
    c.beginPath();
    c.rect(24, 24, S - 48, S - 48);
    c.clip();

    c.lineCap = "butt";
    c.strokeStyle = "rgba(0,0,0,0.44)";
    c.lineWidth = 30;
    c.beginPath();
    c.moveTo(22, 22); c.lineTo(S - 22, S - 22);
    c.moveTo(S - 22, 22); c.lineTo(22, S - 22);
    c.stroke();

    c.strokeStyle = "rgb(" + ((baseRgb[0] * 0.82) | 0) + "," + ((baseRgb[1] * 0.82) | 0) + "," + ((baseRgb[2] * 0.82) | 0) + ")";
    c.lineWidth = 22;
    c.beginPath();
    c.moveTo(22, 22); c.lineTo(S - 22, S - 22);
    c.moveTo(S - 22, 22); c.lineTo(22, S - 22);
    c.stroke();

    c.strokeStyle = "rgba(" + lightRgb[0] + "," + lightRgb[1] + "," + lightRgb[2] + ",0.42)";
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(22, 13); c.lineTo(S - 13, S - 22);
    c.moveTo(S - 22, 13); c.lineTo(13, S - 22);
    c.stroke();
    c.restore();

    // Heavy tactical steel/timber frame border
    var bw = 24;
    c.fillStyle = "rgb(" + ((baseRgb[0] * 0.56) | 0) + "," + ((baseRgb[1] * 0.56) | 0) + "," + ((baseRgb[2] * 0.56) | 0) + ")";
    c.fillRect(0, 0, S, bw);
    c.fillRect(0, S - bw, S, bw);
    c.fillRect(0, 0, bw, S);
    c.fillRect(S - bw, 0, bw, S);

    // Center lock plate
    c.fillStyle = "rgba(18,22,28,0.72)";
    c.fillRect(S * 0.5 - 22, S * 0.5 - 14, 44, 28);
    c.strokeStyle = "rgba(" + lightRgb[0] + "," + lightRgb[1] + "," + lightRgb[2] + ",0.48)";
    c.lineWidth = 2;
    c.strokeRect(S * 0.5 - 22, S * 0.5 - 14, 44, 28);

    // Inner & outer bevels
    c.strokeStyle = "rgba(" + lightRgb[0] + "," + lightRgb[1] + "," + lightRgb[2] + ",0.55)";
    c.lineWidth = 3;
    c.strokeRect(bw + 1, bw + 1, S - bw * 2 - 2, S - bw * 2 - 2);
    c.strokeStyle = "rgba(0,0,0,0.68)";
    c.lineWidth = 4;
    c.strokeRect(2, 2, S - 4, S - 4);

    // Corner metallic bolts/rivets
    var bolts = [
      [12, 12], [S - 12, 12], [12, S - 12], [S - 12, S - 12],
      [S * 0.5, 12], [S * 0.5, S - 12], [12, S * 0.5], [S - 12, S * 0.5]
    ];
    for (var i = 0; i < bolts.length; i++) {
      c.fillStyle = "rgba(10,14,18,0.85)";
      c.beginPath();
      c.arc(bolts[i][0], bolts[i][1], 5, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "rgba(235,244,252,0.7)";
      c.beginPath();
      c.arc(bolts[i][0] - 1.2, bolts[i][1] - 1.2, 2.2, 0, Math.PI * 2);
      c.fill();
    }

    return cv;
  }

  function getThemeTextures(themeKey) {
    var CFG = TS.CFG;
    var themes = CFG && CFG.THEMES;
    var key = (themes && themes[themeKey]) ? themeKey : "sehir";
    if (!texturesDirty && themeTexCache[key]) return themeTexCache[key];

    if (texturesDirty) {
      Object.keys(themeTexCache).forEach(function (k) {
        var p = themeTexCache[k];
        if (!p) return;
        if (p.wall0) gl.deleteTexture(p.wall0);
        if (p.wall1) gl.deleteTexture(p.wall1);
        if (p.tower) gl.deleteTexture(p.tower);
        if (p.floor) gl.deleteTexture(p.floor);
        if (p.crateA) gl.deleteTexture(p.crateA);
        if (p.crateB) gl.deleteTexture(p.crateB);
      });
      themeTexCache = {};
      texturesDirty = false;
    }

    var th = (themes && themes[key]) || {
      c: "#ffb25a",
      w: [[128, 130, 138], [146, 134, 126]],
      fl: ["#3b3f47", "#1c1f26"]
    };
    var tl = getThemeLight(key);

    var wallCv0 = makeWallCanvas(th.w[0], th.c, 0);
    var wallCv1 = makeWallCanvas(th.w[1], th.c, 1);
    var towerCv = makeTowerCanvas(th.w[0], tl, key);
    var floorCv = makeFloorCanvas(th.fl[0], th.fl[1], key);
    var crateCvA = makeCrateCanvas([56, 162, 182], [134, 218, 232]);
    var crateCvB = makeCrateCanvas([198, 132, 66], [238, 182, 114]);

    var pack = {
      wall0: wallCv0 ? uploadTexture(wallCv0, false, true) : whiteTex,
      wall1: wallCv1 ? uploadTexture(wallCv1, false, true) : whiteTex,
      tower: towerCv ? uploadTexture(towerCv, false, true) : whiteTex,
      floor: floorCv ? uploadTexture(floorCv, false, true) : whiteTex,
      crateA: crateCvA ? uploadTexture(crateCvA, false, true) : whiteTex,
      crateB: crateCvB ? uploadTexture(crateCvB, false, true) : whiteTex
    };
    themeTexCache[key] = pack;
    return pack;
  }

  // --- Reusable Unit Primitive VBOs ---

  function buildUnitMeshes() {
    var mbBox = new MeshBuilder();
    mbBox.pushBox(0, 0, 0, 1, 1, 1);
    unitBox = mbBox.upload(gl);

    var mbOct = new MeshBuilder();
    mbOct.pushOctPrism(0, -0.5, 0, 0.5, 0.5, 1);
    unitOct = mbOct.upload(gl);

    var mbPyr = new MeshBuilder();
    mbPyr.pushPyramid(0, -0.5, 0, 0.5, 0.5, 1);
    unitPyr = mbPyr.upload(gl);

    var mbQuad = new MeshBuilder();
    mbQuad.pushQuad(
      [-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 0, -0.5], [-0.5, 0, -0.5],
      0, 1, 0, 0, 1, 1, 0
    );
    unitQuad = mbQuad.upload(gl);

    skyVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, skyVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

    fxVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, fxVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -0.5, -0.5, 0, 1,
       0.5, -0.5, 1, 1,
       0.5,  0.5, 1, 0,
      -0.5, -0.5, 0, 1,
       0.5,  0.5, 1, 0,
      -0.5,  0.5, 0, 0
    ]), gl.STATIC_DRAW);
  }

  // --- Static Batched 3D Map Architecture ---

  function disposeBaked() {
    if (!baked || !gl) return;
    var keys = [
      "floor", "wall0", "wall1", "tower", "crateA", "crateB",
      "props", "propsEm", "trim", "skyline", "beacons"
    ];
    for (var i = 0; i < keys.length; i++) {
      var b = baked[keys[i]];
      if (b && b.vbo) gl.deleteBuffer(b.vbo);
    }
    baked = null;
  }

  function wallHeightAt(MS, tx, ty) {
    var CW = MS.CW, CH = MS.CH, WH = MS.WH;
    if (tx < 0 || ty < 0 || tx >= CW || ty >= CH) return WH * 1.8;
    var row = MS.MAP[ty];
    if (!row || row[tx] !== "#") return 0;
    var isPerim = tx === 0 || ty === 0 || tx === CW - 1 || ty === CH - 1;
    if (isPerim) {
      var h = hashFloat(tx, ty, 331);
      return WH * (1.48 + h * 0.72);
    }
    // Interior 2x2 solid wall pillars rise taller for architectural silhouette
    var solid2x2 =
      tx > 1 && ty > 1 && tx < CW - 2 && ty < CH - 2 &&
      MS.MAP[ty][tx + 1] === "#" && MS.MAP[ty + 1][tx] === "#" && MS.MAP[ty + 1][tx + 1] === "#";
    if (solid2x2) return WH * 1.28;
    return WH;
  }

  function floorCornerAO(MS, vx, vy) {
    // Check 4 tiles sharing vertex (vx, vy)
    var walls = 0;
    var crates = 0;
    for (var dy = -1; dy <= 0; dy++) {
      for (var dx = -1; dx <= 0; dx++) {
        var tx = vx + dx;
        var ty = vy + dy;
        if (tx < 0 || ty < 0 || tx >= MS.CW || ty >= MS.CH) {
          walls++;
        } else {
          var ch = MS.MAP[ty][tx];
          if (ch === "#") walls++;
          else if (ch === "c") crates++;
        }
      }
    }
    if (walls >= 2) return 0.56;
    if (walls === 1) return 0.71;
    if (crates >= 1) return 0.80;
    return 1.0;
  }

  function bakeMap(MS, themeKey) {
    disposeBaked();

    var CW = MS.CW;
    var CH = MS.CH;
    var T = MS.T;
    var WH = MS.WH;
    var CRH = MS.CRH;
    var MAP = MS.MAP;
    var CFG = TS.CFG || {};
    var ZA = CFG.ZONE_ACCENT || ["#4fd39a", "#ff4655", "#4aa3df", "#b07cff", null];
    var TH = (CFG.THEMES && CFG.THEMES[themeKey]) || { c: "#ffb25a" };
    var tl = getThemeLight(themeKey);

    var mbFloor = new MeshBuilder();
    var mbWall0 = new MeshBuilder();
    var mbWall1 = new MeshBuilder();
    var mbTower = new MeshBuilder();
    var mbCrateA = new MeshBuilder();
    var mbCrateB = new MeshBuilder();
    var mbProps = new MeshBuilder();
    var mbPropsEm = new MeshBuilder();
    var mbTrim = new MeshBuilder();
    var mbSkyline = new MeshBuilder();
    var mbBeacons = new MeshBuilder();
    var lamps = [];

    var SITE_FLOOR_TINT = {
      A: [1.18, 0.72, 0.74],
      B: [0.72, 0.94, 1.18],
      C: [0.96, 0.78, 1.18],
      a: [0.80, 1.08, 0.94],
      d: [1.08, 0.94, 0.78]
    };

    var SITE_BORDER_COL = {
      A: hexToRgb("#ff4655"),
      B: hexToRgb("#5fb3e6"),
      C: hexToRgb("#b07cff")
    };

    // 1. Floor tiles with per-vertex contact AO + site zone paint
    for (var y = 0; y < CH; y++) {
      for (var x = 0; x < CW; x++) {
        var ch = MAP[y][x];
        if (ch === "#") continue;

        var x0 = x * T, x1 = (x + 1) * T;
        var z0 = y * T, z1 = (y + 1) * T;
        var tint = SITE_FLOOR_TINT[ch] || [1, 1, 1];
        var checker = ((x + y) & 1) ? 0.96 : 1.03;

        var ao00 = floorCornerAO(MS, x, y);
        var ao10 = floorCornerAO(MS, x + 1, y);
        var ao11 = floorCornerAO(MS, x + 1, y + 1);
        var ao01 = floorCornerAO(MS, x, y + 1);

        var c01 = [tint[0] * checker * ao01, tint[1] * checker * ao01, tint[2] * checker * ao01, 1];
        var c11 = [tint[0] * checker * ao11, tint[1] * checker * ao11, tint[2] * checker * ao11, 1];
        var c10 = [tint[0] * checker * ao10, tint[1] * checker * ao10, tint[2] * checker * ao10, 1];
        var c00 = [tint[0] * checker * ao00, tint[1] * checker * ao00, tint[2] * checker * ao00, 1];

        // +Y floor quad
        mbFloor.pushQuad(
          [x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0],
          0, 1, 0,
          0, 1, 1, 0,
          c01, c11, c10, c00
        );

        // Tactical painted perimeter strips around A/B/C bomb sites
        if (ch === "A" || ch === "B" || ch === "C") {
          var sbc = SITE_BORDER_COL[ch];
          var stripCol = [sbc[0], sbc[1], sbc[2], 1];
          var bw = 2.6;
          var sy = 0.14;
          if (!MAP[y - 1] || MAP[y - 1][x] !== ch) {
            mbTrim.pushQuad([x0, sy, z0 + bw], [x1, sy, z0 + bw], [x1, sy, z0], [x0, sy, z0], 0, 1, 0, 0, 1, 1, 0, stripCol);
          }
          if (!MAP[y + 1] || MAP[y + 1][x] !== ch) {
            mbTrim.pushQuad([x0, sy, z1], [x1, sy, z1], [x1, sy, z1 - bw], [x0, sy, z1 - bw], 0, 1, 0, 0, 1, 1, 0, stripCol);
          }
          if (MAP[y][x - 1] !== ch) {
            mbTrim.pushQuad([x0, sy, z1], [x0 + bw, sy, z1], [x0 + bw, sy, z0], [x0, sy, z0], 0, 1, 0, 0, 1, 1, 0, stripCol);
          }
          if (MAP[y][x + 1] !== ch) {
            mbTrim.pushQuad([x1 - bw, sy, z1], [x1, sy, z1], [x1, sy, z0], [x1 - bw, sy, z0], 0, 1, 0, 0, 1, 1, 0, stripCol);
          }
        }

        // 2. 3D Tactical Crates ('c'): 17x16x17 centered in tile (matches pointHitsCrate +-8.5!)
        if (ch === "c") {
          var crCx = x0 + T * 0.5;
          var crCz = z0 + T * 0.5;
          var crMb = ((x + y) & 1) ? mbCrateB : mbCrateA;
          var crBot = [0.78, 0.78, 0.78, 1];
          var crTop = [1.06, 1.06, 1.06, 1];
          crMb.pushBox(crCx, CRH * 0.5, crCz, 17, CRH, 17, [1, 1, 1, 1], crTop, crBot, 1, 1);

          // Soft grounded contact shadow skirt under crate
          var shC = [0.16, 0.16, 0.18, 1];
          mbTrim.pushQuad(
            [crCx - 10.5, 0.08, crCz + 10.5],
            [crCx + 10.5, 0.08, crCz + 10.5],
            [crCx + 10.5, 0.08, crCz - 10.5],
            [crCx - 10.5, 0.08, crCz - 10.5],
            0, 1, 0, 0, 1, 1, 0, shC
          );
        }
      }
    }

    // 3. Multi-height Walls & Perimeter Towers with face culling & zone accent trims
    var roofCol = [0.22, 0.24, 0.28, 1];
    var parapetCol = [0.34, 0.37, 0.42, 1];

    for (var wy = 0; wy < CH; wy++) {
      for (var wx = 0; wx < CW; wx++) {
        if (MAP[wy][wx] !== "#") continue;

        var h = wallHeightAt(MS, wx, wy);
        var isPerim = wx === 0 || wy === 0 || wx === CW - 1 || wy === CH - 1;
        var mb = isPerim ? mbTower : (((wx + wy) & 1) ? mbWall1 : mbWall0);
        var x0w = wx * T, x1w = (wx + 1) * T;
        var z0w = wy * T, z1w = (wy + 1) * T;
        var vRepeat = isPerim ? h / 64 : h / 64;

        var zn = TS.Maps && TS.Maps.zone ? TS.Maps.zone(wx, wy) : 4;
        var accHex = ZA[zn] || TH.c;
        var accRgb = hexToRgb(accHex);
        var trimC = [accRgb[0], accRgb[1], accRgb[2], 1];

        // Subtle zone tint on interior walls so map zones are readable
        var wTint = [1, 1, 1];
        if (!isPerim && zn < 4) {
          wTint = mixRgb([1, 1, 1], accRgb, 0.11);
        }
        var cBot = [wTint[0] * 0.78, wTint[1] * 0.78, wTint[2] * 0.78, 1];
        var cTop = [wTint[0], wTint[1], wTint[2], 1];

        // Emit only exposed faces where neighbor is shorter
        var hN = wallHeightAt(MS, wx, wy - 1);
        var hS = wallHeightAt(MS, wx, wy + 1);
        var hW = wallHeightAt(MS, wx - 1, wy);
        var hE = wallHeightAt(MS, wx + 1, wy);

        if (wy < CH - 1 && hS < h) {
          mb.pushQuad([x0w, hS, z1w], [x1w, hS, z1w], [x1w, h, z1w], [x0w, h, z1w], 0, 0, 1, 0, vRepeat, 1, 0, cBot, cBot, cTop, cTop);
          if (!isPerim) {
            mbTrim.pushQuad([x0w, h - 3.2, z1w + 0.15], [x1w, h - 3.2, z1w + 0.15], [x1w, h, z1w + 0.15], [x0w, h, z1w + 0.15], 0, 0, 1, 0, 1, 1, 0, trimC);
          }
        }
        if (wy > 0 && hN < h) {
          mb.pushQuad([x1w, hN, z0w], [x0w, hN, z0w], [x0w, h, z0w], [x1w, h, z0w], 0, 0, -1, 0, vRepeat, 1, 0, cBot, cBot, cTop, cTop);
          if (!isPerim) {
            mbTrim.pushQuad([x1w, h - 3.2, z0w - 0.15], [x0w, h - 3.2, z0w - 0.15], [x0w, h, z0w - 0.15], [x1w, h, z0w - 0.15], 0, 0, -1, 0, 1, 1, 0, trimC);
          }
        }
        if (wx < CW - 1 && hE < h) {
          mb.pushQuad([x1w, hE, z1w], [x1w, hE, z0w], [x1w, h, z0w], [x1w, h, z1w], 1, 0, 0, 0, vRepeat, 1, 0, cBot, cBot, cTop, cTop);
          if (!isPerim) {
            mbTrim.pushQuad([x1w + 0.15, h - 3.2, z1w], [x1w + 0.15, h - 3.2, z0w], [x1w + 0.15, h, z0w], [x1w + 0.15, h, z1w], 1, 0, 0, 0, 1, 1, 0, trimC);
          }
        }
        if (wx > 0 && hW < h) {
          mb.pushQuad([x0w, hW, z0w], [x0w, hW, z1w], [x0w, h, z1w], [x0w, h, z0w], -1, 0, 0, 0, vRepeat, 1, 0, cBot, cBot, cTop, cTop);
          if (!isPerim) {
            mbTrim.pushQuad([x0w - 0.15, h - 3.2, z0w], [x0w - 0.15, h - 3.2, z1w], [x0w - 0.15, h, z1w], [x0w - 0.15, h, z0w], -1, 0, 0, 0, 1, 1, 0, trimC);
          }
        }

        // Rooftop cap quad + subtle parapet lip for tall towers
        mbTrim.pushQuad([x0w, h, z1w], [x1w, h, z1w], [x1w, h, z0w], [x0w, h, z0w], 0, 1, 0, 0, 1, 1, 0, roofCol);
        if (isPerim && ((wx + wy) % 3 === 0)) {
          mbTrim.pushBox(x0w + T * 0.5, h + 2.5, z0w + T * 0.5, T * 0.92, 5, T * 0.92, parapetCol, roofCol, parapetCol);
        }
      }
    }

    // 4. 3D Map Props: street lamps ('l'), tactical barrels ('o'), planters/trees ('q')
    var props = MS.PROPS || [];
    var lampGlow = [
      clamp(tl.lampCol[0] * 0.95, 0.3, 1.0),
      clamp(tl.lampCol[1] * 0.95, 0.3, 1.0),
      clamp(tl.lampCol[2] * 0.95, 0.3, 1.0),
      1
    ];
    for (var pi = 0; pi < props.length; pi++) {
      var pr = props[pi];
      var px = pr.x;
      var pz = pr.y;

      if (pr.t === "l") {
        // Street lamp: dark steel base, slim pole (h=52), cantilevered arm, glowing lantern
        mbProps.pushOctPrism(px, 0, pz, 3.0, 2.2, 5.0, [0.22, 0.25, 0.29, 1], [0.28, 0.31, 0.36, 1]);
        mbProps.pushOctPrism(px, 5.0, pz, 1.25, 0.95, 47.0, [0.25, 0.28, 0.33, 1], [0.32, 0.35, 0.40, 1]);
        var armDir = (pi & 1) ? 1 : -1;
        mbProps.pushBox(px + armDir * 3.8, 51.5, pz, 8.2, 1.3, 1.3, [0.26, 0.30, 0.35, 1]);
        mbProps.pushBox(px + armDir * 7.2, 52.3, pz, 4.8, 1.4, 3.4, [0.18, 0.21, 0.25, 1]);
        // Glowing emissive lantern head
        mbPropsEm.pushBox(px + armDir * 7.2, 50.2, pz, 3.8, 2.8, 2.8, lampGlow);
        lamps.push([px + armDir * 7.2, 46.0, pz]);
      } else if (pr.t === "o") {
        // Industrial tactical barrel/container
        var bCol = (pi & 1) ? [0.28, 0.43, 0.56, 1] : [0.56, 0.34, 0.24, 1];
        var bandCol = (pi & 1) ? [0.60, 0.78, 0.90, 1] : [0.88, 0.68, 0.34, 1];
        mbProps.pushOctPrism(px, 0, pz, 6.2, 6.2, 15.0, bCol, [0.32, 0.36, 0.42, 1]);
        mbProps.pushOctPrism(px, 0.4, pz, 6.6, 6.6, 1.4, [0.18, 0.21, 0.25, 1]);
        mbProps.pushOctPrism(px, 13.4, pz, 6.6, 6.6, 1.4, [0.18, 0.21, 0.25, 1]);
        mbProps.pushOctPrism(px, 6.2, pz, 6.45, 6.45, 2.8, bandCol);
      } else if (pr.t === "q") {
        // Stone planter box + trunk + layered faceted low-poly foliage canopy
        mbProps.pushBox(px, 3.2, pz, 14.5, 6.4, 14.5, [0.46, 0.44, 0.42, 1], [0.56, 0.54, 0.50, 1], [0.32, 0.30, 0.28, 1]);
        mbProps.pushBox(px, 6.5, pz, 12.2, 0.8, 12.2, [0.28, 0.21, 0.15, 1]);
        mbProps.pushOctPrism(px, 6.5, pz, 1.8, 1.3, 14.5, [0.38, 0.25, 0.16, 1]);
        var leaf1 = themeKey === "col" ? [0.36, 0.54, 0.28, 1] : [0.18, 0.52, 0.28, 1];
        var leaf2 = themeKey === "col" ? [0.44, 0.62, 0.32, 1] : [0.24, 0.66, 0.34, 1];
        var leaf3 = themeKey === "col" ? [0.52, 0.70, 0.38, 1] : [0.34, 0.78, 0.42, 1];
        mbProps.pushPyramid(px, 16.5, pz, 9.5, 9.5, 11.5, leaf1, leaf2);
        mbProps.pushPyramid(px, 23.0, pz, 7.2, 7.2, 10.0, leaf2, leaf3);
        mbProps.pushPyramid(px, 29.0, pz, 4.6, 4.6, 8.0, leaf2, leaf3);
      }
    }

    // 5. 360-degree Distant Atmospheric Skyline Ring
    var mapCx = CW * T * 0.5;
    var mapCz = CH * T * 0.5;
    var slCol = tl.skylineCol;
    var slCount = 52;
    for (var si = 0; si < slCount; si++) {
      var ang = (si / slCount) * Math.PI * 2;
      var h1 = hashFloat(si, 11, 907);
      var h2 = hashFloat(si, 23, 919);
      var h3 = hashFloat(si, 37, 941);
      var rad = 1120 + h1 * 420;
      var sx = mapCx + Math.cos(ang) * rad;
      var sz = mapCz + Math.sin(ang) * rad;
      var bw = 65 + h2 * 135;
      var bd = 65 + h3 * 120;
      var bh = themeKey === "col" ? (120 + h1 * 180) : (180 + h1 * 380);
      var tone = 0.82 + h2 * 0.32;
      var bColor = [slCol[0] * tone, slCol[1] * tone, slCol[2] * tone, 1];
      var bTop = [slCol[0] * tone * 1.15, slCol[1] * tone * 1.15, slCol[2] * tone * 1.15, 1];

      if (themeKey === "orman") {
        // Layered pine ridge / mountain silhouette
        mbSkyline.pushPyramid(sx, -20, sz, bw * 0.9, bd * 0.9, bh * 0.85, bColor, bTop);
      } else {
        mbSkyline.pushBox(sx, bh * 0.5 - 20, sz, bw, bh, bd, bColor, bTop, [slCol[0] * 0.55, slCol[1] * 0.55, slCol[2] * 0.55, 1]);
        if (bh > 320) {
          // Stepped tower crown + rooftop spire
          mbSkyline.pushBox(sx, bh - 20 + 18, sz, bw * 0.58, 36, bd * 0.58, bTop, bTop, bColor);
          mbSkyline.pushBox(sx, bh - 20 + 52, sz, 4, 34, 4, bTop);
          // Glowing aviation beacon
          var bCol = themeKey === "neon"
            ? ((si & 1) ? [0.3, 0.96, 1.0, 1] : [1.0, 0.25, 0.85, 1])
            : [1.0, 0.30, 0.28, 1];
          mbBeacons.pushBox(sx, bh - 20 + 70, sz, 7, 7, 7, bCol);
        }
        // Subtle distant lit skyline window stripe
        if ((si % 2) === 0 && themeKey !== "col") {
          var wc2 = (si & 2) ? tl.winGlow : tl.winGlowAlt;
          var wyBand = bh * (0.45 + h3 * 0.35);
          mbBeacons.pushBox(sx, wyBand, sz, bw + 1.5, 4.5, bd + 1.5, [wc2[0] * 0.72, wc2[1] * 0.72, wc2[2] * 0.72, 1]);
        }
      }
    }

    baked = {
      floor: mbFloor.upload(gl),
      wall0: mbWall0.upload(gl),
      wall1: mbWall1.upload(gl),
      tower: mbTower.upload(gl),
      crateA: mbCrateA.upload(gl),
      crateB: mbCrateB.upload(gl),
      props: mbProps.upload(gl),
      propsEm: mbPropsEm.upload(gl),
      trim: mbTrim.upload(gl),
      skyline: mbSkyline.upload(gl),
      beacons: mbBeacons.upload(gl),
      lamps: lamps
    };
    bakedMapId = MS.id;
    bakedThemeKey = themeKey;
  }

  // --- Low-Level Draw Helpers ---

  function bindLitMesh(mesh) {
    if (!mesh || !mesh.vbo || !mesh.count) return false;
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
    var stride = 48;
    gl.enableVertexAttribArray(litProg.a.aPos);
    gl.vertexAttribPointer(litProg.a.aPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(litProg.a.aNorm);
    gl.vertexAttribPointer(litProg.a.aNorm, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(litProg.a.aUV);
    gl.vertexAttribPointer(litProg.a.aUV, 2, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(litProg.a.aCol);
    gl.vertexAttribPointer(litProg.a.aCol, 4, gl.FLOAT, false, stride, 32);
    return true;
  }

  function drawStaticBatch(mesh, tex, tintR, tintG, tintB, tintA, emissive, spec) {
    if (!bindLitMesh(mesh)) return;
    gl.bindTexture(gl.TEXTURE_2D, tex || whiteTex);
    gl.uniformMatrix4fv(litProg.u.uModel, false, M_IDENT);
    gl.uniformMatrix3fv(litProg.u.uNormMat, false, IDENT_NORM);
    gl.uniform4f(litProg.u.uTint, tintR, tintG, tintB, tintA);
    gl.uniform1f(litProg.u.uEmissive, emissive || 0);
    gl.uniform1f(litProg.u.uSpec, spec || 0);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
  }

  // Matrix stack for articulated hierarchies (agents, weapons, viewmodels)
  function pushM() {
    mat4Copy(M_STACK[M_STACK_TOP++], M_MODEL);
  }

  function popM() {
    mat4Copy(M_MODEL, M_STACK[--M_STACK_TOP]);
  }

  function drawUnit(mesh, r, g, b, a, emissive, spec) {
    if (!bindLitMesh(mesh)) return;
    normalMat3FromMat4(M_NORM, M_MODEL);
    gl.uniformMatrix4fv(litProg.u.uModel, false, M_MODEL);
    gl.uniformMatrix3fv(litProg.u.uNormMat, false, M_NORM);
    gl.uniform4f(litProg.u.uTint, r, g, b, a);
    gl.uniform1f(litProg.u.uEmissive, emissive || 0);
    gl.uniform1f(litProg.u.uSpec, spec || 0);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
  }

  function drawBoxPart(cx, cy, cz, sx, sy, sz, rgb, alpha, em, spec) {
    pushM();
    mat4Translate(M_MODEL, cx, cy, cz);
    mat4Scale(M_MODEL, sx, sy, sz);
    drawUnit(unitBox, rgb[0], rgb[1], rgb[2], alpha, em, spec);
    popM();
  }

  function drawCylPart(cx, cy, cz, rx, ry, rz, rgb, alpha, em, spec, rotX) {
    pushM();
    mat4Translate(M_MODEL, cx, cy, cz);
    if (rotX) mat4RotateX(M_MODEL, rotX);
    mat4Scale(M_MODEL, rx, ry, rz);
    drawUnit(unitOct, rgb[0], rgb[1], rgb[2], alpha, em, spec);
    popM();
  }

  function drawPyrPart(cx, cy, cz, sx, sy, sz, rgb, alpha, em, spec, rotX, rotZ) {
    pushM();
    mat4Translate(M_MODEL, cx, cy, cz);
    if (rotX) mat4RotateX(M_MODEL, rotX);
    if (rotZ) mat4RotateZ(M_MODEL, rotZ);
    mat4Scale(M_MODEL, sx, sy, sz);
    drawUnit(unitPyr, rgb[0], rgb[1], rgb[2], alpha, em, spec);
    popM();
  }

  // --- 3D Faceted Weapon Assembly (All 14 Firearms + Knife) ---
  // Local space: -Z forward toward muzzle, +Y up, +X right.
  // Returns local muzzle Z coordinate for muzzle flash alignment.

  function drawWeaponAssembly(wid, skin, alpha, xrayRgb, xrayEm) {
    var CFG = TS.CFG || {};
    var palHex = CFG.palOf ? CFG.palOf(wid, skin) : { p: "#aeb7c0", s: "#3b4048", m: "#8a929c", d: "#23272d", gl: "#7fe0ff", w: "#5a3d28", e: "#d9e1ea" };

    var pCol = xrayRgb || hexToRgb(palHex.p);
    var sCol = xrayRgb || hexToRgb(palHex.s);
    var mCol = xrayRgb || hexToRgb(palHex.m || "#8a929c");
    var dCol = xrayRgb || hexToRgb(palHex.d || "#23272d");
    var wCol = xrayRgb || hexToRgb(palHex.w || "#5a3d28");
    var lensCol = xrayRgb || hexToRgb(skin && skin.g ? skin.g : (palHex.gl || "#7fe0ff"));
    var bladeCol = xrayRgb || hexToRgb(palHex.e || "#d9e1ea");
    var trimCol = xrayRgb || (skin && skin.g ? hexToRgb(skin.g) : null);
    var em = xrayEm || 0;
    var trimEm = xrayEm || (skin ? 0.65 : 0);
    var a = alpha !== undefined ? alpha : 1;

    if (wid === "knife") {
      // Tactical combat knife: ergonomic handle, crossguard, faceted steel blade + glowing edge
      drawBoxPart(0, -0.2, 1.4, 0.55, 0.72, 3.0, dCol, a, em, 0.25);
      drawBoxPart(0, -0.2, 3.0, 0.65, 0.85, 0.45, mCol, a, em, 0.65);
      drawBoxPart(0, -0.1, -0.2, 1.55, 0.42, 0.38, mCol, a, em, 0.72);
      // Tapered blade body + sharp spine
      drawBoxPart(0, 0.02, -2.1, 0.16, 0.78, 3.6, bladeCol, a, em, 0.85);
      drawPyrPart(0, 0.02, -4.75, 0.16, 1.75, 0.78, bladeCol, a, em, 0.90, -Math.PI * 0.5, 0);
      drawBoxPart(0, -0.35, -2.1, 0.08, 0.12, 3.5, [1, 1, 1], a, Math.max(em, 0.35), 0.9);
      return -5.2;
    }

    var isPistol = wid === "classic" || wid === "frenzy" || wid === "ghost" || wid === "sheriff";
    var isSniper = wid === "marshal" || wid === "outlaw" || wid === "operator";
    var isSmg = wid === "stinger" || wid === "spectre";

    if (isPistol) {
      // Pistol grip
      pushM();
      mat4Translate(M_MODEL, 0, -1.45, 0.7);
      mat4RotateX(M_MODEL, 0.26);
      drawBoxPart(0, 0, 0, 0.78, 2.3, 1.05, wid === "sheriff" ? wCol : dCol, a, em, 0.2);
      popM();
      // Trigger guard
      drawBoxPart(0, -0.78, -0.45, 0.24, 0.16, 1.15, dCol, a, em, 0.35);

      if (wid === "sheriff") {
        // Heavy revolver frame, rotating cylinder, long octagonal barrel
        drawBoxPart(0, 0.12, -0.3, 0.92, 1.18, 2.5, sCol, a, em, 0.55);
        drawCylPart(0, 0.24, -0.5, 1.12, 1.35, 1.12, mCol, a, em, 0.75, Math.PI * 0.5);
        drawBoxPart(0, 0.45, -3.2, 0.64, 0.76, 4.0, mCol, a, em, 0.72);
        drawBoxPart(0, 0.90, -2.8, 0.30, 0.18, 4.4, pCol, a, trimEm, 0.65);
        if (trimCol) drawBoxPart(0, 0.45, -3.2, 0.68, 0.14, 3.4, trimCol, a, trimEm, 0.6);
        return -5.5;
      }

      // Slide & lower receiver
      var slideLen = wid === "frenzy" ? 3.8 : 4.2;
      drawBoxPart(0, 0.35, -1.0, 0.88, 0.88, slideLen, wid === "ghost" ? sCol : pCol, a, em, 0.55);
      drawBoxPart(0, -0.18, -0.7, 0.76, 0.48, slideLen - 0.6, wid === "ghost" ? mCol : sCol, a, em, 0.35);
      // Iron sights
      drawBoxPart(0, 0.86, 0.8, 0.52, 0.20, 0.24, dCol, a, em, 0.3);
      drawBoxPart(0, 0.86, -2.85, 0.20, 0.20, 0.24, lensCol, a, Math.max(em, 0.7), 0.3);
      if (trimCol) drawBoxPart(0, 0.42, -1.1, 0.92, 0.14, slideLen - 0.5, trimCol, a, trimEm, 0.6);

      if (wid === "frenzy") {
        // Extended sub-pistol magazine
        pushM();
        mat4Translate(M_MODEL, 0, -2.0, -1.35);
        mat4RotateX(M_MODEL, -0.14);
        drawBoxPart(0, 0, 0, 0.54, 2.8, 0.75, dCol, a, em, 0.3);
        popM();
        drawCylPart(0, 0.32, -3.25, 0.32, 0.75, 0.32, mCol, a, em, 0.7, Math.PI * 0.5);
        return -3.8;
      }
      if (wid === "ghost") {
        // Long sleek suppressor
        drawBoxPart(0, 0.82, -1.0, 0.42, 0.16, 3.6, pCol, a, trimEm, 0.55);
        drawCylPart(0, 0.34, -4.9, 0.64, 3.7, 0.64, dCol, a, em, 0.5, Math.PI * 0.5);
        return -6.9;
      }
      // Classic barrel tip
      drawCylPart(0, 0.32, -3.45, 0.30, 0.7, 0.30, mCol, a, em, 0.7, Math.PI * 0.5);
      return -4.0;
    }

    // Rifles, SMGs, LMG, Snipers share tactical ergonomics with distinct silhouettes
    // Pistol grip + trigger guard
    pushM();
    mat4Translate(M_MODEL, 0, -1.45, 0.6);
    mat4RotateX(M_MODEL, 0.28);
    drawBoxPart(0, 0, 0, 0.74, 2.25, 0.96, dCol, a, em, 0.2);
    popM();
    drawBoxPart(0, -0.78, -0.5, 0.22, 0.15, 1.2, dCol, a, em, 0.35);

    // Buttstock
    var stockLen = isSniper ? 4.4 : isSmg ? 2.6 : 3.6;
    drawBoxPart(0, -0.05, 1.5 + stockLen * 0.5, 0.82, 1.25, stockLen, wid === "vandal" || wid === "guardian" || wid === "marshal" || wid === "outlaw" ? pCol : sCol, a, em, 0.32);
    drawBoxPart(0, -0.22, 1.5 + stockLen, 0.88, 1.65, 0.42, dCol, a, em, 0.2);

    // Main receiver & handguard
    var recLen = isSmg ? 5.2 : isSniper ? 6.8 : 6.4;
    var recH = wid === "ares" ? 1.55 : isSmg ? 1.15 : 1.28;
    var recW = wid === "ares" ? 1.28 : 1.02;
    drawBoxPart(0, 0.28, -recLen * 0.42, recW, recH, recLen, isSmg ? pCol : sCol, a, em, 0.48);

    // Upper Picatinny rail + skin accent bar
    drawBoxPart(0, 0.28 + recH * 0.5 + 0.14, -recLen * 0.40, recW * 0.62, 0.24, recLen * 0.84, dCol, a, em, 0.55);
    if (trimCol) {
      drawBoxPart(0, 0.38, -recLen * 0.42, recW + 0.06, 0.18, recLen * 0.86, trimCol, a, trimEm, 0.65);
    }

    // Handguard / shroud
    if (wid === "vandal" || wid === "phantom" || wid === "bulldog" || wid === "guardian" || wid === "ares") {
      drawBoxPart(0, 0.22, -recLen * 0.82, recW * 0.92, recH * 0.84, 3.0, wid === "phantom" ? dCol : pCol, a, em, 0.44);
    }

    // Magazine
    if (wid === "ares") {
      // Heavy box magazine under LMG
      drawBoxPart(0, -1.55, -2.4, 1.65, 2.25, 1.85, dCol, a, em, 0.32);
      drawBoxPart(0, 1.38, -2.2, 0.34, 0.45, 2.6, pCol, a, em, 0.45);
    } else if (wid === "vandal") {
      // Iconic curved AK magazine
      pushM();
      mat4Translate(M_MODEL, 0, -1.45, -2.55);
      mat4RotateX(M_MODEL, -0.22);
      drawBoxPart(0, 0, 0, 0.60, 1.9, 1.05, dCol, a, em, 0.32);
      mat4Translate(M_MODEL, 0, -1.45, -0.35);
      mat4RotateX(M_MODEL, -0.24);
      drawBoxPart(0, 0, 0, 0.58, 1.6, 0.98, dCol, a, em, 0.32);
      popM();
    } else if (!isSniper) {
      // Straight tactical magazine
      var magH = wid === "stinger" ? 3.2 : 2.55;
      pushM();
      mat4Translate(M_MODEL, 0, -1.35, -2.3);
      mat4RotateX(M_MODEL, -0.15);
      drawBoxPart(0, 0, 0, 0.58, magH, 0.92, dCol, a, em, 0.32);
      popM();
    } else {
      // Sniper flush mag + right-side bolt handle
      drawBoxPart(0, -0.75, -2.0, 0.66, 1.0, 1.35, dCol, a, em, 0.35);
      drawCylPart(0.85, 0.55, -0.8, 0.20, 0.9, 0.20, mCol, a, em, 0.72, 0);
      drawBoxPart(1.15, 0.55, -0.8, 0.36, 0.36, 0.36, mCol, a, em, 0.8);
    }

    // Optic / Scope with glowing lens
    if (isSniper) {
      var scLen = wid === "operator" ? 5.2 : 4.2;
      var scR = wid === "operator" ? 0.95 : 0.76;
      drawBoxPart(0, 1.15, -1.4, 0.38, 0.45, 0.42, dCol, a, em, 0.4);
      drawBoxPart(0, 1.15, -3.5, 0.38, 0.45, 0.42, dCol, a, em, 0.4);
      drawCylPart(0, 1.65, -2.4, scR * 0.78, scLen, scR * 0.78, dCol, a, em, 0.58, Math.PI * 0.5);
      drawCylPart(0, 1.65, -2.4 - scLen * 0.48, scR, 0.7, scR, mCol, a, em, 0.7, Math.PI * 0.5);
      drawCylPart(0, 1.65, -2.4 + scLen * 0.48, scR * 0.92, 0.6, scR * 0.92, mCol, a, em, 0.7, Math.PI * 0.5);
      drawCylPart(0, 1.65, -2.4 - scLen * 0.52, scR * 0.72, 0.14, scR * 0.72, lensCol, a, Math.max(em, 0.85), 0.9, Math.PI * 0.5);
    } else {
      // Compact red-dot / holographic sight
      drawBoxPart(0, 1.24, -1.6, 0.74, 0.68, 1.65, dCol, a, em, 0.45);
      drawBoxPart(0, 1.24, -2.44, 0.48, 0.42, 0.10, lensCol, a, Math.max(em, 0.8), 0.8);
    }

    // Barrel / Suppressor / Muzzle brake
    if (wid === "outlaw") {
      // Iconic twin over-under / offset sniper barrels
      drawCylPart(-0.22, 0.52, -7.2, 0.32, 5.4, 0.32, mCol, a, em, 0.75, Math.PI * 0.5);
      drawCylPart(0.22, 0.16, -7.2, 0.32, 5.4, 0.32, mCol, a, em, 0.75, Math.PI * 0.5);
      return -10.1;
    }
    if (wid === "phantom" || wid === "spectre") {
      // Integrated tactical suppressor
      var supLen = wid === "phantom" ? 4.2 : 3.2;
      var supZ = -recLen * 0.9 - supLen * 0.45;
      drawCylPart(0, 0.30, supZ, 0.72, supLen, 0.72, wid === "phantom" ? mCol : dCol, a, em, 0.58, Math.PI * 0.5);
      return supZ - supLen * 0.52;
    }
    if (wid === "operator") {
      drawCylPart(0, 0.35, -8.2, 0.44, 6.8, 0.44, mCol, a, em, 0.75, Math.PI * 0.5);
      drawBoxPart(0, 0.35, -11.9, 0.96, 0.74, 1.15, dCol, a, em, 0.65);
      return -12.6;
    }

    var barLen = wid === "guardian" || wid === "marshal" ? 5.6 : wid === "stinger" ? 2.2 : 4.0;
    var barZ = -recLen * 0.9 - barLen * 0.48;
    drawCylPart(0, 0.32, barZ, 0.36, barLen, 0.36, mCol, a, em, 0.72, Math.PI * 0.5);
    // Muzzle compensator
    drawBoxPart(0, 0.32, barZ - barLen * 0.5, 0.58, 0.56, 0.8, dCol, a, em, 0.6);
    return barZ - barLen * 0.5 - 0.55;
  }

  // --- Articulated Low-Poly 3D Tactical Agents ---

  function drawAgent(e, viewerTeam, ST, isXrayPass, camPos, tm) {
    var live = e.hp > 0;
    var isAlly = e.team === viewerTeam;

    // Hayalet invisibility fade
    var alpha = 1.0;
    if (live && e.invis > 0) {
      var distToCam = Math.hypot(e.x - camPos[0], e.y - camPos[2]);
      if (!isAlly) {
        if (distToCam >= 96) return;
        alpha = clamp(0.46 * (1 - distToCam / 96), 0.14, 0.46);
      } else {
        alpha = 0.54;
      }
    }

    var CFG = TS.CFG || {};
    var P = (CFG.CHAR_PAL && CFG.CHAR_PAL[e.agid]) || { sk: "#e0a86d", top: "#f5c542", pt: "#2b2f3a", hd: "#3a2a1a", hs: 0 };
    var teamRgb = hexToRgb(isAlly ? (ST.ally || "#4aa3df") : (ST.enemy || "#ff4655"));
    var xrayRgb = isXrayPass ? teamRgb : null;
    var xrayEm = isXrayPass ? 0.95 : 0;
    if (isXrayPass) alpha *= 0.44;

    var topCol = xrayRgb || hexToRgb(P.top);
    var ptCol = xrayRgb || hexToRgb(P.pt);
    var skCol = xrayRgb || hexToRgb(P.sk);
    var hdCol = xrayRgb || hexToRgb(P.hd);
    var bootCol = xrayRgb || [0.11, 0.12, 0.15];
    var beltCol = xrayRgb || [0.14, 0.15, 0.18];
    var ultGlow = !isXrayPass && live && e.ultT > 0 ? 0.42 : 0;
    var ultRgb = [1.0, 0.84, 0.25];

    var yaw = -(e.a || 0) - Math.PI * 0.5;
    var wy = e.z || 0;

    gl.bindTexture(gl.TEXTURE_2D, whiteTex);
    mat4Identity(M_MODEL);
    mat4Translate(M_MODEL, e.x, wy, e.y);
    mat4RotateY(M_MODEL, yaw);

    // Fallen dead body pose
    if (!live) {
      if (isXrayPass) return;
      mat4Translate(M_MODEL, 0, 2.2, 0);
      mat4RotateX(M_MODEL, Math.PI * 0.5);
      drawBoxPart(0, 0, 0, 8.2, 10.5, 4.4, topCol, alpha, 0, 0.15);
      drawBoxPart(-2.2, -8.5, 0, 3.0, 9.5, 3.0, ptCol, alpha, 0, 0.1);
      drawBoxPart(2.4, -8.2, 0, 3.0, 9.5, 3.0, ptCol, alpha, 0, 0.1);
      drawBoxPart(0, 7.6, 0, 5.2, 5.2, 5.2, skCol, alpha, 0, 0.15);
      drawBoxPart(0, 8.6, 0.5, 5.6, 3.4, 5.4, hdCol, alpha, 0, 0.15);
      return;
    }

    var crouched = e.eye !== undefined && e.eye < 18;
    var zS = crouched ? 0.68 : 1.0;
    var sw = clamp(e.sw || 0, 0, 1.4);
    var ph = e.ph || 0;
    var bob = Math.abs(Math.sin(ph)) * 0.85 * sw;
    var legSwing = Math.sin(ph) * 0.55 * sw;
    var torsoW = e.agid === "kale" ? 10.4 : 8.4;

    // --- Articulated Legs (Left = -X, Right = +X) ---
    for (var side = -1; side <= 1; side += 2) {
      var swing = legSwing * side;
      var kneeBend = Math.max(0, -swing) * 0.55 + (crouched ? 0.45 : 0);
      pushM();
      mat4Translate(M_MODEL, side * 2.35, (13.4 + bob) * zS, 0);
      mat4RotateX(M_MODEL, swing);
      // Thigh
      drawBoxPart(0, -3.2 * zS, 0, 3.1, 6.4 * zS, 3.2, ptCol, alpha, xrayEm, 0.15);
      // Knee + Shin
      mat4Translate(M_MODEL, 0, -6.2 * zS, 0);
      mat4RotateX(M_MODEL, -kneeBend);
      drawBoxPart(0, -2.9 * zS, 0, 2.7, 5.8 * zS, 2.8, ptCol, alpha, xrayEm, 0.15);
      // Combat Boot
      drawBoxPart(0, -5.8 * zS, -0.85, 2.9, 2.4, 4.6, bootCol, alpha, xrayEm, 0.25);
      popM();
    }

    // --- Torso, Armor Plate, Utility Belt, Pauldrons ---
    var hipY = (13.2 + bob) * zS;
    var torsoH = 9.4 * zS;
    var chestY = hipY + torsoH * 0.5;
    var shY = hipY + torsoH - 0.8 * zS;

    // Perde long tactical coat skirt
    if (e.agid === "perde" || P.coat) {
      drawBoxPart(0, hipY - 3.0 * zS, 0.4, torsoW + 1.1, 6.4 * zS, 5.2, shadeRgb(topCol, 0.82), alpha, xrayEm, 0.2);
    }
    // Utility belt
    drawBoxPart(0, hipY + 0.6 * zS, 0, torsoW * 0.94, 1.5 * zS, 5.0, beltCol, alpha, xrayEm, 0.35);
    // Main tactical torso
    drawBoxPart(0, chestY, 0, torsoW, torsoH, 4.9, topCol, alpha, xrayEm, 0.25);
    // Armored chest vest + team-colored chest stripe
    drawBoxPart(0, chestY + 0.6 * zS, -0.35, torsoW * 0.88, torsoH * 0.68, 5.1, shadeRgb(topCol, 0.78), alpha, xrayEm, 0.35);
    drawBoxPart(0, chestY + 0.9 * zS, 0, torsoW + 0.45, 1.8 * zS, 5.35, teamRgb, alpha, Math.max(xrayEm, 0.35), 0.45);

    // Sifa white medic collar & emerald crest
    if (e.agid === "sifa") {
      drawBoxPart(0, shY + 0.6 * zS, 0, torsoW * 0.72, 1.8 * zS, 4.6, xrayRgb || [0.95, 0.97, 0.98], alpha, xrayEm, 0.3);
      drawBoxPart(0, chestY + 1.0 * zS, -2.75, 2.2, 0.7, 0.3, xrayRgb || [0.30, 0.90, 0.62], alpha, Math.max(xrayEm, 0.55), 0.4);
      drawBoxPart(0, chestY + 1.0 * zS, -2.75, 0.7, 2.2, 0.3, xrayRgb || [0.30, 0.90, 0.62], alpha, Math.max(xrayEm, 0.55), 0.4);
    }

    // Angled shoulder pauldrons with team color trim (and gold aura if ult active)
    var pauldronCol = ultGlow > 0 ? ultRgb : teamRgb;
    for (var ps = -1; ps <= 1; ps += 2) {
      pushM();
      mat4Translate(M_MODEL, ps * (torsoW * 0.5 + 1.4), shY, 0);
      mat4RotateZ(M_MODEL, -ps * 0.22);
      drawBoxPart(0, 0, 0, 3.2, 3.2, 4.4, topCol, alpha, xrayEm, 0.3);
      drawBoxPart(ps * 0.3, 1.4, 0, 3.4, 0.9, 4.6, pauldronCol, alpha, Math.max(xrayEm, ultGlow || 0.28), 0.55);
      popM();
    }

    // --- Glowing Spike on Carrier's Back ---
    if (e.hasSpike) {
      pushM();
      mat4Translate(M_MODEL, 0, chestY + 0.4 * zS, 3.8);
      drawCylPart(0, 0, 0, 2.4, 6.2, 2.4, xrayRgb || [0.24, 0.28, 0.33], alpha, xrayEm, 0.55, 0);
      drawCylPart(0, 0.8, 0, 2.65, 1.6, 2.65, xrayRgb || [1.0, 0.84, 0.24], alpha, Math.max(xrayEm, 0.85), 0.6, 0);
      drawBoxPart(0, 3.8, 0, 0.4, 2.0, 0.4, xrayRgb || [0.7, 0.75, 0.8], alpha, xrayEm, 0.7);
      popM();
    }

    // --- Head & Distinct Agent Headgear ---
    var headY = (27.2 + bob) * zS;
    // Neck
    drawCylPart(0, shY + 1.6 * zS, 0, 2.2, 2.8 * zS, 2.2, skCol, alpha, xrayEm, 0.12, 0);
    // Head block (slight pitch nod)
    pushM();
    mat4Translate(M_MODEL, 0, headY, 0);
    mat4RotateX(M_MODEL, clamp(e.pit || 0, -0.5, 0.5) * 0.5);
    drawBoxPart(0, 0, 0, 5.2, 5.4, 5.2, skCol, alpha, xrayEm, 0.18);

    if (e.agid === "volt") {
      // Spiky swept electric hair + glowing yellow visor accent
      drawBoxPart(0, 2.4, 0.5, 5.6, 2.2, 5.6, hdCol, alpha, xrayEm, 0.2);
      drawPyrPart(-1.4, 4.1, 0.4, 1.8, 2.8, 2.4, hdCol, alpha, xrayEm, 0.2, 0.35, 0.25);
      drawPyrPart(0.0, 4.5, 0.8, 2.0, 3.2, 2.6, hdCol, alpha, xrayEm, 0.2, 0.45, 0);
      drawPyrPart(1.5, 4.0, 0.4, 1.8, 2.6, 2.4, hdCol, alpha, xrayEm, 0.2, 0.35, -0.25);
      drawBoxPart(0, 0.55, -2.65, 4.6, 1.15, 0.55, xrayRgb || [1.0, 0.84, 0.22], alpha, Math.max(xrayEm, 0.85), 0.7);
    } else if (e.agid === "sis") {
      // Tactical cap with visor brim + high hood collar
      drawBoxPart(0, 2.2, 0.2, 5.8, 2.4, 5.8, hdCol, alpha, xrayEm, 0.22);
      drawBoxPart(0, 1.4, -3.5, 5.2, 0.65, 2.4, hdCol, alpha, xrayEm, 0.25);
      drawBoxPart(0, -2.5, 0.5, 6.8, 2.2, 6.2, shadeRgb(topCol, 0.75), alpha, xrayEm, 0.2);
    } else if (e.agid === "radar") {
      // Tactical recon helmet + glowing cyan panoramic visor
      drawBoxPart(0, 1.6, 0.3, 6.1, 3.8, 6.1, hdCol, alpha, xrayEm, 0.48);
      drawBoxPart(0, 0.3, -2.8, 5.5, 1.65, 0.8, xrayRgb || hexToRgb(P.vz || "#7cf3ff"), alpha, Math.max(xrayEm, 0.9), 0.85);
    } else if (e.agid === "kale") {
      // Heavy reinforced combat helmet + blast faceplate
      drawBoxPart(0, 1.5, 0.2, 6.6, 4.4, 6.6, hdCol, alpha, xrayEm, 0.55);
      drawBoxPart(0, -0.9, -2.7, 5.6, 2.1, 1.0, shadeRgb(hdCol, 0.75), alpha, xrayEm, 0.48);
      drawBoxPart(0, 0.6, -3.0, 4.4, 0.85, 0.5, xrayRgb || [1.0, 0.66, 0.25], alpha, Math.max(xrayEm, 0.75), 0.7);
    } else if (e.agid === "hayalet") {
      // Dark tactical hood + glowing violet eyes
      drawBoxPart(0, 0.7, 0.6, 6.6, 6.8, 6.6, hdCol, alpha, xrayEm, 0.2);
      drawBoxPart(0, -0.2, -2.3, 4.6, 4.2, 0.6, xrayRgb || [0.06, 0.04, 0.12], alpha, xrayEm, 0.1);
      drawBoxPart(-1.1, 0.4, -2.72, 1.1, 0.6, 0.35, xrayRgb || [0.74, 0.48, 1.0], alpha, Math.max(xrayEm, 0.95), 0.8);
      drawBoxPart(1.1, 0.4, -2.72, 1.1, 0.6, 0.35, xrayRgb || [0.74, 0.48, 1.0], alpha, Math.max(xrayEm, 0.95), 0.8);
    } else if (e.agid === "sifa") {
      // Bright white styled hair + emerald hairband
      drawBoxPart(0, 2.2, 0.4, 5.8, 2.6, 5.8, hdCol, alpha, xrayEm, 0.25);
      drawBoxPart(0, 1.5, -2.5, 5.6, 0.7, 0.6, xrayRgb || [0.30, 0.88, 0.62], alpha, Math.max(xrayEm, 0.5), 0.4);
    } else if (e.agid === "kuyruk") {
      // Sleek hair + dynamic ponytail block
      drawBoxPart(0, 2.1, 0.4, 5.7, 2.6, 5.7, hdCol, alpha, xrayEm, 0.3);
      pushM();
      mat4Translate(M_MODEL, 0, 0.8, 3.6);
      mat4RotateX(M_MODEL, 0.25 + Math.sin(ph) * 0.12 * sw);
      drawBoxPart(0, -3.2, 0.6, 2.2, 6.8, 2.2, hdCol, alpha, xrayEm, 0.3);
      popM();
    } else {
      // Perde: high dark collar + tactical cap
      drawBoxPart(0, 2.2, 0.3, 5.8, 2.5, 5.8, hdCol, alpha, xrayEm, 0.28);
      drawBoxPart(0, 1.4, -3.3, 5.0, 0.6, 2.0, hdCol, alpha, xrayEm, 0.28);
      drawBoxPart(0, -2.3, 0.4, 6.8, 2.4, 6.0, topCol, alpha, xrayEm, 0.25);
    }

    // Standard dark eyes for agents without full visors/hoods
    if (e.agid !== "radar" && e.agid !== "hayalet" && e.agid !== "volt" && e.agid !== "kale" && !isXrayPass) {
      drawBoxPart(-1.15, 0.4, -2.65, 0.72, 0.55, 0.2, [0.08, 0.09, 0.12], alpha, 0, 0.3);
      drawBoxPart(1.15, 0.4, -2.65, 0.72, 0.55, 0.2, [0.08, 0.09, 0.12], alpha, 0, 0.3);
    }
    popM();

    // --- Articulated Arms + Held 3D Weapon ---
    var rShX = torsoW * 0.5 + 1.5;
    var lShX = -rShX;
    var wid = e.activeSlot === 3 ? "knife" : (e.wp && e.wp.id) || e.primary || e.sidearm || "classic";
    var wSkin = !isXrayPass && CFG.skinOf && wid !== "knife" ? CFG.skinOf(wid, e.eq) : null;

    // Right arm aiming forward
    pushM();
    mat4Translate(M_MODEL, rShX, shY - 0.8 * zS, 0);
    mat4RotateX(M_MODEL, clamp(e.pit || 0, -0.55, 0.55) * 0.65);
    drawBoxPart(0, -1.6 * zS, -2.6, 2.5, 2.6, 5.6, topCol, alpha, xrayEm, 0.22);
    drawBoxPart(-0.9, -1.8 * zS, -6.4, 2.2, 2.2, 4.4, topCol, alpha, xrayEm, 0.22);
    drawBoxPart(-1.1, -1.8 * zS, -8.8, 2.0, 2.0, 2.0, skCol, alpha, xrayEm, 0.15);

    // Held 3D Weapon scaled for world proportions
    pushM();
    mat4Translate(M_MODEL, -1.2, -1.0 * zS, -9.4);
    mat4Scale(M_MODEL, 0.88, 0.88, 0.88);
    var muzzleLocalZ = drawWeaponAssembly(wid, wSkin, alpha, xrayRgb, xrayEm);

    // World muzzle flash starburst when firing
    if (!isXrayPass && e.mf > 0 && wid !== "knife") {
      var mScale = 2.6 + Math.sin(tm * 90) * 0.5;
      pushM();
      mat4Translate(M_MODEL, 0, 0.35, muzzleLocalZ - 0.8);
      mat4RotateZ(M_MODEL, tm * 25 + e.x);
      drawBoxPart(0, 0, 0, mScale * 1.4, mScale * 0.38, mScale * 0.38, [1.0, 0.94, 0.68], 1, 1.0, 0);
      drawBoxPart(0, 0, 0, mScale * 0.38, mScale * 1.4, mScale * 0.38, [1.0, 0.86, 0.45], 1, 1.0, 0);
      drawBoxPart(0, 0, 0, mScale * 0.72, mScale * 0.72, mScale * 1.5, [1.0, 1.0, 0.92], 1, 1.0, 0);
      popM();
    }
    popM();
    popM();

    // Left arm supporting rifle foregrip or swinging with walk
    var twoHand = wid !== "knife" && wid !== "classic" && wid !== "frenzy" && wid !== "ghost" && wid !== "sheriff";
    pushM();
    mat4Translate(M_MODEL, lShX, shY - 0.8 * zS, 0);
    if (twoHand) {
      mat4RotateX(M_MODEL, clamp(e.pit || 0, -0.55, 0.55) * 0.65);
      mat4RotateY(M_MODEL, -0.45);
      drawBoxPart(0, -1.8 * zS, -3.0, 2.4, 2.5, 5.8, topCol, alpha, xrayEm, 0.22);
      drawBoxPart(1.6, -2.0 * zS, -7.2, 2.1, 2.1, 4.6, topCol, alpha, xrayEm, 0.22);
      drawBoxPart(2.2, -1.9 * zS, -9.6, 1.9, 1.9, 1.9, skCol, alpha, xrayEm, 0.15);
    } else {
      mat4RotateX(M_MODEL, -legSwing * 0.75);
      drawBoxPart(0, -3.8 * zS, 0, 2.4, 7.6 * zS, 2.5, topCol, alpha, xrayEm, 0.22);
      drawBoxPart(0, -7.8 * zS, 0, 2.0, 2.0, 2.0, skCol, alpha, xrayEm, 0.15);
    }
    popM();
  }

  // --- True 3D First-Person Weapon Viewmodel ---

  function drawViewmodel(cam, opts, tl, aspect) {
    if (!cam || opts.scoped) return;
    var CFG = TS.CFG || {};
    var isKnife = TS.Sim && TS.Sim.isKnife ? TS.Sim.isKnife(cam) : cam.activeSlot === 3;
    var aw = TS.Sim && TS.Sim.activeWeapon ? TS.Sim.activeWeapon(cam) : null;
    var wid = isKnife || !aw ? "knife" : aw.id;
    var skin = null;
    if (!isKnife && aw) {
      if (typeof opts.skinOf === "function") {
        skin = opts.skinOf(aw.id);
      } else if (CFG.skinOf) {
        skin = CFG.skinOf(aw.id, cam.eq || (TS.PROF && TS.PROF.eq));
      }
    }

    // Clear depth buffer so viewmodel never clips into world geometry
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);

    // Dedicated 62-degree perspective matrix for crisp FPS gun framing
    mat4Perspective(M_VM_PROJ, (62 * Math.PI) / 180, aspect, 0.4, 160);
    gl.useProgram(litProg.prog);
    gl.uniformMatrix4fv(litProg.u.uProj, false, M_VM_PROJ);
    gl.uniformMatrix4fv(litProg.u.uView, false, M_IDENT);
    gl.uniform3f(litProg.u.uCamPos, 0, 0, 0);
    // Disable atmospheric fog on the first-person viewmodel
    gl.uniform1f(litProg.u.uFogNear, 9999);
    gl.uniform1f(litProg.u.uFogFar, 19999);

    // Transform world sun direction into camera view space so weapon catches real directional sun!
    var sd = tl.sunDir;
    var vsx = M_VIEW[0] * sd[0] + M_VIEW[4] * sd[1] + M_VIEW[8] * sd[2];
    var vsy = M_VIEW[1] * sd[0] + M_VIEW[5] * sd[1] + M_VIEW[9] * sd[2];
    var vsz = M_VIEW[2] * sd[0] + M_VIEW[6] * sd[1] + M_VIEW[10] * sd[2];
    gl.uniform3f(litProg.u.uSunDir, vsx, vsy, vsz);
    gl.uniform3f(litProg.u.uSunCol, tl.sunCol[0] * 1.05, tl.sunCol[1] * 1.05, tl.sunCol[2] * 1.05);
    gl.uniform3f(litProg.u.uSkyCol, tl.skyCol[0] * 1.15, tl.skyCol[1] * 1.15, tl.skyCol[2] * 1.15);
    gl.uniform3f(litProg.u.uGroundCol, tl.groundCol[0] * 1.25, tl.groundCol[1] * 1.25, tl.groundCol[2] * 1.25);

    // Local muzzle flash point light illuminating the weapon barrel & hands!
    if (!isKnife && cam.mf > 0) {
      LIGHT_POS_ARR[0] = 2.6; LIGHT_POS_ARR[1] = -1.8; LIGHT_POS_ARR[2] = -12.5;
      LIGHT_COL_ARR[0] = 2.4; LIGHT_COL_ARR[1] = 1.85; LIGHT_COL_ARR[2] = 0.85;
      gl.uniform1i(litProg.u.uLightCount, 1);
      gl.uniform3fv(litProg.u.uLightPos, LIGHT_POS_ARR);
      gl.uniform3fv(litProg.u.uLightCol, LIGHT_COL_ARR);
    } else {
      gl.uniform1i(litProg.u.uLightCount, 0);
    }

    var bob = cam.bob || 0;
    var vk = cam.vk || 0;
    var kick = cam.kick || 0;
    var swayX = clamp(opts.swayX || 0, -1.5, 1.5);
    var swayY = clamp(opts.swayY || 0, -1.5, 1.5);

    var bobX = Math.sin(bob) * 0.22;
    var bobY = Math.abs(Math.cos(bob)) * 0.18;

    // Reload dip & roll
    var rlY = 0, rlRoll = 0, rlPitch = 0;
    if (!isKnife && aw && cam.rl > 0) {
      var rf = Math.sin(clamp((aw.rl - cam.rl) / Math.max(0.01, aw.rl), 0, 1) * Math.PI);
      rlY = -2.6 * rf;
      rlRoll = 0.62 * rf;
      rlPitch = -0.38 * rf;
    }

    // Knife slash arc (light sweep vs heavy thrust)
    var ktX = 0, ktY = 0, ktZ = 0, ktYaw = 0, ktPitch = 0, ktRoll = 0;
    if (isKnife && cam.kt > 0) {
      var sl = Math.sin(clamp(1 - cam.kt / 0.3, 0, 1) * Math.PI);
      if (cam.kh) {
        ktX = -2.6 * sl;
        ktY = 0.7 * sl;
        ktZ = -3.4 * sl;
        ktPitch = -0.45 * sl;
        ktRoll = 0.55 * sl;
      } else {
        ktX = -4.6 * sl;
        ktY = -0.5 * sl;
        ktZ = -1.8 * sl;
        ktYaw = 0.95 * sl;
        ktRoll = 0.82 * sl;
      }
    }

    var isPistol = wid === "classic" || wid === "frenzy" || wid === "ghost" || wid === "sheriff";
    var baseX = isKnife ? 3.2 : isPistol ? 3.1 : 3.45;
    var baseY = isKnife ? -2.9 : isPistol ? -2.8 : -3.05;
    var baseZ = isKnife ? -6.6 : isPistol ? -6.4 : -7.6;

    gl.bindTexture(gl.TEXTURE_2D, whiteTex);
    mat4Identity(M_MODEL);
    mat4Translate(
      M_MODEL,
      baseX + bobX - swayX * 0.45 + ktX,
      baseY - bobY - swayY * 0.35 + rlY - vk * 0.25 + ktY,
      baseZ + vk * 1.15 + kick * 2.2 + ktZ
    );
    mat4RotateY(M_MODEL, 0.065 - swayX * 0.06 + ktYaw);
    mat4RotateX(M_MODEL, vk * 0.14 + kick * 0.45 + rlPitch + ktPitch - swayY * 0.05);
    mat4RotateZ(M_MODEL, -0.04 + rlRoll + ktRoll + swayX * 0.05);

    var muzzleZ = drawWeaponAssembly(wid, skin, 1.0, null, 0);

    // Helper to connect a 3D forearm cleanly from hand point (x1,y1,z1) to shoulder/elbow (x2,y2,z2)
    function drawArmSegment(x1, y1, z1, x2, y2, z2, w, h, col) {
      var dx = x2 - x1, dy = y2 - y1, dz = z2 - z1;
      var len = Math.hypot(dx, dy, dz);
      if (len < 0.01) return;
      var horiz = Math.hypot(dx, dz) || 0.001;
      pushM();
      mat4Translate(M_MODEL, (x1 + x2) * 0.5, (y1 + y2) * 0.5, (z1 + z2) * 0.5);
      mat4RotateY(M_MODEL, Math.atan2(dx, dz));
      mat4RotateX(M_MODEL, -Math.atan2(dy, horiz));
      drawBoxPart(0, 0, 0, w, h, len, col, 1, 0, 0.18);
      popM();
    }

    // Tactical gloved hands & forearms gripping the weapon
    var P = (CFG.CHAR_PAL && CFG.CHAR_PAL[cam.agid]) || { top: "#3b4452", sk: "#d9a679" };
    var sleeveCol = shadeRgb(hexToRgb(P.top), 0.78);
    var cuffCol = [0.14, 0.16, 0.20];
    var gloveCol = [0.16, 0.18, 0.22];
    var fingerCol = [0.24, 0.27, 0.32];

    // Right hand on pistol grip + seamless right forearm to off-screen right shoulder
    var rhX = 0.08, rhY = isKnife ? -0.35 : -1.55, rhZ = isKnife ? 1.4 : 0.75;
    drawBoxPart(rhX, rhY, rhZ, 1.18, 1.12, 1.35, gloveCol, 1, 0, 0.24);
    drawBoxPart(rhX + 0.06, rhY - 0.08, rhZ - 0.48, 1.16, 0.82, 0.62, fingerCol, 1, 0, 0.22);
    drawArmSegment(rhX + 0.15, rhY - 0.15, rhZ + 0.45, rhX + 1.1, rhY - 0.75, rhZ + 1.9, 1.28, 1.22, cuffCol);
    drawArmSegment(rhX + 1.0, rhY - 0.70, rhZ + 1.8, rhX + 3.8, rhY - 3.6, rhZ + 7.6, 1.56, 1.52, sleeveCol);

    // Left support hand & seamless left forearm for rifles/SMGs/snipers
    if (!isKnife && !isPistol) {
      var foreZ = wid === "operator" ? -4.8 : -3.8;
      var lhX = -0.32, lhY = -0.82, lhZ = foreZ;
      drawBoxPart(lhX, lhY, lhZ, 1.24, 1.04, 1.52, gloveCol, 1, 0, 0.24);
      drawBoxPart(lhX - 0.05, lhY + 0.12, lhZ - 0.35, 1.28, 0.65, 0.78, fingerCol, 1, 0, 0.22);
      drawArmSegment(lhX - 0.25, lhY - 0.20, lhZ + 0.45, lhX - 1.4, lhY - 0.95, lhZ + 2.0, 1.24, 1.18, cuffCol);
      drawArmSegment(lhX - 1.3, lhY - 0.90, lhZ + 1.9, lhX - 6.4, lhY - 4.4, lhZ + 8.6, 1.54, 1.48, sleeveCol);
    }

    // 3D Muzzle Flash Starburst in Viewmodel Space
    if (!isKnife && cam.mf > 0) {
      var tm = (opts.R && opts.R.tm) || 0;
      var sc = 1.85 + Math.sin(tm * 120) * 0.3;
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.depthMask(false);
      pushM();
      mat4Translate(M_MODEL, 0, 0.32, muzzleZ - 0.55);
      mat4RotateZ(M_MODEL, tm * 37.0);
      drawBoxPart(0, 0, 0, sc * 1.65, sc * 0.24, sc * 0.24, [1.0, 0.76, 0.28], 0.85, 1.0, 0);
      drawBoxPart(0, 0, 0, sc * 0.24, sc * 1.65, sc * 0.24, [1.0, 0.68, 0.22], 0.85, 1.0, 0);
      mat4RotateZ(M_MODEL, Math.PI * 0.25);
      drawBoxPart(0, 0, 0, sc * 1.15, sc * 0.20, sc * 0.20, [1.0, 0.56, 0.16], 0.72, 1.0, 0);
      drawBoxPart(0, 0, 0, sc * 0.20, sc * 1.15, sc * 0.20, [1.0, 0.56, 0.16], 0.72, 1.0, 0);
      drawBoxPart(0, 0, 0, sc * 0.48, sc * 0.48, sc * 1.45, [1.0, 0.98, 0.86], 0.96, 1.0, 0);
      popM();
      gl.depthMask(true);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.BLEND);
    }
  }

  // --- 3D World Props & Tactical Objects (Spike, Drops, Turrets, Traps, Tracers, Decals, Particles) ---

  function drawSpike3D(sp, isDropped, tm) {
    if (!sp) return;
    var on = !isDropped && !!sp.on;
    var tt = sp.t || 40;
    var freq = isDropped ? 5.5 : tt < 10 ? 18 : tt < 20 ? 10 : 6;
    var pulse = 0.5 + 0.5 * Math.sin(tm * freq);
    var coreCol = isDropped
      ? mixRgb([0.30, 0.83, 0.60], [1.0, 0.82, 0.25], pulse)
      : on
        ? mixRgb([0.48, 0.14, 0.18], [1.0, 0.27, 0.33], pulse)
        : [0.31, 0.83, 0.60];

    gl.bindTexture(gl.TEXTURE_2D, whiteTex);
    mat4Identity(M_MODEL);
    mat4Translate(M_MODEL, sp.x, 0, sp.y);
    if (isDropped) {
      mat4RotateY(M_MODEL, tm * 0.6);
    }

    // Core cylinder + metallic collar bands + glowing core
    drawCylPart(0, 4.6, 0, 7.2, 8.4, 7.2, [0.22, 0.25, 0.29], 1, 0, 0.58, 0);
    drawCylPart(0, 2.4, 0, 8.0, 1.5, 8.0, [0.11, 0.13, 0.16], 1, 0, 0.45, 0);
    drawCylPart(0, 6.2, 0, 7.8, 1.8, 7.8, coreCol, 1, 0.72 + pulse * 0.28, 0.75, 0);
    // Upper dome & glowing top crystal
    drawCylPart(0, 9.4, 0, 5.4, 2.2, 5.4, [0.30, 0.34, 0.40], 1, 0, 0.62, 0);
    drawCylPart(0, 11.4, 0, 3.0, 2.4, 3.0, coreCol, 1, 0.85, 0.8, 0);
    // Vertical antenna
    drawBoxPart(0, 14.0, 0, 0.55, 3.8, 0.55, [0.62, 0.68, 0.75], 1, 0, 0.8);

    // 3 splayed tripod anchor legs
    for (var k = 0; k < 3; k++) {
      pushM();
      mat4RotateY(M_MODEL, k * 2.0944 + 0.5);
      mat4Translate(M_MODEL, 0, 1.4, 4.8);
      mat4RotateX(M_MODEL, 0.35);
      drawBoxPart(0, 0, 0, 1.8, 1.6, 4.8, [0.15, 0.18, 0.22], 1, 0, 0.45);
      popM();
    }

    // Translucent pulsing gold vertical beacon beam for Dropped Spike
    if (isDropped) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);

      var bRad = 2.6 + pulse * 1.1;
      drawCylPart(0, 30.0, 0, bRad, 58.0, bRad, [1.0, 0.82, 0.25], 0.16 + pulse * 0.14, 1.0, 0, 0);
      // Glowing floor ring
      var rSize = 14.0 + pulse * 4.0;
      pushM();
      mat4Translate(M_MODEL, 0, 0.25, 0);
      mat4Scale(M_MODEL, rSize, 1, rSize);
      drawUnit(unitQuad, 1.0, 0.82, 0.25, 0.26 + pulse * 0.20, 1.0, 0);
      popM();

      gl.enable(gl.CULL_FACE);
      gl.depthMask(true);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.BLEND);
    }
  }

  function drawDrops3D(drops, tm) {
    if (!drops || !drops.length) return;
    var CFG = TS.CFG || {};
    var WC = CFG.WEAPON_COLORS || {};

    gl.bindTexture(gl.TEXTURE_2D, whiteTex);
    for (var i = 0; i < drops.length; i++) {
      var d = drops[i];
      var wid = d.wid || d.w || (d.wp && d.wp.id) || d.id;
      if (!wid) continue;
      var bob = Math.sin(tm * 3.2 + i * 1.7) * 1.1;
      var col = hexToRgb(WC[wid] || "#ffd23f");

      // Hovering & rotating 3D weapon
      mat4Identity(M_MODEL);
      mat4Translate(M_MODEL, d.x, 4.2 + bob, d.y);
      mat4RotateY(M_MODEL, tm * 1.45 + i * 0.9);
      mat4RotateZ(M_MODEL, 0.22);
      mat4Scale(M_MODEL, 0.95, 0.95, 0.95);
      drawWeaponAssembly(wid, d.sk || null, 1.0, null, 0);

      // Subtle glowing ground ring
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.depthMask(false);
      mat4Identity(M_MODEL);
      mat4Translate(M_MODEL, d.x, 0.22, d.y);
      var ringS = 11.0 + Math.sin(tm * 4.5 + i) * 1.8;
      mat4Scale(M_MODEL, ringS, 1, ringS);
      drawUnit(unitQuad, col[0], col[1], col[2], 0.24, 0.9, 0);
      gl.depthMask(true);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.BLEND);
    }
  }

  function drawTurrets3D(turrets, viewerTeam, ST, tm) {
    if (!turrets || !turrets.length) return;
    gl.bindTexture(gl.TEXTURE_2D, whiteTex);
    for (var i = 0; i < turrets.length; i++) {
      var q = turrets[i];
      var tc = hexToRgb(q.team === viewerTeam ? (ST.ally || "#4aa3df") : (ST.enemy || "#ff4655"));
      var sweep = Math.sin(tm * 1.8 + i * 2.1) * 0.7;

      mat4Identity(M_MODEL);
      mat4Translate(M_MODEL, q.x, 0, q.y);
      // Tripod legs
      for (var k = 0; k < 3; k++) {
        pushM();
        mat4RotateY(M_MODEL, k * 2.0944);
        mat4Translate(M_MODEL, 0, 4.0, 3.2);
        mat4RotateX(M_MODEL, 0.42);
        drawBoxPart(0, 0, 0, 1.2, 9.2, 1.2, [0.22, 0.25, 0.30], 1, 0, 0.45);
        popM();
      }
      // Pedestal
      drawCylPart(0, 8.2, 0, 3.6, 2.4, 3.6, [0.18, 0.21, 0.25], 1, 0, 0.5, 0);
      // Rotating turret head + twin barrels + glowing eye
      mat4Translate(M_MODEL, 0, 11.2, 0);
      mat4RotateY(M_MODEL, sweep);
      drawBoxPart(0, 0, 0, 5.6, 4.2, 6.4, [0.30, 0.35, 0.42], 1, 0, 0.55);
      drawBoxPart(0, 1.8, 0, 5.8, 0.9, 5.8, tc, 1, 0.45, 0.6);
      drawCylPart(-1.4, -0.3, -5.0, 0.75, 4.8, 0.75, [0.16, 0.18, 0.22], 1, 0, 0.7, Math.PI * 0.5);
      drawCylPart(1.4, -0.3, -5.0, 0.75, 4.8, 0.75, [0.16, 0.18, 0.22], 1, 0, 0.7, Math.PI * 0.5);
      drawBoxPart(0, 0.4, -3.35, 2.2, 1.1, 0.4, tc, 1, 0.95, 0.8);
    }
  }

  function drawTraps3D(traps, viewerTeam, ST, tm) {
    if (!traps || !traps.length) return;
    var pulse = 0.65 + 0.35 * Math.sin(tm * 9.0);
    gl.bindTexture(gl.TEXTURE_2D, whiteTex);
    for (var i = 0; i < traps.length; i++) {
      var tr = traps[i];
      var tc = hexToRgb(tr.team === viewerTeam ? (ST.ally || "#4aa3df") : (ST.enemy || "#ff4655"));
      mat4Identity(M_MODEL);
      mat4Translate(M_MODEL, tr.x, 0, tr.y);
      mat4RotateY(M_MODEL, (i * 1.17) % Math.PI);
      // Two anchored tripwire posts
      drawCylPart(-6.5, 3.0, 0, 1.4, 6.0, 1.4, [0.22, 0.24, 0.28], 1, 0, 0.5, 0);
      drawCylPart(6.5, 3.0, 0, 1.4, 6.0, 1.4, [0.22, 0.24, 0.28], 1, 0, 0.5, 0);
      drawBoxPart(-6.5, 5.6, 0, 1.8, 1.2, 1.8, tc, 1, 0.85, 0.6);
      drawBoxPart(6.5, 5.6, 0, 1.8, 1.2, 1.8, tc, 1, 0.85, 0.6);
      // Glowing laser wire
      drawBoxPart(0, 5.2, 0, 13.0, 0.38, 0.38, [1.0, 0.28, 0.32], 1, 0.85 * pulse + 0.15, 0);
    }
  }

  function drawDecals3D(decals, camPos) {
    if (!decals || !decals.length) return;
    gl.bindTexture(gl.TEXTURE_2D, whiteTex);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    for (var i = 0; i < decals.length; i++) {
      var dec = decals[i];
      var wx = dec.x;
      var wy = dec.z !== undefined ? dec.z : 18;
      var wz = dec.y;
      var fade = dec.t !== undefined && dec.t < 1.5 ? clamp(dec.t / 1.5, 0, 1) : 1;
      if (fade < 0.03) continue;

      // Offset slightly toward camera so bullet holes never z-fight with walls/crates
      var vx = camPos[0] - wx;
      var vy = camPos[1] - wy;
      var vz = camPos[2] - wz;
      var vl = Math.hypot(vx, vy, vz) || 1;
      wx += (vx / vl) * 0.45;
      wy += (vy / vl) * 0.45;
      wz += (vz / vl) * 0.45;

      mat4Identity(M_MODEL);
      mat4Translate(M_MODEL, wx, wy, wz);
      mat4Scale(M_MODEL, 1.45, 1.45, 1.45);
      drawUnit(unitBox, 0.08, 0.09, 0.11, 0.88 * fade, 0.05, 0);
    }

    gl.enable(gl.CULL_FACE);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  function drawTracers3D(tracers, viewerTeam, ST) {
    if (!tracers || !tracers.length) return;
    gl.bindTexture(gl.TEXTURE_2D, whiteTex);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);

    for (var i = 0; i < tracers.length; i++) {
      var tr = tracers[i];
      var x1 = tr.x, y1 = tr.z1 !== undefined ? tr.z1 : 20, z1 = tr.y;
      var x2 = tr.x2, y2 = tr.z2 !== undefined ? tr.z2 : 20, z2 = tr.y2;
      var dx = x2 - x1, dy = y2 - y1, dz = z2 - z1;
      var len = Math.hypot(dx, dy, dz);
      if (len < 1) continue;

      var mx = (x1 + x2) * 0.5;
      var my = (y1 + y2) * 0.5;
      var mz = (z1 + z2) * 0.5;
      var horiz = Math.hypot(dx, dz) || 0.001;
      var yaw = Math.atan2(dx, dz);
      var pitch = -Math.atan2(dy, horiz);

      var col = tr.h
        ? [1.0, 0.94, 0.62]
        : (tr.m === viewerTeam ? hexToRgb(ST.ally || "#4aa3df") : [1.0, 0.42, 0.36]);
      var alpha = clamp((tr.t || 0.06) * 14, 0.25, 0.95);
      var thick = tr.h ? 0.52 : 0.44;

      mat4Identity(M_MODEL);
      mat4Translate(M_MODEL, mx, my, mz);
      mat4RotateY(M_MODEL, yaw);
      mat4RotateX(M_MODEL, pitch);
      mat4Scale(M_MODEL, thick, thick, len);
      drawUnit(unitBox, col[0], col[1], col[2], alpha, 1.0, 0);
    }

    gl.depthMask(true);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.BLEND);
  }

  function drawParticles3D(particles) {
    if (!particles || !particles.length) return;
    gl.bindTexture(gl.TEXTURE_2D, whiteTex);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);

    for (var i = 0; i < particles.length; i++) {
      var pt = particles[i];
      var alpha = pt.t !== undefined ? clamp(pt.t * 3.5, 0, 1) : 0.9;
      if (alpha < 0.04) continue;
      var sz = (pt.size || pt.r || 1.8) * 0.72;
      var col = hexToRgb(pt.col || pt.c || "#ffe08a");
      var isBlood = (pt.col === "#d92b3a");

      mat4Identity(M_MODEL);
      mat4Translate(M_MODEL, pt.x, pt.z !== undefined ? pt.z : 14, pt.y);
      mat4RotateY(M_MODEL, i * 1.3 + (pt.t || 0) * 8);
      mat4RotateX(M_MODEL, i * 0.7 + (pt.t || 0) * 6);
      mat4Scale(M_MODEL, sz, sz, sz);
      drawUnit(unitBox, col[0], col[1], col[2], alpha, isBlood ? 0.2 : 0.95, 0.2);
    }

    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  // --- Soft Volumetric 3D Smokes, Poison Clouds, Blasts & Flashes ---

  function drawBillboardsFX(R, camPos, camRight, camUp, tl, tm) {
    var puffs = [];

    // Helper to push 8 volumetric soft smoke/poison cloud puffs per emitter
    function emitVolumetric(list, isPoison) {
      if (!list || !list.length) return;
      var offsets = [
        [-0.36, 0.26, -0.24, 1.05, 0.80, 0.2],
        [ 0.36, 0.24,  0.22, 1.02, 0.82, 1.5],
        [-0.22, 0.30,  0.34, 1.08, 0.86, 2.7],
        [ 0.28, 0.32, -0.32, 1.04, 0.88, 3.9],
        [ 0.00, 0.42,  0.00, 1.24, 0.95, 0.9],
        [-0.26, 0.66,  0.14, 1.00, 1.02, 4.8],
        [ 0.26, 0.68, -0.14, 0.98, 1.04, 5.6],
        [ 0.00, 0.82,  0.02, 1.04, 1.10, 2.1]
      ];
      for (var i = 0; i < list.length; i++) {
        var s = list[i];
        var rad = s.r || 42;
        var fade = s.t !== undefined && s.t < 1.2 ? clamp(s.t / 1.2, 0, 1) : 1.0;
        var seed = ((s.x | 0) * 19 + (s.y | 0) * 31) & 255;
        for (var k = 0; k < offsets.length; k++) {
          var of = offsets[k];
          var driftX = Math.sin(tm * 0.75 + of[5] + seed * 0.05) * rad * 0.08;
          var driftZ = Math.cos(tm * 0.65 + of[5] + seed * 0.04) * rad * 0.08;
          var driftY = Math.sin(tm * 0.55 + of[5] * 1.3) * rad * 0.04;
          var wx = s.x + of[0] * rad + driftX;
          var wy = Math.max(rad * 0.35, of[1] * rad * 1.15 + driftY);
          var wz = s.y + of[2] * rad + driftZ;
          var d2 = (wx - camPos[0]) * (wx - camPos[0]) + (wy - camPos[1]) * (wy - camPos[1]) + (wz - camPos[2]) * (wz - camPos[2]);
          var sh = of[4];
          var col;
          if (isPoison) {
            col = [0.22 * sh, 0.84 * sh, 0.36 * sh, 0.62 * fade];
          } else {
            // Subtle sky/fog tint on smoke clouds so they blend into lighting
            var sr = (0.76 + tl.skyCol[0] * 0.18) * sh;
            var sg = (0.79 + tl.skyCol[1] * 0.18) * sh;
            var sb = (0.83 + tl.skyCol[2] * 0.18) * sh;
            col = [clamp(sr, 0, 1), clamp(sg, 0, 1), clamp(sb, 0, 1), 0.78 * fade];
          }
          puffs.push({
            x: wx, y: wy, z: wz,
            size: rad * 1.28 * of[3],
            rot: tm * (k & 1 ? 0.18 : -0.14) + of[5],
            col: col,
            tex: smokeTex,
            additive: false,
            d2: d2
          });
        }
      }
    }

    emitVolumetric(R.smokes, false);
    emitVolumetric(R.clouds, true);

    if (R.blasts && R.blasts.length) {
      for (var bi = 0; bi < R.blasts.length; bi++) {
        var bl = R.blasts[bi];
        var bCol = parseRgbaStr(bl.col, [1, 0.72, 0.32, 0.85]);
        var bx = bl.x, by = 18, bz = bl.y;
        var bd2 = (bx - camPos[0]) * (bx - camPos[0]) + (by - camPos[1]) * (by - camPos[1]) + (bz - camPos[2]) * (bz - camPos[2]);
        puffs.push({
          x: bx, y: by, z: bz,
          size: (bl.r || 40) * 1.95,
          rot: tm * 3.5 + bi,
          col: [bCol[0], bCol[1], bCol[2], clamp((bl.t || 0.2) * 3.0, 0.2, 0.95)],
          tex: flareTex,
          additive: true,
          d2: bd2
        });
      }
    }

    if (R.flashes && R.flashes.length) {
      for (var fi = 0; fi < R.flashes.length; fi++) {
        var fl = R.flashes[fi];
        var fx = fl.x, fy = 22, fz = fl.y;
        var fd2 = (fx - camPos[0]) * (fx - camPos[0]) + (fy - camPos[1]) * (fy - camPos[1]) + (fz - camPos[2]) * (fz - camPos[2]);
        puffs.push({
          x: fx, y: fy, z: fz,
          size: 46,
          rot: tm * 7.0 + fi,
          col: [1.0, 0.98, 0.86, 0.95],
          tex: flareTex,
          additive: true,
          d2: fd2
        });
      }
    }

    // Subtle soft glowing coronas on nearby street lamps
    if (baked && baked.lamps && baked.lamps.length) {
      var lCol = tl.lampCol;
      for (var li = 0; li < baked.lamps.length; li++) {
        var lp = baked.lamps[li];
        var ld2 = (lp[0] - camPos[0]) * (lp[0] - camPos[0]) + (lp[1] - camPos[1]) * (lp[1] - camPos[1]) + (lp[2] - camPos[2]) * (lp[2] - camPos[2]);
        if (ld2 > 420 * 420) continue;
        puffs.push({
          x: lp[0], y: lp[1] + 4.2, z: lp[2],
          size: 22,
          rot: 0,
          col: [clamp(lCol[0], 0, 1), clamp(lCol[1], 0, 1), clamp(lCol[2], 0, 1), 0.34],
          tex: flareTex,
          additive: true,
          d2: ld2
        });
      }
    }

    if (!puffs.length) return;

    // Sort back-to-front by squared distance to camera
    puffs.sort(function (a, b) { return b.d2 - a.d2; });

    gl.useProgram(fxProg.prog);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.disable(gl.CULL_FACE);

    gl.uniformMatrix4fv(fxProg.u.uProj, false, M_PROJ);
    gl.uniformMatrix4fv(fxProg.u.uView, false, M_VIEW);
    gl.uniform3f(fxProg.u.uRight, camRight[0], camRight[1], camRight[2]);
    gl.uniform3f(fxProg.u.uUp, camUp[0], camUp[1], camUp[2]);
    gl.uniform3f(fxProg.u.uFogCol, tl.fogCol[0], tl.fogCol[1], tl.fogCol[2]);
    gl.uniform1f(fxProg.u.uFogNear, tl.fogNear);
    gl.uniform1f(fxProg.u.uFogFar, tl.fogFar);
    gl.uniform3f(fxProg.u.uCamPos, camPos[0], camPos[1], camPos[2]);
    gl.uniform1i(fxProg.u.uTex, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, fxVbo);
    gl.enableVertexAttribArray(fxProg.a.aCorner);
    gl.vertexAttribPointer(fxProg.a.aCorner, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(fxProg.a.aUV);
    gl.vertexAttribPointer(fxProg.a.aUV, 2, gl.FLOAT, false, 16, 8);

    var curTex = null;
    var curAdd = null;
    for (var j = 0; j < puffs.length; j++) {
      var pf = puffs[j];
      if (pf.tex !== curTex) {
        gl.bindTexture(gl.TEXTURE_2D, pf.tex);
        curTex = pf.tex;
      }
      if (pf.additive !== curAdd) {
        if (pf.additive) gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        curAdd = pf.additive;
      }
      gl.uniform3f(fxProg.u.uCenter, pf.x, pf.y, pf.z);
      gl.uniform2f(fxProg.u.uSize, pf.size, pf.size);
      gl.uniform1f(fxProg.u.uRot, pf.rot);
      gl.uniform4f(fxProg.u.uColor, pf.col[0], pf.col[1], pf.col[2], pf.col[3]);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    gl.enable(gl.CULL_FACE);
    gl.depthMask(true);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.BLEND);
  }

  // --- Dynamic Point Lights Gatherer (Up to 10 active lights) ---

  function gatherPointLights(cam, R, tl, tm) {
    var count = 0;

    function addLight(x, y, z, r, g, b) {
      if (count >= 10) return;
      var idx = count * 3;
      LIGHT_POS_ARR[idx] = x;
      LIGHT_POS_ARR[idx + 1] = y;
      LIGHT_POS_ARR[idx + 2] = z;
      LIGHT_COL_ARR[idx] = r;
      LIGHT_COL_ARR[idx + 1] = g;
      LIGHT_COL_ARR[idx + 2] = b;
      count++;
    }

    // 1. Player muzzle flash dynamic light
    if (cam && cam.mf > 0) {
      var a = cam.a || 0;
      addLight(
        cam.x + Math.cos(a) * 14,
        (cam.eye !== undefined ? cam.eye : 22) + (cam.z || 0) - 2,
        cam.y + Math.sin(a) * 14,
        2.2, 1.65, 0.72
      );
    }

    // 2. Planted or dropped Spike pulsing light
    if (R.spike) {
      var pulse = 0.55 + 0.45 * Math.sin(tm * ((R.spike.t || 40) < 10 ? 18 : 8));
      if (R.spike.on) addLight(R.spike.x, 12, R.spike.y, 2.0 * pulse, 0.25 * pulse, 0.30 * pulse);
      else addLight(R.spike.x, 12, R.spike.y, 0.4, 1.5, 0.95);
    } else if (R.droppedSpike) {
      var dp = 0.6 + 0.4 * Math.sin(tm * 5.5);
      addLight(R.droppedSpike.x, 10, R.droppedSpike.y, 1.5 * dp, 1.2 * dp, 0.35 * dp);
    }

    // 3. Active blasts / flashes
    if (R.blasts) {
      for (var bi = 0; bi < R.blasts.length && count < 5; bi++) {
        var bl = R.blasts[bi];
        var bc = parseRgbaStr(bl.col, [1, 0.68, 0.28, 1]);
        addLight(bl.x, 20, bl.y, bc[0] * 2.6, bc[1] * 2.6, bc[2] * 2.6);
      }
    }

    // 4. Firing enemies muzzle flash light
    if (R.e) {
      for (var ei = 0; ei < R.e.length && count < 6; ei++) {
        var ent = R.e[ei];
        if (ent !== cam && ent.hp > 0 && ent.mf > 0) {
          addLight(ent.x, (ent.eye || 22) + (ent.z || 0), ent.y, 1.8, 1.35, 0.65);
        }
      }
    }

    // 5. Closest street lamps around the camera
    if (baked && baked.lamps && baked.lamps.length && count < 10) {
      var cx = cam ? cam.x : 0;
      var cz = cam ? cam.y : 0;
      var cands = [];
      for (var li = 0; li < baked.lamps.length; li++) {
        var lp = baked.lamps[li];
        var d2 = (lp[0] - cx) * (lp[0] - cx) + (lp[2] - cz) * (lp[2] - cz);
        if (d2 < 360 * 360) cands.push({ p: lp, d2: d2 });
      }
      cands.sort(function (a, b) { return a.d2 - b.d2; });
      var lc = tl.lampCol;
      for (var ci = 0; ci < cands.length && count < 10; ci++) {
        var p = cands[ci].p;
        addLight(p[0], p[1], p[2], lc[0], lc[1], lc[2]);
      }
    }

    return count;
  }

  // --- Public API ---

  function init(canvas) {
    if (!canvas) return false;
    if (gl && activeCanvas === canvas && !(gl.isContextLost && gl.isContextLost())) {
      return true;
    }

    // Release previous context cleanly if switching to a different canvas
    if (gl && activeCanvas && activeCanvas !== canvas) {
      try {
        var loseExt = gl.getExtension("WEBGL_lose_context");
        if (loseExt) loseExt.loseContext();
      } catch (e) {}
    }

    // Clean state for fresh or recreated canvas
    gl = null;
    activeCanvas = null;
    baked = null;
    bakedMapId = null;
    bakedThemeKey = null;
    themeTexCache = {};
    texturesDirty = false;

    var opts = {
      alpha: false,
      antialias: true,
      depth: true,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance"
    };

    try {
      gl = canvas.getContext("webgl2", opts) || canvas.getContext("webgl", opts) || canvas.getContext("experimental-webgl", opts);
    } catch (e) {
      gl = null;
    }
    if (!gl) return false;

    anisoExt =
      gl.getExtension("EXT_texture_filter_anisotropic") ||
      gl.getExtension("MOZ_EXT_texture_filter_anisotropic") ||
      gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic");
    maxAniso = anisoExt ? gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1 : 1;

    litProg = linkProgram(
      LIT_VS,
      LIT_FS,
      ["aPos", "aNorm", "aUV", "aCol"],
      [
        "uProj", "uView", "uModel", "uNormMat", "uTex", "uTint", "uEmissive",
        "uSunDir", "uSunCol", "uSkyCol", "uGroundCol", "uFogCol", "uFogNear", "uFogFar",
        "uCamPos", "uSpec", "uLightCount", "uLightPos", "uLightCol"
      ]
    );

    skyProg = linkProgram(
      SKY_VS,
      SKY_FS,
      ["aPos"],
      [
        "uCamFwd", "uCamRight", "uCamUp", "uTanX", "uTanY", "uSunDir",
        "uSkyZenith", "uSkyMid", "uSkyHorizon", "uSunDisc", "uSunHalo",
        "uCloudCol", "uStars", "uTime"
      ]
    );

    fxProg = linkProgram(
      FX_VS,
      FX_FS,
      ["aCorner", "aUV"],
      ["uProj", "uView", "uCenter", "uRight", "uUp", "uSize", "uRot", "uTex", "uColor", "uFogCol", "uFogNear", "uFogFar", "uCamPos"]
    );

    if (!litProg || !skyProg || !fxProg) {
      gl = null;
      return false;
    }

    buildUnitMeshes();
    whiteTex = createSolidWhiteTex();
    smokeTex = createSmokeTex();
    flareTex = createFlareTex();

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);

    activeCanvas = canvas;
    return true;
  }

  function isReady() {
    return !!(gl && litProg && skyProg && fxProg && !(gl.isContextLost && gl.isContextLost()));
  }

  function invalidateTextures() {
    texturesDirty = true;
    bakedThemeKey = null;
  }

  function renderFrame(canvas, opts) {
    if (!canvas || !opts || !opts.cam || !opts.R) return false;
    if (!isReady() || canvas !== activeCanvas) {
      if (!init(canvas)) return false;
    }

    var MS = TS.Maps && TS.Maps.State;
    var ST = TS.ST || { fov: 66, theme: "sehir", ally: "#4aa3df", enemy: "#ff4655" };
    if (!MS) return false;

    // Handle responsive sizing capped at 1280x800 for smooth 60 FPS across laptops & integrated GPUs
    if (canvas.clientWidth > 0 && canvas.clientHeight > 0) {
      var scale = Math.min(1, 1280 / Math.max(1, canvas.clientWidth), 800 / Math.max(1, canvas.clientHeight));
      var tw = Math.max(1, Math.round(canvas.clientWidth * scale));
      var th = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw;
        canvas.height = th;
      }
    } else if (canvas.width < 1 || canvas.height < 1) {
      canvas.width = 960;
      canvas.height = 600;
    }

    var W = canvas.width;
    var H = canvas.height;
    var aspect = W / Math.max(1, H);
    gl.viewport(0, 0, W, H);

    var themeKey = ST.theme || "sehir";
    var texPack = getThemeTextures(themeKey);
    if (!baked || bakedMapId !== MS.id || bakedThemeKey !== themeKey) {
      bakeMap(MS, themeKey);
    }

    var cam = opts.cam;
    var R = opts.R;
    var viewerTeam = opts.viewerTeam !== undefined ? opts.viewerTeam : (cam.team || 0);
    var tm = R.tm || 0;
    var tl = getThemeLight(themeKey);

    // Camera transform (1:1 match with TS.Sim hitscan coordinates)
    var zoom = cam.zoom && cam.zoom > 0 ? cam.zoom : 1;
    var hfov = (((ST.fov || 66) * Math.PI) / 180) / zoom;
    var tanHalfX = Math.tan(hfov * 0.5);
    var tanHalfY = tanHalfX / aspect;
    var vfov = 2 * Math.atan(tanHalfY);

    var kickVal = cam.kick !== undefined ? cam.kick : (cam.kickY || 0);
    var a = cam.a || 0;
    var pit = clamp((cam.pit || 0) + kickVal, -1.35, 1.35);

    var fx = Math.cos(a) * Math.cos(pit);
    var fy = Math.sin(pit);
    var fz = Math.sin(a) * Math.cos(pit);

    var camX = cam.x;
    var camY = (cam.eye !== undefined ? cam.eye : MS.EH) + (cam.z || 0);
    var camZ = cam.y;
    var camPos = [camX, camY, camZ];

    // Right and Up basis vectors for sky dome & billboards
    var rx = -fz, rz = fx;
    var rl = Math.hypot(rx, rz) || 1;
    rx /= rl; rz /= rl;
    var camRight = [rx, 0, rz];
    var camUp = [-rz * fy, rz * fx - rx * fz, rx * fy];

    mat4Perspective(M_PROJ, vfov, aspect, 1.2, 2400);
    mat4LookAtDir(M_VIEW, camX, camY, camZ, fx, fy, fz);

    gl.clearColor(tl.fogCol[0], tl.fogCol[1], tl.fogCol[2], 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // --- Pass 1: Procedural Atmospheric Sky Dome ---
    gl.useProgram(skyProg.prog);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);

    gl.uniform3f(skyProg.u.uCamFwd, fx, fy, fz);
    gl.uniform3f(skyProg.u.uCamRight, camRight[0], camRight[1], camRight[2]);
    gl.uniform3f(skyProg.u.uCamUp, camUp[0], camUp[1], camUp[2]);
    gl.uniform1f(skyProg.u.uTanX, tanHalfX);
    gl.uniform1f(skyProg.u.uTanY, tanHalfY);
    gl.uniform3f(skyProg.u.uSunDir, tl.sunDir[0], tl.sunDir[1], tl.sunDir[2]);
    gl.uniform3f(skyProg.u.uSkyZenith, tl.skyZenith[0], tl.skyZenith[1], tl.skyZenith[2]);
    gl.uniform3f(skyProg.u.uSkyMid, tl.skyMid[0], tl.skyMid[1], tl.skyMid[2]);
    gl.uniform3f(skyProg.u.uSkyHorizon, tl.skyHorizon[0], tl.skyHorizon[1], tl.skyHorizon[2]);
    gl.uniform3f(skyProg.u.uSunDisc, tl.sunDisc[0], tl.sunDisc[1], tl.sunDisc[2]);
    gl.uniform3f(skyProg.u.uSunHalo, tl.sunHalo[0], tl.sunHalo[1], tl.sunHalo[2]);
    gl.uniform3f(skyProg.u.uCloudCol, tl.cloudCol[0], tl.cloudCol[1], tl.cloudCol[2]);
    gl.uniform1f(skyProg.u.uStars, tl.stars);
    gl.uniform1f(skyProg.u.uTime, tm);

    gl.bindBuffer(gl.ARRAY_BUFFER, skyVbo);
    gl.enableVertexAttribArray(skyProg.a.aPos);
    gl.vertexAttribPointer(skyProg.a.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // --- Pass 2: Main Lit World Architecture ---
    gl.useProgram(litProg.prog);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);

    var lightCount = gatherPointLights(cam, R, tl, tm);
    gl.uniformMatrix4fv(litProg.u.uProj, false, M_PROJ);
    gl.uniformMatrix4fv(litProg.u.uView, false, M_VIEW);
    gl.uniform1i(litProg.u.uTex, 0);
    gl.uniform3f(litProg.u.uSunDir, tl.sunDir[0], tl.sunDir[1], tl.sunDir[2]);
    gl.uniform3f(litProg.u.uSunCol, tl.sunCol[0], tl.sunCol[1], tl.sunCol[2]);
    gl.uniform3f(litProg.u.uSkyCol, tl.skyCol[0], tl.skyCol[1], tl.skyCol[2]);
    gl.uniform3f(litProg.u.uGroundCol, tl.groundCol[0], tl.groundCol[1], tl.groundCol[2]);
    gl.uniform3f(litProg.u.uFogCol, tl.fogCol[0], tl.fogCol[1], tl.fogCol[2]);
    gl.uniform1f(litProg.u.uFogNear, tl.fogNear);
    gl.uniform1f(litProg.u.uFogFar, tl.fogFar);
    gl.uniform3f(litProg.u.uCamPos, camX, camY, camZ);
    gl.uniform1i(litProg.u.uLightCount, lightCount);
    gl.uniform3fv(litProg.u.uLightPos, LIGHT_POS_ARR);
    gl.uniform3fv(litProg.u.uLightCol, LIGHT_COL_ARR);

    // Distant skyline silhouettes + aviation beacons (extended fog far so horizon silhouettes show)
    gl.uniform1f(litProg.u.uFogNear, 420);
    gl.uniform1f(litProg.u.uFogFar, 2250);
    drawStaticBatch(baked.skyline, whiteTex, 1, 1, 1, 1, 0.12, 0.05);
    drawStaticBatch(baked.beacons, whiteTex, 1, 1, 1, 1, 0.95, 0.0);

    // Restore map fog for tactical arena
    gl.uniform1f(litProg.u.uFogNear, tl.fogNear);
    gl.uniform1f(litProg.u.uFogFar, tl.fogFar);

    drawStaticBatch(baked.floor, texPack.floor, 1, 1, 1, 1, 0.0, 0.08);
    drawStaticBatch(baked.wall0, texPack.wall0, 1, 1, 1, 1, 0.0, 0.10);
    drawStaticBatch(baked.wall1, texPack.wall1, 1, 1, 1, 1, 0.0, 0.14);
    drawStaticBatch(baked.tower, texPack.tower, 1, 1, 1, 1, 0.18, 0.22);
    drawStaticBatch(baked.crateA, texPack.crateA, 1, 1, 1, 1, 0.0, 0.24);
    drawStaticBatch(baked.crateB, texPack.crateB, 1, 1, 1, 1, 0.0, 0.20);
    drawStaticBatch(baked.trim, whiteTex, 1, 1, 1, 1, 0.14, 0.25);
    drawStaticBatch(baked.props, whiteTex, 1, 1, 1, 1, 0.0, 0.26);
    drawStaticBatch(baked.propsEm, whiteTex, 1, 1, 1, 1, 0.98, 0.0);

    // --- Pass 3: 3D Tactical Objects & Decals ---
    drawDecals3D(R.decals, camPos);
    if (R.spike) drawSpike3D(R.spike, false, tm);
    if (R.droppedSpike && !R.spike) drawSpike3D(R.droppedSpike, true, tm);
    drawDrops3D(R.drops, tm);
    drawTurrets3D(R.turrets, viewerTeam, ST, tm);
    drawTraps3D(R.traps, viewerTeam, ST, tm);

    // --- Pass 4: Articulated 3D Tactical Agents + X-Ray Wallhack Pass ---
    var revealed = false;
    if (R.reveal) {
      revealed = typeof R.reveal === "number" ? R.reveal > 0 : (R.reveal[viewerTeam] || 0) > 0;
    }

    if (R.e && R.e.length) {
      // Optional X-ray wallhack pass for revealed enemies
      if (revealed) {
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        for (var xi = 0; xi < R.e.length; xi++) {
          var xe = R.e[xi];
          if (xe === cam || xe.hp <= 0 || xe.team === viewerTeam) continue;
          drawAgent(xe, viewerTeam, ST, true, camPos, tm);
        }
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }

      // Normal opaque agents first, then translucent invisible agents
      for (var ei = 0; ei < R.e.length; ei++) {
        var ent = R.e[ei];
        if (ent === cam) continue;
        if (ent.hp > 0 && ent.invis > 0) continue;
        drawAgent(ent, viewerTeam, ST, false, camPos, tm);
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (var ii = 0; ii < R.e.length; ii++) {
        var ient = R.e[ii];
        if (ient === cam) continue;
        if (ient.hp > 0 && ient.invis > 0) {
          drawAgent(ient, viewerTeam, ST, false, camPos, tm);
        }
      }
      gl.disable(gl.BLEND);
    }

    // --- Pass 5: 3D Bullet Tracers, Sparks & Volumetric Smokes/Blasts ---
    drawTracers3D(R.tr, viewerTeam, ST);
    drawParticles3D(R.particles);
    drawBillboardsFX(R, camPos, camRight, camUp, tl, tm);

    // --- Pass 6: True 3D First-Person Weapon Viewmodel ---
    drawViewmodel(cam, opts, tl, aspect);

    return true;
  }

  TS.GL3D = {
    init: init,
    isReady: isReady,
    invalidateTextures: invalidateTextures,
    renderFrame: renderFrame
  };
})(typeof window !== "undefined" ? window : globalThis);
