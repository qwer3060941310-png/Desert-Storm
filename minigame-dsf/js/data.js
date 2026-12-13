// Faithful JS port of DsfRuleset data (src/com/desertstormfront/map/DsfRuleset.java)
// plus PatchHelper infantry. All numbers copied from the decompiled source.

// Domain / Layer / Ammo mirrors of the Java enums.
const Domain = { Ground: 0, Water: 1, Air: 2, Amphibian: 3 };
const Layer = { Under: 0, Base: 1, Upper: 2 };
const Ammo = { Bullets: 0, Shell: 1, Missile: 2, Cannonball: 3, Torpedo: 4 };

// AmmoType.java: speed, turnRate (rad/s), visual sub-projectiles, frame duration.
const AMMO = [
  { key: 'BULLETS', speed: 5.0, turnRate: 6283.1855, subProjectiles: 0, animationDuration: 0.0 },
  { key: 'SHELL', speed: 4.0, turnRate: 7.853982, subProjectiles: 0, animationDuration: 0.0 },
  { key: 'MISSILE', speed: 1.3, turnRate: Math.PI, subProjectiles: 10, animationDuration: 0.13 },
  { key: 'CANNONBALL', speed: 3.6, turnRate: 6.5973444, subProjectiles: 0, animationDuration: 0.0 },
  { key: 'TORPEDO', speed: 0.4, turnRate: Math.PI / 2, subProjectiles: 5, animationDuration: 0.34 },
];
const MAX_SUB_PROJECTILES = 10;

// Direction, ordered by Direction.getIndex() (the sprite-table / cfg column).
// Java's enum ordinal order is E,NE,N,NW,W,SW,S,SE, so getIndex() == (ordinal+1)&7
// and SE occupies column 0. DIRECTION_VEC in render.js follows this order too.
const DIRECTIONS = [
  { key: 'SE', dx: 1, dy: -1, angle: 7 * Math.PI / 4, index: 0 },
  { key: 'E', dx: 1, dy: 0, angle: 0, index: 1 },
  { key: 'NE', dx: 1, dy: 1, angle: Math.PI / 4, index: 2 },
  { key: 'N', dx: 0, dy: 1, angle: Math.PI / 2, index: 3 },
  { key: 'NW', dx: -1, dy: 1, angle: 3 * Math.PI / 4, index: 4 },
  { key: 'W', dx: -1, dy: 0, angle: Math.PI, index: 5 },
  { key: 'SW', dx: -1, dy: -1, angle: 5 * Math.PI / 4, index: 6 },
  { key: 'S', dx: 0, dy: -1, angle: 3 * Math.PI / 2, index: 7 },
];

// angle -> Direction.getIndex(): Unit.setAngle() picks
// Direction.values()[(round(angle*4/PI) + 8) & 7] (an ORDINAL), while
// UnitSpriteTable.getAnimation() indexes cfg columns by getIndex(), which is
// (ordinal + 1) & 7. Returning the ordinal here used to rotate every unit's
// facing by 45 degrees and select the wrong mirrored infantry frame.
function directionFromAngle(a) {
  return ((Math.round(a * 4 / Math.PI) + 9) & 7);
}

// Unit ids (matches Java unitTypes list order and costMatrix columns).
const ID = {
  GENERAL: 0, HUMVEE: 1, BATTLE_TANK: 2, ARTILLERY: 3, MISSILE_TANK: 4,
  FOUR_BY_FOUR: 5, MECHANIC: 6, TRUCK: 7, FIGHTER_PLANE: 8, HELICOPTER: 9,
  GUNBOAT: 10, SUBMARINE: 11, CRUISER: 12, CHINNOOK: 13, CARRIER: 14,
  TRANSPORT: 15, HOVERCRAFT: 16, BASE_STATION: 17, SHIPYARD: 18,
  AIRFIELD: 19, OILFIELD: 20, INFANTRY: 21,
};

// Map cell first-char -> unit id (from .world legend).
const CODE_TO_ID = {
  H: 0, G: 1, I: 2, K: 3, L: 4, '4': 5, E: 6, F: 7, M: 8, N: 9,
  P: 10, Q: 11, R: 12, S: 13, T: 14, U: 15, V: 16, A: 17, B: 18,
  C: 19, O: 20, D: 21,
};

// UnitType table. cost == UnitType.health (build cost / production counter),
// NOT hit points: every unit uses the fixed HEALTH_SCALE = 1000 health scale.
// Field semantics come from their USAGE in Unit.java / WorldSimulator.java, not
// from the field names:
//   damage    -> muzzle offset along the 8-way facing (Unit.fireAt:504-505)
//   range     -> initial projectile height origin.z (Unit.fireAt:506)
//   rangeTiles-> real firing / target-acquisition range in tiles
//   sight     -> projectile lifetime (Volley.intensity limit), not vision
//   vision    -> fog-of-war reveal radius (World.updateFogOfWar)
//   moveFactor-> height the projectile's z converges to (WorldSimulator:312)
//   speed     -> movement step per second (== 0 means immobile)
//   reload    -> seconds between shots; salvo -> rounds before resupply (0 = unlimited)
//   ammo      -> null means unarmed; Ammo.Bullets is 0, so never use truthiness
// Real damage is DAMAGE[targetId][attackerId], see damageAgainst().
// Fields: id,key,code,name,cost,building,layer,domain,size,moveFactor,speed,
//         flyHeight,requiresFacing,ammo,damage,range,salvo,reload,
//         isGeneral,canCapture,capturable,canRepair,truck,vision,rangeTiles,sight,
//         producedBy[],canProduce[],capacity,canCarryAircraft,
//         noRangeBrake (UnitType.r(), fighter plane only), verticalOffset (derived)
const UNIT_TYPES = [
  { id: 0, key: 'GENERAL', code: 'H', name: 'General', cost: 500, building: false, layer: Layer.Base, domain: Domain.Ground, size: 0.34, moveFactor: 0.17, speed: 0.34, flyHeight: 0, requiresFacing: false, ammo: Ammo.Bullets, damage: 0.2, range: 0.2, salvo: 0, reload: 1.0, isGeneral: true, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 2, rangeTiles: 2, sight: 4, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false },
  { id: 1, key: 'HUMVEE', code: 'G', name: 'Humvee', cost: 100, building: false, layer: Layer.Base, domain: Domain.Ground, size: 0.36, moveFactor: 0.17, speed: 0.34, flyHeight: 0, requiresFacing: false, ammo: Ammo.Bullets, damage: 0.2, range: 0.2, salvo: 0, reload: 1.0, isGeneral: false, canCapture: true, capturable: false, canRepair: false, truck: false, vision: 1, rangeTiles: 2, sight: 4, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false },
  { id: 2, key: 'BATTLE_TANK', code: 'I', name: 'Battle Tank', cost: 150, building: false, layer: Layer.Base, domain: Domain.Ground, size: 0.37, moveFactor: 0.17, speed: 0.21, flyHeight: 0, requiresFacing: true, ammo: Ammo.Shell, damage: 0.15, range: 0.35, salvo: 0, reload: 1.2, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 1, rangeTiles: 3, sight: 4, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false },
  { id: 3, key: 'ARTILLERY', code: 'K', name: 'Artillery', cost: 200, building: false, layer: Layer.Base, domain: Domain.Ground, size: 0.37, moveFactor: 0.17, speed: 0.18, flyHeight: 0, requiresFacing: true, ammo: Ammo.Cannonball, damage: 0.25, range: 0.7, salvo: 0, reload: 2.6, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 2, rangeTiles: 4, sight: 8, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false },
  { id: 4, key: 'MISSILE_TANK', code: 'L', name: 'Missile Tank', cost: 150, building: false, layer: Layer.Base, domain: Domain.Ground, size: 0.37, moveFactor: 0.17, speed: 0.19, flyHeight: 0, requiresFacing: true, ammo: Ammo.Missile, damage: 0.2, range: 0.25, salvo: 0, reload: 1.8, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 3, rangeTiles: 4, sight: 12, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false },
  { id: 5, key: '4X4', code: '4', name: '4x4', cost: 80, building: false, layer: Layer.Base, domain: Domain.Ground, size: 0.33, moveFactor: 0.17, speed: 0.3, flyHeight: 0, requiresFacing: false, ammo: Ammo.Bullets, damage: 0.2, range: 0.2, salvo: 0, reload: 1.0, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 1, rangeTiles: 2, sight: 3, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false },
  { id: 6, key: 'MECHANIC', code: 'E', name: 'Mechanic', cost: 300, building: false, layer: Layer.Base, domain: Domain.Ground, size: 0.36, moveFactor: 0.17, speed: 0.22, flyHeight: 0, requiresFacing: false, ammo: null, damage: 0, range: 0, salvo: 0, reload: 0, isGeneral: false, canCapture: false, capturable: false, canRepair: true, truck: false, vision: 1, rangeTiles: 0, sight: 0, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false },
  { id: 7, key: 'TRUCK', code: 'F', name: 'Truck', cost: 100, building: false, layer: Layer.Base, domain: Domain.Ground, size: 0.37, moveFactor: 0.17, speed: 0.21, flyHeight: 0, requiresFacing: false, ammo: null, damage: 0, range: 0, salvo: 0, reload: 0, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: true, vision: 1, rangeTiles: 0, sight: 0, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false },
  { id: 8, key: 'FIGHTER_PLANE', code: 'M', name: 'Fighter Plane', cost: 250, building: false, layer: Layer.Upper, domain: Domain.Air, size: 0.2, moveFactor: 1.0, speed: 0.88, flyHeight: 26, requiresFacing: false, ammo: Ammo.Bullets, damage: 0.2, range: 1.0, salvo: 0, reload: 1.2, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 3, rangeTiles: 2, sight: 4, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false, noRangeBrake: true },
  { id: 9, key: 'HELICOPTER', code: 'N', name: 'Helicopter', cost: 300, building: false, layer: Layer.Upper, domain: Domain.Air, size: 0.17, moveFactor: 1.0, speed: 0.5, flyHeight: 22, requiresFacing: false, ammo: Ammo.Missile, damage: 0.2, range: 1.0, salvo: 3, reload: 1.2, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 2, rangeTiles: 2, sight: 6, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false },
  { id: 10, key: 'GUNBOAT', code: 'P', name: 'Gunboat', cost: 200, building: false, layer: Layer.Base, domain: Domain.Water, size: 0.28, moveFactor: 0.11, speed: 0.24, flyHeight: 0, requiresFacing: false, ammo: Ammo.Shell, damage: 0.2, range: 0.1, salvo: 0, reload: 1.2, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 1, rangeTiles: 2, sight: 4, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false },
  { id: 11, key: 'SUBMARINE', code: 'Q', name: 'Submarine', cost: 400, building: false, layer: Layer.Under, domain: Domain.Water, size: 0.21, moveFactor: 0, speed: 0.2, flyHeight: 0, requiresFacing: false, ammo: Ammo.Torpedo, damage: 0.2, range: 0, salvo: 0, reload: 2.0, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 1, rangeTiles: 2, sight: 7, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false },
  { id: 12, key: 'CRUISER', code: 'R', name: 'Cruiser', cost: 550, building: false, layer: Layer.Base, domain: Domain.Water, size: 0.45, moveFactor: 0.11, speed: 0.19, flyHeight: 0, requiresFacing: false, ammo: Ammo.Missile, damage: 0.3, range: 0.2, salvo: 0, reload: 1.8, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 3, rangeTiles: 4, sight: 9, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false },
  { id: 13, key: 'CHINNOOK', code: 'S', name: 'Chinnook', cost: 300, building: false, layer: Layer.Upper, domain: Domain.Air, size: 0.28, moveFactor: 1.0, speed: 0.22, flyHeight: 0, requiresFacing: false, ammo: Ammo.Bullets, damage: 0.2, range: 1.0, salvo: 0, reload: 1.4, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 2, rangeTiles: 2, sight: 4, producedBy: [], canProduce: [0, 1, 2, 3, 4, 6, 7, 5], capacity: 4, canCarryAircraft: false },
  { id: 14, key: 'CARRIER', code: 'T', name: 'Carrier', cost: 600, building: false, layer: Layer.Base, domain: Domain.Water, size: 0.49, moveFactor: 0.11, speed: 0.17, flyHeight: 0, requiresFacing: false, ammo: Ammo.Bullets, damage: 0.2, range: 0.2, salvo: 0, reload: 1.4, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 2, rangeTiles: 2, sight: 4, producedBy: [], canProduce: [8, 9, 13], capacity: 6, canCarryAircraft: true },
  { id: 15, key: 'TRANSPORT', code: 'U', name: 'Transport Ship', cost: 200, building: false, layer: Layer.Base, domain: Domain.Water, size: 0.4, moveFactor: 0.11, speed: 0.18, flyHeight: 0, requiresFacing: false, ammo: Ammo.Bullets, damage: 0.2, range: 0.2, salvo: 0, reload: 1.6, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 1, rangeTiles: 2, sight: 4, producedBy: [], canProduce: [0, 1, 2, 3, 4, 6, 7, 5], capacity: 4, canCarryAircraft: false },
  { id: 16, key: 'HOVERCRAFT', code: 'V', name: 'Hovercraft', cost: 2000, building: false, layer: Layer.Base, domain: Domain.Amphibian, size: 0.49, moveFactor: 0.15, speed: 0.15, flyHeight: 0, requiresFacing: false, ammo: Ammo.Missile, damage: 0.2, range: 0.2, salvo: 0, reload: 0.5, isGeneral: false, canCapture: false, capturable: false, canRepair: false, truck: false, vision: 3, rangeTiles: 4, sight: 6, producedBy: [], canProduce: [0, 1, 2, 3, 4, 6, 7], capacity: 2, canCarryAircraft: false },
  { id: 17, key: 'BASE_STATION', code: 'A', name: 'Base Station', cost: 2000, building: false, layer: Layer.Base, domain: Domain.Ground, size: 0.5, moveFactor: 0.17, speed: 0, flyHeight: 0, requiresFacing: false, ammo: null, damage: 0, range: 0, salvo: 0, reload: 0, isGeneral: false, canCapture: false, capturable: true, canRepair: false, truck: false, vision: 2, rangeTiles: 0, sight: 0, producedBy: [1, 2, 3, 4, 6, 21], canProduce: [0, 1, 2, 3, 4, 6, 7, 5, 21], capacity: 8, canCarryAircraft: false },
  { id: 18, key: 'SHIPYARD', code: 'B', name: 'Shipyard', cost: 2000, building: false, layer: Layer.Base, domain: Domain.Water, size: 0.5, moveFactor: 0.17, speed: 0, flyHeight: 0, requiresFacing: false, ammo: null, damage: 0, range: 0, salvo: 0, reload: 0, isGeneral: false, canCapture: false, capturable: true, canRepair: false, truck: false, vision: 2, rangeTiles: 0, sight: 0, producedBy: [10, 11, 15, 12, 14], canProduce: [10, 11, 15, 12, 14], capacity: 8, canCarryAircraft: false },
  { id: 19, key: 'AIRFIELD', code: 'C', name: 'Airfield', cost: 2000, building: false, layer: Layer.Base, domain: Domain.Ground, size: 0.5, moveFactor: 0.17, speed: 0, flyHeight: 0, requiresFacing: false, ammo: null, damage: 0, range: 0, salvo: 0, reload: 0, isGeneral: false, canCapture: false, capturable: true, canRepair: false, truck: false, vision: 3, rangeTiles: 0, sight: 0, producedBy: [8, 9, 13], canProduce: [8, 9, 13], capacity: 8, canCarryAircraft: true },
  { id: 20, key: 'OILFIELD', code: 'O', name: 'Oil Field', cost: 2000, building: true, layer: Layer.Base, domain: Domain.Ground, size: 0.5, moveFactor: 0.17, speed: 0, flyHeight: 0, requiresFacing: false, ammo: null, damage: 0, range: 0, salvo: 0, reload: 0, isGeneral: false, canCapture: false, capturable: true, canRepair: false, truck: false, vision: 2, rangeTiles: 0, sight: 0, producedBy: [5], canProduce: [5], capacity: 8, canCarryAircraft: false },
  { id: 21, key: 'INFANTRY', code: 'D', name: 'Infantry', cost: 60, building: false, layer: Layer.Base, domain: Domain.Ground, size: 0.18, moveFactor: 0.17, speed: 0.17, flyHeight: 0, requiresFacing: false, ammo: Ammo.Bullets, damage: 0.2, range: 0.2, salvo: 0, reload: 1.0, isGeneral: false, canCapture: true, capturable: false, canRepair: false, truck: false, vision: 1, rangeTiles: 2, sight: 4, producedBy: [], canProduce: [], capacity: 0, canCarryAircraft: false },
];

// UnitType.initialize(): verticalOffset is derived from the flying unit's speed
// and the speed of its fastest producer (carrier / airfield). The auto-acquire
// patrol radius in WorldSimulator is (int)(flyHeight - verticalOffset).
for (const t of UNIT_TYPES) {
  if (t.flyHeight === 0) { t.verticalOffset = 0; continue; }
  let producerSpeed = 0;
  for (const p of UNIT_TYPES) {
    if (p.canProduce.indexOf(t.id) >= 0 && p.speed > producerSpeed) producerSpeed = p.speed;
  }
  t.verticalOffset = (t.speed + producerSpeed) / (2 * t.speed) * t.flyHeight + 0.04;
}

// Damage matrix indexed [targetId][attackerId]. Sparse rows expanded from
// DsfRuleset.java lines 86-408 plus the infantry patch (lines 423-479).
const _m = [
  { 0: 20, 1: 100, 2: 120, 3: 100, 4: 10, 5: 80, 6: 10, 8: 20, 9: 100, 10: 10, 12: 100, 13: 10, 14: 40, 15: 10, 16: 200, 21: 60 },
  { 0: 20, 1: 200, 2: 220, 3: 100, 4: 10, 5: 80, 6: 10, 8: 20, 9: 250, 10: 20, 12: 150, 13: 10, 14: 40, 15: 10, 16: 200, 21: 50 },
  { 0: 20, 1: 80, 2: 200, 3: 80, 4: 10, 5: 60, 6: 10, 8: 20, 9: 260, 10: 20, 12: 200, 13: 10, 14: 40, 15: 10, 16: 200, 21: 10 },
  { 0: 20, 1: 80, 2: 220, 3: 100, 4: 10, 5: 60, 6: 10, 8: 20, 9: 260, 10: 20, 12: 100, 13: 10, 14: 40, 15: 10, 16: 200, 21: 20 },
  { 0: 20, 1: 100, 2: 430, 3: 200, 4: 10, 5: 80, 6: 10, 8: 90, 9: 30, 10: 20, 12: 200, 13: 10, 14: 40, 15: 10, 16: 200, 21: 10 },
  { 0: 20, 1: 200, 2: 250, 3: 200, 4: 10, 5: 60, 6: 10, 8: 40, 9: 260, 10: 30, 12: 200, 13: 10, 14: 60, 15: 10, 16: 200, 21: 40 },
  { 0: 20, 1: 100, 2: 100, 3: 100, 4: 10, 5: 60, 6: 10, 8: 20, 9: 100, 10: 20, 12: 100, 13: 10, 14: 40, 15: 10, 16: 200, 21: 20 },
  { 0: 10, 1: 50, 2: 50, 3: 50, 4: 5, 5: 20, 6: 5, 8: 5, 9: 40, 10: 10, 12: 50, 13: 5, 14: 10, 15: 5, 16: 50, 21: 30 },
  { 0: 20, 1: 50, 4: 350, 5: 30, 6: 10, 8: 100, 9: 10, 12: 150, 13: 10, 14: 40, 15: 10, 16: 150, 21: 5 },
  { 0: 20, 1: 50, 4: 450, 5: 30, 6: 10, 8: 200, 9: 250, 12: 150, 13: 10, 14: 40, 15: 10, 16: 150, 21: 10 },
  { 0: 20, 1: 40, 2: 45, 3: 90, 4: 10, 5: 20, 6: 10, 8: 20, 9: 100, 10: 150, 11: 50, 12: 400, 13: 10, 14: 40, 15: 10, 16: 200, 21: 10 },
  { 10: 370, 11: 200, 12: 20, 14: 40, 21: 0 },
  { 0: 20, 1: 20, 2: 25, 3: 45, 4: 10, 5: 10, 6: 10, 8: 20, 9: 20, 10: 20, 11: 200, 12: 100, 13: 10, 14: 40, 15: 10, 16: 200, 21: 5 },
  { 0: 20, 1: 40, 4: 190, 5: 30, 6: 10, 8: 50, 9: 50, 12: 50, 13: 50, 14: 40, 15: 10, 16: 200, 21: 5 },
  { 0: 20, 1: 20, 2: 25, 3: 50, 4: 10, 5: 10, 6: 10, 8: 20, 9: 50, 10: 50, 11: 200, 12: 140, 13: 10, 14: 40, 15: 10, 16: 200, 21: 5 },
  { 0: 20, 1: 30, 2: 35, 3: 90, 4: 10, 5: 10, 6: 10, 8: 20, 9: 250, 10: 150, 11: 200, 12: 250, 13: 10, 14: 40, 15: 50, 16: 200, 21: 5 },
  { 0: 8, 1: 20, 2: 35, 3: 30, 4: 5, 5: 3, 6: 2, 8: 8, 9: 20, 10: 5, 11: 40, 12: 30, 13: 2, 14: 6, 15: 2, 16: 50, 21: 10 },
  { 1: 50, 2: 150, 3: 50, 4: 10, 5: 10, 6: 10, 9: 70, 10: 15, 12: 50, 16: 100, 21: 60 },
  { 1: 50, 2: 150, 3: 50, 4: 10, 5: 10, 6: 10, 9: 70, 10: 15, 12: 50, 16: 100, 21: 20 },
  { 1: 50, 2: 150, 3: 50, 4: 10, 5: 10, 6: 10, 9: 70, 10: 15, 12: 50, 16: 100, 21: 20 },
  { 1: 50, 2: 150, 3: 50, 4: 10, 5: 10, 6: 10, 9: 70, 12: 50, 16: 100, 21: 20 },
  { 0: 20, 1: 60, 2: 100, 3: 80, 4: 10, 5: 50, 6: 10, 7: 0, 8: 20, 9: 80, 10: 20, 11: 0, 12: 60, 13: 10, 14: 30, 15: 10, 16: 80 },
];
const DAMAGE = _m.map((row) => {
  const arr = new Array(22).fill(0);
  for (const k in row) arr[k] = row[k];
  return arr;
});
function damageAgainst(targetId, attackerId) { return DAMAGE[targetId][attackerId]; }

// Terrain types (DSF). code is the char used in .world sites.
const TERRAIN = [
  { id: 0, key: 'FLORA', code: 'X', variants: 7, land: true },
  { id: 1, key: 'FLORA_BEACH', code: 'x', variants: 7, land: true },
  { id: 2, key: 'FARMLAND', code: 'F', variants: 2, land: true },
  { id: 3, key: 'BUILDINGS', code: 'B', variants: 7, land: true },
  { id: 4, key: 'BUILDINGS_DESTROYED', code: 'Y', variants: 4, land: true },
  { id: 5, key: 'MOSQUE', code: 'R', variants: 2, land: true },
  { id: 6, key: 'BRIDGE', code: 'G', variants: 2, land: true },
  { id: 7, key: 'CLIFF', code: 'C', variants: 1, land: true },
  { id: 8, key: 'OASIS', code: 'S', variants: 1, land: true },
  { id: 9, key: 'WAREHOUSE', code: 'W', variants: 6, land: true },
  { id: 10, key: 'MOUNTAIN', code: 'M', variants: 7, land: true },
  { id: 11, key: 'RAVINE', code: 'N', variants: 8, land: true },
];
const TERRAIN_BY_CODE = {};
TERRAIN.forEach((t) => { TERRAIN_BY_CODE[t.code] = t; });

const SLOT_LIMIT = 24;       // UnitType.getSlotLimit()
const HEALTH_SCALE = 1000;   // UnitType.getHealthScale()
const PRODUCTION_STEP = SLOT_LIMIT / 5; // 4 per 0.2s
const INCOME_PERIOD = 80;    // seconds

module.exports = {
  Domain, Layer, Ammo, DIRECTIONS, directionFromAngle, ID, CODE_TO_ID,
  UNIT_TYPES, DAMAGE, damageAgainst, TERRAIN, TERRAIN_BY_CODE, AMMO, MAX_SUB_PROJECTILES,
  SLOT_LIMIT, HEALTH_SCALE, PRODUCTION_STEP, INCOME_PERIOD,
};
