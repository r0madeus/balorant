// Zero-server P2P multiplayer engine (PeerJS WebRTC DataChannel + BroadcastChannel local test mode).
(function (root) {
  "use strict";

  var TS = (root.TS = root.TS || {});

  var CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  var CODE_LENGTH = 5;
  var PEER_PREFIX = "taktikstrike-";
  var LOCAL_PREFIX = "LOCAL-";
  var LOCAL_CHANNEL_PREFIX = "taktikstrike-local-";

  var MAX_PLAYERS = 10;
  var MAX_PER_TEAM = 5;
  var BUY_DURATION = 20;
  var SNAP_INTERVAL = 1 / 20;      // 20 Hz host snapshots
  var INPUT_INTERVAL_MS = 33;      // ~30 Hz client input stream
  var PING_INTERVAL_MS = 2000;     // 2s RTT ping
  var PEER_WAIT_MS = 4000;         // Max wait for deferred PeerJS CDN script
  var JOIN_TIMEOUT_MS = 10000;     // Max wait for PeerJS join handshake
  var LOCAL_JOIN_TIMEOUT_MS = 4000;// Max wait for BroadcastChannel host response
  var LOCAL_STALE_MS = 30000;      // Stale threshold for local BroadcastChannel peers (beforeunload sends instant bye)
  var MAX_CREATE_RETRIES = 5;

  var PEER_OPTS = {
    config: {
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
        { urls: "stun:stun.cloudflare.com:3478" }
      ]
    },
    debug: 0
  };

  // Internal runtime state
  var state = {
    role: "offline",        // "offline" | "host" | "client"
    roomCode: "",
    localMode: false,
    localPeerId: "",
    status: "Çevrimdışı",
    error: "",
    pingMs: 0,
    hasPingSample: false
  };

  var lobby = null;
  var sessionToken = 0;
  var disconnectNotified = false;

  // Transport handles
  var peer = null;
  var hostConn = null;      // Client -> Host PeerJS DataConnection
  var connections = {};     // Host map: peerId -> { peerId, send(msg), close(), lastSeen, isLocal }
  var localChannel = null;

  // Timers & accumulators
  var pingTimer = null;
  var hostHousekeepTimer = null;
  var pendingTimers = [];
  var lastPongAt = 0;
  var lastTickHostAt = 0;
  var snapAcc = 0;
  var buyWholeSec = BUY_DURATION;

  // Input sequencing & edge-flag buffering
  var inputSeq = 0;
  var lastInputSentAt = 0;
  var lastSentSlot = null;
  var pendingClientEdges = {
    shot: false,
    abilQ: false,
    abilE: false,
    ult: false,
    drop: false,
    reload: false,
    slot: null
  };
  var peerLastSeq = {};
  var remoteInputs = {};

  // Registered listener callbacks
  var stateListeners = [];
  var disconnectListeners = [];

  // ---------------------------------------------------------------------------
  // Utility helpers
  // ---------------------------------------------------------------------------

  function generateCode(len) {
    var n = len || CODE_LENGTH;
    var out = "";
    for (var i = 0; i < n; i++) {
      out += CODE_CHARS.charAt(Math.floor(Math.random() * CODE_CHARS.length));
    }
    return out;
  }

  function sanitizeName(name) {
    var fallback = (TS.ST && TS.ST.pname) ? String(TS.ST.pname) : "Oyuncu";
    var s = (name !== undefined && name !== null ? String(name) : fallback).trim();
    if (!s) s = "Oyuncu";
    return s.slice(0, 18);
  }

  function validAgentId(agid) {
    var list = TS.CFG && TS.CFG.AGENTS;
    if (Array.isArray(list) && list.length) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === agid) return agid;
      }
      return list[0].id;
    }
    return agid || "volt";
  }

  function validMapId(mapId) {
    if (TS.Maps && TS.Maps.CATALOG && TS.Maps.CATALOG[mapId] && mapId !== "range") {
      return mapId;
    }
    return "city";
  }

  function validDiff(diff) {
    if (TS.CFG && TS.CFG.DIFF && TS.CFG.DIFF[diff]) return diff;
    return "orta";
  }

  function cloneEq(eq) {
    var out = {};
    if (!eq || typeof eq !== "object") return out;
    var keys = Object.keys(eq);
    for (var i = 0; i < keys.length; i++) {
      out[keys[i]] = eq[keys[i]];
    }
    return out;
  }

  function normalizeRoomInput(raw) {
    if (!raw) return "";
    var s = String(raw).trim();
    // Allow pasting full share URLs containing ?room=CODE
    var idx = s.indexOf("room=");
    if (idx >= 0) {
      s = s.slice(idx + 5);
      var amp = s.indexOf("&");
      if (amp >= 0) s = s.slice(0, amp);
      var hash = s.indexOf("#");
      if (hash >= 0) s = s.slice(0, hash);
      try {
        s = decodeURIComponent(s);
      } catch (e) {}
    }
    return s.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  }

  function addTrackedTimeout(fn, ms) {
    var id = setTimeout(function () {
      var idx = pendingTimers.indexOf(id);
      if (idx >= 0) pendingTimers.splice(idx, 1);
      fn();
    }, ms);
    pendingTimers.push(id);
    return id;
  }

  function clearTrackedTimeouts() {
    for (var i = 0; i < pendingTimers.length; i++) {
      clearTimeout(pendingTimers[i]);
    }
    pendingTimers = [];
  }

  function notifyStateChange() {
    for (var i = 0; i < stateListeners.length; i++) {
      try {
        stateListeners[i](getLobby(), state);
      } catch (e) {}
    }
  }

  function notifyDisconnect(reason) {
    if (disconnectNotified) return;
    disconnectNotified = true;
    for (var i = 0; i < disconnectListeners.length; i++) {
      try {
        disconnectListeners[i](reason);
      } catch (e) {}
    }
  }

  function setStatus(text) {
    state.status = text;
    notifyStateChange();
  }

  function setError(text) {
    state.error = text || "";
    if (text) state.status = "Hata";
    notifyStateChange();
  }

  function resetClientEdges() {
    pendingClientEdges.shot = false;
    pendingClientEdges.abilQ = false;
    pendingClientEdges.abilE = false;
    pendingClientEdges.ult = false;
    pendingClientEdges.drop = false;
    pendingClientEdges.reload = false;
    pendingClientEdges.slot = null;
  }

  // Wait up to PEER_WAIT_MS for deferred PeerJS CDN script to define window.Peer
  function waitForPeerLibrary(token) {
    return new Promise(function (resolve, reject) {
      if (typeof root.Peer === "function") {
        resolve(root.Peer);
        return;
      }
      var started = Date.now();
      function check() {
        if (token !== sessionToken) {
          reject(new Error("İstek iptal edildi."));
          return;
        }
        if (typeof root.Peer === "function") {
          resolve(root.Peer);
          return;
        }
        if (Date.now() - started >= PEER_WAIT_MS) {
          var msg = "P2P kütüphanesi yüklenemedi (internet bağlantısını kontrol et veya 'Yerel Test' modunu kullan).";
          setError(msg);
          reject(new Error(msg));
          return;
        }
        addTrackedTimeout(check, 100);
      }
      addTrackedTimeout(check, 100);
    });
  }

  // ---------------------------------------------------------------------------
  // Lobby & Match State Serialization
  // ---------------------------------------------------------------------------

  function snapshotLobby() {
    if (!lobby) return null;
    return {
      roomCode: lobby.roomCode,
      localMode: !!lobby.localMode,
      mapId: lobby.mapId,
      diff: lobby.diff,
      maxScore: lobby.maxScore,
      fillBots: !!lobby.fillBots,
      phase: lobby.phase,
      buyTimer: Math.max(0, Math.ceil(lobby.buyTimer)),
      members: lobby.members.map(function (m) {
        return {
          peerId: m.peerId,
          name: m.name,
          team: m.team,
          agid: m.agid,
          ready: !!m.ready,
          isHost: !!m.isHost,
          eq: cloneEq(m.eq)
        };
      })
    };
  }

  function applyLobbySnapshot(snap) {
    if (!snap) return;
    lobby = {
      roomCode: snap.roomCode || state.roomCode,
      localMode: !!snap.localMode,
      mapId: snap.mapId || "city",
      diff: snap.diff || "orta",
      maxScore: snap.maxScore || 13,
      fillBots: snap.fillBots !== undefined ? !!snap.fillBots : true,
      phase: snap.phase || "lobby",
      buyTimer: typeof snap.buyTimer === "number" ? snap.buyTimer : BUY_DURATION,
      members: Array.isArray(snap.members)
        ? snap.members.map(function (m) {
            return {
              peerId: m.peerId,
              name: m.name,
              team: m.team === 1 ? 1 : 0,
              agid: m.agid || "volt",
              ready: !!m.ready,
              isHost: !!m.isHost,
              eq: cloneEq(m.eq)
            };
          })
        : []
    };
  }

  function findMember(peerId) {
    if (!lobby || !Array.isArray(lobby.members)) return null;
    for (var i = 0; i < lobby.members.length; i++) {
      if (lobby.members[i].peerId === peerId) return lobby.members[i];
    }
    return null;
  }

  function countTeam(team) {
    if (!lobby) return 0;
    var c = 0;
    for (var i = 0; i < lobby.members.length; i++) {
      if (lobby.members[i].team === team) c++;
    }
    return c;
  }

  function pickBalancedTeam() {
    var c0 = countTeam(0);
    var c1 = countTeam(1);
    if (c0 >= MAX_PER_TEAM && c1 >= MAX_PER_TEAM) return -1;
    if (c0 >= MAX_PER_TEAM) return 1;
    if (c1 >= MAX_PER_TEAM) return 0;
    return c0 <= c1 ? 0 : 1;
  }

  function packPlayerCompact(p) {
    return {
      id: p.id,
      name: p.name,
      team: p.team,
      agid: p.agid,
      human: !!p.human,
      peerId: p.peerId || null,
      cr: p.cr !== undefined ? p.cr : 800,
      ult: p.ult || 0,
      ls: p.ls || 0,
      keep: p.keep ? Object.assign({}, p.keep) : { primary: null, sidearm: "classic", armor: "none" },
      sel: p.sel ? Object.assign({}, p.sel) : { primary: null, sidearm: "classic", armor: "none", q: false, e: false, ready: !p.human },
      eq: cloneEq(p.eq)
    };
  }

  function packMatchSummary(forceSel) {
    var G = TS.G;
    if (!G) {
      return {
        mapId: lobby ? lobby.mapId : "city",
        diff: lobby ? lobby.diff : "orta",
        maxScore: lobby ? lobby.maxScore : 13,
        r: 1,
        scores: [0, 0],
        teamLs: [0, 0],
        atkT: 1,
        defT: 0,
        st: {},
        res: null,
        forceSel: !!forceSel,
        players: []
      };
    }

    return {
      mapId: G.mapId || (lobby ? lobby.mapId : "city"),
      diff: G.diff || (lobby ? lobby.diff : "orta"),
      maxScore: G.maxScore || (lobby ? lobby.maxScore : 13),
      r: G.r || 1,
      scores: Array.isArray(G.scores) ? [G.scores[0] || 0, G.scores[1] || 0] : [0, 0],
      teamLs: Array.isArray(G.teamLs) ? [G.teamLs[0] || 0, G.teamLs[1] || 0] : [0, 0],
      atkT: G.atkT !== undefined ? G.atkT : 1,
      defT: G.defT !== undefined ? G.defT : 0,
      st: G.st ? JSON.parse(JSON.stringify(G.st)) : {},
      res: G.res ? JSON.parse(JSON.stringify(G.res)) : null,
      forceSel: !!forceSel,
      players: Array.isArray(G.players) ? G.players.map(packPlayerCompact) : []
    };
  }

  function applyMatchSummaryToClient(gData) {
    if (!gData) return;

    if (TS.Maps && typeof TS.Maps.loadMap === "function" && gData.mapId) {
      if (!TS.Maps.State || TS.Maps.State.id !== gData.mapId) {
        TS.Maps.loadMap(gData.mapId);
      }
    }

    if (TS.Sim && typeof TS.Sim.applyMatchState === "function") {
      TS.Sim.applyMatchState(gData, state.localPeerId);
      return;
    }

    var G = (TS.G = TS.G || {});
    G.mapId = gData.mapId;
    G.diff = gData.diff;
    G.maxScore = gData.maxScore;
    G.fillBots = !!gData.fillBots;
    G.rd = gData.rd;
    G.sc = Array.isArray(gData.sc) ? [gData.sc[0] || 0, gData.sc[1] || 0] : [0, 0];
    G.sideSwapped = !!gData.sideSwapped;
    G.over = !!gData.over;
    G.winner = gData.winner !== undefined ? gData.winner : -1;
    G.lastWin = gData.lastWin !== undefined ? gData.lastWin : -1;
    G.lastReason = gData.lastReason || "";
    G.lossStreak = Array.isArray(gData.lossStreak) ? [gData.lossStreak[0] || 0, gData.lossStreak[1] || 0] : [0, 0];
    G.online = true;
    G.isHost = false;

    var localId = 0;
    G.players = Array.isArray(gData.players)
      ? gData.players.map(function (p, idx) {
          var copy = packPlayerCompact(p);
          if (copy.id === undefined) copy.id = idx;
          if (copy.peerId && copy.peerId === state.localPeerId) {
            localId = copy.id;
          }
          return copy;
        })
      : [];
    G.localId = localId;
  }

  function applyBuySelectionToPlayer(peerId, sel) {
    if (!TS.G || !Array.isArray(TS.G.players)) return;
    var player = null;
    for (var i = 0; i < TS.G.players.length; i++) {
      if (TS.G.players[i].peerId === peerId) {
        player = TS.G.players[i];
        break;
      }
    }
    if (!player) return;

    if (TS.Sim && typeof TS.Sim.applyBuy === "function") {
      TS.Sim.applyBuy(player.id, sel || {});
      return;
    }

    if (!sel || typeof sel !== "object") return;
    var wp = sel.wp !== undefined ? sel.wp : sel.primary;
    var side = sel.side !== undefined ? sel.side : sel.sidearm;
    var ar = sel.ar !== undefined ? sel.ar : sel.armor;

    if (wp !== undefined) player.wp = wp;
    if (side !== undefined && side) player.side = side;
    if (ar !== undefined && ar) {
      player.ar = ar;
      if (TS.CFG && TS.CFG.ARMOR && TS.CFG.ARMOR[ar]) {
        player.sh = TS.CFG.ARMOR[ar].sh;
      }
    }
    if (typeof sel.cr === "number" && sel.cr >= 0) {
      player.cr = sel.cr;
    }
  }

  function pushFeedMessage(text, color) {
    var col = color || "#ffd23f";
    if (TS.Sim && typeof TS.Sim.addFeed === "function") {
      TS.Sim.addFeed(text, col);
      return;
    }
    if (TS.R && Array.isArray(TS.R.feed)) {
      TS.R.feed.push({ txt: text, text: text, t: 4.5, c: col });
      if (TS.R.feed.length > 6) TS.R.feed.shift();
    }
  }

  // ---------------------------------------------------------------------------
  // Low-Level Send / Broadcast
  // ---------------------------------------------------------------------------

  function sendToPeer(peerId, msg) {
    var conn = connections[peerId];
    if (!conn) return;
    try {
      conn.send(msg);
    } catch (e) {}
  }

  function broadcast(msg, excludePeerId) {
    var ids = Object.keys(connections);
    for (var i = 0; i < ids.length; i++) {
      if (excludePeerId && ids[i] === excludePeerId) continue;
      sendToPeer(ids[i], msg);
    }
  }

  function sendToHost(msg) {
    if (state.role !== "client") return;
    if (state.localMode) {
      if (!localChannel) return;
      try {
        localChannel.postMessage({
          from: state.localPeerId,
          to: "host",
          payload: msg
        });
      } catch (e) {}
      return;
    }
    if (hostConn && hostConn.open) {
      try {
        hostConn.send(msg);
      } catch (e) {}
    }
  }

  function broadcastLobby() {
    if (state.role !== "host" || !lobby) return;
    broadcast({ t: "lobby", lobby: snapshotLobby() });
  }

  // ---------------------------------------------------------------------------
  // Host Protocol Handlers
  // ---------------------------------------------------------------------------

  function findEntityForPeer(peerId) {
    if (!TS.R || !Array.isArray(TS.R.e)) return null;
    for (var i = 0; i < TS.R.e.length; i++) {
      if (TS.R.e[i].peerId === peerId) return TS.R.e[i];
    }
    if (TS.G && Array.isArray(TS.G.players)) {
      for (var j = 0; j < TS.G.players.length; j++) {
        if (TS.G.players[j].peerId === peerId) {
          var pid = TS.G.players[j].id;
          for (var k = 0; k < TS.R.e.length; k++) {
            if (TS.R.e[k].id === pid) return TS.R.e[k];
          }
        }
      }
    }
    return null;
  }

  function applyRemoteInputToEntity(peerId, inp) {
    if (!inp || typeof inp !== "object") return;
    var ent = findEntityForPeer(peerId);
    if (!ent) {
      var buf = remoteInputs[peerId] || {};
      buf.f = Number(inp.f) || 0;
      buf.s = Number(inp.sd !== undefined ? inp.sd : inp.s) || 0;
      buf.sd = buf.s;
      buf.jump = !!inp.jump;
      buf.crouch = !!inp.crouch;
      buf.walk = !!inp.walk;
      buf.fire = !!inp.fire;
      buf.altFire = !!inp.altFire;
      buf.interact = !!inp.interact;
      buf.a = Number(inp.a) || 0;
      buf.pit = Number(inp.pit) || 0;
      if (inp.shot) buf.shot = true;
      if (inp.interactTap) buf.interactTap = true;
      if (inp.abilQ) buf.abilQ = true;
      if (inp.abilE) buf.abilE = true;
      if (inp.ult) buf.ult = true;
      if (inp.drop) buf.drop = true;
      if (inp.reload) buf.reload = true;
      if (inp.slot !== undefined && inp.slot !== null && inp.slot > 0) buf.slot = inp.slot;
      remoteInputs[peerId] = buf;
      return;
    }

    var target = ent.input || (ent.input = TS.Sim ? TS.Sim.defaultInput() : {});
    target.f = Number(inp.f) || 0;
    target.s = Number(inp.sd !== undefined ? inp.sd : inp.s) || 0;
    target.sd = target.s;
    target.crouch = !!inp.crouch;
    target.walk = !!inp.walk;
    target.fire = !!inp.fire;
    target.interact = !!inp.interact;
    target.a = Number(inp.a) || 0;
    target.pit = Number(inp.pit) || 0;

    // Preserve edge-triggered flags until TS.Sim.step consumes them
    if (inp.jump) target.jump = true;
    if (inp.altFire) target.altFire = true;
    if (inp.interactTap) target.interactTap = true;
    if (inp.shot) target.shot = true;
    if (inp.abilQ) target.abilQ = true;
    if (inp.abilE) target.abilE = true;
    if (inp.ult) target.ult = true;
    if (inp.drop) target.drop = true;
    if (inp.reload) target.reload = true;
    if (inp.slot !== undefined && inp.slot !== null && inp.slot > 0) target.slot = inp.slot;

    remoteInputs[peerId] = target;
  }

  function checkAllReadyAndStartRound() {
    if (state.role !== "host" || !lobby || lobby.phase !== "buy") return;
    if (!lobby.members.length) return;
    for (var i = 0; i < lobby.members.length; i++) {
      if (!lobby.members[i].ready) return;
    }
    hostStartRound();
  }

  function hostStartRound() {
    if (state.role !== "host" || !lobby || lobby.phase !== "buy") return;

    for (var i = 0; i < lobby.members.length; i++) {
      lobby.members[i].ready = false;
    }

    if (TS.Sim && typeof TS.Sim.startRound === "function") {
      TS.Sim.startRound();
    }

    lobby.phase = "live";
    lobby.buyTimer = BUY_DURATION;
    buyWholeSec = BUY_DURATION;
    snapAcc = 0;
    peerLastSeq = {};
    remoteInputs = {};

    var initialSnap = (TS.Sim && typeof TS.Sim.packSnapshot === "function")
      ? TS.Sim.packSnapshot()
      : null;

    broadcast({
      t: "round_start",
      lobby: snapshotLobby(),
      G: packMatchSummary(false),
      s: initialSnap
    });

    notifyStateChange();
  }

  function hostFinishRound() {
    if (state.role !== "host" || !lobby || lobby.phase !== "live") return;

    var finalSnap = (TS.Sim && typeof TS.Sim.packSnapshot === "function")
      ? TS.Sim.packSnapshot()
      : null;

    if (TS.R && !TS.R.finished && TS.Sim && typeof TS.Sim.finishRound === "function") {
      TS.Sim.finishRound();
    }

    var matchOver = !!(
      TS.G &&
      Array.isArray(TS.G.scores) &&
      (TS.G.scores[0] >= lobby.maxScore || TS.G.scores[1] >= lobby.maxScore)
    );

    lobby.phase = matchOver ? "end" : "res";
    var summary = packMatchSummary(false);

    broadcast({
      t: "round_end",
      lobby: snapshotLobby(),
      G: summary,
      s: finalSnap
    });

    notifyStateChange();
  }

  function handlePeerDisconnect(peerId) {
    var conn = connections[peerId];
    if (!conn) return;
    delete connections[peerId];
    delete peerLastSeq[peerId];
    delete remoteInputs[peerId];

    var memberName = null;
    if (lobby && Array.isArray(lobby.members)) {
      for (var i = 0; i < lobby.members.length; i++) {
        if (lobby.members[i].peerId === peerId) {
          memberName = lobby.members[i].name;
          lobby.members.splice(i, 1);
          break;
        }
      }
    }

    // Seamlessly hand over mid-match slot to AI bot
    if (TS.G && Array.isArray(TS.G.players)) {
      for (var j = 0; j < TS.G.players.length; j++) {
        if (TS.G.players[j].peerId === peerId) {
          TS.G.players[j].human = false;
          TS.G.players[j].peerId = null;
        }
      }
    }
    if (TS.R && Array.isArray(TS.R.e)) {
      for (var k = 0; k < TS.R.e.length; k++) {
        if (TS.R.e[k].peerId === peerId) {
          TS.R.e[k].human = false;
          TS.R.e[k].peerId = null;
        }
      }
    }

    if (memberName && lobby && lobby.phase !== "lobby") {
      var feedText = memberName + " ayrıldı (bot devraldı)";
      pushFeedMessage(feedText, "#ffd23f");
      broadcast({ t: "feed", txt: feedText, c: "#ffd23f" });
    }

    broadcastLobby();
    notifyStateChange();

    if (lobby && lobby.phase === "buy") {
      checkAllReadyAndStartRound();
    }
  }

  function handleHostMessage(peerId, msg) {
    if (state.role !== "host" || !lobby || !msg || typeof msg !== "object") return;
    var conn = connections[peerId];
    if (conn) conn.lastSeen = Date.now();

    switch (msg.t) {
      case "hello": {
        var existing = findMember(peerId);
        if (existing) {
          existing.name = sanitizeName(msg.name);
          existing.agid = validAgentId(msg.agid);
          existing.eq = cloneEq(msg.eq);
          sendToPeer(peerId, { t: "welcome", peerId: peerId, lobby: snapshotLobby() });
          broadcastLobby();
          notifyStateChange();
          return;
        }

        if (lobby.phase !== "lobby") {
          sendToPeer(peerId, { t: "reject", reason: "Maç zaten başladı." });
          if (conn && !conn.isLocal) {
            addTrackedTimeout(function () {
              try { conn.close(); } catch (e) {}
            }, 150);
          }
          delete connections[peerId];
          return;
        }

        if (lobby.members.length >= MAX_PLAYERS) {
          sendToPeer(peerId, { t: "reject", reason: "Oda dolu (en fazla 10 oyuncu)." });
          if (conn && !conn.isLocal) {
            addTrackedTimeout(function () {
              try { conn.close(); } catch (e) {}
            }, 150);
          }
          delete connections[peerId];
          return;
        }

        var team = pickBalancedTeam();
        if (team < 0) {
          sendToPeer(peerId, { t: "reject", reason: "Oda dolu (en fazla 10 oyuncu)." });
          delete connections[peerId];
          return;
        }

        lobby.members.push({
          peerId: peerId,
          name: sanitizeName(msg.name),
          team: team,
          agid: validAgentId(msg.agid),
          ready: false,
          isHost: false,
          eq: cloneEq(msg.eq)
        });

        sendToPeer(peerId, { t: "welcome", peerId: peerId, lobby: snapshotLobby() });
        broadcastLobby();
        notifyStateChange();
        break;
      }

      case "set_team": {
        if (lobby.phase !== "lobby") return;
        var mTeam = findMember(peerId);
        if (!mTeam) return;
        var targetTeam = msg.team === 1 ? 1 : 0;
        if (mTeam.team !== targetTeam && countTeam(targetTeam) < MAX_PER_TEAM) {
          mTeam.team = targetTeam;
          broadcastLobby();
          notifyStateChange();
        }
        break;
      }

      case "set_agent": {
        if (lobby.phase !== "lobby") return;
        var mAg = findMember(peerId);
        if (!mAg) return;
        mAg.agid = validAgentId(msg.agid);
        broadcastLobby();
        notifyStateChange();
        break;
      }

      case "buy": {
        if (lobby.phase !== "buy") return;
        var mBuy = findMember(peerId);
        if (!mBuy) return;
        var selObj = msg.sel || {};
        mBuy.ready = selObj.ready !== undefined ? !!selObj.ready : true;
        mBuy.buySel = selObj;
        applyBuySelectionToPlayer(peerId, selObj);
        broadcastLobby();
        notifyStateChange();
        checkAllReadyAndStartRound();
        break;
      }

      case "in": {
        if (lobby.phase !== "live") return;
        var seq = Number(msg.seq) || 0;
        var last = peerLastSeq[peerId] || 0;
        if (seq > 0 && seq <= last) return;
        peerLastSeq[peerId] = seq;
        applyRemoteInputToEntity(peerId, msg.inp);
        break;
      }

      case "ping": {
        sendToPeer(peerId, { t: "pong", ts: msg.ts });
        break;
      }

      case "bye": {
        handlePeerDisconnect(peerId);
        break;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Client Protocol Handlers
  // ---------------------------------------------------------------------------

  function handleHostDisconnect(reason) {
    if (state.role !== "client") return;
    var msg = reason || "Oda sahibi bağlantıyı kesti.";
    teardownInternal(false);
    state.error = msg;
    state.status = "Bağlantı kesildi";
    notifyDisconnect(msg);
    notifyStateChange();
  }

  function handleClientMessage(msg, onHandshake) {
    if (state.role !== "client" || !msg || typeof msg !== "object") return;
    lastPongAt = Date.now();

    switch (msg.t) {
      case "welcome": {
        applyLobbySnapshot(msg.lobby);
        state.status = "Odaya bağlandı";
        state.error = "";
        if (onHandshake) onHandshake(null, { roomCode: state.roomCode });
        notifyStateChange();
        break;
      }

      case "reject": {
        var reason = msg.reason || "Odaya giriş reddedildi.";
        if (onHandshake) {
          onHandshake(new Error(reason));
        } else {
          handleHostDisconnect(reason);
        }
        break;
      }

      case "lobby": {
        applyLobbySnapshot(msg.lobby);
        notifyStateChange();
        break;
      }

      case "buy_tick": {
        if (lobby) {
          lobby.buyTimer = typeof msg.buyTimer === "number" ? msg.buyTimer : lobby.buyTimer;
          if (Array.isArray(msg.members)) {
            applyLobbySnapshot({
              roomCode: lobby.roomCode,
              localMode: lobby.localMode,
              mapId: lobby.mapId,
              diff: lobby.diff,
              maxScore: lobby.maxScore,
              fillBots: lobby.fillBots,
              phase: lobby.phase,
              buyTimer: lobby.buyTimer,
              members: msg.members
            });
          }
          notifyStateChange();
        }
        break;
      }

      case "match_start": {
        applyLobbySnapshot(msg.lobby);
        applyMatchSummaryToClient(msg.G);
        notifyStateChange();
        break;
      }

      case "round_start": {
        applyLobbySnapshot(msg.lobby);
        applyMatchSummaryToClient(msg.G);
        resetClientEdges();
        inputSeq = 0;
        lastInputSentAt = 0;
        lastSentSlot = null;
        if (TS.Sim && typeof TS.Sim.newRoundState === "function") {
          TS.R = null;
        }
        if (msg.s && TS.Sim && typeof TS.Sim.applySnapshot === "function") {
          TS.Sim.applySnapshot(msg.s, TS.G ? TS.G.localId : "p0");
        }
        notifyStateChange();
        break;
      }

      case "snap": {
        if (lobby && lobby.phase === "live" && msg.s && TS.Sim && typeof TS.Sim.applySnapshot === "function") {
          TS.Sim.applySnapshot(msg.s, TS.G ? TS.G.localId : 0);
        }
        break;
      }

      case "round_end": {
        if (msg.s && TS.Sim && typeof TS.Sim.applySnapshot === "function") {
          TS.Sim.applySnapshot(msg.s, TS.G ? TS.G.localId : 0);
        }
        applyLobbySnapshot(msg.lobby);
        applyMatchSummaryToClient(msg.G);
        notifyStateChange();
        break;
      }

      case "phase": {
        applyLobbySnapshot(msg.lobby);
        if (msg.G) applyMatchSummaryToClient(msg.G);
        notifyStateChange();
        break;
      }

      case "feed": {
        if (msg.txt) pushFeedMessage(msg.txt, msg.c || "#ffd23f");
        break;
      }

      case "pong": {
        var rtt = Math.max(0, Date.now() - (Number(msg.ts) || Date.now()));
        if (!state.hasPingSample) {
          state.pingMs = rtt;
          state.hasPingSample = true;
        } else {
          state.pingMs = Math.round(state.pingMs * 0.7 + rtt * 0.3);
        }
        break;
      }

      case "host_close": {
        handleHostDisconnect("Oda sahibi bağlantıyı kesti.");
        break;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Timers & Housekeeping
  // ---------------------------------------------------------------------------

  function startClientPingLoop(token) {
    stopClientPingLoop();
    lastPongAt = Date.now();
    pingTimer = setInterval(function () {
      if (token !== sessionToken || state.role !== "client") {
        stopClientPingLoop();
        return;
      }
      sendToHost({ t: "ping", ts: Date.now() });
      if (state.localMode && Date.now() - lastPongAt > LOCAL_STALE_MS) {
        handleHostDisconnect("Oda sahibi bağlantıyı kesti.");
      }
    }, PING_INTERVAL_MS);
  }

  function stopClientPingLoop() {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  var hostLiveFallbackTimer = null;

  function startHostHousekeeping(token) {
    stopHostHousekeeping();
    hostHousekeepTimer = setInterval(function () {
      if (token !== sessionToken || state.role !== "host") {
        stopHostHousekeeping();
        return;
      }
      var now = Date.now();
      // Detect dead local BroadcastChannel tabs that closed without sending "bye"
      if (state.localMode) {
        var ids = Object.keys(connections);
        for (var i = 0; i < ids.length; i++) {
          var c = connections[ids[i]];
          if (c && c.isLocal && now - c.lastSeen > LOCAL_STALE_MS) {
            handlePeerDisconnect(ids[i]);
          }
        }
      }
      // Fallback buy countdown tick when game loop isn't calling tickHost during buy UI
      if (lobby && lobby.phase === "buy" && now - lastTickHostAt > 1500) {
        advanceBuyCountdown(1);
      }
    }, 1000);

    // Keep authoritative P2P simulation & 20 Hz snapshots alive even if host tab is backgrounded
    hostLiveFallbackTimer = setInterval(function () {
      if (token !== sessionToken || state.role !== "host") {
        stopHostHousekeeping();
        return;
      }
      if (!lobby || lobby.phase !== "live" || !TS.R || TS.R.stop || TS.R.paused) return;
      var now = Date.now();
      if (now - lastTickHostAt > 110) {
        if (TS.Sim && typeof TS.Sim.step === "function") {
          TS.Sim.step(0.05);
        }
        tickHost(0.05);
      }
    }, 50);
  }

  function stopHostHousekeeping() {
    if (hostHousekeepTimer) {
      clearInterval(hostHousekeepTimer);
      hostHousekeepTimer = null;
    }
    if (hostLiveFallbackTimer) {
      clearInterval(hostLiveFallbackTimer);
      hostLiveFallbackTimer = null;
    }
  }

  function advanceBuyCountdown(dt) {
    if (state.role !== "host" || !lobby || lobby.phase !== "buy") return;
    lobby.buyTimer = Math.max(0, lobby.buyTimer - dt);
    var sec = Math.ceil(lobby.buyTimer);
    if (sec !== buyWholeSec) {
      buyWholeSec = sec;
      broadcast({
        t: "buy_tick",
        buyTimer: sec,
        members: snapshotLobby().members
      });
      notifyStateChange();
    }
    if (lobby.buyTimer <= 0) {
      hostStartRound();
    }
  }

  // ---------------------------------------------------------------------------
  // Teardown
  // ---------------------------------------------------------------------------

  function teardownInternal(sendGoodbye) {
    sessionToken++;
    clearTrackedTimeouts();
    stopClientPingLoop();
    stopHostHousekeeping();

    if (sendGoodbye) {
      if (state.role === "host") {
        broadcast({ t: "host_close" });
      } else if (state.role === "client") {
        sendToHost({ t: "bye" });
      }
    }

    var ids = Object.keys(connections);
    for (var i = 0; i < ids.length; i++) {
      try {
        connections[ids[i]].close();
      } catch (e) {}
    }
    connections = {};

    if (hostConn) {
      try { hostConn.close(); } catch (e) {}
      hostConn = null;
    }

    if (peer) {
      try { peer.destroy(); } catch (e) {}
      peer = null;
    }

    if (localChannel) {
      try { localChannel.close(); } catch (e) {}
      localChannel = null;
    }

    lobby = null;
    peerLastSeq = {};
    remoteInputs = {};
    snapAcc = 0;
    inputSeq = 0;
    lastInputSentAt = 0;
    lastSentSlot = null;
    resetClientEdges();

    state.role = "offline";
    state.roomCode = "";
    state.localMode = false;
    state.localPeerId = "";
    state.pingMs = 0;
    state.hasPingSample = false;
    state.status = "Çevrimdışı";
    state.error = "";
  }

  // Best-effort cleanup on tab close so peers get immediate notice
  if (root && typeof root.addEventListener === "function") {
    root.addEventListener("beforeunload", function () {
      if (state.role !== "offline") {
        teardownInternal(true);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Room Creation & Joining
  // ---------------------------------------------------------------------------

  function buildHostLobby(roomCode, opts) {
    var hostName = sanitizeName(opts.name !== undefined ? opts.name : (TS.ST && TS.ST.pname));
    var hostAgid = validAgentId(opts.agid || (TS.PROF && TS.PROF.fav) || "volt");
    var maxScore = parseInt(opts.maxScore, 10);
    if (isNaN(maxScore) || maxScore < 1) maxScore = 13;
    if (maxScore > 25) maxScore = 25;

    return {
      roomCode: roomCode,
      localMode: !!opts.localMode,
      mapId: validMapId(opts.mapId || (TS.ST && TS.ST.mapId) || "city"),
      diff: validDiff(opts.diff || "orta"),
      maxScore: maxScore,
      fillBots: opts.fillBots !== undefined ? !!opts.fillBots : true,
      phase: "lobby",
      buyTimer: BUY_DURATION,
      members: [
        {
          peerId: "host",
          name: hostName,
          team: 0,
          agid: hostAgid,
          ready: false,
          isHost: true,
          eq: cloneEq(TS.PROF && TS.PROF.eq)
        }
      ]
    };
  }

  function createLocalHostRoom(roomCode, opts, token) {
    return new Promise(function (resolve, reject) {
      if (typeof root.BroadcastChannel !== "function") {
        var errMsg = "Tarayıcı yerel test kanalını (BroadcastChannel) desteklemiyor.";
        setError(errMsg);
        reject(new Error(errMsg));
        return;
      }
      if (token !== sessionToken) {
        reject(new Error("İstek iptal edildi."));
        return;
      }

      var ch = new root.BroadcastChannel(LOCAL_CHANNEL_PREFIX + roomCode);
      localChannel = ch;
      state.role = "host";
      state.roomCode = roomCode;
      state.localMode = true;
      state.localPeerId = "host";
      state.error = "";
      state.status = "Yerel oda hazır";
      lobby = buildHostLobby(roomCode, Object.assign({}, opts, { localMode: true }));

      ch.onmessage = function (ev) {
        if (token !== sessionToken || state.role !== "host") return;
        var env = ev && ev.data;
        if (!env || env.from === "host") return;
        if (env.to && env.to !== "*" && env.to !== "host") return;

        var fromId = env.from;
        if (!fromId) return;
        if (!connections[fromId]) {
          connections[fromId] = {
            peerId: fromId,
            isLocal: true,
            lastSeen: Date.now(),
            send: function (payload) {
              if (!localChannel) return;
              localChannel.postMessage({
                from: "host",
                to: fromId,
                payload: payload
              });
            },
            close: function () {}
          };
        }
        handleHostMessage(fromId, env.payload);
      };

      startHostHousekeeping(token);
      notifyStateChange();
      resolve({ roomCode: roomCode });
    });
  }

  function createPeerJsHostRoom(initialCode, opts, token, attempt) {
    return waitForPeerLibrary(token).then(function (PeerCtor) {
      return new Promise(function (resolve, reject) {
        if (token !== sessionToken) {
          reject(new Error("İstek iptal edildi."));
          return;
        }

        var roomCode = initialCode;
        var settled = false;
        var p;

        try {
          p = new PeerCtor(PEER_PREFIX + roomCode, PEER_OPTS);
        } catch (e) {
          var initErr = "Oda oluşturulamadı: " + (e && e.message ? e.message : "bilinmeyen hata");
          setError(initErr);
          reject(new Error(initErr));
          return;
        }

        peer = p;
        setStatus("Oda oluşturuluyor...");

        p.on("open", function () {
          if (token !== sessionToken) {
            try { p.destroy(); } catch (e) {}
            return;
          }
          if (settled) return;
          settled = true;

          state.role = "host";
          state.roomCode = roomCode;
          state.localMode = false;
          state.localPeerId = "host";
          state.error = "";
          state.status = "Oda hazır";
          lobby = buildHostLobby(roomCode, Object.assign({}, opts, { localMode: false }));

          startHostHousekeeping(token);
          notifyStateChange();
          resolve({ roomCode: roomCode });
        });

        p.on("connection", function (conn) {
          if (token !== sessionToken || state.role !== "host") {
            try { conn.close(); } catch (e) {}
            return;
          }
          var remoteId = conn.peer;
          connections[remoteId] = {
            peerId: remoteId,
            isLocal: false,
            lastSeen: Date.now(),
            send: function (payload) {
              if (conn.open) conn.send(payload);
            },
            close: function () {
              conn.close();
            }
          };

          conn.on("data", function (data) {
            if (token !== sessionToken) return;
            handleHostMessage(remoteId, data);
          });
          conn.on("close", function () {
            if (token !== sessionToken) return;
            handlePeerDisconnect(remoteId);
          });
          conn.on("error", function () {
            if (token !== sessionToken) return;
            handlePeerDisconnect(remoteId);
          });
        });

        p.on("error", function (err) {
          if (token !== sessionToken) return;
          var errType = err && err.type ? err.type : "";
          if (!settled) {
            settled = true;
            try { p.destroy(); } catch (e) {}
            if (peer === p) peer = null;

            if (errType === "unavailable-id" && attempt < MAX_CREATE_RETRIES) {
              var freshCode = generateCode(CODE_LENGTH);
              createPeerJsHostRoom(freshCode, opts, token, attempt + 1).then(resolve, reject);
              return;
            }

            var msg = errType === "unavailable-id"
              ? "Oda kodu kullanımda, lütfen tekrar dene."
              : "P2P sunucu hatası: " + (errType || (err && err.message) || "bilinmeyen");
            setError(msg);
            reject(new Error(msg));
          } else {
            state.error = "Bağlantı uyarısı: " + (errType || "bilinmeyen");
            notifyStateChange();
          }
        });
      });
    });
  }

  function createRoom(opts) {
    opts = opts || {};
    teardownInternal(true);
    disconnectNotified = false;
    var token = sessionToken;

    var requestedCode = opts.roomCode ? normalizeRoomInput(opts.roomCode) : "";
    var isLocal = !!opts.local || requestedCode.indexOf(LOCAL_PREFIX) === 0;
    var roomCode = requestedCode || generateCode(CODE_LENGTH);
    if (isLocal && roomCode.indexOf(LOCAL_PREFIX) !== 0) {
      roomCode = LOCAL_PREFIX + roomCode;
    }

    if (isLocal) {
      return createLocalHostRoom(roomCode, opts, token);
    }
    return createPeerJsHostRoom(roomCode, opts, token, 0);
  }

  function joinLocalRoom(roomCode, token) {
    return new Promise(function (resolve, reject) {
      if (typeof root.BroadcastChannel !== "function") {
        var errMsg = "Tarayıcı yerel test kanalını (BroadcastChannel) desteklemiyor.";
        setError(errMsg);
        reject(new Error(errMsg));
        return;
      }
      if (token !== sessionToken) {
        reject(new Error("İstek iptal edildi."));
        return;
      }

      var clientPeerId = "local-" + generateCode(6) + "-" + Date.now().toString(36);
      var ch = new root.BroadcastChannel(LOCAL_CHANNEL_PREFIX + roomCode);
      localChannel = ch;
      state.role = "client";
      state.roomCode = roomCode;
      state.localMode = true;
      state.localPeerId = clientPeerId;
      state.error = "";
      state.status = "Yerel odaya bağlanılıyor...";
      notifyStateChange();

      var settled = false;
      function onHandshake(err, res) {
        if (settled) return;
        settled = true;
        if (err) {
          teardownInternal(false);
          setError(err.message);
          reject(err);
        } else {
          startClientPingLoop(token);
          resolve(res);
        }
      }

      ch.onmessage = function (ev) {
        if (token !== sessionToken || state.role !== "client") return;
        var env = ev && ev.data;
        if (!env || env.from !== "host") return;
        if (env.to && env.to !== "*" && env.to !== clientPeerId) return;
        handleClientMessage(env.payload, settled ? null : onHandshake);
      };

      var helloMsg = {
        t: "hello",
        name: sanitizeName(TS.ST && TS.ST.pname),
        agid: validAgentId((TS.PROF && TS.PROF.fav) || "volt"),
        eq: cloneEq(TS.PROF && TS.PROF.eq)
      };
      sendToHost(helloMsg);

      // Retry hello once after 1s in case host tab was busy
      addTrackedTimeout(function () {
        if (!settled && token === sessionToken) {
          sendToHost(helloMsg);
        }
      }, 1000);

      addTrackedTimeout(function () {
        if (!settled && token === sessionToken) {
          onHandshake(new Error("Yerel oda bulunamadı. Diğer sekmede odayı oluşturduğundan emin ol."));
        }
      }, LOCAL_JOIN_TIMEOUT_MS);
    });
  }

  function joinPeerJsRoom(roomCode, token) {
    return waitForPeerLibrary(token).then(function (PeerCtor) {
      return new Promise(function (resolve, reject) {
        if (token !== sessionToken) {
          reject(new Error("İstek iptal edildi."));
          return;
        }

        var settled = false;
        var p;

        try {
          p = new PeerCtor(undefined, PEER_OPTS);
        } catch (e) {
          var initErr = "Bağlantı başlatılamadı: " + (e && e.message ? e.message : "bilinmeyen");
          setError(initErr);
          reject(new Error(initErr));
          return;
        }

        peer = p;
        state.role = "client";
        state.roomCode = roomCode;
        state.localMode = false;
        state.error = "";
        state.status = "Odaya bağlanılıyor...";
        notifyStateChange();

        function finishJoin(err, res) {
          if (settled) return;
          settled = true;
          if (err) {
            teardownInternal(false);
            setError(err.message);
            reject(err);
          } else {
            startClientPingLoop(token);
            resolve(res);
          }
        }

        addTrackedTimeout(function () {
          if (!settled && token === sessionToken) {
            finishJoin(new Error("Odaya bağlanılamadı (zaman aşımı). Kodu kontrol et."));
          }
        }, JOIN_TIMEOUT_MS);

        p.on("open", function (myId) {
          if (token !== sessionToken) {
            try { p.destroy(); } catch (e) {}
            return;
          }
          state.localPeerId = myId;

          var conn = p.connect(PEER_PREFIX + roomCode, { reliable: true });
          hostConn = conn;

          conn.on("open", function () {
            if (token !== sessionToken) return;
            sendToHost({
              t: "hello",
              name: sanitizeName(TS.ST && TS.ST.pname),
              agid: validAgentId((TS.PROF && TS.PROF.fav) || "volt"),
              eq: cloneEq(TS.PROF && TS.PROF.eq)
            });
          });

          conn.on("data", function (data) {
            if (token !== sessionToken) return;
            handleClientMessage(data, settled ? null : finishJoin);
          });

          conn.on("close", function () {
            if (token !== sessionToken) return;
            if (!settled) {
              finishJoin(new Error("Oda bağlantısı kapandı."));
            } else {
              handleHostDisconnect("Oda sahibi bağlantıyı kesti.");
            }
          });

          conn.on("error", function () {
            if (token !== sessionToken) return;
            if (!settled) {
              finishJoin(new Error("Oda bağlantısı kurulamadı."));
            } else {
              handleHostDisconnect("Oda sahibi bağlantıyı kesti.");
            }
          });
        });

        p.on("error", function (err) {
          if (token !== sessionToken) return;
          var errType = err && err.type ? err.type : "";
          var msg = errType === "peer-unavailable"
            ? "Oda bulunamadı. Kodu kontrol et."
            : "Bağlantı hatası: " + (errType || (err && err.message) || "bilinmeyen");
          if (!settled) {
            finishJoin(new Error(msg));
          } else {
            handleHostDisconnect("Oda sahibi bağlantıyı kesti.");
          }
        });
      });
    });
  }

  function joinRoom(rawCode) {
    teardownInternal(true);
    disconnectNotified = false;
    var token = sessionToken;

    var roomCode = normalizeRoomInput(rawCode);
    if (!roomCode) {
      var errMsg = "Oda kodu boş olamaz.";
      setError(errMsg);
      return Promise.reject(new Error(errMsg));
    }

    if (roomCode.indexOf(LOCAL_PREFIX) === 0) {
      return joinLocalRoom(roomCode, token);
    }
    return joinPeerJsRoom(roomCode, token);
  }

  function leaveRoom() {
    teardownInternal(true);
    notifyStateChange();
  }

  // ---------------------------------------------------------------------------
  // Lobby & Match Actions (Host & Client Transparent)
  // ---------------------------------------------------------------------------

  function setTeam(team) {
    if (!isOnline() || !lobby || lobby.phase !== "lobby") return;
    var targetTeam = team === 1 ? 1 : 0;

    if (state.role === "host") {
      var me = findMember(state.localPeerId);
      if (!me || me.team === targetTeam) return;
      if (countTeam(targetTeam) >= MAX_PER_TEAM) return;
      me.team = targetTeam;
      broadcastLobby();
      notifyStateChange();
    } else {
      sendToHost({ t: "set_team", team: targetTeam });
    }
  }

  function setAgent(agid) {
    if (!isOnline() || !lobby || lobby.phase !== "lobby") return;
    var valid = validAgentId(agid);

    if (state.role === "host") {
      var me = findMember(state.localPeerId);
      if (!me) return;
      me.agid = valid;
      broadcastLobby();
      notifyStateChange();
    } else {
      sendToHost({ t: "set_agent", agid: valid });
    }
  }

  function setLobbyConfig(patch) {
    if (state.role !== "host" || !lobby || lobby.phase !== "lobby" || !patch) return;

    if (patch.mapId !== undefined) lobby.mapId = validMapId(patch.mapId);
    if (patch.diff !== undefined) lobby.diff = validDiff(patch.diff);
    if (patch.maxScore !== undefined) {
      var ms = parseInt(patch.maxScore, 10);
      if (!isNaN(ms)) lobby.maxScore = Math.max(1, Math.min(25, ms));
    }
    if (patch.fillBots !== undefined) lobby.fillBots = !!patch.fillBots;

    broadcastLobby();
    notifyStateChange();
  }

  function startMatch() {
    if (state.role !== "host" || !lobby) return false;
    if (lobby.phase !== "lobby" && lobby.phase !== "end") return false;

    for (var i = 0; i < lobby.members.length; i++) {
      lobby.members[i].ready = false;
      lobby.members[i].buySel = null;
    }

    var humans = lobby.members.map(function (m) {
      return {
        peerId: m.peerId,
        name: m.name,
        team: m.team,
        agid: m.agid,
        eq: cloneEq(m.eq),
        isHost: !!m.isHost
      };
    });

    if (TS.Maps && typeof TS.Maps.loadMap === "function") {
      TS.Maps.loadMap(lobby.mapId);
    }

    if (TS.Sim && typeof TS.Sim.initMatch === "function") {
      TS.Sim.initMatch({
        mode: "online",
        mapId: lobby.mapId,
        diff: lobby.diff,
        maxScore: lobby.maxScore,
        fillBots: lobby.fillBots,
        humans: humans,
        localPeerId: state.localPeerId,
        online: true,
        isHost: true
      });
      if (typeof TS.Sim.nextRound === "function") {
        TS.Sim.nextRound();
      }
    }

    lobby.phase = "buy";
    lobby.buyTimer = BUY_DURATION;
    buyWholeSec = BUY_DURATION;
    lastTickHostAt = Date.now();

    broadcast({
      t: "match_start",
      lobby: snapshotLobby(),
      G: packMatchSummary(true)
    });

    notifyStateChange();
    return true;
  }

  function sendBuy(sel) {
    if (!isOnline() || !lobby || lobby.phase !== "buy") return;
    var selObj = sel || {};
    var isReady = selObj.ready !== undefined ? !!selObj.ready : true;

    if (state.role === "host") {
      var me = findMember(state.localPeerId);
      if (me) {
        me.ready = isReady;
        me.buySel = selObj;
      }
      applyBuySelectionToPlayer(state.localPeerId, selObj);
      broadcastLobby();
      notifyStateChange();
      checkAllReadyAndStartRound();
    } else {
      var localMe = findMember(state.localPeerId);
      if (localMe) localMe.ready = isReady;
      sendToHost({ t: "buy", sel: selObj });
      notifyStateChange();
    }
  }

  function requestNextRound() {
    if (state.role !== "host" || !lobby) return;

    if (lobby.phase === "res") {
      for (var i = 0; i < lobby.members.length; i++) {
        lobby.members[i].ready = false;
        lobby.members[i].buySel = null;
      }
      if (TS.Sim && typeof TS.Sim.nextRound === "function") {
        TS.Sim.nextRound();
      }
      lobby.phase = "buy";
      lobby.buyTimer = BUY_DURATION;
      buyWholeSec = BUY_DURATION;
      lastTickHostAt = Date.now();

      broadcast({
        t: "phase",
        lobby: snapshotLobby(),
        G: packMatchSummary(true)
      });
      notifyStateChange();
    } else if (lobby.phase === "end") {
      for (var j = 0; j < lobby.members.length; j++) {
        lobby.members[j].ready = false;
        lobby.members[j].buySel = null;
      }
      lobby.phase = "lobby";
      lobby.buyTimer = BUY_DURATION;
      buyWholeSec = BUY_DURATION;

      broadcast({
        t: "phase",
        lobby: snapshotLobby()
      });
      notifyStateChange();
    }
  }

  // ---------------------------------------------------------------------------
  // Live Round Tick & Input Stream
  // ---------------------------------------------------------------------------

  function sendInput(inputObj, urgent) {
    if (state.role !== "client" || !lobby || lobby.phase !== "live" || !inputObj) return;

    // Accumulate edge-triggered flags so none are lost between throttled frames
    if (inputObj.shot) pendingClientEdges.shot = true;
    if (inputObj.abilQ) pendingClientEdges.abilQ = true;
    if (inputObj.abilE) pendingClientEdges.abilE = true;
    if (inputObj.ult) pendingClientEdges.ult = true;
    if (inputObj.drop) pendingClientEdges.drop = true;
    if (inputObj.reload) pendingClientEdges.reload = true;

    var slotChanged = inputObj.slot !== undefined && inputObj.slot !== null && inputObj.slot > 0 && inputObj.slot !== lastSentSlot;
    if (slotChanged) {
      pendingClientEdges.slot = inputObj.slot;
    }

    var hasEdge = !!(
      urgent ||
      pendingClientEdges.shot ||
      pendingClientEdges.abilQ ||
      pendingClientEdges.abilE ||
      pendingClientEdges.ult ||
      pendingClientEdges.drop ||
      pendingClientEdges.reload ||
      slotChanged
    );

    var now = Date.now();
    if (!hasEdge && now - lastInputSentAt < INPUT_INTERVAL_MS) return;

    inputSeq++;
    lastInputSentAt = now;

    var slotToSend = pendingClientEdges.slot !== null
      ? pendingClientEdges.slot
      : (inputObj.slot > 0 ? inputObj.slot : 0);
    if (slotToSend > 0) {
      lastSentSlot = slotToSend;
    }

    var payload = {
      f: Number(inputObj.f) || 0,
      sd: Number(inputObj.sd !== undefined ? inputObj.sd : inputObj.s) || 0,
      jump: !!inputObj.jump,
      crouch: !!inputObj.crouch,
      walk: !!inputObj.walk,
      fire: !!inputObj.fire,
      shot: !!pendingClientEdges.shot,
      altFire: !!inputObj.altFire,
      reload: !!pendingClientEdges.reload,
      interact: !!inputObj.interact,
      interactTap: !!inputObj.interactTap,
      drop: !!pendingClientEdges.drop,
      slot: slotToSend,
      abilQ: !!pendingClientEdges.abilQ,
      abilE: !!pendingClientEdges.abilE,
      ult: !!pendingClientEdges.ult,
      a: Number(inputObj.a) || 0,
      pit: Number(inputObj.pit) || 0
    };

    resetClientEdges();
    sendToHost({ t: "in", seq: inputSeq, inp: payload });
  }

  function tickHost(dt) {
    if (state.role !== "host" || !lobby) return;
    var stepDt = typeof dt === "number" && dt > 0 ? Math.min(dt, 0.25) : 0;
    lastTickHostAt = Date.now();

    if (lobby.phase === "buy") {
      if (stepDt > 0) advanceBuyCountdown(stepDt);
      return;
    }

    if (lobby.phase === "live") {
      // Wait for TS.Sim.step to complete the round celebration timer and finishRound()
      if (TS.R && TS.R.finished) {
        hostFinishRound();
        return;
      }

      // Apply any buffered remote inputs to entities if entities were just spawned
      var rIds = Object.keys(remoteInputs);
      for (var i = 0; i < rIds.length; i++) {
        var pid = rIds[i];
        var ent = findEntityForPeer(pid);
        if (ent && ent.input !== remoteInputs[pid]) {
          applyRemoteInputToEntity(pid, remoteInputs[pid]);
        }
      }

      snapAcc += stepDt;
      if (snapAcc >= SNAP_INTERVAL) {
        snapAcc = snapAcc - SNAP_INTERVAL;
        if (snapAcc > SNAP_INTERVAL) snapAcc = 0;
        if (TS.Sim && typeof TS.Sim.packSnapshot === "function") {
          var snap = TS.Sim.packSnapshot();
          if (snap) {
            broadcast({ t: "snap", s: snap });
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Public Getters & Event Subscriptions
  // ---------------------------------------------------------------------------

  function isOnline() {
    return state.role === "host" || state.role === "client";
  }

  function isHost() {
    return state.role === "host";
  }

  function getRole() {
    return state.role;
  }

  function getRoomCode() {
    return state.roomCode;
  }

  function getShareUrl() {
    if (!state.roomCode) return "";
    if (
      root.location &&
      (root.location.protocol === "http:" || root.location.protocol === "https:")
    ) {
      return root.location.origin + root.location.pathname + "?room=" + encodeURIComponent(state.roomCode);
    }
    return state.roomCode;
  }

  function getRoomCodeFromUrl() {
    if (!root.location || !root.location.search) return "";
    try {
      if (typeof root.URLSearchParams === "function") {
        var params = new root.URLSearchParams(root.location.search);
        var val = params.get("room");
        return val ? normalizeRoomInput(val) : "";
      }
    } catch (e) {}
    var m = /[?&]room=([^&]+)/i.exec(root.location.search);
    if (!m) return "";
    try {
      return normalizeRoomInput(decodeURIComponent(m[1]));
    } catch (e) {
      return normalizeRoomInput(m[1]);
    }
  }

  function getPing() {
    return state.role === "client" ? state.pingMs : 0;
  }

  function getStatus() {
    return state.status;
  }

  function getError() {
    return state.error;
  }

  function getLobby() {
    return lobby;
  }

  function getLocalPeerId() {
    return state.localPeerId;
  }

  function onStateChange(fn) {
    if (typeof fn !== "function") return function () {};
    stateListeners.push(fn);
    return function () {
      var idx = stateListeners.indexOf(fn);
      if (idx >= 0) stateListeners.splice(idx, 1);
    };
  }

  function onDisconnect(fn) {
    if (typeof fn !== "function") return function () {};
    disconnectListeners.push(fn);
    return function () {
      var idx = disconnectListeners.indexOf(fn);
      if (idx >= 0) disconnectListeners.splice(idx, 1);
    };
  }

  TS.Net = {
    isOnline: isOnline,
    isHost: isHost,
    getRole: getRole,
    getRoomCode: getRoomCode,
    getShareUrl: getShareUrl,
    getRoomCodeFromUrl: getRoomCodeFromUrl,
    getPing: getPing,
    getStatus: getStatus,
    getError: getError,
    getLobby: getLobby,
    getLocalPeerId: getLocalPeerId,
    createRoom: createRoom,
    joinRoom: joinRoom,
    leaveRoom: leaveRoom,
    setTeam: setTeam,
    setAgent: setAgent,
    setLobbyConfig: setLobbyConfig,
    startMatch: startMatch,
    sendBuy: sendBuy,
    requestNextRound: requestNextRound,
    sendInput: sendInput,
    tickHost: tickHost,
    onStateChange: onStateChange,
    onDisconnect: onDisconnect
  };
})(typeof window !== "undefined" ? window : globalThis);
