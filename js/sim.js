// Core tactical FPS simulation engine: unified entities, weapon slots, 3D crate cover,
// dropped Spike, team-agnostic abilities, sound-aware bot AI, local prediction, and snapshots.
(function (root) {
  "use strict";

  var TS = (root.TS = root.TS || {});

  var nextIdSeq = 1;
  function genId(prefix) {
    return (prefix || "o") + "_" + (nextIdSeq++);
  }

  function cfg() { return TS.CFG; }
  function maps() { return TS.Maps; }
  function audio() { return TS.Audio; }
  function st() { return TS.ST || { pname: "Sen", mapId: "city" }; }
  function prof() {
    return TS.PROF || {
      coins: 0, owned: {}, eq: {}, fav: "volt",
      matches: 0, wins: 0, kills: 0, xp: 0, wd: { kolay: 0, orta: 0, zor: 0 }
    };
  }

  function rnd(a, b) {
    return a + Math.random() * (b - a);
  }

  function pk(arr) {
    return arr[(Math.random() * arr.length) | 0];
  }

  function shuffle(arr) {
    var out = arr.slice();
    for (var i = out.length - 1; i > 0; i--) {
      var j = (Math.random() * (i + 1)) | 0;
      var tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  function angd(a, b) {
    var d = a - b;
    while (d > Math.PI) d -= 6.283185307179586;
    while (d < -Math.PI) d += 6.283185307179586;
    return d;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function r1(v) {
    return Math.round(v * 10) / 10;
  }

  function r2(v) {
    return Math.round(v * 100) / 100;
  }

  function r3(v) {
    return Math.round(v * 1000) / 1000;
  }

  // Match state (TS.G) and round state (TS.R)
  var G = {
    mode: null,
    scr: "home",
    mapId: "city",
    diff: "orta",
    maxScore: 13,
    r: 0,
    scores: [0, 0],
    teamLs: [0, 0],
    atkT: 1,
    defT: 0,
    localId: "p0",
    localTeam: 0,
    players: [],
    st: {},
    res: null
  };

  var R = null;

  TS.G = G;
  TS.R = R;

  function setRound(roundState) {
    R = roundState;
    TS.R = R;
    return R;
  }

  function defaultInput() {
    return {
      f: 0,
      s: 0,
      a: null,
      pit: null,
      turn: 0,
      walk: false,
      crouch: false,
      jump: false,
      fire: false,
      shot: false,
      altFire: false,
      interact: false,
      interactTap: false,
      reload: false,
      drop: false,
      slot: 0,
      abil: null
    };
  }

  function pushEvent(ev) {
    if (!R) return;
    R.events.push(ev);
    if (R.events.length > 160) R.events.shift();
  }

  function pushFeed(entry) {
    if (!R) return;
    R.feed.unshift(entry);
    if (R.feed.length > 5) R.feed.length = 5;
  }

  function msg(text) {
    if (!R) return;
    R.msg = text;
    R.mt = 2.2;
  }

  function playerById(id) {
    if (!id) return null;
    for (var i = 0; i < G.players.length; i++) {
      if (G.players[i].id === id) return G.players[i];
    }
    return null;
  }

  function entityById(id) {
    if (!R || !id) return null;
    for (var i = 0; i < R.e.length; i++) {
      if (R.e[i].id === id) return R.e[i];
    }
    return null;
  }

  function getLocalPlayer() {
    if (!R) return null;
    var p = entityById(G.localId);
    if (p) return p;
    for (var i = 0; i < R.e.length; i++) {
      if (R.e[i].human) return R.e[i];
    }
    return R.e[0] || null;
  }

  function getCameraEntity() {
    if (!R) return null;
    var local = getLocalPlayer();
    if (local && local.hp > 0) return local;
    var team = local ? local.team : G.localTeam;
    if (R.spectateId) {
      var sp = entityById(R.spectateId);
      if (sp && sp.team === team && sp.hp > 0) return sp;
    }
    for (var i = 0; i < R.e.length; i++) {
      if (R.e[i].team === team && R.e[i].hp > 0) {
        R.spectateId = R.e[i].id;
        return R.e[i];
      }
    }
    R.spectateId = null;
    return null;
  }

  function cycleSpectate(dir) {
    if (!R) return null;
    var local = getLocalPlayer();
    var team = local ? local.team : G.localTeam;
    var mates = R.e.filter(function (e) {
      return e.team === team && e.hp > 0;
    });
    if (!mates.length) {
      R.spectateId = null;
      return null;
    }
    var cur = 0;
    for (var i = 0; i < mates.length; i++) {
      if (mates[i].id === R.spectateId) {
        cur = i;
        break;
      }
    }
    var stepDir = dir === undefined ? 1 : (dir < 0 ? -1 : 1);
    var next = (cur + stepDir + mates.length) % mates.length;
    R.spectateId = mates[next].id;
    return mates[next];
  }

  function setInput(id, patch) {
    var e = entityById(id || G.localId);
    if (!e) return;
    if (!e.input) e.input = defaultInput();
    Object.assign(e.input, patch);
  }

  // ---- Weapon Slot Helpers ----

  function isKnife(e) {
    if (!e) return true;
    if (e.activeSlot === 3) return true;
    if (e.activeSlot === 1 && !e.primary) return true;
    if (e.activeSlot === 2 && !e.sidearm) return true;
    return false;
  }

  function activeWeapon(e) {
    if (!e) return null;
    var W = cfg().WEAPONS;
    if (e.activeSlot === 1 && e.primary) return W[e.primary] || null;
    if (e.activeSlot === 2 && e.sidearm) return W[e.sidearm] || null;
    return null;
  }

  function currentAmmo(e) {
    if (!e) return 0;
    if (e.activeSlot === 1) return e.ammo1 | 0;
    if (e.activeSlot === 2) return e.ammo2 | 0;
    return 0;
  }

  function setCurrentAmmo(e, val) {
    if (!e) return;
    var v = Math.max(0, val | 0);
    if (e.activeSlot === 1) e.ammo1 = v;
    else if (e.activeSlot === 2) e.ammo2 = v;
  }

  function syncEntityWeapon(e) {
    e.wp = activeWeapon(e);
  }

  function switchSlot(e, slot) {
    if (!e || e.hp <= 0) return false;
    if (slot === 1 && !e.primary) return false;
    if (slot === 2 && !e.sidearm) return false;
    if (slot !== 1 && slot !== 2 && slot !== 3) return false;
    if (e.activeSlot === slot) {
      syncEntityWeapon(e);
      return true;
    }
    e.activeSlot = slot;
    e.rl = 0;
    e.zl = 0;
    e.zoom = 1;
    syncEntityWeapon(e);
    return true;
  }

  function dropWeapon(e, onDeath) {
    if (!R || !e) return null;
    var M = maps();
    if (onDeath) {
      if (!e.primary) return null;
      var deathDrop = {
        id: genId("drop"),
        wid: e.primary,
        ammo: e.ammo1,
        x: e.x,
        y: e.y,
        ignoreId: null,
        ignoreT: 0
      };
      R.drops.push(deathDrop);
      e.primary = null;
      e.ammo1 = 0;
      if (e.activeSlot === 1) e.activeSlot = e.sidearm ? 2 : 3;
      syncEntityWeapon(e);
      return deathDrop;
    }
    if (e.hp <= 0) return null;
    var dx = e.x + Math.cos(e.a) * 14;
    var dy = e.y + Math.sin(e.a) * 14;
    if (M.hit(dx, dy, 6, 0)) {
      dx = e.x;
      dy = e.y;
    }
    var drop = null;
    if (e.activeSlot === 1 && e.primary) {
      drop = {
        id: genId("drop"),
        wid: e.primary,
        ammo: e.ammo1,
        x: dx,
        y: dy,
        ignoreId: e.id,
        ignoreT: 0.65
      };
      R.drops.push(drop);
      e.primary = null;
      e.ammo1 = 0;
      e.rl = 0;
      e.zl = 0;
      e.zoom = 1;
      e.activeSlot = e.sidearm ? 2 : 3;
      syncEntityWeapon(e);
      return drop;
    }
    if (e.activeSlot === 2 && e.sidearm && e.primary) {
      drop = {
        id: genId("drop"),
        wid: e.sidearm,
        ammo: e.ammo2,
        x: dx,
        y: dy,
        ignoreId: e.id,
        ignoreT: 0.65
      };
      R.drops.push(drop);
      e.sidearm = null;
      e.ammo2 = 0;
      e.rl = 0;
      e.zl = 0;
      e.zoom = 1;
      e.activeSlot = 1;
      syncEntityWeapon(e);
      return drop;
    }
    return null;
  }

  function equipDrop(e, idx) {
    var d = R.drops[idx];
    if (!d) return false;
    var W = cfg().WEAPONS;
    var w = W[d.wid];
    if (!w) return false;
    R.drops.splice(idx, 1);

    if (w.slot === "primary") {
      if (e.primary) {
        R.drops.push({
          id: genId("drop"),
          wid: e.primary,
          ammo: e.ammo1,
          x: d.x,
          y: d.y,
          ignoreId: e.id,
          ignoreT: 0.65
        });
      }
      e.primary = d.wid;
      e.ammo1 = d.ammo;
      switchSlot(e, 1);
    } else {
      if (e.sidearm) {
        R.drops.push({
          id: genId("drop"),
          wid: e.sidearm,
          ammo: e.ammo2,
          x: d.x,
          y: d.y,
          ignoreId: e.id,
          ignoreT: 0.65
        });
      }
      e.sidearm = d.wid;
      e.ammo2 = d.ammo;
      switchSlot(e, 2);
    }

    pushEvent({ t: "pickup", id: e.id, wid: d.wid, x: e.x, y: e.y });
    if (e.id === G.localId && audio()) audio().sndPickup();
    return true;
  }

  function checkAutoPickup(e) {
    if (!R || !e || e.hp <= 0 || e.primary !== null) return false;
    var W = cfg().WEAPONS;
    var bestIdx = -1;
    var bestDist = 22.001;
    for (var i = 0; i < R.drops.length; i++) {
      var d = R.drops[i];
      if (d.ignoreId === e.id && d.ignoreT > 0) continue;
      var w = W[d.wid];
      if (!w || w.slot !== "primary") continue;
      var dist = Math.hypot(d.x - e.x, d.y - e.y);
      if (dist <= bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) return equipDrop(e, bestIdx);
    return false;
  }

  function pickupNearby(e, maxRange) {
    if (!R || !e || e.hp <= 0) return false;
    var bestIdx = -1;
    var bestDist = maxRange || 34;
    for (var i = 0; i < R.drops.length; i++) {
      var d = R.drops[i];
      var dist = Math.hypot(d.x - e.x, d.y - e.y);
      if (dist <= bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) return equipDrop(e, bestIdx);
    return false;
  }

  function checkSpikePickup(e) {
    if (!R || !R.droppedSpike || R.spike || !e || e.hp <= 0 || e.team !== R.atkT) return false;
    var dist = Math.hypot(e.x - R.droppedSpike.x, e.y - R.droppedSpike.y);
    if (dist <= 26) {
      e.hasSpike = true;
      e.planter = true;
      R.droppedSpike = null;
      pushFeed(e.name + " Spike'ı aldı");
      pushEvent({ t: "spike_pick", id: e.id, x: e.x, y: e.y });
      if (e.id === G.localId && audio()) audio().sndPickup();
      return true;
    }
    return false;
  }

  // ---- Movement & Noise ----

  function mv(e, dx, dy) {
    var M = maps();
    var z = e.z || 0;
    if (!M.hit(e.x + dx, e.y, 9, z)) e.x += dx;
    if (!M.hit(e.x, e.y + dy, 9, z)) e.y += dy;
  }

  function emitNoise(x, y, radius, sourceTeam) {
    if (!R || radius <= 0) return;
    for (var i = 0; i < R.e.length; i++) {
      var b = R.e[i];
      if (b.human || b.dummy || b.hp <= 0 || b.team === sourceTeam) continue;
      var hear = (b.D && b.D.hear !== undefined) ? b.D.hear : 0.75;
      if (Math.hypot(b.x - x, b.y - y) <= radius * hear) {
        b.lastHeard = { x: x, y: y, t: 4.0 };
      }
    }
  }

  // ---- Particles & Decals ----

  function spawnDecal(x, y, z, kind) {
    if (!R) return;
    R.decals.push({ x: x, y: y, z: z, kind: kind, t: 18 });
    while (R.decals.length > 60) R.decals.shift();
  }

  function spawnParticles(x, y, z, kind, count) {
    if (!R) return;
    var n = count || 4;
    var col = kind === "blood" ? "#d92b3a" : kind === "crate" ? "#d69452" : "#ffe08a";
    for (var i = 0; i < n; i++) {
      var a = Math.random() * 6.2832;
      var spd = rnd(28, 85);
      R.particles.push({
        x: x,
        y: y,
        z: z,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        vz: rnd(20, 90),
        col: col,
        size: kind === "blood" ? 2.4 : 1.8,
        t: rnd(0.22, 0.45)
      });
    }
    while (R.particles.length > 80) R.particles.shift();
  }

  // ---- Economy & Match Lifecycle ----

  function initState(scr) {
    var dd = G.diff || "orta";
    G.mode = null;
    G.scr = scr || "home";
    G.mapId = st().mapId || "city";
    G.diff = dd;
    G.maxScore = 13;
    G.r = 0;
    G.scores = [0, 0];
    G.teamLs = [0, 0];
    G.atkT = 1;
    G.defT = 0;
    G.localId = "p0";
    G.localTeam = 0;
    G.players = [];
    G.st = {};
    G.res = null;
    setRound(null);
    return G;
  }

  function makePlayerEntry(spec) {
    return {
      id: spec.id,
      peerId: spec.peerId || null,
      name: spec.name || "Oyuncu",
      team: spec.team ? 1 : 0,
      agid: spec.agid || "volt",
      human: !!spec.human,
      cr: 800,
      ult: 0,
      ls: 0,
      keep: { primary: null, sidearm: "classic", armor: "none" },
      sel: { primary: null, sidearm: "classic", armor: "none", q: false, e: false, ready: !spec.human },
      eq: spec.eq ? Object.assign({}, spec.eq) : {}
    };
  }

  function initMatch(opts) {
    opts = opts || {};
    var C = cfg();
    var M = maps();
    var mode = opts.mode || (opts.online ? "online" : "solo");
    var mapId = opts.mapId || st().mapId || "city";
    if (!M.CATALOG[mapId] || mapId === "range") mapId = "city";
    M.loadMap(mapId);

    G.mode = mode;
    G.mapId = mapId;
    G.diff = opts.diff || G.diff || "orta";
    G.maxScore = opts.maxScore || 13;
    G.r = 0;
    G.scores = [0, 0];
    G.teamLs = [0, 0];
    G.atkT = 1;
    G.defT = 0;
    G.players = [];
    G.st = {};
    G.res = null;
    setRound(null);

    var botPool = shuffle(C.BOT_NAMES);
    var usedNames = {};
    function nextBotName() {
      while (botPool.length) {
        var nm = botPool.pop();
        if (!usedNames[nm]) {
          usedNames[nm] = true;
          return nm;
        }
      }
      return "Bot " + (nextIdSeq++);
    }

    var teamSize = opts.teamSize || 5;
    var fillBots = opts.fillBots !== undefined ? !!opts.fillBots : true;
    var onlineList = opts.slots || opts.players || opts.humans;

    if (mode === "online" && Array.isArray(onlineList)) {
      var raw = onlineList;
      var matchedLocalId = null;
      for (var i = 0; i < raw.length; i++) {
        var s = raw[i];
        var pid = s.id || ("p" + i);
        usedNames[s.name] = true;
        if (opts.localPeerId && s.peerId === opts.localPeerId) matchedLocalId = pid;
        G.players.push(makePlayerEntry({
          id: pid,
          peerId: s.peerId || null,
          name: s.name || ("Oyuncu " + (i + 1)),
          team: s.team ? 1 : 0,
          agid: s.agid || C.AGENTS[i % C.AGENTS.length].id,
          human: s.human !== undefined ? !!s.human : true,
          eq: s.eq || {}
        }));
      }
      G.localId = opts.localId || matchedLocalId || (G.players[0] ? G.players[0].id : "p0");
      var localSlot = playerById(G.localId);
      G.localTeam = localSlot ? localSlot.team : 0;

      if (fillBots) {
        for (var tm = 0; tm <= 1; tm++) {
          var existing = G.players.filter(function (p) { return p.team === tm; });
          var takenAgents = {};
          existing.forEach(function (p) { takenAgents[p.agid] = true; });
          var avail = shuffle(C.AGENTS.filter(function (a) { return !takenAgents[a.id]; }));
          var fallback = shuffle(C.AGENTS);
          var idx = 0;
          while (existing.length + idx < teamSize) {
            var ag = avail.length ? avail.pop() : fallback[idx % fallback.length];
            G.players.push(makePlayerEntry({
              id: "bot_" + tm + "_" + (idx + 1),
              peerId: null,
              name: nextBotName(),
              team: tm,
              agid: ag.id,
              human: false,
              eq: {}
            }));
            idx++;
          }
        }
      }
    } else {
      // Solo 5v5
      var localId = opts.localId || "p0";
      var localAgid = opts.agid || opts.agentId || prof().fav || "volt";
      var localName = opts.localName || st().pname || "Sen";
      usedNames[localName] = true;
      G.localId = localId;
      G.localTeam = 0;

      G.players.push(makePlayerEntry({
        id: localId,
        peerId: null,
        name: localName,
        team: 0,
        agid: localAgid,
        human: true,
        eq: Object.assign({}, prof().eq)
      }));

      var allyAgents = shuffle(C.AGENTS.filter(function (a) { return a.id !== localAgid; })).slice(0, teamSize - 1);
      for (var a = 0; a < allyAgents.length; a++) {
        G.players.push(makePlayerEntry({
          id: "bot_0_" + (a + 1),
          peerId: null,
          name: nextBotName(),
          team: 0,
          agid: allyAgents[a].id,
          human: false,
          eq: {}
        }));
      }

      var enemyAgents = shuffle(C.AGENTS).slice(0, teamSize);
      for (var b = 0; b < enemyAgents.length; b++) {
        G.players.push(makePlayerEntry({
          id: "bot_1_" + (b + 1),
          peerId: null,
          name: nextBotName(),
          team: 1,
          agid: enemyAgents[b].id,
          human: false,
          eq: {}
        }));
      }
    }

    G.players.forEach(function (p) {
      G.st[p.id] = { k: 0, d: 0, a: 0 };
    });

    return G;
  }

  function nextRound() {
    G.r++;
    var half = Math.floor(G.maxScore - 1);
    var isHalftime = G.r === half + 1;
    var isOvertime = G.scores[0] === G.maxScore - 1 && G.scores[1] === G.maxScore - 1;

    if (isOvertime) {
      G.teamLs = [0, 0];
      G.players.forEach(function (p) {
        p.cr = 5000;
        p.ls = 0;
        p.keep = { primary: null, sidearm: "classic", armor: "none" };
      });
      var otIdx = Math.max(0, G.r - (half * 2 + 1));
      if (otIdx % 2 === 0) {
        G.defT = 0;
        G.atkT = 1;
      } else {
        G.defT = 1;
        G.atkT = 0;
      }
    } else if (isHalftime) {
      G.teamLs = [0, 0];
      G.players.forEach(function (p) {
        p.cr = 800;
        p.ls = 0;
        p.keep = { primary: null, sidearm: "classic", armor: "none" };
      });
      var prevAtk = G.atkT;
      G.atkT = G.defT;
      G.defT = prevAtk;
    } else if (G.r <= half) {
      G.defT = 0;
      G.atkT = 1;
    } else {
      G.defT = 1;
      G.atkT = 0;
    }

    if (G.r > 1) {
      G.players.forEach(function (p) {
        p.ult = Math.min(7, (p.ult || 0) + 1);
      });
    }

    G.players.forEach(function (p) {
      p.sel = {
        primary: p.keep.primary || null,
        sidearm: p.keep.sidearm || "classic",
        armor: p.keep.armor || "none",
        q: false,
        e: false,
        ready: !p.human
      };
    });

    G.scr = "buy";
    return G;
  }

  function buyCost(player, sel) {
    var C = cfg();
    var W = C.WEAPONS;
    var AR = C.ARMOR;
    var keep = player.keep || { primary: null, sidearm: "classic", armor: "none" };
    var total = 0;
    if (sel.primary && sel.primary !== keep.primary && W[sel.primary]) {
      total += W[sel.primary].p;
    }
    if (sel.sidearm && sel.sidearm !== keep.sidearm && W[sel.sidearm]) {
      total += W[sel.sidearm].p;
    }
    if (sel.armor && sel.armor !== keep.armor && AR[sel.armor]) {
      total += AR[sel.armor].p;
    }
    if (sel.q) total += 100;
    if (sel.e) total += 200;
    return total;
  }

  function applyBuy(playerOrId, sel) {
    var player = typeof playerOrId === "string" ? playerById(playerOrId) : playerOrId;
    if (!player || !sel) return false;
    var candidate = {
      primary: sel.primary !== undefined ? sel.primary : player.sel.primary,
      sidearm: sel.sidearm !== undefined ? sel.sidearm : player.sel.sidearm,
      armor: sel.armor !== undefined ? sel.armor : player.sel.armor,
      q: sel.q !== undefined ? !!sel.q : !!player.sel.q,
      e: sel.e !== undefined ? !!sel.e : !!player.sel.e,
      ready: sel.ready !== undefined ? !!sel.ready : !!player.sel.ready
    };
    var cost = buyCost(player, candidate);
    if (cost > player.cr) return false;
    player.sel = candidate;
    return true;
  }

  function setPlayerSel(playerId, patch) {
    var p = playerById(playerId || G.localId);
    if (!p) return false;
    var next = Object.assign({}, p.sel, patch);
    return applyBuy(p, next);
  }

  function chooseBotBuy(p) {
    var keep = p.keep || { primary: null, sidearm: "classic", armor: "none" };
    var sel = {
      primary: keep.primary || null,
      sidearm: keep.sidearm || "classic",
      armor: keep.armor || "none",
      q: false,
      e: false,
      ready: true
    };
    var budget = p.cr;

    // Try upgrading armor & primary if not already carrying a strong primary
    var trySet = function (patch) {
      var cand = Object.assign({}, sel, patch);
      if (buyCost(p, cand) <= budget) {
        sel = cand;
        return true;
      }
      return false;
    };

    if (!sel.primary) {
      var eff = budget + rnd(-350, 350);
      if (eff >= 3900) {
        trySet({ primary: pk(["vandal", "phantom", "guardian", "vandal", "phantom"]), armor: "heavy" });
      } else if (eff >= 2200) {
        trySet({ primary: pk(["spectre", "bulldog", "stinger", "ares"]), armor: "light" });
      } else if (eff >= 900) {
        trySet({ sidearm: pk(["sheriff", "ghost", "frenzy"]) });
      }
    }

    if (sel.armor === "none") {
      if (!trySet({ armor: "heavy" })) trySet({ armor: "light" });
    } else if (sel.armor === "light") {
      trySet({ armor: "heavy" });
    }

    // Bots purchase abilities whenever credits permit
    trySet({ q: true });
    trySet({ e: true });

    p.sel = sel;
    return sel;
  }

  function newRoundState() {
    return {
      e: [],
      smokes: [],
      tr: [],
      decals: [],
      particles: [],
      drops: [],
      feed: [],
      events: [],
      spike: null,
      droppedSpike: null,
      sp: null,
      t: 120,
      freeze: 3,
      reveal: [0, 0],
      kills: 0,
      atkT: G.atkT,
      defT: G.defT,
      site: "A",
      siteC: [1, 1],
      over: -1,
      why: "",
      ot: 0,
      cal: [null, null],
      skull: 0,
      sk: null,
      multiBanner: null,
      bp: 0,
      kt: 0,
      kh: false,
      hm: 0,
      dm: 0,
      dd: null,
      mf: 0,
      kick: 0,
      burst: 0,
      zoom: 1,
      zl: 0,
      bob: 0,
      vk: 0,
      fl: 0,
      heal: 0,
      msg: "",
      mt: 0,
      tm: 0,
      mapOpen: false,
      spectateId: null,
      range: false,
      rs: null,
      wi: 0,
      clouds: [],
      traps: [],
      turrets: [],
      blasts: [],
      flashes: [],
      stop: 0,
      finished: false
    };
  }

  function makeEntity(opts) {
    var C = cfg();
    var M = maps();
    var W = C.WEAPONS;
    var primary = opts.primary && W[opts.primary] ? opts.primary : null;
    var sidearm = opts.sidearm && W[opts.sidearm] ? opts.sidearm : (opts.sidearm === null ? null : "classic");
    var slot = primary ? 1 : (sidearm ? 2 : 3);
    var e = {
      id: opts.id || genId("e"),
      peerId: opts.peerId || null,
      name: opts.name || "Oyuncu",
      team: opts.team ? 1 : 0,
      agid: opts.agid || "volt",
      human: !!opts.human,
      dummy: !!opts.dummy,
      x: opts.x || 64,
      y: opts.y || 64,
      z: 0,
      vz: 0,
      eye: M.State.EH,
      a: opts.a || 0,
      pit: 0,
      hp: 100,
      sh: opts.sh || 0,
      primary: primary,
      sidearm: sidearm,
      activeSlot: slot,
      ammo1: primary ? W[primary].mag : 0,
      ammo2: sidearm ? W[sidearm].mag : 0,
      wp: null,
      cd: 0,
      rl: 0,
      qc: opts.qc ? 1 : 0,
      ec: opts.ec ? 1 : 0,
      ultT: 0,
      dmx: 1,
      boost: 0,
      invis: 0,
      blind: 0,
      healFx: 0,
      mvf: 0,
      silent: false,
      kick: 0,
      kickX: 0,
      burst: 0,
      bt: 0,
      zoom: 1,
      zl: 0,
      vk: 0,
      kt: 0,
      kh: false,
      bob: 0,
      mf: 0,
      sw: 0,
      ph: 0,
      lst: 0,
      lx: opts.x || 64,
      ly: opts.y || 64,
      hasSpike: !!opts.hasSpike,
      planter: !!opts.hasSpike,
      pp: 0,
      dp: 0,
      hit: {},
      roundKills: 0,
      D: opts.D || C.DIFF.orta,
      gt: opts.gt || [1, 1],
      rt: 0,
      sd: 0,
      sdir: 1,
      stp: 0,
      bc: 0,
      abilCd: rnd(1.0, 2.5),
      lastSeen: null,
      lastHeard: null,
      input: defaultInput(),
      eq: opts.eq || {}
    };
    syncEntityWeapon(e);
    return e;
  }

  function startRound() {
    if (G.r === 0) nextRound();
    var C = cfg();
    var M = maps();
    var T = M.State.T;
    var sites = M.State.sites.length ? M.State.sites : ["A"];
    var site = pk(sites);
    var siteTiles = M.State.TL[site] && M.State.TL[site].length ? M.State.TL[site] : [[1, 1]];
    var siteC = siteTiles[Math.floor(siteTiles.length / 2)] || siteTiles[0];

    var round = newRoundState();
    round.atkT = G.atkT;
    round.defT = G.defT;
    round.site = site;
    round.siteC = siteC;
    setRound(round);

    var sa = shuffle(M.State.TL.a);
    var sd = shuffle(M.State.TL.d);
    var ia = 0;
    var id = 0;
    var teamCount = [0, 0];

    function nextSpawn(team) {
      var arr = team === round.atkT ? sa : sd;
      var idx = team === round.atkT ? ia++ : id++;
      var tile = arr[idx % Math.max(1, arr.length)] || [2, 2];
      return { x: tile[0] * T + T / 2, y: tile[1] * T + T / 2 };
    }

    // Choose who carries Spike on attacking team: prefer local human, else first human, else first attacker
    var attackers = G.players.filter(function (p) { return p.team === round.atkT; });
    var carrierId = null;
    for (var ci = 0; ci < attackers.length; ci++) {
      if (attackers[ci].id === G.localId) {
        carrierId = attackers[ci].id;
        break;
      }
    }
    if (!carrierId) {
      for (var hi = 0; hi < attackers.length; hi++) {
        if (attackers[hi].human) {
          carrierId = attackers[hi].id;
          break;
        }
      }
    }
    if (!carrierId && attackers.length) carrierId = attackers[0].id;

    G.players.forEach(function (p) {
      if (!p.human) chooseBotBuy(p);
      var cost = buyCost(p, p.sel);
      if (cost <= p.cr) {
        p.cr -= cost;
      } else {
        // Fallback to kept loadout if selection somehow exceeds credits
        p.sel = {
          primary: p.keep.primary || null,
          sidearm: p.keep.sidearm || "classic",
          armor: p.keep.armor || "none",
          q: false,
          e: false,
          ready: true
        };
      }

      var pos = nextSpawn(p.team);
      var idxInTeam = teamCount[p.team]++;
      var guardSite = p.team === round.atkT ? site : sites[idxInTeam % sites.length];
      var gTiles = M.State.TL[guardSite] && M.State.TL[guardSite].length ? M.State.TL[guardSite] : siteTiles;
      var gt = gTiles[(Math.random() * gTiles.length) | 0] || siteC;
      var armorDef = C.ARMOR[p.sel.armor] || C.ARMOR.none;
      var botDiff = p.team === G.localTeam ? C.DIFF.orta : (C.DIFF[G.diff] || C.DIFF.orta);

      var ent = makeEntity({
        id: p.id,
        peerId: p.peerId || null,
        name: p.name,
        team: p.team,
        agid: p.agid,
        human: p.human,
        x: pos.x,
        y: pos.y,
        a: p.team === round.atkT ? -Math.PI / 2 : Math.PI / 2,
        sh: armorDef.sh,
        primary: p.sel.primary,
        sidearm: p.sel.sidearm || "classic",
        qc: p.sel.q ? 1 : 0,
        ec: p.sel.e ? 1 : 0,
        hasSpike: p.id === carrierId,
        D: botDiff,
        gt: gt,
        eq: p.eq
      });

      // Match original facing convention (0 vs PI works well too; orient toward map center)
      ent.a = p.team === round.atkT ? -Math.PI / 2 : Math.PI / 2;
      round.e.push(ent);
    });

    G.scr = "live";
    return round;
  }

  function startRange() {
    var C = cfg();
    var M = maps();
    var T = M.State.T;
    M.loadMap("range");

    G.mode = "range";
    G.mapId = "range";
    G.r = 1;
    G.scores = [0, 0];
    G.atkT = 0;
    G.defT = 1;
    G.localId = "p0";
    G.localTeam = 0;
    G.st = { p0: { k: 0, d: 0, a: 0 } };
    G.players = [makePlayerEntry({
      id: "p0",
      name: st().pname || "Sen",
      team: 0,
      agid: prof().fav || "volt",
      human: true,
      eq: Object.assign({}, prof().eq)
    })];
    G.players[0].ult = 7;

    var round = newRoundState();
    round.range = true;
    round.freeze = 0;
    round.atkT = 0;
    round.defT = 1;
    round.rs = { shots: 0, hits: 0, heads: 0 };
    round.wi = 0;
    setRound(round);

    var p = makeEntity({
      id: "p0",
      name: st().pname || "Sen",
      team: 0,
      agid: prof().fav || "volt",
      human: true,
      x: 3 * T + 16,
      y: 6 * T + 16,
      a: 0,
      primary: null,
      sidearm: "classic",
      qc: 1,
      ec: 1,
      eq: Object.assign({}, prof().eq)
    });
    round.e.push(p);

    var dummySpecs = [
      [8, 6, 0, 0], [13, 6, 0, 0], [20, 3, 0, 0], [20, 9, 0, 0],
      [24, 6, 1.4, 70], [27, 3, 0, 0], [27, 9, 0, 0], [28, 6, 2.2, 50]
    ];
    for (var i = 0; i < dummySpecs.length; i++) {
      var q = dummySpecs[i];
      var d = makeEntity({
        id: "dummy_" + (i + 1),
        name: "Hedef " + (i + 1),
        team: 1,
        agid: C.AGENTS[i % C.AGENTS.length].id,
        human: false,
        dummy: true,
        x: q[0] * T + 16,
        y: q[1] * T + 16,
        a: Math.PI
      });
      d.bx = d.x;
      d.mv = q[2];
      d.rg = q[3];
      round.e.push(d);
    }

    G.scr = "live";
    return round;
  }

  function rangeWeapon(idx) {
    if (!R || !R.range) return null;
    var W = cfg().WEAPONS;
    var keys = Object.keys(W);
    var i = ((idx % keys.length) + keys.length) % keys.length;
    R.wi = i;
    var wid = keys[i];
    var w = W[wid];
    var p = getLocalPlayer();
    if (!p) return null;
    if (w.slot === "primary") {
      p.primary = wid;
      p.ammo1 = w.mag;
      switchSlot(p, 1);
    } else {
      p.sidearm = wid;
      p.ammo2 = w.mag;
      switchSlot(p, 2);
    }
    p.rl = 0;
    p.zl = 0;
    p.zoom = 1;
    msg(w.n + " · " + w.cat);
    return w;
  }

  function exitRange() {
    if (R) R.stop = 1;
    G.mode = null;
    maps().loadMap(st().mapId || "city");
    G.scr = "home";
  }

  function finishRound() {
    if (!R || R.finished) return G.res;
    R.finished = true;
    R.stop = 1;

    var winTeam = R.over >= 0 ? R.over : R.defT;
    G.scores[winTeam] = (G.scores[winTeam] || 0) + 1;
    G.teamLs[winTeam] = 0;
    G.teamLs[1 - winTeam] = (G.teamLs[1 - winTeam] || 0) + 1;

    var summaryById = {};
    G.players.forEach(function (mp) {
      var e = entityById(mp.id);
      var won = mp.team === winTeam;
      var died = !e || e.hp <= 0;
      var kills = e ? (e.roundKills || 0) : 0;
      mp.ls = won ? 0 : G.teamLs[mp.team];
      var gain = won ? 3000 : (1900 + 500 * Math.min(mp.ls, 2));
      mp.cr = Math.min(9000, mp.cr + gain + kills * 200);
      mp.ult = Math.min(7, (mp.ult || 0) + kills);
      summaryById[mp.id] = { kills: kills, died: died, gain: gain, kb: kills * 200 };
      if (died) {
        mp.keep = { primary: null, sidearm: "classic", armor: "none" };
      } else {
        mp.keep = {
          primary: e.primary || null,
          sidearm: e.sidearm || "classic",
          armor: e.sh >= 35 ? "heavy" : e.sh > 0 ? "light" : "none"
        };
      }
    });

    var lp = playerById(G.localId) || G.players[0];
    var le = lp ? entityById(lp.id) : null;
    var localWin = lp ? (lp.team === winTeam) : (winTeam === G.localTeam);
    var localDied = !le || le.hp <= 0;
    var localKills = le ? (le.roundKills || 0) : 0;
    var localGain = localWin ? 3000 : (1900 + 500 * Math.min(lp ? lp.ls : 0, 2));

    G.res = {
      win: localWin,
      winTeam: winTeam,
      why: R.why || "",
      gain: localGain,
      kb: localKills * 200,
      kills: localKills,
      died: localDied,
      summaryById: summaryById,
      reward: 0
    };

    var endm = G.scores[0] >= G.maxScore || G.scores[1] >= G.maxScore;
    if (!R.range) {
      var P = prof();
      P.kills += localKills;
      P.xp += localKills * 10;
      if (endm) {
        var wonMatch = G.scores[G.localTeam] >= G.maxScore;
        P.matches++;
        P.xp += wonMatch ? 100 : 40;
        if (wonMatch) {
          P.wins++;
          if (G.mode === "solo") {
            P.wd[G.diff] = (P.wd[G.diff] || 0) + 1;
            var rew = (cfg().REWARDS && cfg().REWARDS[G.diff]) || 30;
            G.res.reward = rew;
            P.coins += rew;
          }
        }
      }
      if (TS.saveProfile) TS.saveProfile();
    }

    G.scr = endm ? "end" : "res";
    if (typeof Sim.onRoundEnd === "function") {
      Sim.onRoundEnd(G.res, endm);
    }
    return G.res;
  }

  // ---- Combat & Damage ----

  function alive(team) {
    if (!R) return 0;
    var n = 0;
    for (var i = 0; i < R.e.length; i++) {
      if (R.e[i].team === team && R.e[i].hp > 0) n++;
    }
    return n;
  }

  function over(team, why) {
    if (!R || R.over >= 0) return;
    R.over = team;
    R.why = why;
  }

  function kstat(from, victim) {
    G.st = G.st || {};
    if (from && from.id) {
      var ks = G.st[from.id] || (G.st[from.id] = { k: 0, d: 0, a: 0 });
      ks.k++;
    }
    if (victim && victim.id) {
      var vs = G.st[victim.id] || (G.st[victim.id] = { k: 0, d: 0, a: 0 });
      vs.d++;
    }
    if (victim && victim.hit) {
      for (var aid in victim.hit) {
        if (Object.prototype.hasOwnProperty.call(victim.hit, aid)) {
          if ((!from || aid !== from.id) && victim.hit[aid]) {
            var as = G.st[aid] || (G.st[aid] = { k: 0, d: 0, a: 0 });
            as.a++;
          }
        }
      }
    }
  }

  function dmg(victim, amount, from, zn, hitPos) {
    if (!R || !victim || victim.hp <= 0) return;
    var isHead = zn === 2;
    if (from && from.id) {
      victim.hit = victim.hit || {};
      victim.hit[from.id] = true;
    }

    var shAbsorb = Math.min(victim.sh, amount * 0.66);
    victim.sh -= shAbsorb;
    victim.hp -= (amount - shAbsorb);

    var hx = hitPos ? hitPos.x : victim.x;
    var hy = hitPos ? hitPos.y : victim.y;
    var hz = hitPos ? hitPos.z : (victim.eye + (victim.z || 0));
    spawnParticles(hx, hy, hz, "blood", isHead ? 7 : 4);

    pushEvent({
      t: "hit",
      aid: from ? from.id : null,
      ax: from && from.x !== undefined ? r1(from.x) : r1(hx),
      ay: from && from.y !== undefined ? r1(from.y) : r1(hy),
      vid: victim.id,
      x: r1(hx),
      y: r1(hy),
      z: r1(hz),
      hs: isHead,
      dmg: Math.round(amount)
    });

    if (from && from.id === G.localId) {
      R.hm = isHead ? 0.4 : 0.2;
      if (audio()) audio().sndHit(isHead);
      if (R.rs) {
        R.rs.hits++;
        if (isHead) R.rs.heads++;
      }
    }

    if (victim.id === G.localId) {
      R.dm = 0.3;
      if (audio()) audio().sndHurt();
      if (from && from.x !== undefined) {
        R.dd = { x: from.x, y: from.y, t: 0.9 };
      }
    }

    if (!victim.human && !victim.dummy && from && from.x !== undefined) {
      victim.lastSeen = { x: from.x, y: from.y, t: 3.0 };
    }

    if (victim.hp <= 0) {
      victim.hp = 0;
      victim.pp = 0;
      victim.dp = 0;
      kstat(from, victim);

      var streak = 1;
      if (from) {
        from.roundKills = (from.roundKills || 0) + 1;
        streak = from.roundKills;
      }

      // Drop primary weapon on death (not in range dummies)
      if (!victim.dummy) {
        dropWeapon(victim, true);
      }

      // Drop Spike on planter death before plant
      if (victim.hasSpike && !R.spike) {
        victim.hasSpike = false;
        victim.planter = false;
        R.droppedSpike = { x: victim.x, y: victim.y };
        pushFeed("Spike düştü!");
        pushEvent({ t: "spike_drop", x: r1(victim.x), y: r1(victim.y) });
      }

      pushFeed({
        k: from ? from.name : "?",
        v: victim.name,
        kt: from ? from.team : 0,
        vt: victim.team,
        hs: isHead,
        streak: streak
      });

      pushEvent({
        t: "kill",
        kid: from ? from.id : null,
        kn: from ? from.name : "?",
        kt: from ? from.team : 0,
        vid: victim.id,
        vn: victim.name,
        vt: victim.team,
        hs: isHead,
        streak: streak
      });

      if (from && from.id === G.localId) {
        R.kills++;
        R.skull = 1.8;
        R.sk = { n: victim.name, hs: isHead, streak: streak };
        if (streak >= 2) {
          R.multiBanner = {
            text: streak >= 5 ? "ACE!" : (streak + "K"),
            streak: streak,
            t: 2.0
          };
        }
        if (audio()) audio().sndKill(streak);
      }
    }
  }

  function fire(e, ang, pit, sp) {
    if (!R || !e) return null;
    var M = maps();
    var T = M.State.T;
    var w = activeWeapon(e);
    if (!w) return null;

    var hum = e.human;
    var listener = getCameraEntity();
    if (audio()) audio().sndShot(w.id, e.x, e.y, listener && e.id === listener.id, listener);
    emitNoise(e.x, e.y, (w.snd || 14) * T, e.team);

    ang += (Math.random() - 0.5) * (sp || 0) * 2;
    var dx = Math.cos(ang);
    var dy = Math.sin(ang);
    var eh = e.eye + (e.z || 0);
    var tanPit = Math.tan(pit || 0);
    var maxDist = T * 30;

    // Trace against walls and crates first so crate cover physically blocks bullets
    var worldHit = M.traceWorldRay(e.x, e.y, eh, dx, dy, tanPit, maxDist);
    var worldDist = worldHit.dist;

    var best = null;
    var bd = worldDist;
    var bz = 1;
    var bhz = eh;

    for (var i = 0; i < R.e.length; i++) {
      var o = R.e[i];
      if (o.team === e.team || o.hp <= 0) continue;
      var vx = o.x - e.x;
      var vy = o.y - e.y;
      var pr = vx * dx + vy * dy;
      if (pr <= 0 || pr >= bd) continue;
      var pp = Math.abs(vx * dy - vy * dx);

      var crouched = o.eye < 16;
      var topH = crouched ? 15.5 : 31;
      var headMin = crouched ? 11.5 : 24;
      var bodyMin = crouched ? 6.5 : 13;
      var hz = eh + tanPit * pr - (o.z || 0);

      var zn;
      if (hum) {
        if (hz < 0 || hz > topH) continue;
        zn = hz >= headMin ? 2 : hz >= bodyMin ? 1 : 0;
        var hitRad = zn === 2 ? 4.2 : zn === 1 ? 7.4 : 5.2;
        if (pp > hitRad) continue;
      } else {
        if (pp > 9) continue;
        if (hz < -2 || hz > topH + 2) continue;
        zn = Math.random() < (e.D ? e.D.hs : 0.06) ? 2 : 1;
      }

      bd = pr;
      best = o;
      bz = zn;
      bhz = clamp(hz + (o.z || 0), 2, 30);
    }

    var len = best ? bd : worldDist;
    var ex2 = e.x + dx * len;
    var ey2 = e.y + dy * len;
    var ez2 = best ? bhz : worldHit.z;

    e.mf = 0.07;
    if (e.id === G.localId) R.mf = 0.07;
    R.tr.push({
      x: e.x,
      y: e.y,
      x2: ex2,
      y2: ey2,
      z1: eh - 2,
      z2: ez2,
      t: hum ? 0.06 : 0.16,
      h: hum && e.id === G.localId ? 1 : 0,
      m: e.team
    });

    pushEvent({
      t: "shot",
      id: e.id,
      team: e.team,
      wid: w.id,
      x: r1(e.x),
      y: r1(e.y),
      x2: r1(ex2),
      y2: r1(ey2),
      z2: r1(ez2),
      hitKind: best ? null : worldHit.kind
    });

    if (best) {
      var mult = bz === 2 ? w.hs : bz === 0 ? 0.83 : 1;
      var fo = (w.fo && bd > T * 15) ? w.fo : 1;
      var ultMul = e.ultT > 0 ? (e.dmx || 1) : 1;
      var diffMul = hum ? 1 : (e.D ? e.D.dm : 0.8);
      dmg(best, w.dmg * mult * fo * ultMul * diffMul, e, bz, { x: ex2, y: ey2, z: ez2 });
      return { hit: best, zone: bz, dist: bd, kind: "entity" };
    }

    if (worldHit.kind === "wall" || worldHit.kind === "crate" || worldHit.kind === "floor") {
      spawnDecal(worldHit.x, worldHit.y, worldHit.z, worldHit.kind);
      spawnParticles(worldHit.x, worldHit.y, worldHit.z, worldHit.kind, worldHit.kind === "crate" ? 5 : 3);
    }
    return { hit: null, dist: worldDist, kind: worldHit.kind, x: ex2, y: ey2, z: ez2 };
  }

  function shoot(e) {
    if (!R || !e || e.hp <= 0 || e.rl > 0 || e.cd > 0) return null;
    if (isKnife(e)) return melee(e, false);
    var w = activeWeapon(e);
    if (!w) return null;
    if (currentAmmo(e) <= 0) {
      reload(e);
      return null;
    }

    var M = maps();
    var sc = e.zoom > 1.12;
    var base = w.cat === "Keskin nişancı" ? (sc ? 0.0025 : w.spr) : w.spr * (sc ? 0.5 : 1);
    var movePen = e.mvf > 0.35 ? (1 + 3.2 * e.mvf) : (1 + 0.35 * e.mvf);
    var crouchBonus = e.eye < 16 ? 0.72 : 1;
    var airPen = (e.z - M.floorH(e)) > 1 ? 3.2 : 1;
    var burstPen = 1 + Math.min(e.burst, 8) * 0.18;
    var sp = base * movePen * crouchBonus * burstPen * airPen;

    setCurrentAmmo(e, currentAmmo(e) - 1);
    if (R.rs && e.id === G.localId) R.rs.shots++;
    e.cd = w.rate / 1000;
    e.vk = 1;

    var shotIdx = e.burst;
    var pat = w.pat || [0];
    var patVal = shotIdx < pat.length ? pat[shotIdx] : (Math.random() - 0.5) * w.rec * 1.4;
    var fireAng = e.a + e.kickX;
    var firePit = clamp(e.pit + e.kick, -0.6, 0.6);

    var res = fire(e, fireAng, firePit, sp);

    var k = w.rec * (sc ? 0.6 : 1);
    e.kick = Math.min(0.4, e.kick + k * (0.85 + Math.random() * 0.3));
    e.kickX = clamp(e.kickX + patVal * (sc ? 0.65 : 1), -0.18, 0.18);
    e.a += patVal * 0.35;
    e.burst++;
    e.bt = 0;

    if (currentAmmo(e) <= 0) reload(e);
    return res;
  }

  function melee(e, heavy) {
    if (!R || !e || e.hp <= 0 || e.cd > 0) return null;
    var T = maps().State.T;
    e.cd = heavy ? 1.0 : 0.55;
    e.kt = 0.3;
    e.kh = !!heavy;
    if (e.id === G.localId) {
      R.kt = 0.3;
      R.kh = !!heavy;
      if (audio()) audio().sndKnife();
    }
    pushEvent({ t: "knife", id: e.id, heavy: !!heavy, x: r1(e.x), y: r1(e.y) });

    var best = null;
    var bd = 1e9;
    for (var i = 0; i < R.e.length; i++) {
      var o = R.e[i];
      if (o.team === e.team || o.hp <= 0) continue;
      var vx = o.x - e.x;
      var vy = o.y - e.y;
      var d = Math.hypot(vx, vy);
      if (d > T * 1.25 || d < 1) continue;
      if (Math.abs(angd(Math.atan2(vy, vx), e.a)) > 0.7) continue;
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    if (best) {
      var back = Math.abs(angd(best.a, e.a)) < 1;
      dmg(best, back ? 150 : heavy ? 75 : 50, e, back ? 2 : 1);
      return best;
    }
    return null;
  }

  function reload(e) {
    if (!R || !e || e.hp <= 0 || e.rl > 0 || isKnife(e)) return false;
    var w = activeWeapon(e);
    if (!w || currentAmmo(e) >= w.mag) return false;
    e.rl = w.rl;
    e.zl = 0;
    e.zoom = 1;
    pushEvent({ t: "reload", id: e.id });
    if (e.id === G.localId && audio()) audio().sndReload();
    return true;
  }

  function scope(e) {
    if (!R || !e || e.hp <= 0 || e.rl > 0 || isKnife(e)) return false;
    var w = activeWeapon(e);
    if (!w || !w.zoom) return false;
    if (w.z2) e.zl = (e.zl + 1) % 3;
    else e.zl = e.zl ? 0 : 1;
    return true;
  }

  function jump(e) {
    if (!R || !e || e.hp <= 0 || R.freeze > 0) return false;
    if (e.z <= maps().floorH(e) + 0.5) {
      e.vz = 170;
      return true;
    }
    return false;
  }

  function interact(e, dt) {
    if (!R || !e || e.hp <= 0) return;
    var M = maps();
    var T = M.State.T;
    if (e.team === R.atkT && e.hasSpike && !R.spike) {
      var tx = (e.x / T) | 0;
      var ty = (e.y / T) | 0;
      var row = M.State.MAP[ty];
      var c = row ? row[tx] : "#";
      if ("ABC".indexOf(c) >= 0) {
        e.pp += dt;
        e.dp = 0;
        if (e.pp >= 3) {
          e.hasSpike = false;
          e.planter = false;
          e.pp = 0;
          R.spike = { x: e.x, y: e.y, t: 30, on: 1, planterId: e.id };
          R.sp = [tx, ty];
          R.t = 0;
          pushFeed("Spike kuruldu");
          pushEvent({ t: "spike_plant", id: e.id, x: r1(e.x), y: r1(e.y) });
        }
        return;
      }
      e.pp = 0;
    } else if (e.team === R.defT && R.spike && R.spike.on && Math.hypot(e.x - R.spike.x, e.y - R.spike.y) < T * 1.3) {
      e.dp += dt;
      e.pp = 0;
      if (e.dp >= 4) {
        R.spike.on = 0;
        e.dp = 0;
        pushEvent({ t: "spike_defuse", id: e.id, x: r1(R.spike.x), y: r1(R.spike.y) });
        over(R.defT, "Spike etkisiz hale getirildi.");
      }
      return;
    }
    e.pp = 0;
    e.dp = 0;
  }

  // ---- Team-Agnostic Abilities & Ultimates ----

  function aimPt(c, md) {
    var M = maps();
    var T = M.State.T;
    var d = 0;
    while (d < md && !M.wall((c.x + Math.cos(c.a) * (d + 8)) / T | 0, (c.y + Math.sin(c.a) * (d + 8)) / T | 0)) {
      d += 6;
    }
    d = Math.max(14, d - 6);
    return { x: c.x + Math.cos(c.a) * d, y: c.y + Math.sin(c.a) * d };
  }

  function spawnSmoke(pt, r, t, caster) {
    R.smokes.push({ x: pt.x, y: pt.y, r: r, t: t, ownerId: caster.id, team: caster.team });
  }

  function spawnCloud(pt, r, t, caster) {
    R.clouds.push({ x: pt.x, y: pt.y, r: r, t: t, tk: 0, ownerId: caster.id, team: caster.team });
  }

  function spawnFlash(pt, caster) {
    R.flashes.push({ x: pt.x, y: pt.y, t: 0.5, ownerId: caster.id, team: caster.team });
  }

  function popFlash(f) {
    var M = maps();
    var T = M.State.T;
    R.blasts.push({ x: f.x, y: f.y, r: 50, t: 0.25, col: "rgba(255,255,255,.9)" });
    var flashPos = { x: f.x, y: f.y, z: M.State.EH };
    R.e.forEach(function (o) {
      if (o.hp <= 0) return;
      var dd = Math.hypot(o.x - f.x, o.y - f.y);
      if (dd < T * 10 && M.los(flashPos, o, R.smokes)) {
        if (o.team !== f.team) {
          o.blind = Math.max(o.blind, 2.4);
          if (o.id === G.localId) R.fl = Math.max(R.fl, 2.0);
          pushEvent({ t: "flash", vid: o.id, dur: 2.0 });
        } else if (o.human) {
          var an = angd(Math.atan2(f.y - o.y, f.x - o.x), o.a);
          if (Math.abs(an) < 1.3) {
            o.blind = Math.max(o.blind, 1.4);
            if (o.id === G.localId) R.fl = Math.max(R.fl, 1.4);
            pushEvent({ t: "flash", vid: o.id, dur: 1.4 });
          }
        }
      }
    });
  }

  function spawnBlast(pt, r, v, caster) {
    R.blasts.push({ x: pt.x, y: pt.y, r: r, t: 0.4, col: "rgba(255,170,60,.75)" });
    R.e.forEach(function (o) {
      if (o.team !== caster.team && o.hp > 0 && Math.hypot(o.x - pt.x, o.y - pt.y) < r) {
        dmg(o, v, caster, 1);
        o.blind = Math.max(o.blind, 1.2);
      }
    });
  }

  function healTeam(caster, amount) {
    var T = maps().State.T;
    R.e.forEach(function (a) {
      if (a.team === caster.team && a.hp > 0 && Math.hypot(a.x - caster.x, a.y - caster.y) < T * 9) {
        a.hp = Math.min(100, a.hp + amount);
        a.healFx = 0.8;
      }
    });
    if (caster.team === G.localTeam) R.heal = 0.8;
    pushEvent({ t: "heal", team: caster.team });
  }

  var ABIL = {
    volt: {
      q: function (c) { c.boost = Math.max(c.boost || 0, 4); },
      e: function (c) { spawnFlash(aimPt(c, maps().State.T * 5), c); }
    },
    hayalet: {
      q: function (c) {
        var M = maps();
        var T = M.State.T;
        var d = 0;
        while (d < T * 6 && !M.hit(c.x + Math.cos(c.a) * (d + 6), c.y + Math.sin(c.a) * (d + 6), 9, c.z)) {
          d += 6;
        }
        c.x += Math.cos(c.a) * d;
        c.y += Math.sin(c.a) * d;
      },
      e: function (c) { c.invis = Math.max(c.invis || 0, 5); }
    },
    sis: {
      q: function (c) { spawnSmoke(aimPt(c, maps().State.T * 4), 70, 9, c); },
      e: function (c) { spawnSmoke(aimPt(c, maps().State.T * 9), 70, 9, c); }
    },
    perde: {
      q: function (c) { spawnSmoke(aimPt(c, maps().State.T * 6), 50, 12, c); },
      e: function (c) { spawnCloud(aimPt(c, maps().State.T * 6), 90, 7, c); }
    },
    radar: {
      q: function (c) { R.reveal[c.team] = Math.max(R.reveal[c.team], 3.5); },
      e: function (c) { spawnBlast(aimPt(c, maps().State.T * 8), 70, 45, c); }
    },
    kuyruk: {
      q: function (c) { spawnBlast(aimPt(c, maps().State.T * 8), 70, 45, c); },
      e: function (c) { R.reveal[c.team] = Math.max(R.reveal[c.team], 4); }
    },
    kale: {
      q: function (c) {
        R.traps.push({ id: genId("trap"), x: c.x, y: c.y, t: 60, ownerId: c.id, team: c.team });
      },
      e: function (c) {
        R.turrets.push({ id: genId("tur"), x: c.x, y: c.y, t: 18, cd: 0, ownerId: c.id, team: c.team });
      }
    },
    sifa: {
      q: function (c) { healTeam(c, 60); },
      e: function (c) {
        var T = maps().State.T;
        R.e.forEach(function (a) {
          if (a.team === c.team && a.hp > 0 && Math.hypot(a.x - c.x, a.y - c.y) < T * 8) {
            a.sh = Math.min(50, a.sh + 25);
            a.healFx = 0.8;
          }
        });
        if (c.team === G.localTeam) R.heal = 0.8;
        pushEvent({ t: "heal", team: c.team });
      }
    }
  };

  var ULTS = {
    volt: function (c) {
      c.ultT = 10;
      c.dmx = 1.4;
      c.boost = Math.max(c.boost || 0, 10);
    },
    hayalet: function (c) {
      c.ultT = 8;
      c.dmx = 1.25;
      c.invis = Math.max(c.invis || 0, 8);
      c.boost = Math.max(c.boost || 0, 8);
    },
    sis: function (c) { spawnSmoke(aimPt(c, maps().State.T * 8), 130, 12, c); },
    perde: function (c) { spawnCloud(aimPt(c, maps().State.T * 8), 140, 9, c); },
    radar: function (c) { R.reveal[c.team] = Math.max(R.reveal[c.team], 10); },
    kuyruk: function (c) {
      R.reveal[c.team] = Math.max(R.reveal[c.team], 12);
      c.ultT = 12;
      c.dmx = 1.2;
    },
    kale: function (c) {
      var M = maps();
      var T = M.State.T;
      R.e.forEach(function (o) {
        if (o.team !== c.team && o.hp > 0 && Math.hypot(o.x - c.x, o.y - c.y) < T * 14 && M.los(c, o, R.smokes)) {
          o.blind = Math.max(o.blind, 5);
          if (o.id === G.localId) R.fl = Math.max(R.fl, 2.2);
          pushEvent({ t: "flash", vid: o.id, dur: 2.2 });
        }
      });
    },
    sifa: function (c) {
      var M = maps();
      var dead = null;
      for (var i = 0; i < R.e.length; i++) {
        if (R.e[i].team === c.team && R.e[i].hp <= 0) {
          dead = R.e[i];
          break;
        }
      }
      if (dead) {
        dead.hp = 60;
        dead.sh = 0;
        var rx = c.x + Math.cos(c.a) * 20;
        var ry = c.y + Math.sin(c.a) * 20;
        if (M.hit(rx, ry, 9, 0)) {
          rx = c.x;
          ry = c.y;
        }
        dead.x = rx;
        dead.y = ry;
        dead.z = 0;
        if (c.id === G.localId) msg("Diriltme: " + dead.name);
        pushFeed(c.name + " → " + dead.name + " diriltildi");
      } else {
        healTeam(c, 100);
      }
    }
  };

  function castAbility(e, key) {
    if (!R || !e || R.freeze > 0 || e.hp <= 0 || R.over >= 0) return false;
    var k = key === "e" ? "e" : "q";
    if (!e[k + "c"]) {
      if (e.id === G.localId) msg(k.toUpperCase() + " yeteneği yok: alım ekranından satın al");
      return false;
    }
    var fn = ABIL[e.agid] && ABIL[e.agid][k];
    if (!fn) return false;
    e[k + "c"] = 0;
    fn(e);
    pushEvent({ t: "abil", id: e.id, agid: e.agid, k: k, x: r1(e.x), y: r1(e.y) });
    if (e.id === G.localId) {
      var ag = cfg().agentById(e.agid);
      msg((ag ? ag[k] : k.toUpperCase()) + " kullanıldı");
      if (audio()) audio().sndAbil(false);
    }
    return true;
  }

  function castUlt(e) {
    if (!R || !e || R.freeze > 0 || e.hp <= 0 || R.over >= 0) return false;
    var mp = playerById(e.id);
    var curUlt = mp ? mp.ult : 0;
    if (curUlt < 7) {
      if (e.id === G.localId) msg("Ulti hazır değil (" + curUlt + "/7)");
      return false;
    }
    var fn = ULTS[e.agid];
    if (!fn) return false;
    if (mp) mp.ult = 0;
    fn(e);
    pushEvent({ t: "ult", id: e.id, agid: e.agid, x: r1(e.x), y: r1(e.y) });
    if (e.id === G.localId) {
      var ag = cfg().agentById(e.agid);
      msg((ag ? ag.ult : "Ulti") + "!");
      if (audio()) audio().sndAbil(true);
    }
    return true;
  }

  function seen(o, viewerTeam) {
    if (!R || !o) return false;
    var vt = viewerTeam !== undefined ? viewerTeam : G.localTeam;
    if (o.team === vt) return true;
    if (R.reveal[vt] > 0) return true;
    var M = maps();
    var T = M.State.T;
    for (var i = 0; i < R.e.length; i++) {
      var a = R.e[i];
      if (a.team === vt && a.hp > 0 && Math.hypot(a.x - o.x, a.y - o.y) < T * 18 && M.los(a, o, R.smokes)) {
        return true;
      }
    }
    return false;
  }

  // ---- Human & Bot Stepping ----

  function updateEntityTimers(e, dt, isFiring) {
    e.cd = Math.max(0, e.cd - dt);
    e.boost = Math.max(0, (e.boost || 0) - dt);
    e.invis = Math.max(0, (e.invis || 0) - dt);
    e.blind = Math.max(0, (e.blind || 0) - dt);
    e.healFx = Math.max(0, (e.healFx || 0) - dt);
    e.kt = Math.max(0, (e.kt || 0) - dt);
    e.vk = Math.max(0, (e.vk || 0) - dt * 5);
    if (e.ultT > 0) {
      e.ultT = Math.max(0, e.ultT - dt);
      if (e.ultT <= 0) e.dmx = 1;
    }
    e.bt += dt;
    if (e.bt > 0.28) e.burst = 0;
    var recDecay = Math.max(0, 1 - (isFiring ? 1.2 : 6.5) * dt);
    e.kick *= recDecay;
    e.kickX *= recDecay;
    if (Math.abs(e.kick) < 0.0002) e.kick = 0;
    if (Math.abs(e.kickX) < 0.0002) e.kickX = 0;

    var w = activeWeapon(e);
    var targetZoom = (!w || e.zl === 0) ? 1 : (e.zl === 1 ? (w.zoom || 1) : (w.z2 || w.zoom || 1));
    e.zoom += (targetZoom - e.zoom) * Math.min(1, 14 * dt);
  }

  function stepHuman(e, dt, predictOnly) {
    var M = maps();
    var inp = e.input || defaultInput();
    var isFiring = !!(inp.fire || inp.shot);
    updateEntityTimers(e, dt, isFiring);

    if (e.hp <= 0) {
      inp.shot = false;
      inp.altFire = false;
      inp.interactTap = false;
      inp.reload = false;
      inp.drop = false;
      inp.slot = 0;
      inp.abil = null;
      inp.abilQ = false;
      inp.abilE = false;
      inp.ult = false;
      inp.jump = false;
      return;
    }

    // Apply direct look overrides (e.g. from network input packet)
    if (inp.a !== null && inp.a !== undefined) {
      e.a = inp.a;
      inp.a = null;
    }
    if (inp.pit !== null && inp.pit !== undefined) {
      e.pit = clamp(inp.pit, -0.55, 0.55);
      inp.pit = null;
    }
    if (inp.turn) {
      e.a += inp.turn * 2.4 * dt / Math.max(1, e.zoom);
    }

    // Crouch & jump physics
    var targetEye = inp.crouch ? M.State.CH_EYE : M.State.EH;
    e.eye += (targetEye - e.eye) * Math.min(1, 12 * dt);
    if (inp.jump) {
      jump(e);
      inp.jump = false;
    }
    var fh = M.floorH(e);
    e.vz -= 520 * dt;
    e.z += e.vz * dt;
    if (e.z <= fh) {
      e.z = fh;
      e.vz = 0;
    }

    // Movement & counter-strafe accuracy
    var f = inp.f || 0;
    var sd = (inp.s !== undefined && inp.s !== 0) ? inp.s : (inp.sd || 0);
    var moving = f !== 0 || sd !== 0;
    var quiet = !!(inp.walk || inp.crouch || e.eye < 16);
    e.silent = quiet;
    e.mvf = moving ? (quiet ? 0.22 : 1.0) : 0;

    if (moving) {
      var len = Math.hypot(f, sd) || 1;
      var spd = 120 *
        (e.boost > 0 ? 1.5 : 1) *
        (inp.walk ? 0.5 : 1) *
        (inp.crouch ? 0.5 : 1) *
        (e.zoom > 1.1 ? 0.7 : 1) *
        (isKnife(e) ? 1.15 : 1);
      var ca = Math.cos(e.a);
      var sa = Math.sin(e.a);
      mv(e, (ca * f - sa * sd) / len * spd * dt, (sa * f + ca * sd) / len * spd * dt);
      e.bob += dt * 9 * (e.mvf > 0.5 ? 1 : 0.5);
    }

    if (predictOnly) {
      if (inp.slot) {
        switchSlot(e, inp.slot);
        inp.slot = 0;
      }
      inp.shot = false;
      inp.altFire = false;
      inp.interactTap = false;
      inp.reload = false;
      inp.drop = false;
      inp.abil = null;
      inp.abilQ = false;
      inp.abilE = false;
      inp.ult = false;
      return;
    }

    // Slot switch, drop, reload, scope, abilities
    if (inp.slot) {
      switchSlot(e, inp.slot);
      inp.slot = 0;
    }
    if (inp.drop) {
      dropWeapon(e, false);
      inp.drop = false;
    }
    if (inp.reload) {
      reload(e);
      inp.reload = false;
    }
    if (inp.altFire) {
      if (isKnife(e)) melee(e, true);
      else scope(e);
      inp.altFire = false;
    }
    if (inp.abil) {
      if (inp.abil === "x") castUlt(e);
      else if (inp.abil === "q" || inp.abil === "e") castAbility(e, inp.abil);
      inp.abil = null;
    }
    if (inp.abilQ) { castAbility(e, "q"); inp.abilQ = false; }
    if (inp.abilE) { castAbility(e, "e"); inp.abilE = false; }
    if (inp.ult) { castUlt(e); inp.ult = false; }

    // Reload timer completion
    if (e.rl > 0) {
      e.rl -= dt;
      if (e.rl <= 0) {
        e.rl = 0;
        var rw = activeWeapon(e);
        if (rw) setCurrentAmmo(e, rw.mag);
      }
    }

    // Firing
    if (isKnife(e)) {
      if (inp.shot) melee(e, false);
    } else {
      var w = activeWeapon(e);
      var wantFire = w && w.auto ? (inp.fire || inp.shot) : inp.shot;
      if (wantFire && e.cd <= 0 && e.rl <= 0) shoot(e);
    }
    inp.shot = false;

    // Pickups & Spike interactions
    checkAutoPickup(e);
    checkSpikePickup(e);
    if (inp.interactTap) {
      pickupNearby(e, 34);
      inp.interactTap = false;
    }
    if (inp.interact) {
      interact(e, dt);
    } else {
      e.pp = 0;
      e.dp = 0;
    }
  }

  function botGoal(b) {
    var T = maps().State.T;
    if (R.spike && R.spike.on) return R.sp;
    if (b.team === R.atkT && !R.spike && R.droppedSpike) {
      return [(R.droppedSpike.x / T) | 0, (R.droppedSpike.y / T) | 0];
    }
    if (b.team === R.atkT && b.hasSpike) return R.siteC;
    return b.gt;
  }

  function tryBotAbility(b, foe, fd) {
    if (b.abilCd > 0 || (b.qc <= 0 && b.ec <= 0)) return false;
    var T = maps().State.T;
    var rate = (b.D && b.D.abilRate !== undefined) ? b.D.abilRate : 0.55;
    var castKey = null;

    if (b.agid === "sifa") {
      var wounded = R.e.some(function (a) {
        return a.team === b.team && a.hp > 0 && a.hp < 75 && Math.hypot(a.x - b.x, a.y - b.y) < T * 9;
      });
      if (wounded && b.qc > 0) castKey = "q";
      else if (b.ec > 0 && (foe || R.e.some(function (a) { return a.team === b.team && a.hp > 0 && a.sh < 25 && Math.hypot(a.x - b.x, a.y - b.y) < T * 8; }))) {
        castKey = "e";
      }
    } else if (b.agid === "sis") {
      if (foe && fd < T * 6 && b.qc > 0) castKey = "q";
      else if (foe && b.ec > 0) castKey = "e";
    } else if (b.agid === "perde") {
      if (foe && b.ec > 0) castKey = "e";
      else if (foe && b.qc > 0) castKey = "q";
    } else if (b.agid === "volt") {
      if (foe && b.ec > 0 && fd < T * 7) castKey = "e";
      else if (foe && b.qc > 0) castKey = "q";
    } else if (b.agid === "radar") {
      if (foe && b.ec > 0) castKey = "e";
      else if ((foe || (b.lastHeard && b.lastHeard.t > 0)) && b.qc > 0) castKey = "q";
    } else if (b.agid === "kuyruk") {
      if (foe && b.qc > 0) castKey = "q";
      else if ((foe || (b.lastHeard && b.lastHeard.t > 0)) && b.ec > 0) castKey = "e";
    } else if (b.agid === "kale") {
      var nearSite = R.spike || Math.hypot(b.x - R.siteC[0] * T, b.y - R.siteC[1] * T) < T * 7;
      if ((foe || nearSite) && b.ec > 0) castKey = "e";
      else if ((foe || nearSite) && b.qc > 0) castKey = "q";
    } else if (b.agid === "hayalet") {
      if (b.hp < 70 && b.ec > 0) castKey = "e";
      else if (foe && b.qc > 0 && fd > T * 3) castKey = "q";
    }

    if (!castKey) return false;
    if (Math.random() <= rate) {
      castAbility(b, castKey);
      b.abilCd = rnd(4.5, 7.5);
      return true;
    }
    b.abilCd = 1.5;
    return false;
  }

  function stepBot(b, dt) {
    var M = maps();
    var T = M.State.T;
    var D = b.D || cfg().DIFF.orta;

    updateEntityTimers(b, dt, false);
    b.abilCd = Math.max(0, (b.abilCd || 0) - dt);
    b.silent = false;

    // Ensure bot holds a firearm if available
    if (isKnife(b)) {
      if (b.primary) switchSlot(b, 1);
      else if (b.sidearm) switchSlot(b, 2);
    }

    // Complete reload timer
    if (b.rl > 0) {
      b.rl -= dt;
      if (b.rl <= 0) {
        b.rl = 0;
        var rw = activeWeapon(b);
        if (rw) setCurrentAmmo(b, rw.mag);
      }
    }

    if (b.blind > 0) {
      b.pp = 0;
      b.dp = 0;
      return;
    }

    // Auto-pickups (dropped primary & dropped spike)
    checkAutoPickup(b);
    checkSpikePickup(b);

    // Target acquisition with crate-aware & smoke-aware 3D LOS
    var foe = null;
    var fd = 1e9;
    for (var i = 0; i < R.e.length; i++) {
      var o = R.e[i];
      if (o.team === b.team || o.hp <= 0) continue;
      var dist = Math.hypot(o.x - b.x, o.y - b.y);
      if (o.invis > 0 && dist > T * 2.5) continue;
      if (dist < fd && dist < D.rng * T && M.los(b, o, R.smokes)) {
        fd = dist;
        foe = o;
      }
    }

    // Tactical ability usage
    tryBotAbility(b, foe, fd);

    if (foe) {
      R.cal[b.team] = { x: foe.x, y: foe.y, t: 5 };
      b.lastSeen = { x: foe.x, y: foe.y, t: 3 };
      var want = Math.atan2(foe.y - b.y, foe.x - b.x);
      var ts = D.turn * dt;
      b.a += clamp(angd(want, b.a), -ts, ts);
      b.rt = (b.rt || 0) + dt;
      b.sd = (b.sd || 0) - dt;
      if (b.sd <= 0) {
        b.sd = 0.35 + Math.random() * 0.8;
        b.sdir = Math.random() < 0.5 ? -1 : 1;
        b.stp = D.strafe ? (Math.random() < 0.65 ? 1 : 0) : 0;
      }
      var aimed = Math.abs(angd(want, b.a)) < D.tol;
      if (b.stp && b.rt > 0.12) {
        var spdMul = b.boost > 0 ? 1.4 : 1;
        mv(b, -Math.sin(b.a) * b.sdir * D.spd * 0.5 * spdMul * dt, Math.cos(b.a) * b.sdir * D.spd * 0.5 * spdMul * dt);
      }

      var w = activeWeapon(b);
      if (w && b.rl <= 0 && currentAmmo(b) <= 0) {
        if (b.activeSlot === 1 && b.sidearm && b.ammo2 > 0 && fd < T * 6) {
          switchSlot(b, 2);
          w = activeWeapon(b);
        } else {
          reload(b);
        }
      }

      if (w && b.rl <= 0 && currentAmmo(b) > 0 && b.rt > D.rt && b.cd <= 0 && aimed) {
        b.cd = w.rate / 1000;
        setCurrentAmmo(b, currentAmmo(b) - 1);
        var aimPit = Math.atan2((foe.eye + (foe.z || 0)) - (b.eye + (b.z || 0)), Math.max(1, fd));
        var spread = (0.03 + w.spr * 1.5) * D.sp * (b.stp ? 1.35 : 1);
        fire(b, b.a, aimPit, spread);
        b.bc = (b.bc || 0) + 1;
        if (b.bc >= D.burst) {
          b.bc = 0;
          b.cd += D.pause + Math.random() * 0.2;
        }
        if (currentAmmo(b) <= 0) {
          if (b.activeSlot === 1 && b.sidearm && b.ammo2 > 0 && fd < T * 6) {
            switchSlot(b, 2);
          } else {
            reload(b);
          }
        }
      }
      b.pp = 0;
      b.dp = 0;
      return;
    }

    // Out-of-combat weapon upkeep
    b.rt = 0;
    b.bc = 0;
    if (b.primary && b.activeSlot !== 1 && b.rl <= 0) {
      switchSlot(b, 1);
    }
    var curW = activeWeapon(b);
    if (curW && b.rl <= 0 && currentAmmo(b) < Math.ceil(curW.mag * 0.4)) {
      reload(b);
    }

    // Objective & sound investigation pathing
    var g = botGoal(b);
    var priorityObj = (b.team === R.atkT && (b.hasSpike || (!R.spike && R.droppedSpike))) ||
      (b.team === R.defT && R.spike && R.spike.on);

    if (b.lastSeen && b.lastSeen.t > 0) {
      b.lastSeen.t -= dt;
      if (!priorityObj) g = [(b.lastSeen.x / T) | 0, (b.lastSeen.y / T) | 0];
    } else if (b.lastHeard && b.lastHeard.t > 0) {
      b.lastHeard.t -= dt;
      if (!priorityObj) g = [(b.lastHeard.x / T) | 0, (b.lastHeard.y / T) | 0];
    } else if (D.coop && R.cal[b.team] && R.cal[b.team].t > 0 && !priorityObj) {
      g = [(R.cal[b.team].x / T) | 0, (R.cal[b.team].y / T) | 0];
    }

    var tx = (b.x / T) | 0;
    var ty = (b.y / T) | 0;
    if (tx === g[0] && ty === g[1]) {
      if ((b.team === R.atkT && b.hasSpike && !R.spike) || (b.team === R.defT && R.spike && R.spike.on)) {
        interact(b, dt);
      } else if (b.lastHeard && b.lastHeard.t > 0) {
        b.a += clamp(angd(Math.atan2(b.lastHeard.y - b.y, b.lastHeard.x - b.x), b.a), -D.turn * dt, D.turn * dt);
      }
      return;
    }

    var d = M.dmap(g[0], g[1]);
    var best = [tx, ty];
    var bv = d[ty] && d[ty][tx] !== undefined ? d[ty][tx] : 999;
    var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (var k = 0; k < 4; k++) {
      var nx = tx + dirs[k][0];
      var ny = ty + dirs[k][1];
      if (d[ny] && d[ny][nx] < bv) {
        bv = d[ny][nx];
        best = [nx, ny];
      }
    }
    var cx = best[0] * T + T / 2;
    var cy = best[1] * T + T / 2;
    var L = Math.hypot(cx - b.x, cy - b.y) || 1;
    var moveSpd = D.spd * (b.boost > 0 ? 1.4 : 1);
    b.a = Math.atan2(cy - b.y, cx - b.x);
    mv(b, (cx - b.x) / L * moveSpd * dt, (cy - b.y) / L * moveSpd * dt);
  }

  function animate(dt, isClient) {
    if (!R) return;
    var T = maps().State.T;
    var listener = getCameraEntity();

    R.tm = (R.tm || 0) + dt;
    if (R.dd) R.dd.t -= dt;
    for (var ci = 0; ci < R.cal.length; ci++) {
      if (R.cal[ci]) R.cal[ci].t -= dt;
    }

    for (var i = 0; i < R.e.length; i++) {
      var e = R.e[i];
      if (e.mf > 0) e.mf = Math.max(0, e.mf - dt);
      if (!isClient && e.dummy) {
        if (e.hp <= 0) {
          e.rt2 = (e.rt2 || 0) + dt;
          if (e.rt2 > 2) {
            e.hp = 100;
            e.sh = 0;
            e.rt2 = 0;
          }
        } else if (e.mv) {
          e.x = e.bx + Math.sin(R.tm * e.mv) * e.rg;
        }
      }
      var px = e.lx === undefined ? e.x : e.lx;
      var py = e.ly === undefined ? e.y : e.ly;
      var spd = Math.min(200, Math.hypot(e.x - px, e.y - py) / Math.max(dt, 0.001));
      e.lx = e.x;
      e.ly = e.y;
      if (e.hp <= 0) {
        e.sw = 0;
        continue;
      }
      e.sw += (Math.min(1, spd / 70) - e.sw) * Math.min(1, 10 * dt);
      e.ph += spd * dt * 0.062;
      var stIdx = Math.floor(e.ph / Math.PI);
      if (e.sw > 0.4 && stIdx !== e.lst) {
        e.lst = stIdx;
        if (!e.silent) {
          if (!isClient) emitNoise(e.x, e.y, T * 7.5, e.team);
          if (audio() && listener) audio().sndStep(e, listener, G.localTeam);
        }
      }
    }

    if (!isClient && R.spike && R.spike.on) {
      R.bp -= dt;
      if (R.bp <= 0) {
        R.bp = Math.max(0.2, R.spike.t / 30);
        pushEvent({ t: "beep" });
        if (audio() && listener) audio().sndBeep(R.spike, listener);
      }
    }
  }

  function decayVisualEffects(dt) {
    if (!R) return;
    R.hm = Math.max(0, R.hm - dt);
    R.dm = Math.max(0, R.dm - dt);
    R.mf = Math.max(0, R.mf - dt);
    R.fl = Math.max(0, R.fl - dt);
    R.mt = Math.max(0, R.mt - dt);
    R.skull = Math.max(0, R.skull - dt);
    R.kt = Math.max(0, R.kt - dt);
    R.heal = Math.max(0, R.heal - dt);
    R.vk = Math.max(0, R.vk - dt * 5);
    if (R.multiBanner) {
      R.multiBanner.t -= dt;
      if (R.multiBanner.t <= 0) R.multiBanner = null;
    }

    R.tr = R.tr.filter(function (t) { return (t.t -= dt) > 0; });
    R.blasts = R.blasts.filter(function (b) { return (b.t -= dt) > 0; });
    R.decals = R.decals.filter(function (d) { return (d.t -= dt) > 0; });
    R.particles = R.particles.filter(function (p) {
      p.t -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vz -= 360 * dt;
      p.z = Math.max(0, p.z + p.vz * dt);
      return p.t > 0;
    });
  }

  function syncCameraViewState() {
    var cam = getCameraEntity();
    if (!cam || !R) return;
    R.kick = cam.kick;
    R.burst = cam.burst;
    R.zoom = cam.zoom;
    R.zl = cam.zl;
    R.vk = cam.vk;
    R.bob = cam.bob;
    R.kt = cam.kt;
    R.kh = cam.kh;
    R.knife = isKnife(cam);
  }

  function stepClientVisuals(dt) {
    if (!R) return;
    dt = clamp(dt || 0, 0, 0.1);
    decayVisualEffects(dt);
    var lid = G.localId;
    var lerp = Math.min(1, 14 * dt);
    for (var i = 0; i < R.e.length; i++) {
      var e = R.e[i];
      if (e.id === lid) continue;
      if (e.tx !== undefined) e.x += (e.tx - e.x) * lerp;
      if (e.ty !== undefined) e.y += (e.ty - e.y) * lerp;
      if (e.tz !== undefined) e.z += (e.tz - e.z) * lerp;
      if (e.ta !== undefined) e.a += angd(e.ta, e.a) * lerp;
      if (e.tpit !== undefined) e.pit += (e.tpit - e.pit) * lerp;
    }
    animate(dt, true);
    syncCameraViewState();
  }

  function step(dt, opts) {
    if (!R || R.stop) return;
    dt = clamp(dt || 0, 0, 0.1);

    if (opts && opts.clientPredict) {
      var local = getLocalPlayer();
      if (local && R.freeze <= 0 && R.over < 0) {
        stepHuman(local, dt, true);
      }
      stepClientVisuals(dt);
      return;
    }

    decayVisualEffects(dt);
    R.smokes = R.smokes.filter(function (s) { return (s.t -= dt) > 0; });
    for (var di = 0; di < R.drops.length; di++) {
      if (R.drops[di].ignoreT > 0) R.drops[di].ignoreT = Math.max(0, R.drops[di].ignoreT - dt);
    }

    if (R.freeze > 0) {
      R.freeze = Math.max(0, R.freeze - dt);
      syncCameraViewState();
      return;
    }

    if (R.over >= 0) {
      R.ot += dt;
      if (R.ot > 2.5) finishRound();
      syncCameraViewState();
      return;
    }

    R.reveal[0] = Math.max(0, R.reveal[0] - dt);
    R.reveal[1] = Math.max(0, R.reveal[1] - dt);

    if (R.spike && R.spike.on) R.spike.t -= dt;
    else if (!R.spike && !R.range) R.t -= dt;

    // Step all human entities
    for (var hi = 0; hi < R.e.length; hi++) {
      if (R.e[hi].human) stepHuman(R.e[hi], dt, false);
    }

    // Step flashes
    R.flashes = R.flashes.filter(function (q) {
      q.t -= dt;
      if (q.t <= 0) {
        popFlash(q);
        return false;
      }
      return true;
    });

    // Step poison clouds (team-agnostic)
    R.clouds = R.clouds.filter(function (q) {
      q.t -= dt;
      q.tk -= dt;
      if (q.tk <= 0) {
        q.tk = 0.25;
        var owner = entityById(q.ownerId) || { id: q.ownerId, name: "Zehir", team: q.team };
        for (var oi = 0; oi < R.e.length; oi++) {
          var o = R.e[oi];
          if (o.team !== q.team && o.hp > 0 && Math.hypot(o.x - q.x, o.y - q.y) < q.r) {
            dmg(o, 4, owner, 1);
          }
        }
      }
      return q.t > 0;
    });

    // Step traps (team-agnostic)
    R.traps = R.traps.filter(function (q) {
      q.t -= dt;
      var victim = null;
      for (var oi = 0; oi < R.e.length; oi++) {
        var o = R.e[oi];
        if (o.team !== q.team && o.hp > 0 && Math.hypot(o.x - q.x, o.y - q.y) < 36) {
          victim = o;
          break;
        }
      }
      if (victim) {
        var owner = entityById(q.ownerId) || { id: q.ownerId, name: "Tuzak", team: q.team };
        dmg(victim, 60, owner, 1);
        victim.blind = Math.max(victim.blind, 1.5);
        R.blasts.push({ x: q.x, y: q.y, r: 40, t: 0.4, col: "rgba(255,90,70,.8)" });
        return false;
      }
      return q.t > 0;
    });

    // Step turrets (team-agnostic, crate-aware LOS)
    var M = maps();
    var T = M.State.T;
    R.turrets = R.turrets.filter(function (q) {
      q.t -= dt;
      q.cd -= dt;
      if (q.cd <= 0) {
        var tg = null;
        var td = 1e9;
        var turPos = { x: q.x, y: q.y, z: 14 };
        for (var oi = 0; oi < R.e.length; oi++) {
          var o = R.e[oi];
          if (o.team !== q.team && o.hp > 0) {
            var dd = Math.hypot(o.x - q.x, o.y - q.y);
            if (dd < td && dd < T * 9 && M.los(turPos, o, R.smokes)) {
              td = dd;
              tg = o;
            }
          }
        }
        if (tg) {
          var owner = entityById(q.ownerId) || { id: q.ownerId, name: "Kule", team: q.team };
          dmg(tg, 9, owner, 1);
          q.cd = 0.35;
          R.tr.push({ x: q.x, y: q.y, x2: tg.x, y2: tg.y, z1: 14, z2: tg.eye, t: 0.08, h: 0, m: q.team });
          pushEvent({ t: "shot", id: q.ownerId, team: q.team, wid: "classic", x: r1(q.x), y: r1(q.y), x2: r1(tg.x), y2: r1(tg.y), z2: r1(tg.eye), hitKind: null });
        }
      }
      return q.t > 0;
    });

    // Step bots
    for (var bi = 0; bi < R.e.length; bi++) {
      var b = R.e[bi];
      if (!b.human && !b.dummy && b.hp > 0) stepBot(b, dt);
    }

    animate(dt, false);
    syncCameraViewState();

    // Win conditions
    if (!R.range) {
      if (R.spike && R.spike.on && R.spike.t <= 0) {
        R.spike.on = 0;
        pushEvent({ t: "boom" });
        if (audio()) audio().sndBoom();
        over(R.atkT, "Spike patladı.");
      } else if (!alive(R.defT)) {
        over(R.atkT, "Savunma elendi.");
      } else if (!alive(R.atkT) && !(R.spike && R.spike.on)) {
        over(R.defT, "Saldıranlar elendi.");
      } else if (!R.spike && R.t <= 0) {
        over(R.defT, "Süre doldu.");
      }
    }
  }

  // ---- P2P Snapshot Packing & Client Reconciliation ----

  function packSnapshot() {
    if (!R) return null;
    var ultMap = {};
    var crMap = {};
    for (var pi = 0; pi < G.players.length; pi++) {
      ultMap[G.players[pi].id] = G.players[pi].ult;
      crMap[G.players[pi].id] = G.players[pi].cr;
    }

    var snap = {
      r: G.r,
      scr: G.scr,
      mapId: G.mapId,
      maxScore: G.maxScore,
      scores: [G.scores[0], G.scores[1]],
      t: r2(R.t),
      freeze: r2(R.freeze),
      over: R.over,
      why: R.why || "",
      ot: r2(R.ot),
      atkT: R.atkT,
      defT: R.defT,
      site: R.site,
      reveal: [r2(R.reveal[0]), r2(R.reveal[1])],
      spike: R.spike ? { x: r1(R.spike.x), y: r1(R.spike.y), t: r2(R.spike.t), on: R.spike.on } : null,
      droppedSpike: R.droppedSpike ? { x: r1(R.droppedSpike.x), y: r1(R.droppedSpike.y) } : null,
      drops: R.drops.map(function (d) {
        return { id: d.id, wid: d.wid, ammo: d.ammo, x: r1(d.x), y: r1(d.y) };
      }),
      smokes: R.smokes.map(function (s) {
        return { x: r1(s.x), y: r1(s.y), r: s.r, t: r2(s.t) };
      }),
      clouds: R.clouds.map(function (c) {
        return { x: r1(c.x), y: r1(c.y), r: c.r, t: r2(c.t), team: c.team };
      }),
      traps: R.traps.map(function (q) {
        return { id: q.id, x: r1(q.x), y: r1(q.y), t: r2(q.t), team: q.team };
      }),
      turrets: R.turrets.map(function (q) {
        return { id: q.id, x: r1(q.x), y: r1(q.y), t: r2(q.t), team: q.team };
      }),
      blasts: R.blasts.map(function (b) {
        return { x: r1(b.x), y: r1(b.y), r: b.r, t: r2(b.t), col: b.col };
      }),
      e: R.e.map(function (e) {
        return {
          id: e.id,
          name: e.name,
          team: e.team,
          agid: e.agid,
          human: e.human ? 1 : 0,
          x: r1(e.x),
          y: r1(e.y),
          z: r1(e.z),
          eye: r1(e.eye),
          a: r3(e.a),
          pit: r3(e.pit),
          hp: Math.ceil(e.hp),
          sh: Math.ceil(e.sh),
          primary: e.primary,
          sidearm: e.sidearm,
          activeSlot: e.activeSlot,
          ammo1: e.ammo1,
          ammo2: e.ammo2,
          rl: r2(e.rl),
          qc: e.qc,
          ec: e.ec,
          hasSpike: e.hasSpike ? 1 : 0,
          invis: r2(e.invis),
          blind: r2(e.blind),
          boost: r2(e.boost),
          ultT: r2(e.ultT),
          dmx: r2(e.dmx),
          mf: r2(e.mf),
          pp: r2(e.pp),
          dp: r2(e.dp),
          roundKills: e.roundKills || 0,
          zoom: r2(e.zoom),
          zl: e.zl
        };
      }),
      st: JSON.parse(JSON.stringify(G.st || {})),
      ult: ultMap,
      cr: crMap,
      feed: R.feed.slice(0, 5),
      events: R.events.splice(0)
    };

    return snap;
  }

  function applySnapshot(snap, localId) {
    if (!snap) return null;
    var lid = localId || G.localId;
    if (localId) G.localId = localId;

    if (snap.mapId && maps().State.id !== snap.mapId) {
      maps().loadMap(snap.mapId);
      G.mapId = snap.mapId;
    }
    if (snap.r !== undefined) G.r = snap.r;
    if (snap.maxScore !== undefined) G.maxScore = snap.maxScore;
    if (snap.scores) G.scores = [snap.scores[0], snap.scores[1]];
    if (snap.st) G.st = snap.st;
    if (snap.ult || snap.cr) {
      for (var pi = 0; pi < G.players.length; pi++) {
        var mp = G.players[pi];
        if (snap.ult && snap.ult[mp.id] !== undefined) mp.ult = snap.ult[mp.id];
        if (snap.cr && snap.cr[mp.id] !== undefined) mp.cr = snap.cr[mp.id];
      }
    }

    if (!TS.R) R = null;
    if (!R) setRound(newRoundState());

    R.t = snap.t;
    R.freeze = snap.freeze;
    R.over = snap.over;
    R.why = snap.why || "";
    R.ot = snap.ot || 0;
    R.atkT = snap.atkT;
    R.defT = snap.defT;
    R.site = snap.site || "A";
    R.reveal = snap.reveal ? [snap.reveal[0], snap.reveal[1]] : [0, 0];
    R.spike = snap.spike ? Object.assign({}, snap.spike) : null;
    if (R.spike) {
      var T = maps().State.T;
      R.sp = [(R.spike.x / T) | 0, (R.spike.y / T) | 0];
    } else {
      R.sp = null;
    }
    R.droppedSpike = snap.droppedSpike ? Object.assign({}, snap.droppedSpike) : null;
    R.drops = (snap.drops || []).map(function (d) { return Object.assign({ ignoreId: null, ignoreT: 0 }, d); });
    R.smokes = (snap.smokes || []).map(function (s) { return Object.assign({}, s); });
    R.clouds = (snap.clouds || []).map(function (c) { return Object.assign({}, c); });
    R.traps = (snap.traps || []).map(function (q) { return Object.assign({}, q); });
    R.turrets = (snap.turrets || []).map(function (q) { return Object.assign({}, q); });
    R.blasts = (snap.blasts || []).map(function (b) { return Object.assign({}, b); });
    if (snap.feed) R.feed = snap.feed.slice(0, 5);

    var seenIds = {};
    var snapEnts = snap.e || [];
    for (var i = 0; i < snapEnts.length; i++) {
      var se = snapEnts[i];
      seenIds[se.id] = true;
      var e = entityById(se.id);
      var created = false;
      if (!e) {
        e = makeEntity({
          id: se.id,
          name: se.name,
          team: se.team,
          agid: se.agid,
          human: !!se.human,
          x: se.x,
          y: se.y,
          a: se.a,
          primary: se.primary,
          sidearm: se.sidearm
        });
        R.e.push(e);
        created = true;
      }

      if (se.id === lid) {
        G.localTeam = se.team;
        var err = Math.hypot(se.x - e.x, se.y - e.y);
        if (created || err > 28 || R.freeze > 0) {
          e.x = se.x;
          e.y = se.y;
          e.z = se.z;
        } else {
          e.x += (se.x - e.x) * 0.25;
          e.y += (se.y - e.y) * 0.25;
          e.z += (se.z - e.z) * 0.25;
        }
        if (created || R.freeze > 0) {
          e.a = se.a;
          e.pit = se.pit;
        }
      } else {
        if (created) {
          e.x = se.x;
          e.y = se.y;
          e.z = se.z;
          e.a = se.a;
          e.pit = se.pit;
        }
        e.tx = se.x;
        e.ty = se.y;
        e.tz = se.z;
        e.ta = se.a;
        e.tpit = se.pit;
      }

      e.name = se.name;
      e.team = se.team;
      e.agid = se.agid;
      e.human = !!se.human;
      e.eye = se.eye;
      e.hp = se.hp;
      e.sh = se.sh;
      e.primary = se.primary;
      e.sidearm = se.sidearm;
      e.activeSlot = se.activeSlot;
      e.ammo1 = se.ammo1;
      e.ammo2 = se.ammo2;
      e.rl = se.rl;
      e.qc = se.qc;
      e.ec = se.ec;
      e.hasSpike = !!se.hasSpike;
      e.planter = !!se.hasSpike;
      e.invis = se.invis;
      e.blind = se.blind;
      e.boost = se.boost;
      e.ultT = se.ultT;
      e.dmx = se.dmx || 1;
      e.mf = se.mf;
      e.pp = se.pp;
      e.dp = se.dp;
      e.roundKills = se.roundKills || 0;
      if (se.id !== lid) {
        e.zoom = se.zoom || 1;
        e.zl = se.zl || 0;
      }
      syncEntityWeapon(e);
    }

    R.e = R.e.filter(function (ent) { return !!seenIds[ent.id]; });

    // Process discrete events for spatial audio, particles, tracers & local feedback
    var listener = getCameraEntity();
    var events = snap.events || [];
    for (var ei = 0; ei < events.length; ei++) {
      var ev = events[ei];
      if (ev.t === "shot") {
        R.tr.push({
          x: ev.x,
          y: ev.y,
          x2: ev.x2,
          y2: ev.y2,
          z1: 20,
          z2: ev.z2 !== undefined ? ev.z2 : 20,
          t: ev.id === lid ? 0.06 : 0.14,
          h: ev.id === lid ? 1 : 0,
          m: ev.team
        });
        if (ev.hitKind === "wall" || ev.hitKind === "crate" || ev.hitKind === "floor") {
          spawnDecal(ev.x2, ev.y2, ev.z2 || 14, ev.hitKind);
          spawnParticles(ev.x2, ev.y2, ev.z2 || 14, ev.hitKind, ev.hitKind === "crate" ? 5 : 3);
        }
        if (audio()) audio().sndShot(ev.wid, ev.x, ev.y, listener && ev.id === listener.id, listener);
      } else if (ev.t === "hit") {
        spawnParticles(ev.x, ev.y, ev.z || 18, "blood", ev.hs ? 7 : 4);
        if (ev.aid === lid) {
          R.hm = ev.hs ? 0.4 : 0.2;
          if (audio()) audio().sndHit(ev.hs);
        }
        if (ev.vid === lid) {
          R.dm = 0.3;
          R.dd = { x: ev.ax, y: ev.ay, t: 0.9 };
          if (audio()) audio().sndHurt();
        }
      } else if (ev.t === "kill") {
        if (ev.kid === lid) {
          R.kills++;
          R.skull = 1.8;
          R.sk = { n: ev.vn, hs: ev.hs, streak: ev.streak };
          if (ev.streak >= 2) {
            R.multiBanner = {
              text: ev.streak >= 5 ? "ACE!" : (ev.streak + "K"),
              streak: ev.streak,
              t: 2.0
            };
          }
          if (audio()) audio().sndKill(ev.streak);
        }
      } else if (ev.t === "abil") {
        if (audio()) audio().sndAbil(false);
      } else if (ev.t === "ult") {
        if (audio()) audio().sndAbil(true);
      } else if (ev.t === "knife") {
        if (audio()) audio().sndKnife();
      } else if (ev.t === "reload") {
        if (ev.id === lid && audio()) audio().sndReload();
      } else if (ev.t === "pickup" || ev.t === "spike_pick") {
        if (ev.id === lid && audio()) audio().sndPickup();
      } else if (ev.t === "boom") {
        if (audio()) audio().sndBoom();
      } else if (ev.t === "beep") {
        if (R.spike && audio() && listener) audio().sndBeep(R.spike, listener);
      } else if (ev.t === "heal") {
        if (ev.team === G.localTeam) R.heal = 0.8;
      } else if (ev.t === "flash") {
        if (ev.vid === lid) R.fl = Math.max(R.fl, ev.dur || 1.6);
      }
    }

    syncCameraViewState();
    return R;
  }

  function applyMatchState(gData, localPeerId) {
    if (!gData) return G;
    var M = maps();
    if (gData.mapId && M.State.id !== gData.mapId) {
      M.loadMap(gData.mapId);
    }
    G.mode = "online";
    G.mapId = gData.mapId || G.mapId;
    G.diff = gData.diff || G.diff;
    G.maxScore = gData.maxScore || G.maxScore;
    if (gData.r !== undefined) G.r = gData.r;
    if (Array.isArray(gData.scores)) G.scores = [gData.scores[0] || 0, gData.scores[1] || 0];
    if (Array.isArray(gData.teamLs)) G.teamLs = [gData.teamLs[0] || 0, gData.teamLs[1] || 0];
    if (gData.atkT !== undefined) G.atkT = gData.atkT;
    if (gData.defT !== undefined) G.defT = gData.defT;
    if (gData.st) G.st = JSON.parse(JSON.stringify(gData.st));
    if (gData.res !== undefined) G.res = gData.res ? JSON.parse(JSON.stringify(gData.res)) : null;

    if (Array.isArray(gData.players)) {
      var prevLocal = playerById(G.localId);
      var prevSel = prevLocal && prevLocal.sel ? Object.assign({}, prevLocal.sel) : null;
      var sameRound = G.r === gData.r;
      G.players = gData.players.map(function (p) {
        return {
          id: p.id,
          peerId: p.peerId || null,
          name: p.name || "Oyuncu",
          team: p.team ? 1 : 0,
          agid: p.agid || "volt",
          human: !!p.human,
          cr: p.cr !== undefined ? p.cr : 800,
          ult: p.ult || 0,
          ls: p.ls || 0,
          keep: p.keep ? Object.assign({}, p.keep) : { primary: null, sidearm: "classic", armor: "none" },
          sel: p.sel ? Object.assign({}, p.sel) : { primary: null, sidearm: "classic", armor: "none", q: false, e: false, ready: !p.human },
          eq: p.eq ? Object.assign({}, p.eq) : {}
        };
      });
      if (localPeerId) {
        for (var i = 0; i < G.players.length; i++) {
          if (G.players[i].peerId === localPeerId) {
            G.localId = G.players[i].id;
            G.localTeam = G.players[i].team;
            if (sameRound && prevSel && !gData.forceSel) {
              G.players[i].sel = prevSel;
            }
            break;
          }
        }
      }
    }
    return G;
  }

  var Sim = {
    onRoundEnd: null,
    initState: initState,
    initMatch: initMatch,
    applyMatchState: applyMatchState,
    nextRound: nextRound,
    buyCost: buyCost,
    applyBuy: applyBuy,
    setPlayerSel: setPlayerSel,
    startRound: startRound,
    startRange: startRange,
    rangeWeapon: rangeWeapon,
    exitRange: exitRange,
    finishRound: finishRound,
    newRoundState: newRoundState,
    makeEntity: makeEntity,
    defaultInput: defaultInput,
    setInput: setInput,
    playerById: playerById,
    entityById: entityById,
    getLocalPlayer: getLocalPlayer,
    getCameraEntity: getCameraEntity,
    cycleSpectate: cycleSpectate,
    activeWeapon: activeWeapon,
    isKnife: isKnife,
    currentAmmo: currentAmmo,
    setCurrentAmmo: setCurrentAmmo,
    switchSlot: switchSlot,
    dropWeapon: dropWeapon,
    pickupNearby: pickupNearby,
    checkAutoPickup: checkAutoPickup,
    checkSpikePickup: checkSpikePickup,
    fire: fire,
    shoot: shoot,
    melee: melee,
    reload: reload,
    scope: scope,
    jump: jump,
    interact: interact,
    dmg: dmg,
    castAbility: castAbility,
    castUlt: castUlt,
    emitNoise: emitNoise,
    seen: seen,
    alive: alive,
    over: over,
    msg: msg,
    mv: mv,
    angd: angd,
    step: step,
    stepHuman: stepHuman,
    stepBot: stepBot,
    stepClientVisuals: stepClientVisuals,
    animate: animate,
    packSnapshot: packSnapshot,
    applySnapshot: applySnapshot
  };

  TS.Sim = Sim;
})(typeof window !== "undefined" ? window : globalThis);
