// Procedural Web Audio engine with spatial panning relative to the active camera/listener.
(function (root) {
  "use strict";

  var TS = (root.TS = root.TS || {});

  var AU = null;
  var MG = null;
  var FX = null;
  var MU = null;
  var NB = null;
  var SB = [];
  var MT = 0;
  var MN = [0, 3, 5, 7, 10, 12, 15];
  var musicTimer = null;

  function makeStepBuf(v) {
    var sr = AU.sampleRate;
    var n = Math.floor(sr * 0.22);
    var b = AU.createBuffer(1, n, sr);
    var d = b.getChannelData(0);
    var lp = 0;
    var lp2 = 0;
    var f0 = 78 + v * 13;
    for (var i = 0; i < n; i++) {
      var t = i / sr;
      var w = Math.random() * 2 - 1;
      lp += (w - lp) * 0.16;
      lp2 += (w - lp2) * 0.55;
      var thump = Math.sin(6.2832 * (f0 + (42 - v * 5) * Math.exp(-t * 40)) * t) * Math.exp(-t * 30) * 0.9;
      var slap = lp * Math.exp(-t * 48) * 1.4;
      var click = (lp2 - lp) * Math.exp(-t * 420) * 1.1 + (Math.random() * 2 - 1) * Math.exp(-t * 900) * 0.5;
      var tail = lp * Math.exp(-t * 14) * 0.12;
      d[i] = Math.max(-1, Math.min(1, (thump + slap + click + tail) * 0.8));
    }
    return b;
  }

  function applyVol() {
    if (!AU) return;
    MG.gain.value = TS.ST.vol;
    FX.gain.value = TS.ST.sfx;
    MU.gain.value = TS.ST.mus * 0.3;
  }

  function musicLoop() {
    if (!AU) return;
    if (musicTimer) {
      clearTimeout(musicTimer);
      musicTimer = null;
    }
    if (AU.state === "running" && TS.ST.mus > 0.001 && TS.ST.vol > 0.001) {
      var t = AU.currentTime;
      var rootFreq = [110, 98, 82.4, 87.3][(MT++) % 4];
      [1, 1.5, 2].forEach(function (m, i) {
        var o = AU.createOscillator();
        var gn = AU.createGain();
        o.type = i ? "sine" : "triangle";
        o.frequency.value = rootFreq * m;
        gn.gain.setValueAtTime(0.0001, t);
        gn.gain.linearRampToValueAtTime(0.11, t + 1.6);
        gn.gain.linearRampToValueAtTime(0.0001, t + 4.2);
        o.connect(gn);
        gn.connect(MU);
        o.start(t);
        o.stop(t + 4.4);
      });
      var n = 3 + ((Math.random() * 3) | 0);
      for (var k = 0; k < n; k++) {
        (function (idx) {
          var o = AU.createOscillator();
          var gn = AU.createGain();
          var tt = t + 0.8 + idx * 0.9;
          var f = rootFreq * 4 * Math.pow(2, MN[(Math.random() * MN.length) | 0] / 12);
          o.type = "sine";
          o.frequency.value = f;
          gn.gain.setValueAtTime(0.0001, tt);
          gn.gain.linearRampToValueAtTime(0.045, tt + 0.05);
          gn.gain.exponentialRampToValueAtTime(0.0001, tt + 1.5);
          o.connect(gn);
          gn.connect(MU);
          o.start(tt);
          o.stop(tt + 1.6);
        })(k);
      }
    }
    musicTimer = setTimeout(musicLoop, 3600);
  }

  function init() {
    if (typeof window === "undefined") return;
    if (AU) {
      if (AU.state === "suspended") AU.resume().catch(function () {});
      return;
    }
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      AU = new Ctx();
      MG = AU.createGain();
      FX = AU.createGain();
      MU = AU.createGain();
      FX.connect(MG);
      MU.connect(MG);
      MG.connect(AU.destination);
      var n = AU.sampleRate;
      var b = AU.createBuffer(1, n, n);
      var d = b.getChannelData(0);
      for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      NB = b;
      SB = [0, 1, 2, 3].map(makeStepBuf);
      applyVol();
      musicLoop();
    } catch (e) {
      AU = null;
    }
  }

  function stopMusic() {
    if (musicTimer) {
      clearTimeout(musicTimer);
      musicTimer = null;
    }
  }

  function spat(x, y, listener) {
    if (!listener) return { v: 0.5, p: 0 };
    var T = TS.Maps ? TS.Maps.State.T : 32;
    var dx = x - listener.x;
    var dy = y - listener.y;
    var d = Math.hypot(dx, dy);
    var an = Math.atan2(dy, dx) - listener.a;
    return {
      v: Math.max(0, 1 - d / (T * 22)),
      p: Math.max(-1, Math.min(1, Math.sin(an)))
    };
  }

  function playStep(v, pan, rate) {
    if (!AU || v <= 0) return;
    var s = AU.createBufferSource();
    s.buffer = SB[(Math.random() * 4) | 0];
    s.playbackRate.value = rate;
    var g = AU.createGain();
    g.gain.value = v;
    s.connect(g);
    var out = g;
    if (pan && AU.createStereoPanner) {
      var pn = AU.createStereoPanner();
      pn.pan.value = pan;
      g.connect(pn);
      out = pn;
    }
    out.connect(FX);
    s.start();
  }

  function nz(dur, f, q, g, vol, pan, type, f2) {
    if (!AU || vol <= 0) return;
    var t = AU.currentTime;
    var s = AU.createBufferSource();
    s.buffer = NB;
    s.loop = true;
    var fl = AU.createBiquadFilter();
    fl.type = type || "bandpass";
    fl.frequency.setValueAtTime(f, t);
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + dur);
    fl.Q.value = q;
    var gn = AU.createGain();
    gn.gain.setValueAtTime(Math.max(0.0001, g * vol), t);
    gn.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(fl);
    fl.connect(gn);
    var out = gn;
    if (pan && AU.createStereoPanner) {
      var pn = AU.createStereoPanner();
      pn.pan.value = pan;
      gn.connect(pn);
      out = pn;
    }
    out.connect(FX);
    s.start(t, Math.random() * 0.5);
    s.stop(t + dur + 0.05);
  }

  function tone(f, dur, g, type, f2, delay) {
    if (!AU) return;
    var t = AU.currentTime + (delay || 0);
    var o = AU.createOscillator();
    var gn = AU.createGain();
    o.type = type || "sine";
    o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    gn.gain.setValueAtTime(Math.max(0.0001, g), t);
    gn.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(gn);
    gn.connect(FX);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  function sndStep(e, listener, localTeam) {
    if (!AU || !listener) return;
    if (e.silent) return;
    var isSelf = e.id === listener.id;
    var q;
    if (isSelf) {
      q = { v: 1, p: 0 };
    } else {
      q = spat(e.x, e.y, listener);
      q.v *= (e.team !== localTeam ? 1.05 : 0.55);
      if (q.v <= 0.05) return;
    }
    playStep(q.v * (isSelf ? 0.72 : 1.08), q.p, 0.93 + Math.random() * 0.14);
  }

  function sndShot(wid, x, y, isSelf, listener) {
    if (!AU) return;
    var q = isSelf ? { v: 1, p: 0 } : spat(x, y, listener);
    if (q.v <= 0.02) return;
    var v = q.v;
    if (wid === "operator" || wid === "outlaw") {
      nz(0.48, 680, 0.5, 1.4, v, q.p, "lowpass", 200);
      tone(62, 0.38, 0.52 * v, "sawtooth", 28);
    } else if (wid === "marshal") {
      nz(0.32, 950, 0.6, 1.25, v, q.p, "lowpass", 280);
      tone(82, 0.25, 0.42 * v, "sawtooth", 38);
    } else if (wid === "vandal" || wid === "guardian") {
      nz(0.16, 1400, 0.6, 1.0, v, q.p);
      tone(95, 0.14, 0.36 * v, "square", 48);
    } else if (wid === "phantom" || wid === "spectre" || wid === "ghost") {
      nz(0.085, 2200, 0.7, 0.58, v, q.p);
      tone(190, 0.05, 0.14 * v, "triangle", 90);
    } else if (wid === "sheriff") {
      nz(0.22, 1500, 0.6, 1.1, v, q.p);
      tone(110, 0.2, 0.4 * v, "square", 50);
    } else {
      nz(0.12, 2300, 0.7, 0.88, v, q.p);
      tone(155, 0.1, 0.28 * v, "square", 70);
    }
  }

  function sndReload() {
    nz(0.05, 3500, 2, 0.5, 1, 0, "highpass");
    setTimeout(function () {
      nz(0.06, 3000, 2, 0.6, 1, 0, "highpass");
    }, 650);
  }

  function sndKnife() {
    nz(0.18, 600, 1, 0.7, 1, 0, "bandpass", 2500);
  }

  // Distinct headshot metallic dink vs body thud
  function sndHit(isHead) {
    if (isHead) {
      tone(2450, 0.09, 0.32, "triangle", 1900);
      tone(3700, 0.06, 0.18, "sine", 2800, 0.015);
    } else {
      tone(1450, 0.055, 0.2, "sine", 1100);
    }
  }

  // Rising Valorant-style multi-kill chime (1K..5K Ace)
  function sndKill(streak) {
    var s = Math.max(1, Math.min(5, streak || 1));
    var notes = [523.25, 587.33, 659.25, 783.99, 1046.5];
    var base = notes[s - 1];
    tone(base, 0.18, 0.28, "triangle", base * 1.12);
    tone(base * 1.5, 0.22, 0.18, "sine", base * 1.52, 0.06);
    if (s >= 5) {
      tone(base * 2, 0.35, 0.22, "triangle", base * 2, 0.12);
    }
  }

  function sndHurt() {
    tone(130, 0.14, 0.45, "sawtooth", 70);
  }

  function sndAbil(isUlt) {
    tone(isUlt ? 300 : 420, isUlt ? 0.55 : 0.28, 0.24, "sine", isUlt ? 1200 : 880);
  }

  function sndPickup() {
    tone(660, 0.06, 0.16, "triangle", 990);
  }

  function sndBeep(spike, listener) {
    if (!spike) return;
    var q = spat(spike.x, spike.y, listener);
    tone(1000, 0.06, 0.25 * Math.max(0.15, q.v), "square");
  }

  function sndBoom() {
    nz(1.3, 220, 0.4, 1.6, 1, 0, "lowpass", 50);
    tone(55, 1.0, 0.7, "sine", 25);
  }

  TS.Audio = {
    init: init,
    applyVol: applyVol,
    stopMusic: stopMusic,
    sndStep: sndStep,
    sndShot: sndShot,
    sndReload: sndReload,
    sndKnife: sndKnife,
    sndHit: sndHit,
    sndKill: sndKill,
    sndHurt: sndHurt,
    sndAbil: sndAbil,
    sndPickup: sndPickup,
    sndBeep: sndBeep,
    sndBoom: sndBoom
  };
})(typeof window !== "undefined" ? window : globalThis);
