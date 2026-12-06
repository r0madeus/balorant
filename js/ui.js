// UI screens, live game loop, input bindings, pause overlay, touch controls, and P2P lobby UI.
(function (root) {
  "use strict";

  var TS = (root.TS = root.TS || {});
  var app = typeof document !== "undefined" ? document.getElementById("app") : null;
  var K = {};
  var localMouse = { fire: false, shot: false, altFire: false, lx: 0, ly: 0 };
  var pendingEdge = { jump: false, reload: false, drop: false, slot: 0, abilQ: false, abilE: false, ult: false, interactTap: false };
  var rafId = 0;
  var lastTs = 0;
  var uiNotice = "";
  var uiError = "";
  var lobbyBusy = false;
  var paused = false;
  var swayX = 0;
  var swayY = 0;
  var isTouchDevice = typeof window !== "undefined" && ("ontouchstart" in window || (navigator && navigator.maxTouchPoints > 0));
  var glCanvasEl = null;

  function getPersistentGLCanvas() {
    if (!glCanvasEl && typeof document !== "undefined") {
      glCanvasEl = document.createElement("canvas");
      glCanvasEl.id = "glcv";
      glCanvasEl.width = 1280;
      glCanvasEl.height = 800;
    }
    return glCanvasEl;
  }

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function coinH(val) {
    return '<span class="coin"></span><b>' + (val === undefined ? TS.PROF.coins : val) + "</b> Altın";
  }

  function getG() {
    if (!TS.G) {
      TS.G = {
        mode: "solo",
        scr: "home",
        mapId: TS.ST.mapId || "city",
        diff: "orta",
        maxScore: 13,
        r: 0,
        scores: [0, 0],
        localId: "p0",
        localTeam: 0,
        players: [],
        st: {},
        res: null
      };
    }
    return TS.G;
  }

  function getLocalMatchPlayer() {
    var G = getG();
    for (var i = 0; i < G.players.length; i++) {
      if (G.players[i].id === G.localId) return G.players[i];
    }
    return G.players[0] || null;
  }

  function clearInputs() {
    K = {};
    swayX = 0;
    swayY = 0;
    localMouse.fire = false;
    localMouse.shot = false;
    localMouse.altFire = false;
    pendingEdge.jump = false;
    pendingEdge.reload = false;
    pendingEdge.drop = false;
    pendingEdge.slot = 0;
    pendingEdge.abilQ = false;
    pendingEdge.abilE = false;
    pendingEdge.ult = false;
    pendingEdge.interactTap = false;
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function releasePointerLock() {
    try {
      if (document.pointerLockElement && document.exitPointerLock) {
        document.exitPointerLock();
      }
    } catch (e) {}
  }

  function goHome() {
    stopLoop();
    paused = false;
    clearInputs();
    releasePointerLock();
    if (TS.R) TS.R.stop = true;
    if (TS.Net && TS.Net.isOnline()) TS.Net.leaveRoom();
    if (TS.Render && TS.Render.stopShow) TS.Render.stopShow();
    var G = getG();
    G.mode = "solo";
    G.scr = "home";
    G.r = 0;
    uiError = "";
    uiNotice = "";
    render();
  }

  function setDiff(k) {
    getG().diff = k;
    render();
  }

  function setMapChoice(id) {
    getG().mapId = id;
    TS.ST.mapId = id;
    TS.saveSettings();
    render();
  }

  function setST(k, v) {
    TS.ST[k] = v;
    TS.saveSettings();
    if ((k === "vol" || k === "mus" || k === "sfx") && TS.Audio) TS.Audio.applyVol();
    if (k === "theme" && TS.Render && TS.Render.invalidateTextures) TS.Render.invalidateTextures();
    var b = document.getElementById("v_" + k);
    if (b) b.textContent = v;
  }

  function setTheme(k) {
    TS.ST.theme = k;
    TS.saveSettings();
    if (TS.Render && TS.Render.invalidateTextures) TS.Render.invalidateTextures();
    render();
  }

  function resetST() {
    Object.assign(TS.ST, TS.CFG.DEFAULT_ST);
    TS.ST.gfx = "3d";
    TS.saveSettings();
    if (TS.Audio) TS.Audio.applyVol();
    if (TS.Render && TS.Render.invalidateTextures) TS.Render.invalidateTextures();
    render();
  }

  function openSet() {
    var G = getG();
    G.back = G.scr;
    G.scr = "set";
    render();
  }

  function closeSet() {
    var G = getG();
    G.scr = G.back || "home";
    render();
    if (G.scr === "live") {
      startLoop();
    }
  }

  function buySkin(id) {
    var k = null;
    TS.CFG.SKINS.forEach(function (x) { if (x.id === id) k = x; });
    if (!k || TS.PROF.owned[id] || TS.PROF.coins < k.p) return;
    TS.PROF.coins -= k.p;
    TS.PROF.owned[id] = 1;
    TS.PROF.eq[k.w] = id;
    TS.saveProfile();
    render();
  }

  function equipSkin(id) {
    var k = null;
    TS.CFG.SKINS.forEach(function (x) { if (x.id === id) k = x; });
    if (!k || !TS.PROF.owned[id]) return;
    TS.PROF.eq[k.w] = TS.PROF.eq[k.w] === id ? null : id;
    TS.saveProfile();
    render();
  }

  function setFav(id) {
    TS.PROF.fav = id;
    TS.saveProfile();
    render();
  }

  function pickSoloAgent(id) {
    if (TS.Audio) TS.Audio.init();
    var G = getG();
    TS.Sim.initMatch({
      mode: "solo",
      mapId: G.mapId || TS.ST.mapId || "city",
      diff: G.diff || "orta",
      maxScore: 13,
      agentId: id
    });
    TS.Sim.nextRound();
    render();
  }

  function startRange() {
    if (TS.Audio) TS.Audio.init();
    paused = false;
    clearInputs();
    TS.Sim.startRange();
    render();
    startLoop();
  }

  function exitRange() {
    stopLoop();
    paused = false;
    clearInputs();
    releasePointerLock();
    if (TS.R) TS.R.stop = true;
    TS.Maps.loadMap(TS.ST.mapId || "city");
    getG().mode = "solo";
    getG().scr = "home";
    render();
  }

  function setBuySel(field, val) {
    var mp = getLocalMatchPlayer();
    if (!mp || !mp.sel) return;
    var next = Object.assign({}, mp.sel);
    if (field === "q" || field === "e") {
      next[field] = !next[field];
    } else {
      next[field] = val;
    }
    if (TS.Sim.buyCost(mp, next) <= mp.cr) {
      next.ready = false;
      mp.sel = next;
      if (TS.Net && TS.Net.isOnline()) {
        TS.Net.sendBuy(mp.sel);
      }
      render();
    }
  }

  function confirmBuy() {
    if (TS.Audio) TS.Audio.init();
    var G = getG();
    var mp = getLocalMatchPlayer();
    if (!mp) return;
    if (TS.Net && TS.Net.isOnline()) {
      mp.sel.ready = !mp.sel.ready;
      TS.Net.sendBuy(mp.sel);
      return;
    }
    TS.Sim.applyBuy(mp, mp.sel);
    paused = false;
    clearInputs();
    TS.Sim.startRound();
    G.scr = "live";
    render();
    startLoop();
  }

  function nextRoundClick() {
    if (TS.Net && TS.Net.isOnline()) {
      TS.Net.requestNextRound();
      return;
    }
    TS.Sim.nextRound();
    render();
  }

  function togglePause(forceVal) {
    var G = getG();
    if (G.scr !== "live" || !TS.R) return;
    var next = forceVal !== undefined ? !!forceVal : !paused;
    paused = next;
    if (!TS.Net || !TS.Net.isOnline()) {
      TS.R.paused = paused;
    }
    if (paused) {
      clearInputs();
      releasePointerLock();
    }
    renderPauseOverlay();
  }

  function renderPauseOverlay() {
    var hostEl = document.getElementById("pause-slot");
    if (!hostEl) return;
    if (!paused) {
      hostEl.innerHTML = "";
      return;
    }
    var online = TS.Net && TS.Net.isOnline();
    var isRange = TS.R && TS.R.range;
    hostEl.innerHTML =
      '<div class="pause-ov"><div class="pause-card">' +
      "<h2>" + (online ? "MENÜ (MAÇ DEVAM EDİYOR)" : "DURAKLATILDI") + "</h2>" +
      '<button class="go" onclick="TS.UI.togglePause(false)">Devam et</button>' +
      '<button class="go alt" onclick="TS.UI.openSetFromPause()">Ayarlar</button>' +
      (isRange
        ? '<button class="go alt" onclick="TS.UI.exitRange()">Poligondan çık</button>'
        : '<button class="go alt" onclick="TS.UI.goHome()">Ana ekrana dön</button>') +
      "</div></div>";
  }

  function openSetFromPause() {
    stopLoop();
    openSet();
  }

  // ---- Online P2P Lobby actions ----
  function openLobby() {
    if (TS.Audio) TS.Audio.init();
    var G = getG();
    G.scr = "lobby";
    uiError = "";
    uiNotice = "";
    render();
  }

  function createOnlineRoom(isLocal) {
    if (lobbyBusy || !TS.Net) return;
    lobbyBusy = true;
    uiError = "";
    uiNotice = isLocal ? "Yerel test odası kuruluyor..." : "P2P odası kuruluyor...";
    render();
    var G = getG();
    TS.Net.createRoom({
      local: !!isLocal,
      mapId: G.mapId || TS.ST.mapId || "city",
      diff: G.diff || "orta",
      maxScore: 13,
      fillBots: true
    }).then(function () {
      lobbyBusy = false;
      uiNotice = "";
      render();
    }).catch(function (err) {
      lobbyBusy = false;
      uiNotice = "";
      uiError = (err && err.message) ? err.message : String(err);
      render();
    });
  }

  function joinOnlineRoom(overrideCode) {
    if (lobbyBusy || !TS.Net) return;
    var inp = document.getElementById("room-code-input");
    var code = (overrideCode || (inp ? inp.value : "") || "").trim().toUpperCase();
    if (!code) {
      uiError = "Lütfen bir oda kodu gir.";
      render();
      return;
    }
    lobbyBusy = true;
    uiError = "";
    uiNotice = "Odaya bağlanılıyor...";
    render();
    TS.Net.joinRoom(code).then(function () {
      lobbyBusy = false;
      uiNotice = "";
      render();
    }).catch(function (err) {
      lobbyBusy = false;
      uiNotice = "";
      uiError = (err && err.message) ? err.message : String(err);
      render();
    });
  }

  function copyText(text, label) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text);
        uiNotice = label + " kopyalandı.";
        render();
        return;
      }
    } catch (e) {}
    uiNotice = label + ": " + text;
    render();
  }

  function copyRoomCode() {
    if (TS.Net && TS.Net.getRoomCode()) copyText(TS.Net.getRoomCode(), "Oda kodu");
  }

  function copyShareLink() {
    if (TS.Net && TS.Net.getShareUrl()) copyText(TS.Net.getShareUrl(), "Davet linki");
  }

  function leaveOnlineRoom() {
    if (TS.Net) TS.Net.leaveRoom();
    uiNotice = "";
    uiError = "";
    render();
  }

  // ---- Screen templates ----
  function head() {
    var G = getG();
    var side = "";
    if (TS.R && G.r) {
      side = G.localTeam === TS.R.atkT ? "Saldırı" : "Savunma";
    } else if (G.r) {
      var half = Math.max(1, G.maxScore - 1);
      var atkT = G.r <= half ? 1 : 0;
      side = G.localTeam === atkT ? "Saldırı" : "Savunma";
    }
    var mp = getLocalMatchPlayer();
    var ag = mp ? TS.CFG.agentById(mp.agid) : TS.CFG.agentById(TS.PROF.fav);
    var myScore = G.scores ? G.scores[G.localTeam || 0] : 0;
    var opScore = G.scores ? G.scores[1 - (G.localTeam || 0)] : 0;
    var mapName = (TS.Maps.CATALOG[G.mapId] || TS.Maps.CATALOG.city).n;
    return (
      '<div class="bar"><div><h1>Taktik Strike</h1><span class="mute">' +
      (G.r
        ? "Tur " + G.r + " · " + mapName + " · " + side + " · " + ag.n + " (" + ag.r + ")"
        : "5v5 Taktiksel FPS · Sıfır Sunuculu P2P") +
      "</span></div>" +
      (G.r ? '<div class="score"><b>' + myScore + "</b> – " + opScore + "</div>" : "") +
      (G.scr === "live" || G.scr === "set" || G.scr === "home"
        ? ""
        : '<button class="opt" style="padding:6px 14px" onclick="TS.UI.openSet()"><b>Ayarlar</b></button>') +
      "</div>"
    );
  }

  function optBtn(on, dis, click, title, sub, col) {
    return (
      '<button class="opt' + (on ? " on" : "") + '"' +
      (col ? ' style="border-left:5px solid ' + col + '"' : "") +
      (dis ? " disabled" : "") +
      ' onclick="' + click + '"><b>' + title + '</b><span class="mute">' + sub + "</span></button>"
    );
  }

  function rangeRow(label, key, mn, mx, st) {
    return (
      '<label class="row"><span>' + label + ': <b id="v_' + key + '">' + TS.ST[key] +
      '</b></span><input type="range" min="' + mn + '" max="' + mx + '" step="' + st +
      '" value="' + TS.ST[key] + '" oninput="TS.UI.setST(\'' + key + '\',+this.value)"></label>'
    );
  }

  function colorRow(label, key) {
    return (
      '<label class="row"><span>' + label + '</span><input type="color" value="' + TS.ST[key] +
      '" oninput="TS.UI.setST(\'' + key + '\',this.value)"></label>'
    );
  }

  function renderHome() {
    var G = getG();
    app.className = "wide";
    var lv = Math.floor(TS.PROF.xp / 300) + 1;
    var favAg = TS.CFG.agentById(TS.PROF.fav);
    var nm = esc(TS.ST.pname || "Sen");
    var mapId = G.mapId || TS.ST.mapId || "city";
    var diff = G.diff || "orta";

    app.innerHTML =
      '<div class="vh">' +
      '<div class="vtop">' +
      '<div class="vlogo"><i></i>TAKTİK</div>' +
      '<div class="vnav">' +
      '<button class="on">OYNA</button>' +
      '<button onclick="TS.UI.openLobby()">ONLINE P2P</button>' +
      '<button onclick="TS.UI.goScr(\'chars\')">AJANLAR</button>' +
      '<button onclick="TS.UI.goScr(\'prof\')">PROFİL</button>' +
      '<button onclick="TS.UI.goScr(\'shop\')">MAĞAZA</button>' +
      '<button onclick="TS.UI.startRange()">POLİGON</button>' +
      '<button onclick="TS.UI.openSet()">AYARLAR</button>' +
      "</div>" +
      '<div class="vcur"><span class="coin"></span>' + TS.PROF.coins + "</div>" +
      '<div class="vpro" onclick="TS.UI.goScr(\'prof\')">' + nm.charAt(0).toUpperCase() + "</div>" +
      "</div>" +
      '<div class="vmain">' +
      '<div class="vparty">' +
      '<div class="vme"><span class="mute">PARTİ</span><b>' + nm + '</b><span class="mute">Seviye ' + lv + "</span></div>" +
      '<div class="vslot" onclick="TS.UI.openLobby()">+ ARKADAŞ DAVET ET (P2P)</div>' +
      '<div class="vslot" onclick="TS.UI.openLobby()">+ ODAYA KATIL</div>' +
      "</div>" +
      '<div class="vhero"><div class="vwm">' + favAg.n.toUpperCase() + '</div><canvas data-ag="fav" width="480" height="560"></canvas></div>' +
      '<div class="vplay">' +
      '<div class="lbl">HARİTA</div>' +
      '<div class="vmodes">' +
      TS.Maps.PLAYABLE_IDS.map(function (id) {
        return '<button class="' + (mapId === id ? "on" : "") + '" onclick="TS.UI.setMapChoice(\'' + id + '\')">' + TS.Maps.CATALOG[id].n.toUpperCase() + "</button>";
      }).join("") +
      "</div>" +
      '<div class="lbl">BOT ZORLUĞU</div>' +
      '<div class="vmodes">' +
      ["kolay", "orta", "zor"].map(function (k) {
        return '<button class="' + (diff === k ? "on" : "") + '" onclick="TS.UI.setDiff(\'' + k + '\')">' + TS.CFG.DIFF[k].n.toUpperCase() + "</button>";
      }).join("") +
      "</div>" +
      '<div class="lbl">STANDART · 13 TUR · 5v5<br>KAZANIRSAN: <b style="color:#ffd23f">+' + TS.CFG.REWARDS[diff] + " ALTIN</b></div>" +
      '<button class="vbtn" onclick="TS.UI.goScr(\'sel\')">OYNA</button>' +
      '<button class="vbtn secondary" onclick="TS.UI.openLobby()">ONLINE P2P ODA</button>' +
      "</div></div></div>";

    if (TS.Render && TS.Render.startShow) TS.Render.startShow();
  }

  function renderLobby() {
    app.className = "";
    var h = head() + '<button class="opt" style="margin-bottom:12px" onclick="TS.UI.goHome()"><b>← Ana ekran</b></button>';
    h += "<h2>Online P2P Oda (Sunucusuz)</h2>";
    if (uiError) h += '<div class="err-box">' + esc(uiError) + "</div>";
    if (uiNotice) h += '<p class="w"><b>' + esc(uiNotice) + "</b></p>";

    var lobby = TS.Net ? TS.Net.getLobby() : null;
    if (!lobby) {
      var prefill = (TS.Net && TS.Net.getRoomCodeFromUrl()) || "";
      h +=
        '<div class="panel">' +
        '<p class="mute" style="margin-top:0">Sunucu kurmadan arkadaşlarınla oyna. Oda sahibi kodu paylaşır, diğerleri katılır. Eksik slotları istersen botlar doldurur.</p>' +
        '<div class="lobby-actions">' +
        '<button class="go" style="margin:0"' + (lobbyBusy ? " disabled" : "") + ' onclick="TS.UI.createOnlineRoom(false)">Oda Kur (İnternet P2P)</button>' +
        '<button class="go alt" style="margin:0"' + (lobbyBusy ? " disabled" : "") + ' onclick="TS.UI.createOnlineRoom(true)">Yerel Test Odası Kur</button>' +
        "</div></div>" +
        '<div class="panel"><h3>Odaya Katıl</h3>' +
        '<div class="lobby-actions">' +
        '<input id="room-code-input" type="text" maxlength="16" placeholder="Oda kodu (ör. K7M4P)" value="' + esc(prefill) + '">' +
        '<button class="go" style="margin:0"' + (lobbyBusy ? " disabled" : "") + ' onclick="TS.UI.joinOnlineRoom()">Odaya Katıl</button>' +
        "</div></div>";
      app.innerHTML = h;
      return;
    }

    var isHost = TS.Net.isHost();
    var myPeer = TS.Net.getLocalPeerId();
    var meMember = null;
    lobby.members.forEach(function (m) { if (m.peerId === myPeer) meMember = m; });
    var myTeam = meMember ? meMember.team : 0;
    var myAg = meMember ? meMember.agid : TS.PROF.fav;
    var ping = TS.Net.getPing();

    h +=
      '<div class="code-box">' +
      '<div><span class="mute">ODA KODU</span><div class="code-val">' + esc(lobby.roomCode) + "</div></div>" +
      '<button class="go sm alt" style="margin:0" onclick="TS.UI.copyRoomCode()">Kodu Kopyala</button>' +
      (lobby.localMode ? '<span class="pill ok">YEREL TEST</span>' : '<button class="go sm alt" style="margin:0" onclick="TS.UI.copyShareLink()">Davet Linki</button>') +
      (!isHost && ping !== null ? '<span class="pill">' + ping + " ms</span>" : "") +
      '<button class="go sm alt" style="margin:0 0 0 auto" onclick="TS.UI.leaveOnlineRoom()">Odadan Ayrıl</button>' +
      "</div>";

    // Host match config panel
    h += '<div class="panel"><h3>Oda Ayarları ' + (isHost ? "" : '<span class="mute">(Oda sahibi belirler)</span>') + "</h3>";
    if (isHost) {
      h +=
        '<div class="row"><span>Harita</span><div class="lobby-actions">' +
        TS.Maps.PLAYABLE_IDS.map(function (id) {
          return '<button class="opt' + (lobby.mapId === id ? " on" : "") + '" style="padding:6px 12px" onclick="TS.Net.setLobbyConfig({mapId:\'' + id + '\'})"><b>' + TS.Maps.CATALOG[id].n + "</b></button>";
        }).join("") +
        "</div></div>" +
        '<div class="row"><span>Bot zorluğu</span><div class="lobby-actions">' +
        ["kolay", "orta", "zor"].map(function (k) {
          return '<button class="opt' + (lobby.diff === k ? " on" : "") + '" style="padding:6px 12px" onclick="TS.Net.setLobbyConfig({diff:\'' + k + '\'})"><b>' + TS.CFG.DIFF[k].n + "</b></button>";
        }).join("") +
        "</div></div>" +
        '<div class="row"><span>Maç uzunluğu</span><div class="lobby-actions">' +
        '<button class="opt' + (lobby.maxScore === 7 ? " on" : "") + '" style="padding:6px 12px" onclick="TS.Net.setLobbyConfig({maxScore:7})"><b>Hızlı (7 Tur)</b></button>' +
        '<button class="opt' + (lobby.maxScore === 13 ? " on" : "") + '" style="padding:6px 12px" onclick="TS.Net.setLobbyConfig({maxScore:13})"><b>Standart (13 Tur)</b></button>' +
        "</div></div>" +
        '<div class="row"><span>Eksik slotlar</span><button class="opt' + (lobby.fillBots ? " on" : "") + '" style="padding:6px 12px" onclick="TS.Net.setLobbyConfig({fillBots:' + (!lobby.fillBots) + '})"><b>' +
        (lobby.fillBots ? "Botlarla 5v5 Doldur (Açık)" : "Sadece Oyuncular (Bot Yok)") + "</b></button></div>";
    } else {
      h +=
        '<p class="mute" style="margin:0">Harita: <b>' + (TS.Maps.CATALOG[lobby.mapId] || TS.Maps.CATALOG.city).n +
        "</b> · Zorluk: <b>" + TS.CFG.DIFF[lobby.diff].n +
        "</b> · Hedef: <b>" + lobby.maxScore + " Tur</b> · " +
        (lobby.fillBots ? "5v5 (Bot doldurma açık)" : "Sadece oyuncular") + "</p>";
    }
    h += "</div>";

    // Team columns
    var t0 = lobby.members.filter(function (m) { return m.team === 0; });
    var t1 = lobby.members.filter(function (m) { return m.team === 1; });

    function teamBox(list, idx, title, switchLabel) {
      var botsCount = lobby.fillBots ? Math.max(0, 5 - list.length) : 0;
      var out = '<div class="team-col t' + idx + '"><div class="row" style="margin:0 0 8px"><h3>' + title + " (" + list.length + "/5)</h3>" +
        (myTeam !== idx ? '<button class="opt" style="padding:5px 10px" onclick="TS.Net.setTeam(' + idx + ')"><b>' + switchLabel + "</b></button>" : '<span class="pill ok">TAKIMIN</span>') +
        "</div>";
      list.forEach(function (m) {
        var ag = TS.CFG.agentById(m.agid);
        out +=
          '<div class="member-row"><div><b>' + esc(m.name) + "</b>" +
          (m.peerId === myPeer ? ' <span class="mute">(sen)</span>' : "") +
          '</div><div><span class="pill" style="border-color:' + TS.CFG.AGENT_COLORS[ag.id] + '">' + ag.n + "</span>" +
          (m.isHost ? ' <span class="pill host">HOST</span>' : "") + "</div></div>";
      });
      if (botsCount > 0) {
        out += '<div class="member-row"><span class="mute">+ ' + botsCount + " bot otomatik eklenecek</span></div>";
      } else if (!list.length) {
        out += '<div class="member-row"><span class="mute">Oyuncu bekleniyor...</span></div>';
      }
      out += "</div>";
      return out;
    }

    h += '<div class="teams-grid">' +
      teamBox(t0, 0, "Mavi Takım", "Mavi Takıma Geç") +
      teamBox(t1, 1, "Kırmızı Takım", "Kırmızı Takıma Geç") +
      "</div>";

    // Agent picker inside lobby
    h += '<section><h3>Ajanın</h3><div class="grid">' +
      TS.CFG.AGENTS.map(function (a) {
        return optBtn(myAg === a.id, false, "TS.Net.setAgent('" + a.id + "')", a.n, a.r + " · " + a.ab, TS.CFG.AGENT_COLORS[a.id]);
      }).join("") +
      "</div></section>";

    if (isHost) {
      var canStart = lobby.fillBots || (t0.length > 0 && t1.length > 0);
      h += '<button class="go"' + (canStart ? "" : " disabled") + ' onclick="TS.Net.startMatch()">Maçı Başlat</button>';
      if (!canStart) h += ' <span class="mute">Botsuz modda her iki takımda en az 1 oyuncu olmalı.</span>';
    } else {
      h += '<p class="mute">Oda sahibinin maçı başlatması bekleniyor...</p>';
    }

    app.innerHTML = h;
  }

  function renderBuy() {
    var G = getG();
    var mp = getLocalMatchPlayer();
    if (!mp) return;
    var W = TS.CFG.WEAPONS;
    var AR = TS.CFG.ARMOR;
    var ag = TS.CFG.agentById(mp.agid);
    var rem = mp.cr - TS.Sim.buyCost(mp, mp.sel);
    var online = TS.Net && TS.Net.isOnline();
    var lobby = online ? TS.Net.getLobby() : null;

    var h = head() + "<h2>Alım aşaması</h2>";
    h +=
      '<div class="buy-bar">' +
      "<div>Kredi: <b>" + rem + "</b> · Ulti: <b>" + mp.ult + "/7</b>" + (mp.ult >= 7 ? " (HAZIR)" : "") + "</div>" +
      "<div>Elinde: <b>" + (mp.sel.primary ? W[mp.sel.primary].n : "Yok") + "</b> + <b>" + W[mp.sel.sidearm].n + "</b></div>" +
      (online && lobby
        ? '<div><span id="buy-timer" class="pill host">SÜRE: ' + Math.max(0, Math.ceil(lobby.buyTimer || 0)) + " sn</span></div>"
        : "") +
      "</div>";

    // Primary weapons (Slot 1)
    h += '<section><h3>Birincil Silah (1)</h3>';
    ["Taramalı", "Keskin nişancı"].forEach(function (cat) {
      h += '<div class="mute" style="margin:8px 0 4px">' + cat + '</div><div class="grid">';
      Object.keys(W).filter(function (k) { return W[k].cat === cat; }).forEach(function (k) {
        var next = Object.assign({}, mp.sel, { primary: k });
        var held = mp.keep.primary === k;
        var dis = TS.Sim.buyCost(mp, next) > mp.cr && mp.sel.primary !== k;
        h += optBtn(mp.sel.primary === k, dis, "TS.UI.setBuySel('primary','" + k + "')", W[k].n, (held ? "Elinde" : W[k].p) + " · " + TS.CFG.weaponInfo(k), TS.CFG.WEAPON_COLORS[k]);
      });
      h += "</div>";
    });
    if (!mp.keep.primary && mp.sel.primary) {
      h += '<button class="go sm alt" onclick="TS.UI.setBuySel(\'primary\',null)">Birincil seçimi iptal et</button>';
    }
    h += "</section>";

    // Sidearms (Slot 2)
    h += '<section><h3>Tabanca (2)</h3><div class="grid">';
    Object.keys(W).filter(function (k) { return W[k].slot === "sidearm"; }).forEach(function (k) {
      var next = Object.assign({}, mp.sel, { sidearm: k });
      var held = mp.keep.sidearm === k;
      var dis = TS.Sim.buyCost(mp, next) > mp.cr && mp.sel.sidearm !== k;
      h += optBtn(mp.sel.sidearm === k, dis, "TS.UI.setBuySel('sidearm','" + k + "')", W[k].n, (held ? "Elinde" : (W[k].p || "Ücretsiz")) + " · " + TS.CFG.weaponInfo(k), TS.CFG.WEAPON_COLORS[k]);
    });
    h += "</div></section>";

    // Armor
    h += '<section><h3>Zırh</h3><div class="grid">';
    Object.keys(AR).forEach(function (k) {
      var next = Object.assign({}, mp.sel, { armor: k });
      var held = mp.keep.armor === k;
      var dis = TS.Sim.buyCost(mp, next) > mp.cr && mp.sel.armor !== k;
      h += optBtn(mp.sel.armor === k, dis, "TS.UI.setBuySel('armor','" + k + "')", AR[k].n, held ? "Elinde" : (AR[k].p || "Ücretsiz"), AR[k].c);
    });
    h += "</div></section>";

    // Abilities
    h += '<section><h3>Yetenekler</h3><div class="grid">';
    ["q", "e"].forEach(function (k) {
      var next = Object.assign({}, mp.sel);
      next[k] = !next[k];
      var dis = TS.Sim.buyCost(mp, next) > mp.cr && !mp.sel[k];
      h += optBtn(mp.sel[k], dis, "TS.UI.setBuySel('" + k + "')", k.toUpperCase() + " · " + ag[k], k === "q" ? "100" : "200", TS.CFG.AGENT_COLORS[ag.id]);
    });
    h += "</div></section>";

    h +=
      '<p class="keys-help">Kontroller: Tıkla (fare kilidi), Sol tık ateş, Sağ tık / Z dürbün, 1 Birincil, 2 Tabanca, 3/V Bıçak, G silah at, R doldur, WASD hareket, Shift sessiz yürü, Ctrl/C eğil, Boşluk zıpla (ölünce takım arkadaşı izle), F spike kur/çöz/silah al, Q/E yetenek, X ulti, M harita, Tab skor, Esc menü.</p>';

    if (online) {
      var readyCount = 0;
      var humanCount = 0;
      var members = lobby && Array.isArray(lobby.members) ? lobby.members : [];
      var myPeer = TS.Net.getLocalPeerId();
      var myReady = !!mp.sel.ready;
      members.forEach(function (m) {
        humanCount++;
        if (m.ready) readyCount++;
        if (m.peerId === myPeer) myReady = !!m.ready;
      });
      mp.sel.ready = myReady;
      h += '<button id="buy-ready-btn" class="go' + (myReady ? " ok" : "") + '" onclick="TS.UI.confirmBuy()">' +
        (myReady ? "Hazır ✓ (İptal et)" : "Hazır") + "</button>" +
        ' <span id="buy-ready-count" class="mute" style="margin-left:10px">' + readyCount + " / " + humanCount + " oyuncu hazır</span>";
    } else {
      h += '<button class="go" onclick="TS.UI.confirmBuy()">Turu başlat</button>';
    }
    app.innerHTML = h;
  }

  function touchPadHtml() {
    var mode = TS.ST.touch || "auto";
    var show = mode === "on" || (mode === "auto" && isTouchDevice);
    if (!show) return "";
    return (
      '<div class="pad">' +
      '<div class="pad-group">' +
      "<span></span><button data-k=\"w\">W</button><span></span>" +
      '<button data-k="a">A</button><button data-k="s">S</button><button data-k="d">D</button>' +
      "</div>" +
      '<div class="pad-actions">' +
      '<button class="fire-btn" data-k="fire">●</button>' +
      '<button data-k="z">Dürbün</button>' +
      '<button data-k="r">R</button>' +
      '<button data-k="j">Zıpla</button>' +
      '<button data-k="q">Q</button>' +
      '<button data-k="e">E</button>' +
      '<button data-k="x">Ulti</button>' +
      '<button data-k="f">F</button>' +
      "</div></div>"
    );
  }

  function render() {
    if (!app) return;
    var G = getG();
    if (G.scr !== "home" && G.scr !== "chars" && TS.Render && TS.Render.stopShow) {
      TS.Render.stopShow();
    }

    if (G.scr === "home") { renderHome(); return; }
    if (G.scr === "lobby") { renderLobby(); return; }
    if (G.scr === "buy") { app.className = ""; renderBuy(); return; }

    app.className = "";
    var h = head();
    var back = '<button class="opt" style="margin-bottom:12px" onclick="TS.UI.goHome()"><b>← Ana ekran</b></button>';

    if (G.scr === "sel") {
      h +=
        back +
        "<h2>Harita</h2><div class=\"grid\">" +
        TS.Maps.PLAYABLE_IDS.map(function (id) {
          var m = TS.Maps.CATALOG[id];
          return optBtn((G.mapId || "city") === id, false, "TS.UI.setMapChoice('" + id + "')", m.n, m.desc);
        }).join("") +
        "</div><h2 style=\"margin-top:16px\">Bot zorluğu</h2><div class=\"grid\">" +
        Object.keys(TS.CFG.DIFF).map(function (k) {
          var d = TS.CFG.DIFF[k];
          return optBtn(G.diff === k, false, "TS.UI.setDiff('" + k + "')", d.n, d.d, d.c);
        }).join("") +
        "</div><h2 style=\"margin-top:16px\">Ajanını seç</h2><p class=\"mute\">Takım arkadaşların ve rakipler rastgele atanır. İlk yarı savunmadasın; devre arasında taraflar değişir.</p><div class=\"grid\">" +
        TS.CFG.AGENTS.map(function (a) {
          return optBtn(false, false, "TS.UI.pickSoloAgent('" + a.id + "')", (TS.PROF.fav === a.id ? "★ " : "") + a.n, a.r + " · " + a.ab + " · Ulti: " + a.ult, TS.CFG.AGENT_COLORS[a.id]);
        }).join("") +
        "</div>";
      app.innerHTML = h;
      return;
    }

    if (G.scr === "shop") {
      h += back + "<h2>Mağaza</h2><p>" + coinH() + '</p><p class="mute">Altın, maç kazanınca verilir: Kolay +10, Orta +30, Zor +80. Skinler sadece görünüştür.</p>';
      var lc = "";
      var W = TS.CFG.WEAPONS;
      Object.keys(W).forEach(function (w) {
        if (W[w].cat !== lc) {
          lc = W[w].cat;
          h += '<h2 style="margin-top:22px">' + lc + "</h2>";
        }
        h += '<h3 style="margin-top:14px">' + W[w].n + '</h3><div class="grid wide">';
        TS.CFG.SKINS.filter(function (k) { return k.w === w; }).forEach(function (k) {
          var own = TS.PROF.owned[k.id];
          var eq = TS.PROF.eq[w] === k.id;
          h +=
            '<div class="opt skin" style="border-left:5px solid ' + k.a + '">' +
            '<canvas width="240" height="110" data-w="' + w + '" data-s="' + k.id + '"></canvas>' +
            "<b>" + k.n + '</b><span class="mute">' + (own ? "Sahipsin" : '<span class="coin"></span>' + k.p + " Altın") + "</span>" +
            (own
              ? '<button class="go sm" onclick="TS.UI.equipSkin(\'' + k.id + '\')">' + (eq ? "Çıkar (kuşanıldı)" : "Kuşan") + "</button>"
              : '<button class="go sm"' + (TS.PROF.coins < k.p ? " disabled" : "") + ' onclick="TS.UI.buySkin(\'' + k.id + '\')">Satın al</button>') +
            "</div>";
        });
        h += "</div>";
      });
      app.innerHTML = h;
      if (TS.Render && TS.Render.shopPrev) TS.Render.shopPrev();
      return;
    }

    if (G.scr === "chars") {
      h += back + '<h2>Ajanlar</h2><p class="mute">Favori ajanını seç, ana ekranda ve seçim listesinde ★ ile görünür.</p><div class="grid wide">';
      TS.CFG.AGENTS.forEach(function (a) {
        var d = TS.CFG.AGENT_DESC[a.id];
        h +=
          '<div class="opt skin" style="border-left:5px solid ' + TS.CFG.AGENT_COLORS[a.id] + '">' +
          '<canvas data-ag="' + a.id + '" width="220" height="260"></canvas>' +
          "<b>" + (TS.PROF.fav === a.id ? "★ " : "") + a.n + "</b>" +
          '<span class="mute">' + a.r + "</span>" +
          '<span class="mute">Q: ' + d[0] + "</span>" +
          '<span class="mute">E: ' + d[1] + "</span>" +
          '<span class="mute">Ulti: ' + d[2] + "</span>" +
          '<button class="go sm" onclick="TS.UI.setFav(\'' + a.id + '\')">' + (TS.PROF.fav === a.id ? "Favori" : "Favori yap") + "</button></div>";
      });
      h += "</div>";
      app.innerHTML = h;
      if (TS.Render && TS.Render.startShow) TS.Render.startShow();
      return;
    }

    if (G.scr === "prof") {
      var lv2 = Math.floor(TS.PROF.xp / 300) + 1;
      var pr = ((TS.PROF.xp % 300) / 300) * 100;
      var ownCount = Object.keys(TS.PROF.owned).length;
      var favn = TS.CFG.agentById(TS.PROF.fav).n;
      h +=
        back +
        "<h2>Profil</h2>" +
        '<label class="row"><span>Oyuncu adı</span><input type="text" maxlength="14" value="' + esc(TS.ST.pname || "Sen") + '" oninput="TS.UI.setST(\'pname\',this.value)"></label>' +
        "<div><b>Seviye " + lv2 + '</b> <span class="mute">(' + (TS.PROF.xp % 300) + " / 300 XP)</span></div>" +
        '<div class="bar2"><i style="width:' + pr + '%"></i></div>' +
        '<div class="stat"><span>Altın</span><b>' + coinH() + "</b></div>" +
        '<div class="stat"><span>Oynanan maç</span><b>' + TS.PROF.matches + "</b></div>" +
        '<div class="stat"><span>Kazanılan maç</span><b>' + TS.PROF.wins + "</b></div>" +
        '<div class="stat"><span>Kaybedilen maç</span><b>' + Math.max(0, TS.PROF.matches - TS.PROF.wins) + "</b></div>" +
        '<div class="stat"><span>Toplam öldürme</span><b>' + TS.PROF.kills + "</b></div>" +
        '<div class="stat"><span>Kolay / Orta / Zor galibiyet</span><b>' + TS.PROF.wd.kolay + " / " + TS.PROF.wd.orta + " / " + TS.PROF.wd.zor + "</b></div>" +
        '<div class="stat"><span>Sahip olunan skin</span><b>' + ownCount + " / " + TS.CFG.SKINS.length + "</b></div>" +
        '<div class="stat"><span>Favori ajan</span><b>' + favn + "</b></div>";
      app.innerHTML = h;
      return;
    }

    if (G.scr === "set") {
      var gfxMode = TS.ST.gfx || "3d";
      h +=
        "<h2>Ayarlar</h2>" +
        "<section>" +
        '<div class="row"><span>Grafik motoru</span><div class="lobby-actions">' +
        [["3d", "3D WebGL"], ["2d", "2.5D Klasik"]].map(function (it) {
          return '<button class="opt' + (gfxMode === it[0] ? " on" : "") + '" style="padding:6px 12px" onclick="TS.UI.setST(\'gfx\',\'' + it[0] + '\');TS.UI.render()"><b>' + it[1] + "</b></button>";
        }).join("") +
        "</div></div>" +
        rangeRow("Fare hassasiyeti", "sens", 0.05, 2, 0.05) +
        rangeRow("Dokunmatik hassasiyet", "tsens", 0.1, 2, 0.05) +
        rangeRow("Görüş açısı (FOV)", "fov", 50, 100, 1) +
        '<div class="row"><span>Dokunmatik tuşlar</span><div class="lobby-actions">' +
        [["auto", "Otomatik"], ["on", "Açık"], ["off", "Kapalı"]].map(function (it) {
          return '<button class="opt' + (TS.ST.touch === it[0] ? " on" : "") + '" style="padding:6px 12px" onclick="TS.UI.setST(\'touch\',\'' + it[0] + '\');TS.UI.render()"><b>' + it[1] + "</b></button>";
        }).join("") +
        "</div></div></section>" +
        "<section><h3>Ses</h3>" +
        rangeRow("Ana ses", "vol", 0, 1, 0.05) +
        rangeRow("Müzik sesi", "mus", 0, 1, 0.05) +
        rangeRow("Efekt ve yürüyüş sesi", "sfx", 0, 1, 0.05) +
        "</section>" +
        '<section><h3>Oyuncu</h3><label class="row"><span>Oyuncu adı</span><input type="text" maxlength="14" value="' + esc(TS.ST.pname || "Sen") + '" oninput="TS.UI.setST(\'pname\',this.value)"></label></section>' +
        "<section><h3>Renkler</h3>" + colorRow("Nişangâh", "xh") + colorRow("Takım rengi", "ally") + colorRow("Rakip rengi", "enemy") + "</section>" +
        '<section><h3>Harita teması</h3><div class="grid">' +
        Object.keys(TS.CFG.THEMES).map(function (k) {
          return optBtn(TS.ST.theme === k, false, "TS.UI.setTheme('" + k + "')", TS.CFG.THEMES[k].n, "", TS.CFG.THEMES[k].c);
        }).join("") +
        '</div></section><p class="mute">Değişiklikler anında kaydedilir.</p>' +
        '<button class="go" onclick="TS.UI.closeSet()">Geri dön</button> ' +
        '<button class="opt" style="margin-left:8px" onclick="TS.UI.resetST()"><b>Varsayılana dön</b></button>';
      app.innerHTML = h;
      return;
    }

    if (G.scr === "live") {
      app.className = "live";
      app.innerHTML =
        '<div class="stage"><canvas id="cv" class="hud-ov" width="1280" height="800"></canvas><div id="pause-slot"></div></div>' +
        touchPadHtml();
      var stage = app.querySelector(".stage");
      var glcv = getPersistentGLCanvas();
      if (stage && glcv) {
        glcv.style.visibility = "visible";
        stage.insertBefore(glcv, stage.firstChild);
      }
      bindLiveCanvas();
      renderPauseOverlay();
      return;
    }

    if (G.scr === "res" || G.scr === "end") {
      var res = G.res || {};
      var mine = (res.summaryById && res.summaryById[G.localId]) || { kills: 0, died: false, gain: 0, kb: 0 };
      var win = res.winTeam === G.localTeam;
      var myScore = G.scores[G.localTeam];
      var opScore = G.scores[1 - G.localTeam];
      var online = TS.Net && TS.Net.isOnline();
      var isHost = online && TS.Net.isHost();

      h +=
        '<h2 class="' + (win ? "w" : "l") + '">' + (win ? "Turu kazandın" : "Turu kaybettin") + "</h2>" +
        "<p>" + esc(res.why || "") + "</p>" +
        '<p class="mute">Elemen: ' + mine.kills + " · " +
        (mine.died ? "Öldün, birincil silahını kaybettin." : "Hayatta kaldın, silahlarını koruyorsun.") +
        " Kazanç: +" + mine.gain + (mine.kb ? " (+" + mine.kb + " elemen bonusu)" : "") + "</p>";

      if (G.scr === "res") {
        if (!online || isHost) {
          h += '<button class="go" onclick="TS.UI.nextRoundClick()">Sonraki tur</button>';
        } else {
          h += '<p class="mute">Oda sahibinin sonraki turu başlatması bekleniyor...</p>';
        }
      } else {
        var wonMatch = myScore >= G.maxScore;
        h +=
          '<div class="big ' + (wonMatch ? "w" : "l") + '">' + (wonMatch ? "Maçı kazandın!" : "Maçı kaybettin") + "</div>" +
          "<p>Final: " + myScore + " – " + opScore + "</p>" +
          (res.reward ? '<p><span class="coin"></span><b>+' + res.reward + " Altın</b> kazandın (" + TS.CFG.DIFF[G.diff].n + " mod)</p>" : "") +
          (online
            ? (isHost
              ? '<button class="go" onclick="TS.UI.nextRoundClick()">Lobiye dön</button>'
              : '<p class="mute">Oda sahibi lobiye döndürüyor...</p>')
            : '<button class="go" onclick="TS.UI.goScr(\'sel\')">Yeni maç</button> ') +
          '<button class="opt" style="margin-left:8px" onclick="TS.UI.goHome()"><b>Ana ekran</b></button>';
      }
      app.innerHTML = h;
    }
  }

  function goScr(scr) {
    getG().scr = scr;
    render();
  }

  // ---- Input binding & Live Game Loop ----
  function bindLiveCanvas() {
    var cv = document.getElementById("cv");
    if (!cv) return;
    cv.oncontextmenu = function (e) { e.preventDefault(); };
    cv.onpointerdown = function (e) {
      if (paused) return;
      if (TS.Audio) TS.Audio.init();
      var p = TS.Sim.getLocalPlayer();
      if (e.pointerType === "mouse") {
        if (document.pointerLockElement !== cv && cv.requestPointerLock) {
          try { cv.requestPointerLock(); } catch (err) {}
        }
        if (p && p.hp <= 0) {
          TS.Sim.cycleSpectate(e.button === 2 ? -1 : 1);
          return;
        }
        if (e.button === 2) {
          localMouse.altFire = true;
        } else {
          localMouse.fire = true;
          localMouse.shot = true;
        }
      } else {
        localMouse.lx = e.clientX;
        localMouse.ly = e.clientY;
      }
    };
    cv.onpointermove = function (e) {
      if (paused || !TS.R) return;
      var p = TS.Sim.getLocalPlayer();
      if (!p || p.hp <= 0) return;
      var z = p.zoom || 1;
      if (document.pointerLockElement === cv) {
        var mx = e.movementX || 0;
        var my = e.movementY || 0;
        p.a += mx * 0.0012 * TS.ST.sens / z;
        p.pit = Math.max(-0.5, Math.min(0.5, p.pit - my * 0.0012 * TS.ST.sens / z));
        swayX = Math.max(-1, Math.min(1, swayX + (mx * 0.004 * TS.ST.sens) / z));
        swayY = Math.max(-1, Math.min(1, swayY + (my * 0.004 * TS.ST.sens) / z));
      } else if (e.pointerType === "touch" && e.buttons) {
        var tx = e.clientX - localMouse.lx;
        var ty = e.clientY - localMouse.ly;
        p.a += tx * 0.003 * TS.ST.tsens / z;
        p.pit = Math.max(-0.5, Math.min(0.5, p.pit - ty * 0.0022 * TS.ST.tsens / z));
        swayX = Math.max(-1, Math.min(1, swayX + (tx * 0.008 * TS.ST.tsens) / z));
        swayY = Math.max(-1, Math.min(1, swayY + (ty * 0.008 * TS.ST.tsens) / z));
        localMouse.lx = e.clientX;
        localMouse.ly = e.clientY;
      }
    };
    cv.onpointerup = cv.onpointerleave = function () {
      localMouse.fire = false;
    };

    document.querySelectorAll(".pad button").forEach(function (b) {
      var k = b.dataset.k;
      b.onpointerdown = function (e) {
        e.preventDefault();
        if (TS.Audio) TS.Audio.init();
        K[k] = 1;
        if (k === "q") pendingEdge.abilQ = true;
        if (k === "e") pendingEdge.abilE = true;
        if (k === "x") pendingEdge.ult = true;
        if (k === "j") pendingEdge.jump = true;
        if (k === "r") pendingEdge.reload = true;
        if (k === "z") localMouse.altFire = true;
        if (k === "fire") { localMouse.fire = true; localMouse.shot = true; }
        if (k === "f") pendingEdge.interactTap = true;
      };
      b.onpointerup = b.onpointerleave = function () {
        K[k] = 0;
        if (k === "fire") localMouse.fire = false;
      };
    });
  }

  function buildLocalInput(p, dt) {
    if (!p) return null;
    var z = p.zoom || 1;
    if (K.ArrowRight || K.ArrowLeft) {
      var turnDir = (K.ArrowRight ? 1 : 0) - (K.ArrowLeft ? 1 : 0);
      p.a += turnDir * 2.4 * dt / z;
      swayX = Math.max(-1, Math.min(1, swayX + (turnDir * 2.5 * dt) / z));
    }
    var sdVal = (K.d ? 1 : 0) - (K.a ? 1 : 0);
    var inp = {
      f: (K.w || K.ArrowUp ? 1 : 0) - (K.s || K.ArrowDown ? 1 : 0),
      s: sdVal,
      sd: sdVal,
      jump: pendingEdge.jump,
      crouch: !!(K.Control || K.c),
      walk: !!K.Shift,
      fire: !!(localMouse.fire || K.fire),
      shot: !!localMouse.shot,
      altFire: !!localMouse.altFire,
      reload: pendingEdge.reload,
      interact: !!K.f,
      interactTap: pendingEdge.interactTap,
      drop: pendingEdge.drop,
      slot: pendingEdge.slot,
      abilQ: pendingEdge.abilQ,
      abilE: pendingEdge.abilE,
      ult: pendingEdge.ult,
      a: p.a,
      pit: p.pit
    };
    var urgent = inp.shot || inp.altFire || inp.abilQ || inp.abilE || inp.ult || inp.drop || inp.reload || inp.slot > 0 || inp.jump;
    // Consume one-shot edge triggers
    localMouse.shot = false;
    localMouse.altFire = false;
    pendingEdge.jump = false;
    pendingEdge.reload = false;
    pendingEdge.drop = false;
    pendingEdge.slot = 0;
    pendingEdge.abilQ = false;
    pendingEdge.abilE = false;
    pendingEdge.ult = false;
    pendingEdge.interactTap = false;
    return { inp: inp, urgent: urgent };
  }

  function loop(ts) {
    var G = getG();
    if (!TS.R || TS.R.stop || G.scr !== "live") {
      rafId = 0;
      return;
    }
    var dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000 || 0.016));
    lastTs = ts;

    var online = TS.Net && TS.Net.isOnline();
    var isClient = online && !TS.Net.isHost();
    var p = TS.Sim.getLocalPlayer();

    if (!paused && p) {
      var packed = buildLocalInput(p, dt);
      if (packed) {
        if (isClient) {
          p.input = packed.inp;
          TS.Net.sendInput(packed.inp, packed.urgent);
        } else {
          p.input = packed.inp;
        }
      }
    } else if (p && paused && !isClient) {
      p.input = { f: 0, s: 0, sd: 0, jump: false, crouch: false, walk: false, fire: false, shot: false, altFire: false, reload: false, interact: false, interactTap: false, drop: false, slot: 0, abilQ: false, abilE: false, ult: false, a: p.a, pit: p.pit };
    }

    if (isClient) {
      TS.Sim.step(dt, { clientPredict: true });
    } else {
      if (!TS.R.paused) {
        TS.Sim.step(dt);
        if (online) TS.Net.tickHost(dt);
        if (TS.R.finished) {
          releasePointerLock();
          paused = false;
          render();
          rafId = 0;
          return;
        }
      }
    }

    var swayDecay = Math.exp(-10 * dt);
    swayX *= swayDecay;
    swayY *= swayDecay;
    if (Math.abs(swayX) < 0.0005) swayX = 0;
    if (Math.abs(swayY) < 0.0005) swayY = 0;

    if (TS.Render && TS.Render.draw) {
      TS.Render.draw(K, swayX, swayY);
    }
    rafId = requestAnimationFrame(loop);
  }

  function startLoop() {
    stopLoop();
    lastTs = performance.now();
    rafId = requestAnimationFrame(loop);
  }

  // Global keyboard & focus handlers
  if (typeof document !== "undefined") {
    document.addEventListener("keydown", function (e) {
      var G = getG();
      if (G.scr !== "live" || !TS.R) return;
      var k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k === "Escape" && !e.repeat) {
        e.preventDefault();
        togglePause();
        return;
      }
      if (paused) return;
      K[k] = 1;
      if (!e.repeat) {
        var p = TS.Sim.getLocalPlayer();
        if (k === "q") pendingEdge.abilQ = true;
        if (k === "e") pendingEdge.abilE = true;
        if (k === "x") pendingEdge.ult = true;
        if (k === "r") pendingEdge.reload = true;
        if (k === "g") pendingEdge.drop = true;
        if (k === "f") pendingEdge.interactTap = true;
        if (k === "z") localMouse.altFire = true;
        if (k === "m") {
          if (p && p.hp <= 0) {
            TS.R.topDownSpectate = !TS.R.topDownSpectate;
          } else {
            TS.R.mapOpen = !TS.R.mapOpen;
          }
        }
        if (TS.R.range) {
          var nn = parseInt(k, 10);
          if (nn >= 1 && nn <= 9) TS.Sim.rangeWeapon(nn - 1);
          if (k === "0") pendingEdge.slot = 3;
          if (k === "n") TS.Sim.rangeWeapon((TS.R.wi || 0) + 1);
          if (k === "b") TS.Sim.rangeWeapon((TS.R.wi || 0) - 1);
          if (k === "p") exitRange();
        } else {
          if (k === "1") pendingEdge.slot = 1;
          if (k === "2") pendingEdge.slot = 2;
          if (k === "3") pendingEdge.slot = 3;
          if (k === "v" && p) pendingEdge.slot = p.activeSlot === 3 ? (p.primary ? 1 : 2) : 3;
        }
      }
      if (k === " ") {
        e.preventDefault();
        var pl = TS.Sim.getLocalPlayer();
        if (pl && pl.hp <= 0) {
          if (!e.repeat) TS.Sim.cycleSpectate(1);
        } else {
          pendingEdge.jump = true;
        }
      }
      if (k === "Tab") e.preventDefault();
      if (e.ctrlKey && (k === "w" || k === "r" || k === "s")) e.preventDefault();
      if (k.indexOf("Arrow") === 0) e.preventDefault();
    });

    document.addEventListener("keyup", function (e) {
      var k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      K[k] = 0;
    });

    window.addEventListener("blur", function () {
      clearInputs();
    });
  }

  function boot() {
    getG();
    if (TS.Net) {
      TS.Net.onStateChange(function (lobby) {
        var G = getG();
        var phase = lobby ? lobby.phase : null;
        if (phase === "live") {
          var alreadyRendering = G.scr === "live" && !!document.getElementById("cv") && !!rafId;
          G.scr = "live";
          if (!alreadyRendering) {
            paused = false;
            clearInputs();
            render();
            startLoop();
          }
          return;
        }
        if (phase === "buy" || phase === "res" || phase === "end" || phase === "lobby") {
          if (G.scr === "live") {
            stopLoop();
            releasePointerLock();
            paused = false;
          }
          if (phase === "buy" && G.scr === "buy") {
            var timerEl = document.getElementById("buy-timer");
            var readyCntEl = document.getElementById("buy-ready-count");
            var readyBtnEl = document.getElementById("buy-ready-btn");
            if (timerEl && readyCntEl && readyBtnEl && lobby) {
              timerEl.textContent = "SÜRE: " + Math.max(0, Math.ceil(lobby.buyTimer || 0)) + " sn";
              var rc = 0;
              var hc = 0;
              var myPeer = TS.Net.getLocalPeerId();
              var myR = false;
              (lobby.members || []).forEach(function (m) {
                hc++;
                if (m.ready) rc++;
                if (m.peerId === myPeer) myR = !!m.ready;
              });
              var mp = getLocalMatchPlayer();
              if (mp && mp.sel) mp.sel.ready = myR;
              readyCntEl.textContent = rc + " / " + hc + " oyuncu hazır";
              readyBtnEl.className = "go" + (myR ? " ok" : "");
              readyBtnEl.textContent = myR ? "Hazır ✓ (İptal et)" : "Hazır";
              return;
            }
          }
          G.scr = phase;
          render();
          return;
        }
        if (G.scr === "lobby") render();
      });
      TS.Net.onDisconnect(function (reason) {
        stopLoop();
        releasePointerLock();
        paused = false;
        if (TS.R) TS.R.stop = true;
        getG().scr = "lobby";
        uiError = reason || "Bağlantı kesildi.";
        uiNotice = "";
        render();
      });
      // If opened via ?room=XXXX invite link, jump straight to lobby screen
      if (TS.Net.getRoomCodeFromUrl()) {
        getG().scr = "lobby";
      }
    }
    render();
  }

  TS.UI = {
    render: render,
    goHome: goHome,
    goScr: goScr,
    setDiff: setDiff,
    setMapChoice: setMapChoice,
    setST: setST,
    setTheme: setTheme,
    resetST: resetST,
    openSet: openSet,
    closeSet: closeSet,
    openSetFromPause: openSetFromPause,
    buySkin: buySkin,
    equipSkin: equipSkin,
    setFav: setFav,
    pickSoloAgent: pickSoloAgent,
    startRange: startRange,
    exitRange: exitRange,
    setBuySel: setBuySel,
    confirmBuy: confirmBuy,
    nextRoundClick: nextRoundClick,
    togglePause: togglePause,
    openLobby: openLobby,
    createOnlineRoom: createOnlineRoom,
    joinOnlineRoom: joinOnlineRoom,
    copyRoomCode: copyRoomCode,
    copyShareLink: copyShareLink,
    leaveOnlineRoom: leaveOnlineRoom,
    startLoop: startLoop,
    stopLoop: stopLoop,
    getKeys: function () { return K; }
  };

  if (typeof document !== "undefined") {
    boot();
  }
})(typeof window !== "undefined" ? window : globalThis);
