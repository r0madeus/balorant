import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

// Load classic browser IIFE scripts onto globalThis in dependency order
function loadScript(relPath) {
  const fullPath = path.join(rootDir, relPath);
  const code = fs.readFileSync(fullPath, "utf8");
  vm.runInThisContext(code, { filename: fullPath });
}

loadScript("js/config.js");
loadScript("js/maps.js");
loadScript("js/audio.js");
loadScript("js/sim.js");

const TS = globalThis.TS;
const { CFG, Maps, Sim } = TS;

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log("  PASS:", name);
  } catch (err) {
    failed++;
    console.error("  FAIL:", name);
    console.error("   ", err && err.stack ? err.stack : err);
  }
}

// Helper: find a crate tile with clear open tiles on its left and right
function findOpenCrate() {
  const M = Maps.State;
  for (let y = 2; y < M.CH - 2; y++) {
    for (let x = 2; x < M.CW - 2; x++) {
      if (
        M.MAP[y][x] === "c" &&
        M.MAP[y][x - 1] === "." &&
        M.MAP[y][x - 2] === "." &&
        M.MAP[y][x + 1] === "." &&
        M.MAP[y][x + 2] === "."
      ) {
        return { tx: x, ty: y, cx: x * M.T + M.T / 2, cy: y * M.T + M.T / 2 };
      }
    }
  }
  throw new Error("No suitable open crate found on current map");
}

console.log("Running Tactical Sim Engine Unit Tests...\n");

// 1. Crate cover blocks bullet & LOS when crouched, standing head above crate can be hit
test("1. Crate cover blocks bullets & LOS when crouched, standing head is hittable", () => {
  Sim.initMatch({ mode: "solo", mapId: "city", agid: "volt" });
  Sim.nextRound();
  Sim.startRound();
  const R = TS.R;
  R.freeze = 0;

  const crate = findOpenCrate();
  const T = Maps.State.T;

  const shooter = Sim.makeEntity({
    id: "t_shooter", name: "Shooter", team: 0, agid: "volt", human: true,
    x: crate.cx - T * 1.4, y: crate.cy, a: 0, primary: "vandal", sidearm: "classic"
  });
  const target = Sim.makeEntity({
    id: "t_target", name: "Target", team: 1, agid: "sis", human: false,
    x: crate.cx + T * 0.9, y: crate.cy, a: Math.PI, primary: "vandal", sidearm: "classic"
  });
  R.e = [shooter, target];

  // Target crouched behind crate (eye = 13 < CRH = 16)
  target.eye = Maps.State.CH_EYE;
  shooter.eye = Maps.State.CH_EYE; // Both crouched behind crate -> ray at z=13 < 16
  assert.equal(Maps.los(shooter, target, R.smokes), false, "LOS must be blocked by crate when crouched");

  const crouchedRes = Sim.fire(shooter, 0, 0, 0);
  assert.equal(crouchedRes.kind, "crate", "Bullet at z=13 must stop on crate");
  assert.equal(target.hp, 100, "Crouched target behind crate must take no damage");
  assert.ok(R.decals.length >= 1 && R.decals[R.decals.length - 1].kind === "crate", "Crate decal should spawn");
  assert.ok(R.particles.length >= 1, "Crate impact particles should spawn");

  // Standing shooter aiming down toward crouched target behind crate -> ray hits crate before reaching target
  shooter.eye = Maps.State.EH;
  const dist = target.x - shooter.x;
  const aimDownPit = Math.atan2(target.eye - shooter.eye, dist);
  assert.equal(Maps.los(shooter, target, R.smokes), false, "Standing shooter LOS to crouched target tight behind crate must be blocked");
  const downRes = Sim.fire(shooter, 0, aimDownPit, 0);
  assert.equal(downRes.kind, "crate", "Aiming down into crate must hit crate, not target");
  assert.equal(target.hp, 100, "Target still protected behind crate");

  // Standing shooter firing level passes over crouched target's lowered hitbox
  const overRes = Sim.fire(shooter, 0, 0, 0);
  assert.notEqual(overRes.hit, target, "Level shot at z=22 passes over crouched target");
  assert.equal(target.hp, 100, "Crouched target takes no damage from overhead shot");

  // Now target stands up (eye = 22 > CRH = 16): head at z=24..31 is above crate!
  target.eye = Maps.State.EH;
  assert.equal(Maps.los(shooter, target, R.smokes), true, "LOS must be clear when target stands above crate");
  const headPit = Math.atan2(26 - shooter.eye, dist);
  const headRes = Sim.fire(shooter, 0, headPit, 0);
  assert.equal(headRes.hit, target, "Standing target head above crate must be hit");
  assert.equal(headRes.zone, 2, "Shot at z=26 must register as headshot");
  assert.ok(target.hp <= 0, "Vandal headshot (160 dmg) must eliminate unarmored standing target");
});

// 2. Primary + Sidearm + Knife slot switching, drop (G), and walking/manual pickup
test("2. Weapon slots (1/2/3), drop (G), death drop, auto-pickup & manual swap", () => {
  Sim.initMatch({ mode: "solo", mapId: "city", agid: "volt" });
  Sim.nextRound();
  Sim.startRound();
  const R = TS.R;
  R.freeze = 0;

  const e1 = Sim.makeEntity({
    id: "p_dropper", name: "Dropper", team: 0, agid: "volt", human: true,
    x: 400, y: 240, a: 0, primary: "vandal", sidearm: "sheriff"
  });
  const e2 = Sim.makeEntity({
    id: "p_picker", name: "Picker", team: 0, agid: "sis", human: true,
    x: 460, y: 240, a: Math.PI, primary: null, sidearm: "classic"
  });
  const enemy = Sim.makeEntity({
    id: "p_enemy", name: "Enemy", team: 1, agid: "kale", human: false,
    x: 900, y: 240, a: Math.PI, primary: "phantom", sidearm: "classic"
  });
  R.e = [e1, e2, enemy];

  assert.equal(e1.activeSlot, 1);
  assert.equal(Sim.activeWeapon(e1).id, "vandal");
  assert.equal(Sim.isKnife(e1), false);
  assert.equal(Sim.currentAmmo(e1), CFG.WEAPONS.vandal.mag);

  Sim.setCurrentAmmo(e1, 17);
  assert.equal(e1.ammo1, 17);

  // Switch to sidearm (slot 2)
  assert.equal(Sim.switchSlot(e1, 2), true);
  assert.equal(Sim.activeWeapon(e1).id, "sheriff");
  assert.equal(Sim.currentAmmo(e1), CFG.WEAPONS.sheriff.mag);

  // Switch to knife (slot 3)
  assert.equal(Sim.switchSlot(e1, 3), true);
  assert.equal(Sim.isKnife(e1), true);
  assert.equal(Sim.activeWeapon(e1), null);

  // Switch back to primary and drop via input.drop
  Sim.switchSlot(e1, 1);
  e1.input.drop = true;
  Sim.step(0.05);

  assert.equal(e1.primary, null, "Primary should be null after dropping");
  assert.equal(e1.activeSlot, 2, "Should auto-switch to sidearm after dropping primary");
  assert.equal(R.drops.length, 1, "Dropped weapon should exist in R.drops");
  assert.equal(R.drops[0].wid, "vandal");
  assert.equal(R.drops[0].ammo, 17, "Dropped weapon must retain remaining ammo");

  // Cannot drop last remaining sidearm when no primary
  assert.equal(Sim.dropWeapon(e1), null, "Cannot drop sidearm if no primary held");

  // Move e2 (which has primary === null) within 22 units of dropped vandal -> auto-pickup
  e2.x = R.drops[0].x + 15;
  e2.y = R.drops[0].y;
  Sim.step(0.05);

  assert.equal(e2.primary, "vandal", "Entity with no primary should auto-pickup dropped primary within 22u");
  assert.equal(e2.ammo1, 17);
  assert.equal(e2.activeSlot, 1);
  assert.equal(R.drops.length, 0);

  // Kill enemy -> drops enemy's phantom on death
  Sim.dmg(enemy, 200, e2, 2);
  assert.equal(enemy.hp, 0);
  assert.equal(R.drops.length, 1, "Death must drop primary weapon");
  assert.equal(R.drops[0].wid, "phantom");

  // Manual swap: e2 moves near dropped phantom and taps interact
  e2.x = R.drops[0].x + 10;
  e2.y = R.drops[0].y;
  e2.input.interactTap = true;
  Sim.step(0.05);

  assert.equal(e2.primary, "phantom", "Manual interact tap should swap to dropped phantom");
  assert.equal(R.drops.length, 1, "Old vandal should be dropped on swap");
  assert.equal(R.drops[0].wid, "vandal");
});

// 3. Planter death drops Spike, another attacker recovers it and plants, defender defuses
test("3. Dropped Spike on planter death, attacker recovery, plant, and defuse", () => {
  Sim.initMatch({ mode: "solo", mapId: "city", agid: "volt" });
  Sim.nextRound();
  Sim.startRound();
  const R = TS.R;
  R.freeze = 0;

  const T = Maps.State.T;
  const siteTile = Maps.State.TL.A[4];
  const sx = siteTile[0] * T + T / 2;
  const sy = siteTile[1] * T + T / 2;

  const atk1 = Sim.makeEntity({
    id: "atk1", name: "AtkOne", team: R.atkT, agid: "volt", human: true,
    x: sx, y: sy, hasSpike: true
  });
  const atk2 = Sim.makeEntity({
    id: "atk2", name: "AtkTwo", team: R.atkT, agid: "sis", human: true,
    x: sx + 50, y: sy, hasSpike: false
  });
  const def1 = Sim.makeEntity({
    id: "def1", name: "DefOne", team: R.defT, agid: "kale", human: true,
    x: sx + 80, y: sy, hasSpike: false
  });
  R.e = [atk1, atk2, def1];

  // atk2 without spike cannot plant even on site
  atk2.x = sx;
  atk2.input.interact = true;
  for (let i = 0; i < 40; i++) Sim.step(0.1);
  assert.equal(R.spike, null, "Attacker without Spike must not be able to plant");
  atk2.input.interact = false;

  // Move atk2 away, kill atk1 -> Spike drops!
  atk2.x = sx + 60;
  Sim.dmg(atk1, 200, def1, 2);
  assert.equal(atk1.hp, 0);
  assert.equal(atk1.hasSpike, false);
  assert.ok(R.droppedSpike, "R.droppedSpike must spawn when Spike carrier dies");
  assert.equal(R.droppedSpike.x, sx);
  assert.equal(R.droppedSpike.y, sy);
  assert.ok(R.feed.includes("Spike düştü!"), "Feed should announce dropped Spike");

  // atk2 walks within 26 units -> picks up Spike
  atk2.x = sx + 20;
  atk2.y = sy;
  Sim.step(0.05);
  assert.equal(atk2.hasSpike, true, "Living attacker within 26u must auto-pickup dropped Spike");
  assert.equal(R.droppedSpike, null, "R.droppedSpike must clear after pickup");
  assert.ok(R.feed.some((f) => typeof f === "string" && f.includes("Spike'ı aldı")), "Feed should announce Spike pickup");

  // atk2 moves onto site and holds interact for 3s -> plants Spike
  atk2.x = sx;
  atk2.y = sy;
  atk2.input.interact = true;
  for (let i = 0; i < 32; i++) Sim.step(0.1);
  assert.ok(R.spike && R.spike.on === 1, "Spike must be planted after 3s on site");
  assert.equal(atk2.hasSpike, false);
  assert.ok(R.feed.includes("Spike kuruldu"), "Feed should announce Spike planted");
  atk2.input.interact = false;

  // def1 moves next to Spike and holds interact for 4s -> defuses and wins round
  def1.x = R.spike.x + 10;
  def1.y = R.spike.y;
  def1.input.interact = true;
  for (let i = 0; i < 42; i++) Sim.step(0.1);
  assert.equal(R.spike.on, 0, "Spike should be defused");
  assert.equal(R.over, R.defT, "Defending team must win on defuse");
  assert.equal(R.why, "Spike etkisiz hale getirildi.");
});

// 4. Bot sound perception: running alerts enemy bot, Shift-walking does NOT emit noise
test("4. Bot sound perception: running emits noise, walking (Shift) is silent", () => {
  Sim.initMatch({ mode: "solo", mapId: "city", agid: "volt" });
  Sim.nextRound();
  Sim.startRound();
  const R = TS.R;
  R.freeze = 0;

  const T = Maps.State.T;
  // Place player and enemy bot near each other separated by a solid wall (row 18 has #### wall)
  // Row 17 is open corridor, row 18 has wall at x=12..15, row 19 has open room at x=13..14
  const human = Sim.makeEntity({
    id: "p_runner", name: "Runner", team: 0, agid: "volt", human: true,
    x: 13 * T + 16, y: 17 * T + 16, a: 0, primary: "vandal", sidearm: "classic"
  });
  const quietListenerDiff = Object.assign({}, CFG.DIFF.zor, { spd: 0 });
  const enemyBot = Sim.makeEntity({
    id: "b_listener", name: "Listener", team: 1, agid: "sis", human: false,
    x: 14 * T + 16, y: 19 * T + 16, a: Math.PI, D: quietListenerDiff, gt: [14, 19]
  });
  const allyBot = Sim.makeEntity({
    id: "b_ally", name: "Ally", team: 0, agid: "sis", human: false,
    x: 11 * T + 16, y: 17 * T + 16, a: 0, D: quietListenerDiff, gt: [11, 17]
  });
  R.e = [human, enemyBot, allyBot];

  assert.equal(Maps.los(human, enemyBot, R.smokes), false, "Wall should block direct LOS for pure sound test");
  assert.equal(Maps.los(allyBot, enemyBot, R.smokes), false, "Wall should block LOS between allyBot and enemyBot");

  // Walk with Shift for 1.2s -> must NOT alert enemyBot
  human.input.f = 1;
  human.input.walk = true;
  for (let i = 0; i < 24; i++) Sim.step(0.05);
  assert.equal(human.silent, true, "Shift-walking player must be marked silent");
  assert.equal(enemyBot.lastHeard, null, "Shift-walking must NOT trigger enemy bot lastHeard");

  // Reset human position, then RUN without Shift -> alerts enemyBot, not allyBot
  human.x = 13 * T + 16;
  human.y = 17 * T + 16;
  human.lx = human.x;
  human.ly = human.y;
  human.input.walk = false;
  human.input.f = 1;
  for (let i = 0; i < 20; i++) Sim.step(0.05);

  assert.equal(human.silent, false, "Running player must not be silent");
  assert.ok(enemyBot.lastHeard && enemyBot.lastHeard.t > 0, "Running footsteps must alert nearby enemy bot");
  assert.equal(allyBot.lastHeard, null, "Own team footsteps must NOT trigger teammate lastHeard");
});

// 5. Bot ammo decrement + reload, and bot ability casting (sis, sifa, kale)
test("5. Bot ammo decrement, reload, and tactical ability casting (sis/sifa/kale)", () => {
  Sim.initMatch({ mode: "solo", mapId: "city", agid: "volt" });
  Sim.nextRound();
  Sim.startRound();
  const R = TS.R;
  R.freeze = 0;

  const T = Maps.State.T;
  const highSkill = Object.assign({}, CFG.DIFF.zor, { rt: 0, tol: 1.0, abilRate: 1.0, burst: 20, pause: 0 });

  // Part A: Bot fires, decrements ammo, reloads, and refills mag
  const botShooter = Sim.makeEntity({
    id: "b_ammo", name: "AmmoBot", team: 1, agid: "volt", human: false,
    x: 10 * T + 16, y: 14 * T + 16, a: 0,
    primary: "vandal", sidearm: "classic", qc: 0, ec: 0, D: highSkill
  });
  botShooter.ammo1 = 2; // Only 2 bullets left
  botShooter.abilCd = 99;

  // Target far enough (> 6 tiles) so bot reloads primary instead of switching to sidearm
  const dummyTarget = Sim.makeEntity({
    id: "t_far", name: "FarTarget", team: 0, agid: "kale", human: true,
    x: 18 * T + 16, y: 14 * T + 16, a: Math.PI
  });
  dummyTarget.hp = 5000;
  R.e = [botShooter, dummyTarget];

  // Step until bot shoots both bullets and triggers reload
  for (let i = 0; i < 15; i++) Sim.step(0.05);
  assert.equal(botShooter.ammo1, 0, "Bot must decrement ammo1 to 0 when firing");
  assert.ok(botShooter.rl > 0, "Bot must begin reloading when ammo hits 0");

  // Step through Vandal reload duration (2.5s)
  for (let i = 0; i < 60; i++) Sim.step(0.05);
  assert.equal(botShooter.rl, 0, "Bot reload timer should finish");
  assert.ok(botShooter.ammo1 > 0, "Bot ammo1 should refill after reload completes");

  // Part B: Bot ability casting for kale (turret/trap), sifa (heal), and sis (smoke)
  const kaleBot = Sim.makeEntity({
    id: "b_kale", name: "KaleBot", team: 1, agid: "kale", human: false,
    x: 15 * T + 16, y: 14 * T + 16, a: 0, qc: 1, ec: 1, D: highSkill
  });
  kaleBot.abilCd = 0;

  const sifaBot = Sim.makeEntity({
    id: "b_sifa", name: "SifaBot", team: 1, agid: "sifa", human: false,
    x: 13 * T + 16, y: 14 * T + 16, a: 0, qc: 1, ec: 1, D: highSkill
  });
  sifaBot.abilCd = 0;

  const woundedAlly = Sim.makeEntity({
    id: "b_hurt", name: "HurtAlly", team: 1, agid: "volt", human: false,
    x: 14 * T + 16, y: 14 * T + 16, a: 0, qc: 0, ec: 0, D: highSkill
  });
  woundedAlly.hp = 35;

  const sisBot = Sim.makeEntity({
    id: "b_sis", name: "SisBot", team: 1, agid: "sis", human: false,
    x: 12 * T + 16, y: 14 * T + 16, a: 0, qc: 1, ec: 1, D: highSkill
  });
  sisBot.abilCd = 0;

  const foe = Sim.makeEntity({
    id: "t_foe", name: "Foe", team: 0, agid: "volt", human: true,
    x: 17 * T + 16, y: 14 * T + 16, a: Math.PI
  });
  foe.hp = 5000;

  R.smokes = [];
  R.turrets = [];
  R.traps = [];
  // Order kaleBot & sifaBot before sisBot so sisBot's smoke does not block kaleBot's LOS on the same tick
  R.e = [kaleBot, sifaBot, woundedAlly, sisBot, foe];

  Sim.step(0.05);

  assert.ok(R.turrets.length >= 1 || R.traps.length >= 1, "Kale bot should deploy turret or trap in combat");
  assert.ok(woundedAlly.hp > 35, "Sifa bot should heal wounded ally below 75 HP");
  assert.ok(R.smokes.length >= 1, "Sis bot should cast smoke when spotting an enemy");
});

// 6. Team-agnostic abilities (Team 1 casting kale trap/turret, radar reveal, perde cloud affects Team 0, not Team 1)
test("6. Team-agnostic abilities: Team 1 kale/radar/perde affect Team 0 only", () => {
  Sim.initMatch({ mode: "solo", mapId: "city", agid: "volt" });
  Sim.nextRound();
  Sim.startRound();
  const R = TS.R;
  R.freeze = 0;

  const T = Maps.State.T;
  const t1Kale = Sim.makeEntity({
    id: "t1_kale", name: "T1Kale", team: 1, agid: "kale", human: true,
    x: 10 * T + 16, y: 14 * T + 16, a: 0, qc: 1, ec: 1
  });
  const t1Radar = Sim.makeEntity({
    id: "t1_radar", name: "T1Radar", team: 1, agid: "radar", human: true,
    x: 10 * T + 16, y: 14 * T + 16, a: 0, qc: 1, ec: 1
  });
  const t1Ally = Sim.makeEntity({
    id: "t1_ally", name: "T1Ally", team: 1, agid: "volt", human: true,
    x: 10 * T + 20, y: 14 * T + 16, a: 0
  });
  const t0Enemy = Sim.makeEntity({
    id: "t0_enemy", name: "T0Enemy", team: 0, agid: "volt", human: true,
    x: 14 * T + 16, y: 14 * T + 16, a: Math.PI
  });
  R.e = [t1Kale, t1Radar, t1Ally, t0Enemy];

  // Team 1 Kale places trap (Q) and turret (E)
  assert.equal(Sim.castAbility(t1Kale, "q"), true);
  assert.equal(Sim.castAbility(t1Kale, "e"), true);
  assert.equal(R.traps.length, 1);
  assert.equal(R.traps[0].team, 1);
  assert.equal(R.turrets.length, 1);
  assert.equal(R.turrets[0].team, 1);

  // Step: t1Ally stands right on top of t1Kale's trap -> must NOT trigger on Team 1!
  // Meanwhile turret should shoot t0Enemy (Team 0), NOT t1Ally (Team 1)!
  Sim.step(0.05);
  assert.equal(R.traps.length, 1, "Team 1 trap must NOT trigger on Team 1 ally");
  assert.equal(t1Ally.hp, 100, "Team 1 ally must not take damage from Team 1 trap or turret");
  assert.ok(t0Enemy.hp < 100, "Team 1 turret must damage Team 0 enemy");

  // Move t0Enemy onto Team 1 trap -> must trigger & damage t0Enemy
  const hpBeforeTrap = t0Enemy.hp;
  t0Enemy.x = R.traps[0].x + 5;
  t0Enemy.y = R.traps[0].y;
  Sim.step(0.05);
  assert.equal(R.traps.length, 0, "Team 1 trap must trigger on Team 0 enemy");
  assert.ok(t0Enemy.hp < hpBeforeTrap, "Team 0 enemy must take trap damage");

  // Team 1 Radar casts Q (reveal) -> sets R.reveal[1], NOT R.reveal[0]
  R.reveal = [0, 0];
  assert.equal(Sim.castAbility(t1Radar, "q"), true);
  assert.ok(R.reveal[1] > 0, "Team 1 radar reveal must populate R.reveal[1]");
  assert.equal(R.reveal[0], 0, "Team 1 radar reveal must NOT populate R.reveal[0]");

  // Move t0Enemy behind wall so there is no LOS
  t0Enemy.x = 25 * T + 16;
  t0Enemy.y = 31 * T + 16;
  assert.equal(Sim.seen(t0Enemy, 1), true, "Team 1 must see Team 0 through walls during R.reveal[1]");
  assert.equal(Sim.seen(t1Radar, 0), false, "Team 0 must NOT see Team 1 through walls from Team 1's reveal");
});

// 7. packSnapshot() -> JSON roundtrip -> applySnapshot() + clientPredict
test("7. Snapshot sync JSON roundtrip, reconciliation, events & clientPredict", () => {
  Sim.initMatch({
    mode: "online",
    mapId: "oasis",
    maxScore: 7,
    localId: "host_p",
    fillBots: false,
    slots: [
      { id: "host_p", name: "Host", team: 0, agid: "volt", human: true },
      { id: "client_p", name: "Client", team: 0, agid: "radar", human: true },
      { id: "enemy_p", name: "Enemy", team: 1, agid: "sis", human: true }
    ]
  });
  Sim.nextRound();
  Sim.startRound();

  const hostR = TS.R;
  hostR.freeze = 0;
  TS.G.scores = [4, 2];

  const hostEnt = Sim.entityById("host_p");
  const clientEnt = Sim.entityById("client_p");
  const enemyEnt = Sim.entityById("enemy_p");
  clientEnt.primary = "vandal";
  clientEnt.ammo1 = 22;
  clientEnt.activeSlot = 1;
  clientEnt.roundKills = 1; // Next kill makes 2K streak!
  hostR.drops.push({ id: "drop_99", wid: "operator", ammo: 4, x: 300, y: 200, ignoreId: null, ignoreT: 0 });
  hostR.spike = { x: 400, y: 260, t: 24.5, on: 1, planterId: "enemy_p" };

  // Trigger a kill credited to client_p so hit + kill events enter hostR.events
  Sim.dmg(enemyEnt, 200, clientEnt, 2);

  const rawSnap = Sim.packSnapshot();
  assert.equal(hostR.events.length, 0, "packSnapshot() must drain R.events");
  assert.ok(rawSnap.events.some((ev) => ev.t === "kill" && ev.kid === "client_p" && ev.streak === 2), "Snapshot must include 2K kill event");

  const jsonRoundtrip = JSON.parse(JSON.stringify(rawSnap));

  // Simulate receiving on client_p's machine
  TS.G.localId = "client_p";
  TS.G.scores = [0, 0];
  TS.R = null;

  Sim.applySnapshot(jsonRoundtrip, "client_p");
  const cR = TS.R;

  assert.deepEqual(TS.G.scores, [4, 2], "Scores must sync from snapshot");
  assert.equal(cR.e.length, 3, "All 3 entities must be present on client");
  assert.equal(cR.drops.length, 1, "Dropped weapons must sync");
  assert.equal(cR.drops[0].wid, "operator");
  assert.ok(cR.spike && cR.spike.on === 1 && Math.abs(cR.spike.t - 24.5) < 0.05, "Planted spike must sync");
  assert.ok(cR.skull > 0 && cR.sk && cR.sk.hs === true, "Client kill feedback (skull + HS) must trigger from events");
  assert.ok(cR.multiBanner && cR.multiBanner.text === "2K", "Client 2K multi-kill banner must trigger from events");

  const cLocal = Sim.entityById("client_p");
  assert.equal(cLocal.primary, "vandal");
  assert.equal(cLocal.ammo1, 22);

  // Test clientPredict movement without mutating enemy HP or running round timer
  const prevT = cR.t;
  const startX = cLocal.x;
  cLocal.a = 0;
  cLocal.input.f = 1;
  Sim.step(0.05, { clientPredict: true });
  assert.ok(cLocal.x > startX, "clientPredict should move local player forward");
  assert.equal(cR.t, prevT, "clientPredict must not tick authoritative round timer");

  // Smooth reconciliation: small drift (<28px) lerps gently, large drift (>28px) snaps
  const predictedX = cLocal.x;
  const snapSmall = JSON.parse(JSON.stringify(jsonRoundtrip));
  snapSmall.events = [];
  const seSmall = snapSmall.e.find((x) => x.id === "client_p");
  seSmall.x = predictedX + 10;
  seSmall.y = cLocal.y;
  Sim.applySnapshot(snapSmall, "client_p");
  assert.ok(cLocal.x > predictedX && cLocal.x < predictedX + 10, "Small positional error should lerp smoothly");

  const snapLarge = JSON.parse(JSON.stringify(jsonRoundtrip));
  snapLarge.events = [];
  const seLarge = snapLarge.e.find((x) => x.id === "client_p");
  seLarge.x = cLocal.x + 60;
  seLarge.y = cLocal.y;
  Sim.applySnapshot(snapLarge, "client_p");
  assert.equal(cLocal.x, seLarge.x, "Large positional error (>28px) must snap immediately");
});

// 8. Halftime swap, overtime economy, counter-strafe, and spectate cycling
test("8. Halftime swap, overtime credits, counter-strafe & spectate helper", () => {
  Sim.initMatch({ mode: "solo", mapId: "factory", maxScore: 7, agid: "volt" });
  Sim.nextRound();
  assert.equal(TS.G.r, 1);
  const firstHalfAtk = TS.G.atkT;

  const lp = Sim.playerById(TS.G.localId);
  lp.cr = 4500;
  lp.keep = { primary: "vandal", sidearm: "sheriff", armor: "heavy" };

  // Advance to round 7 (halftime swap for maxScore=7, half = 6)
  TS.G.r = 6;
  Sim.nextRound();
  assert.equal(TS.G.r, 7);
  assert.equal(TS.G.atkT, 1 - firstHalfAtk, "Halftime must flip atkT/defT at round 7 for maxScore=7");
  assert.equal(lp.cr, 800, "Halftime must reset credits to 800");
  assert.equal(lp.keep.primary, null, "Halftime must reset kept primary");
  assert.equal(lp.keep.sidearm, "classic", "Halftime must reset kept sidearm to classic");

  // Overtime at 6-6 -> 5000 credits
  TS.G.scores = [6, 6];
  Sim.nextRound();
  assert.equal(lp.cr, 5000, "Overtime must grant 5000 credits");

  // Start round & verify counter-strafe + spectate cycling
  Sim.startRound();
  const R = TS.R;
  R.freeze = 0;

  const localEnt = Sim.getLocalPlayer();
  localEnt.input.f = 1;
  Sim.step(0.05);
  assert.equal(localEnt.mvf, 1.0, "Running sets mvf to 1.0");
  localEnt.input.f = 0;
  Sim.step(0.05);
  assert.equal(localEnt.mvf, 0, "Counter-strafe stop drops mvf immediately to 0");

  // Local player dies -> getCameraEntity switches to living teammate & cycleSpectate cycles
  assert.equal(Sim.getCameraEntity(), localEnt);
  localEnt.hp = 0;
  const spec1 = Sim.getCameraEntity();
  assert.ok(spec1 && spec1.id !== localEnt.id && spec1.team === localEnt.team && spec1.hp > 0, "Dead local player should spectate living teammate");
  const spec2 = Sim.cycleSpectate(1);
  assert.ok(spec2 && spec2.id !== spec1.id && spec2.team === localEnt.team, "cycleSpectate should move to next living teammate");
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
