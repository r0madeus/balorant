// Core static configuration, weapon/agent definitions, cosmetics, themes, and persistence.
(function (root) {
  "use strict";

  var TS = (root.TS = root.TS || {});

  var AGENTS = [
    { id: "volt", n: "Volt", r: "Duelist", q: "Hız patlaması", e: "Kör nokta flaşı", ult: "Elektrik Fırtınası", aim: 1 },
    { id: "sis", n: "Sis", r: "Controller", q: "Yakın duman", e: "Uzak duman", ult: "Büyük perde" },
    { id: "radar", n: "Radar", r: "Initiator", q: "Sinyal dalgası", e: "Şok oku", ult: "Tam ifşa" },
    { id: "kale", n: "Kale", r: "Sentinel", q: "Tuzak teli", e: "Gözcü kulesi", ult: "Bölge kilidi" },
    { id: "hayalet", n: "Hayalet", r: "Duelist", q: "Gölge adım", e: "Sessiz adım", ult: "Hayalet modu" },
    { id: "sifa", n: "Şifa", r: "Sentinel", q: "İyileştirme", e: "Kalkan", ult: "Diriltme" },
    { id: "kuyruk", n: "Kuyruk", r: "Initiator", q: "Şok oku", e: "Tarama", ult: "Pozisyon ifşası" },
    { id: "perde", n: "Perde", r: "Controller", q: "Dar duman", e: "Zehir bulutu", ult: "Zehir alanı" }
  ];
  AGENTS.forEach(function (a) {
    a.ab = "Q " + a.q + " · E " + a.e;
  });

  var AGENT_COLORS = {
    volt: "#f5c542",
    sis: "#8a9bb0",
    radar: "#38c6d9",
    kale: "#e0884a",
    hayalet: "#9b6dff",
    sifa: "#4fd39a",
    kuyruk: "#ff7ab8",
    perde: "#5b8cff"
  };

  var AGENT_DESC = {
    volt: ["Hız artışı (4 sn)", "Flaş: rakipleri kör eder", "Hasar +%40 ve hız"],
    sis: ["Yakın duman", "Uzak duman", "Büyük duman perdesi"],
    radar: ["Rakipleri duvar arkasında gösterir", "Şok patlaması", "Tüm rakipleri 10 sn gösterir"],
    kale: ["Tuzak teli", "Gözcü kulesi (otomatik ateş)", "Rakipleri 5 sn sersemletir"],
    hayalet: ["Gölge adım (sıçrama)", "5 sn görünmezlik", "Görünmezlik + hız + hasar"],
    sifa: ["Takımı iyileştirir", "Takıma kalkan verir", "Ölü arkadaşı diriltir"],
    kuyruk: ["Şok patlaması", "Tarama: rakipleri gösterir", "Rakipleri 12 sn gösterir"],
    perde: ["Dar duman", "Zehir bulutu", "Büyük zehir alanı"]
  };

  // Character visual palettes for 3D capsule rendering
  var CHAR_PAL = {
    volt: { sk: "#e0a86d", top: "#f5c542", pt: "#2b2f3a", hd: "#3a2a1a", hs: 0 },
    sis: { sk: "#c68a5a", top: "#7d8fa6", pt: "#3a4452", hd: "#1d2430", hs: 3 },
    radar: { sk: "#f1c8a0", top: "#2fb7cc", pt: "#27323d", hd: "#2b2b2b", hs: 1, vz: "#7cf3ff" },
    kale: { sk: "#a8714a", top: "#d9783a", pt: "#3d3128", hd: "#7a7f86", hs: 1, bw: 5.8 },
    hayalet: { sk: "#d8b08c", top: "#6a4bd1", pt: "#241b3d", hd: "#3b2a7a", hs: 2 },
    sifa: { sk: "#f3d2b5", top: "#3cae7e", pt: "#2a3b34", hd: "#f0f0f0", hs: 0 },
    kuyruk: { sk: "#e8b996", top: "#d6479a", pt: "#2b2030", hd: "#111111", hs: 0, lh: 1 },
    perde: { sk: "#b9855c", top: "#3f67d6", pt: "#202a45", hd: "#1a1f33", hs: 3, coat: 1 }
  };

  var BOT_NAMES = [
    "Kıvılcım", "Pusu", "Alaz", "Tufan", "Çığ", "Kuzgun", "Şimşek", "Bulut",
    "Yankı", "Pars", "Şahin", "Zemheri", "Karakartal", "Gölge", "Mızrak",
    "Tuğra", "Fırtına", "Boran", "Ateşböceği", "Sonsuz", "Yıldız", "Kırağı",
    "Doruk", "Poyraz", "Anka"
  ];

  var DIFF = {
    kolay: {
      n: "Kolay", d: "Yavaş tepki, çok ıskalar", c: "#4fd39a",
      sp: 1.85, rt: 0.78, hs: 0.03, dm: 0.58, rng: 11, spd: 68, turn: 2.5,
      tol: 0.24, strafe: 0, burst: 3, pause: 0.75, coop: 0, hear: 0.45, abilRate: 0.25
    },
    orta: {
      n: "Orta", d: "Dengeli, ses duyar ve yetenek kullanır", c: "#ffd23f",
      sp: 1.45, rt: 0.52, hs: 0.07, dm: 0.78, rng: 15, spd: 86, turn: 4.8,
      tol: 0.14, strafe: 1, burst: 5, pause: 0.35, coop: 0, hear: 0.75, abilRate: 0.55
    },
    zor: {
      n: "Zor", d: "Hızlı, isabetli, takım çalışması", c: "#ff4655",
      sp: 0.72, rt: 0.22, hs: 0.15, dm: 1.0, rng: 20, spd: 102, turn: 9.2,
      tol: 0.07, strafe: 1, burst: 8, pause: 0.16, coop: 1, hear: 1.0, abilRate: 0.85
    }
  };

  // Weapons with slot ("sidearm" or "primary"), deterministic early recoil patterns, and sound radius (tiles)
  var WEAPONS = {
    classic:  { n: "Classic",  cat: "Tabanca",        slot: "sidearm", p: 0,    dmg: 26,  rate: 148,  spr: 0.012, rec: 0.0035, mag: 12, rl: 1.75, hs: 3.0,  auto: 0, zoom: 0,    snd: 13, pat: [0, 0.001, -0.001, 0.002] },
    frenzy:   { n: "Frenzy",   cat: "Tabanca",        slot: "sidearm", p: 450,  dmg: 26,  rate: 80,   spr: 0.036, rec: 0.0045, mag: 15, rl: 1.5,  hs: 3.0,  auto: 1, zoom: 0,    snd: 13, pat: [0, 0.002, 0.004, -0.003, -0.005, 0.004] },
    ghost:    { n: "Ghost",    cat: "Tabanca",        slot: "sidearm", p: 500,  dmg: 30,  rate: 105,  spr: 0.011, rec: 0.003,  mag: 13, rl: 1.5,  hs: 3.5,  auto: 0, zoom: 0,    snd: 7,  pat: [0, 0.0008, -0.0008, 0.001] },
    sheriff:  { n: "Sheriff",  cat: "Tabanca",        slot: "sidearm", p: 800,  dmg: 55,  rate: 250,  spr: 0.009, rec: 0.02,   mag: 6,  rl: 2.25, hs: 2.9,  auto: 0, zoom: 0,    snd: 18, pat: [0, 0.001, -0.001] },
    stinger:  { n: "Stinger",  cat: "Taramalı",       slot: "primary", p: 1100, dmg: 27,  rate: 63,   spr: 0.038, rec: 0.0055, mag: 20, rl: 2.25, hs: 2.9,  auto: 1, zoom: 1.15, snd: 14, pat: [0, 0.002, 0.005, 0.007, -0.005, -0.008, 0.006] },
    spectre:  { n: "Spectre",  cat: "Taramalı",       slot: "primary", p: 1600, dmg: 26,  rate: 75,   spr: 0.03,  rec: 0.0048, mag: 30, rl: 2.25, hs: 3.0,  auto: 1, zoom: 1.5,  snd: 8,  pat: [0, 0.001, 0.003, 0.005, -0.004, -0.006, 0.005] },
    bulldog:  { n: "Bulldog",  cat: "Taramalı",       slot: "primary", p: 2050, dmg: 35,  rate: 109,  spr: 0.018, rec: 0.005,  mag: 24, rl: 2.5,  hs: 3.3,  auto: 1, zoom: 1.5,  snd: 17, pat: [0, 0.001, 0.003, -0.002, -0.005, 0.004] },
    guardian: { n: "Guardian", cat: "Taramalı",       slot: "primary", p: 2250, dmg: 65,  rate: 200,  spr: 0.008, rec: 0.012,  mag: 12, rl: 2.5,  hs: 3.0,  auto: 0, zoom: 1.5,  snd: 19, pat: [0, 0.001, -0.001] },
    phantom:  { n: "Phantom",  cat: "Taramalı",       slot: "primary", p: 2900, dmg: 39,  rate: 91,   spr: 0.014, rec: 0.0045, mag: 30, rl: 2.5,  hs: 4.0,  auto: 1, zoom: 1.5,  snd: 9,  fo: 0.9, pat: [0, 0.001, 0.002, 0.004, 0.005, -0.004, -0.006, 0.005] },
    vandal:   { n: "Vandal",   cat: "Taramalı",       slot: "primary", p: 2900, dmg: 40,  rate: 103,  spr: 0.014, rec: 0.0072, mag: 25, rl: 2.5,  hs: 4.0,  auto: 1, zoom: 1.25, snd: 20, pat: [0, 0.001, 0.003, 0.006, -0.005, -0.008, 0.006, 0.008] },
    ares:     { n: "Ares",     cat: "Taramalı",       slot: "primary", p: 1600, dmg: 30,  rate: 80,   spr: 0.028, rec: 0.0045, mag: 50, rl: 3.25, hs: 2.4,  auto: 1, zoom: 1.25, snd: 19, pat: [0, 0.002, -0.002, 0.003, -0.003] },
    marshal:  { n: "Marshal",  cat: "Keskin nişancı", slot: "primary", p: 950,  dmg: 101, rate: 800,  spr: 0.045, rec: 0.028,  mag: 5,  rl: 2.5,  hs: 1.98, auto: 0, zoom: 2.5,  snd: 22, pat: [0] },
    outlaw:   { n: "Outlaw",   cat: "Keskin nişancı", slot: "primary", p: 2400, dmg: 140, rate: 360,  spr: 0.065, rec: 0.034,  mag: 2,  rl: 2.4,  hs: 1.9,  auto: 0, zoom: 2.5,  snd: 24, pat: [0] },
    operator: { n: "Operator", cat: "Keskin nişancı", slot: "primary", p: 4700, dmg: 150, rate: 1667, spr: 0.095, rec: 0.045,  mag: 5,  rl: 3.7,  hs: 1.7,  auto: 0, zoom: 2.5,  z2: 5, snd: 28, pat: [0] }
  };
  Object.keys(WEAPONS).forEach(function (k) {
    WEAPONS[k].id = k;
  });

  function weaponInfo(k) {
    var w = WEAPONS[k];
    return (k === "operator" ? "Keskin nişancı" : w.auto ? "Otomatik" : "Yarı otomatik") +
      " · " + w.mag + " mermi · " +
      (w.zoom ? "dürbün " + w.zoom + "x" + (w.z2 ? "/" + w.z2 + "x" : "") : "dürbünsüz");
  }

  var WEAPON_COLORS = {
    frenzy: "#e0a640", ghost: "#6a7a8a", stinger: "#d95b5b", bulldog: "#5f9a5f",
    guardian: "#4a90c8", ares: "#d9783a", marshal: "#c0a060", outlaw: "#b05050",
    classic: "#8d99a6", sheriff: "#5fb3e6", spectre: "#4fd39a", phantom: "#b07cff",
    vandal: "#ff4655", operator: "#ffd23f"
  };

  var ARMOR = {
    none: { n: "Zırh yok", p: 0, sh: 0, c: "#8d99a6" },
    light: { n: "Hafif zırh", p: 400, sh: 25, c: "#5fb3e6" },
    heavy: { n: "Ağır zırh", p: 1000, sh: 50, c: "#b07cff" }
  };

  var REWARDS = { kolay: 10, orta: 30, zor: 80 };

  var SKINS = [
    { id: "cl1", w: "classic", n: "Buz Kıran", p: 800, a: "#7fe0ff", b: "#1c3a4d", g: "#bff3ff" },
    { id: "cl2", w: "classic", n: "Kızıl Kuşak", p: 900, a: "#ff4655", b: "#2a1215", g: "#ffb3ba" },
    { id: "sh1", w: "sheriff", n: "Altın Çağ", p: 1100, a: "#ffd23f", b: "#5a3d10", g: "#fff0a0" },
    { id: "sh2", w: "sheriff", n: "Gece Yarısı", p: 1000, a: "#6a4bd1", b: "#15102a", g: "#b9a6ff" },
    { id: "sp1", w: "spectre", n: "Neon Arı", p: 1000, a: "#ffe14a", b: "#1a1a1a", g: "#fff7b0" },
    { id: "sp2", w: "spectre", n: "Mercan", p: 900, a: "#ff7ab8", b: "#3a2030", g: "#ffc2df" },
    { id: "ph1", w: "phantom", n: "Aurora", p: 1200, a: "#4fd39a", b: "#12332a", g: "#a8ffd9" },
    { id: "ph2", w: "phantom", n: "Kıyamet", p: 1300, a: "#ff6b2c", b: "#2a1408", g: "#ffc09a" },
    { id: "va1", w: "vandal", n: "Elektrik", p: 1300, a: "#5bf0ff", b: "#102a33", g: "#b5faff" },
    { id: "va2", w: "vandal", n: "Ejder Pulu", p: 1250, a: "#b0ff4a", b: "#1f2b10", g: "#dcffa8" },
    { id: "op1", w: "operator", n: "Kuzgun", p: 1200, a: "#c7cfd9", b: "#0f1217", g: "#ffffff" },
    { id: "op2", w: "operator", n: "Pembe Gül", p: 1100, a: "#ff8ac0", b: "#2a1226", g: "#ffd0e6" },
    { id: "fr1", w: "frenzy", n: "Kor", p: 850, a: "#ff8a3c", b: "#2a1608", g: "#ffc9a0" },
    { id: "fr2", w: "frenzy", n: "Zehir", p: 950, a: "#7dff5a", b: "#14240e", g: "#d3ffbf" },
    { id: "gh1", w: "ghost", n: "Hayalet Işığı", p: 900, a: "#9ad7ff", b: "#10202d", g: "#d6efff" },
    { id: "gh2", w: "ghost", n: "Obsidyen", p: 1000, a: "#c0c8ff", b: "#0d0e1a", g: "#ffffff" },
    { id: "st1", w: "stinger", n: "Yıldırım", p: 1000, a: "#ffd23f", b: "#1d1a0a", g: "#fff3b0" },
    { id: "st2", w: "stinger", n: "Mor Ötesi", p: 1050, a: "#b07cff", b: "#190f2b", g: "#e2d0ff" },
    { id: "bu1", w: "bulldog", n: "Çelik Yelken", p: 1150, a: "#9bb5c9", b: "#161d24", g: "#e6f2fb" },
    { id: "bu2", w: "bulldog", n: "Zümrüt", p: 1200, a: "#3fd69b", b: "#0c2a20", g: "#aaffdf" },
    { id: "gu1", w: "guardian", n: "Kutup", p: 1250, a: "#e8f6ff", b: "#1a2a38", g: "#ffffff" },
    { id: "gu2", w: "guardian", n: "Kızıl Nöbet", p: 1300, a: "#ff4a4a", b: "#2a0f0f", g: "#ffc4c4" },
    { id: "ar1", w: "ares", n: "Fırtına Bulutu", p: 1150, a: "#6fa8ff", b: "#10192b", g: "#c4dcff" },
    { id: "ar2", w: "ares", n: "Volkan", p: 1250, a: "#ff7a1c", b: "#2b1006", g: "#ffcfa0" },
    { id: "ma1", w: "marshal", n: "Gümüş Okçu", p: 950, a: "#d9dfe6", b: "#171b20", g: "#ffffff" },
    { id: "ma2", w: "marshal", n: "Gün Batımı", p: 1000, a: "#ff8f5a", b: "#2a1409", g: "#ffd0b3" },
    { id: "ou1", w: "outlaw", n: "Çöl Çiçeği", p: 1200, a: "#ffb25a", b: "#2b1a0a", g: "#ffe0b8" },
    { id: "ou2", w: "outlaw", n: "Gece Kuşu", p: 1300, a: "#6d7bff", b: "#0f1330", g: "#c9cfff" }
  ];

  // Weapon 3D capsule viewmodel definitions
  function Cp(a, b, r, c, r1) { return { k: 1, a: a, b: b, r: r, r1: r1 || r, c: c }; }
  function Sp(a, r, c) { return { k: 0, a: a, r: r, c: c }; }
  function hands(zg, yg, zs, ys) {
    var o = [Sp([zg, yg, 4], 12, "k"), Cp([zg, yg, 6], [zg - 80, yg - 66, 26], 10, "g")];
    if (zs !== undefined) {
      o.push(Sp([zs, ys, 0], 10.5, "k"), Cp([zs, ys, -2], [zs - 95, ys - 62, -34], 9, "g"));
    }
    return o;
  }

  var WPD = {
    classic:  { mz: [116, 6, 0], p: [Cp([12, 6, 0], [104, 6, 0], 9, "p"), Cp([104, 6, 0], [116, 6, 0], 4, "m"), Cp([12, -3, 0], [84, -3, 0], 7.5, "s"), Cp([20, -6, 0], [6, -48, 2], 7.5, "d")].concat(hands(10, -30)) },
    frenzy:   { mz: [110, 6, 0], p: [Cp([10, 6, 0], [92, 6, 0], 9.5, "p"), Cp([92, 6, 0], [108, 6, 0], 4, "m"), Cp([10, -3, 0], [80, -3, 0], 7.5, "s"), Cp([44, -6, 0], [38, -66, 0], 5.5, "d"), Cp([20, -6, 0], [6, -48, 2], 7.5, "d")].concat(hands(10, -30)) },
    ghost:    { mz: [158, 6, 0], p: [Cp([10, 6, 0], [96, 6, 0], 8.5, "s"), Cp([14, 14, 0], [92, 14, 0], 2.2, "p"), Cp([96, 6, 0], [156, 6, 0], 6.2, "d"), Cp([10, -3, 0], [78, -3, 0], 7, "m"), Cp([20, -6, 0], [6, -48, 2], 7.5, "d")].concat(hands(10, -30)) },
    sheriff:  { mz: [136, 8, 0], p: [Cp([22, 8, 0], [134, 8, 0], 6.5, "m"), Cp([12, 0, 0], [72, 2, 0], 12, "s"), Cp([42, 3, 0], [62, 3, 0], 14, "m"), Cp([20, 17, 0], [128, 17, 0], 3, "p"), Sp([8, 15, 0], 5, "d"), Cp([14, -8, 0], [0, -58, 3], 9, "w")].concat(hands(8, -34)) },
    stinger:  { mz: [148, 4, 0], p: [Cp([8, 4, 0], [112, 4, 0], 11, "p"), Cp([112, 4, 0], [146, 4, 0], 3.6, "m"), Cp([100, 4, 0], [132, 4, 0], 7, "d"), Cp([56, -10, 0], [48, -70, 0], 5.5, "d"), Cp([-30, 2, 0], [8, 2, 0], 6, "d"), Cp([20, -8, 0], [8, -50, 2], 7, "d"), Cp([36, 19, 0], [62, 19, 0], 4.5, "d"), Sp([62, 19, 0], 3.5, "gl")].concat(hands(14, -30, 96, -12)) },
    spectre:  { mz: [178, 4, 0], p: [Cp([10, 4, 0], [132, 4, 0], 12, "p"), Cp([10, -6, 0], [100, -6, 0], 9, "s"), Cp([132, 4, 0], [176, 4, 0], 3.5, "m"), Cp([112, 4, 0], [152, 4, 0], 7, "d"), Cp([60, -12, 0], [52, -62, 0], 5.5, "d"), Cp([-30, 2, 0], [10, 2, 0], 6, "d"), Cp([20, -8, 0], [10, -50, 2], 7.5, "d"), Cp([40, 23, 0], [72, 23, 0], 5, "d"), Sp([72, 23, 0], 4, "gl")].concat(hands(14, -30, 100, -14)) },
    bulldog:  { mz: [198, 4, 0], p: [Cp([2, 4, 0], [140, 4, 0], 12.5, "s"), Cp([20, 15, 0], [130, 15, 0], 3, "p"), Cp([140, 4, 0], [196, 4, 0], 4, "m"), Cp([48, -8, 0], [44, -56, 0], 6.2, "d"), Cp([-34, 2, 0], [6, 3, 0], 7, "d"), Cp([22, -8, 0], [10, -52, 2], 7.5, "d"), Cp([46, 24, 0], [96, 24, 0], 6, "d"), Sp([96, 24, 0], 5, "gl")].concat(hands(16, -32, 104, -14)) },
    guardian: { mz: [264, 4, 0], p: [Cp([5, 4, 0], [150, 4, 0], 10, "s"), Cp([20, 13, 0], [140, 13, 0], 2.6, "p"), Cp([150, 4, 0], [262, 4, 0], 4, "m"), Cp([60, -8, 0], [56, -50, 0], 5.5, "d"), Cp([-44, 2, 0], [5, 3, 0], 7.5, "p"), Cp([22, -8, 0], [10, -52, 2], 7, "d"), Cp([54, 23, 0], [116, 23, 0], 6.4, "d"), Sp([116, 23, 0], 5.2, "gl")].concat(hands(16, -32, 120, -14)) },
    phantom:  { mz: [234, 6, 0], p: [Cp([10, 6, 0], [152, 6, 0], 12.5, "s"), Cp([30, 18, 0], [132, 18, 0], 3, "p"), Cp([152, 6, 0], [232, 6, 0], 8, "m"), Cp([92, 2, 0], [152, 2, 0], 11, "d"), Cp([72, -8, 0], [64, -60, 0], 6, "d"), Cp([-40, 2, 0], [10, 3, 0], 7, "s"), Cp([24, -8, 0], [12, -52, 2], 7.5, "d"), Cp([50, 26, 0], [104, 26, 0], 6.2, "d"), Sp([104, 26, 0], 5, "gl")].concat(hands(18, -32, 112, -14)) },
    vandal:   { mz: [252, 6, 0], p: [Cp([10, 6, 0], [162, 6, 0], 12, "s"), Cp([96, 2, 0], [170, 3, 0], 11, "p"), Cp([170, 6, 0], [236, 6, 0], 3.8, "m"), Cp([236, 6, 0], [250, 6, 0], 5.5, "m"), Cp([-46, 0, 0], [10, 4, 0], 8, "p"), Cp([72, -8, 0], [66, -40, 0], 6, "d"), Cp([66, -40, 0], [54, -66, 0], 6, "d"), Cp([24, -8, 0], [12, -52, 2], 7.5, "d"), Cp([50, 27, 0], [112, 27, 0], 6.5, "d"), Sp([112, 27, 0], 5.3, "gl")].concat(hands(18, -32, 118, -14)) },
    ares:     { mz: [230, 6, 0], p: [Cp([5, 6, 0], [165, 6, 0], 14, "s"), Cp([40, 24, 0], [112, 24, 0], 4, "p"), Cp([165, 6, 0], [228, 6, 0], 5, "m"), Cp([52, -14, 0], [50, -56, 0], 13, "d"), Cp([-34, 2, 0], [5, 4, 0], 8, "d"), Cp([24, -8, 0], [12, -52, 2], 7.5, "d"), Cp([48, 30, 0], [88, 30, 0], 5, "d"), Sp([88, 30, 0], 4, "gl")].concat(hands(18, -32, 120, -14)) },
    marshal:  { mz: [254, 6, 0], p: [Cp([5, 6, 0], [150, 6, 0], 10, "s"), Cp([150, 6, 0], [252, 6, 0], 4, "m"), Cp([40, 27, 0], [132, 27, 0], 7.5, "d"), Cp([38, 27, 0], [46, 27, 0], 9, "m"), Cp([124, 27, 0], [132, 27, 0], 9, "m"), Sp([132, 27, 0], 6.5, "gl"), Cp([-50, 0, 0], [5, 5, 0], 8, "p"), Cp([70, 12, 12], [88, 12, 24], 2.4, "m"), Sp([88, 12, 24], 4, "m"), Cp([22, -8, 0], [10, -52, 2], 7, "d")].concat(hands(16, -32, 110, -12)) },
    outlaw:   { mz: [252, 6, 0], p: [Cp([5, 6, 0], [150, 6, 0], 10, "s"), Cp([150, 10, -4], [250, 10, -4], 3.6, "m"), Cp([150, 2, 4], [250, 2, 4], 3.6, "m"), Cp([40, 27, 0], [130, 27, 0], 7, "d"), Sp([130, 27, 0], 6, "gl"), Cp([-48, 0, 0], [5, 5, 0], 8, "p"), Cp([22, -8, 0], [10, -52, 2], 7, "d")].concat(hands(16, -32, 110, -12)) },
    operator: { mz: [316, 6, 0], p: [Cp([5, 6, 0], [170, 6, 0], 12, "s"), Cp([20, 17, 0], [152, 17, 0], 3, "p"), Cp([170, 6, 0], [300, 6, 0], 4.6, "m"), Cp([296, 6, 0], [314, 6, 0], 6.8, "m"), Cp([40, 31, 0], [152, 31, 0], 9.5, "d"), Cp([38, 31, 0], [46, 31, 0], 11, "m"), Cp([146, 31, 0], [154, 31, 0], 11, "m"), Sp([154, 31, 0], 8, "gl"), Cp([-62, 0, 0], [5, 6, 0], 9, "s"), Cp([80, 12, 14], [100, 12, 26], 2.5, "m"), Sp([100, 12, 26], 4, "m"), Cp([24, -8, 0], [12, -54, 2], 7, "d")].concat(hands(18, -34, 130, -14)) },
    knife:    { mz: [0, 0, 0],   p: [Cp([30, 12, 0], [122, 12, 0], 8, "e", 1.4), Cp([34, 19, 0], [110, 17, 0], 1.4, "w2"), Cp([26, 6, -15], [26, 6, 15], 4, "m"), Cp([-10, 2, 0], [26, 8, 0], 6, "d"), Sp([-12, 2, 0], 7, "m"), Sp([4, -2, 2], 12, "k"), Cp([4, -2, 6], [-70, -68, 28], 10, "g")] }
  };

  var WPAL = {
    classic: { p: "#aeb7c0", s: "#3b4048" }, frenzy: { p: "#e0a640", s: "#2d333b" },
    ghost: { p: "#6a7a8a", s: "#2d333b" }, sheriff: { p: "#c9a24a", s: "#8d99a6" },
    stinger: { p: "#d95b5b", s: "#2d333b" }, spectre: { p: "#8a5cd1", s: "#2d333b" },
    bulldog: { p: "#5f9a5f", s: "#2d333b" }, guardian: { p: "#4a90c8", s: "#2d333b" },
    phantom: { p: "#5aa7ff", s: "#2d333b" }, vandal: { p: "#7a4a2a", s: "#3a3f46" },
    ares: { p: "#d9783a", s: "#2d333b" }, marshal: { p: "#c0a060", s: "#2d333b" },
    outlaw: { p: "#b05050", s: "#2d333b" }, operator: { p: "#4fae6f", s: "#2d333b" }
  };

  var THEMES = {
    sehir: { n: "Şehir", c: "#ffb25a", w: [[128, 130, 138], [146, 134, 126]], sky: ["#16233f", "#f0a36e"], fl: ["#3b3f47", "#1c1f26"] },
    gece:  { n: "Gece",  c: "#5b8cff", w: [[72, 94, 116], [84, 108, 132]],    sky: ["#0b1118", "#1d2b39"], fl: ["#1a2530", "#0d141a"] },
    col:   { n: "Çöl",   c: "#e0884a", w: [[150, 110, 70], [176, 130, 84]],   sky: ["#3a2a1c", "#9c7650"], fl: ["#6b5238", "#2d2216"] },
    neon:  { n: "Neon",  c: "#d04bff", w: [[120, 50, 160], [40, 120, 160]],   sky: ["#12041f", "#3f1066"], fl: ["#1f0c33", "#08030f"] },
    orman: { n: "Orman", c: "#4fd39a", w: [[50, 110, 70], [78, 138, 92]],     sky: ["#0c1f14", "#2a6140"], fl: ["#1b3324", "#0a150e"] }
  };

  var PROPS_DEF = {
    o: { ww: 12, hh: 15, c1: "#4a6a8a", c2: "#8fb4d4", tf: 0.12 },
    l: { ww: 4,  hh: 46, c1: "#3a3f46", c2: "#ffe08a", tf: 0.14 },
    q: { ww: 14, hh: 16, c1: "#5a3d2b", c2: "#3fae5a", tf: 0.66 }
  };

  var ZONE_TINT = [[-10, 35, 25], [45, -20, -15], [-15, 10, 45], [30, -15, 40], [0, 0, 0]];
  var ZONE_ACCENT = ["#4fd39a", "#ff4655", "#4aa3df", "#b07cff", null];
  var ZONE_FLOOR = ["#16302a", "#2e1f27", "#1c2a42", "#2a1f40", "#1d2b38"];

  var DEFAULT_ST = {
    sens: 0.5,
    tsens: 0.6,
    fov: 66,
    xh: "#ffffff",
    ally: "#4aa3df",
    enemy: "#ff4655",
    theme: "sehir",
    mapId: "city",
    touch: "auto",
    vol: 0.8,
    mus: 0.35,
    sfx: 0.8,
    pname: "Sen",
    ver: 3
  };

  var ST = Object.assign({}, DEFAULT_ST);
  try {
    if (root.localStorage) {
      var savedSt = JSON.parse(root.localStorage.getItem("tm_st") || "{}");
      Object.assign(ST, savedSt);
    }
  } catch (e) {}
  if (ST.ver < 2) {
    ST.sens = 0.5;
    ST.tsens = 0.6;
    ST.theme = "sehir";
  }
  ST.ver = 3;
  if (!ST.mapId) ST.mapId = "city";
  if (!ST.touch) ST.touch = "auto";

  function saveSettings() {
    try {
      if (root.localStorage) root.localStorage.setItem("tm_st", JSON.stringify(ST));
    } catch (e) {}
  }

  var PROF = {
    coins: 0,
    owned: {},
    eq: {},
    fav: "volt",
    matches: 0,
    wins: 0,
    kills: 0,
    xp: 0,
    wd: { kolay: 0, orta: 0, zor: 0 }
  };
  try {
    if (root.localStorage) {
      var savedProf = JSON.parse(root.localStorage.getItem("tm_prof") || "{}");
      Object.assign(PROF, savedProf);
    }
  } catch (e) {}
  PROF.owned = PROF.owned || {};
  PROF.eq = PROF.eq || {};
  PROF.wd = PROF.wd || { kolay: 0, orta: 0, zor: 0 };

  function saveProfile() {
    try {
      if (root.localStorage) root.localStorage.setItem("tm_prof", JSON.stringify(PROF));
    } catch (e) {}
  }

  function skinOf(wid, eqMap) {
    var map = eqMap || PROF.eq;
    var id = map && map[wid];
    if (!id) return null;
    for (var i = 0; i < SKINS.length; i++) {
      if (SKINS[i].id === id) return SKINS[i];
    }
    return null;
  }

  function palOf(id, sk) {
    var b = WPAL[id] || { p: "#aeb7c0", s: "#3b4048" };
    return {
      p: sk ? sk.a : b.p,
      s: sk ? sk.b : b.s,
      m: "#8a929c",
      d: "#23272d",
      k: "#d9a679",
      g: "#2b3138",
      w: "#5a3d28",
      gl: "#7fe0ff",
      e: "#d9e1ea",
      w2: "#ffffff"
    };
  }

  function agentById(id) {
    for (var i = 0; i < AGENTS.length; i++) {
      if (AGENTS[i].id === id) return AGENTS[i];
    }
    return AGENTS[0];
  }

  function agentInitial(id) {
    var a = agentById(id);
    return a ? a.n.charAt(0) : "?";
  }

  TS.CFG = {
    AGENTS: AGENTS,
    AGENT_COLORS: AGENT_COLORS,
    AGENT_DESC: AGENT_DESC,
    CHAR_PAL: CHAR_PAL,
    BOT_NAMES: BOT_NAMES,
    DIFF: DIFF,
    WEAPONS: WEAPONS,
    WEAPON_COLORS: WEAPON_COLORS,
    ARMOR: ARMOR,
    REWARDS: REWARDS,
    SKINS: SKINS,
    WPD: WPD,
    WPAL: WPAL,
    THEMES: THEMES,
    PROPS_DEF: PROPS_DEF,
    ZONE_TINT: ZONE_TINT,
    ZONE_ACCENT: ZONE_ACCENT,
    ZONE_FLOOR: ZONE_FLOOR,
    DEFAULT_ST: DEFAULT_ST,
    weaponInfo: weaponInfo,
    skinOf: skinOf,
    palOf: palOf,
    agentById: agentById,
    agentInitial: agentInitial
  };
  TS.ST = ST;
  TS.PROF = PROF;
  TS.saveSettings = saveSettings;
  TS.saveProfile = saveProfile;
})(typeof window !== "undefined" ? window : globalThis);
