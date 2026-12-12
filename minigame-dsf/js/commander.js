// Command execution ported from com.desertstormfront.command.UnitCommander.
// GameCommand subclasses only deserialize fields and delegate here.
const { UNIT_TYPES, Domain, HEALTH_SCALE, PRODUCTION_STEP, damageAgainst } = require('./data.js');
const { commandName } = require('./commands.js');

function typeOf(unit) { return UNIT_TYPES[unit.typeId]; }
// UnitType.isFlying(): flyHeight != 0. The Chinook (Domain.Air/Layer.Upper but
// flyHeight 0) is a ground-hover transport: commandable while deployed, repairable
// and never subject to the aircraft altitude clamp. Domain alone is not enough.
function isFlying(unit) { return typeOf(unit).flyHeight !== 0; }
function isImmobile(unit) { return typeOf(unit).speed === 0; }
function sameTeam(world, a, b) {
  const pa = world.player(a.owner), pb = world.player(b.owner);
  return pa && pb && pa.team != null && pa.team === pb.team;
}
// Player.isEnemyOf(): different players, with no team or with different teams.
// Neutral (owner -1 == Java's null owner) is never an enemy; it can only be
// captured. Teammates share a team and are never enemies.
function isEnemyOf(world, ownerId, otherOwnerId) {
  const a = world.player(ownerId), b = world.player(otherOwnerId);
  return !!a && !!b && a.id !== b.id && (a.team == null || a.team !== b.team);
}
function enemies(world, a, b) {
  return !!a && !!b && isEnemyOf(world, a.owner, b.owner);
}
function isDeployed(unit) {
  return unit.hostedIn === null || (unit.health >= HEALTH_SCALE && (!isFlying(unit) || unit.progress >= typeOf(unit).flyHeight));
}
function isCommandable(world, player, unit) {
  return !!unit && !world.isDestroyed(unit) && unit.count === 0 && isDeployed(unit)
    && (!isFlying(unit) || unit.hostedIn !== null) && unit.owner === player.id;
}
function canEmbark(host, unit) {
  const ht = typeOf(host);
  return !host || !unit ? false
    : host.hostedIn === null && host.owner === unit.owner
      && (ht.canProduce.indexOf(unit.typeId) >= 0 || host.subUnits.indexOf(unit.id) >= 0)
      && host.subUnits.length < ht.capacity;
}
function canGuard(a, b) {
  return a.owner === b.owner && typeOf(a).domain === typeOf(b).domain
    && !isFlying(a) && !isFlying(b) && !isImmobile(b);
}
function canCaptureUnit(a, b) {
  return a.owner !== b.owner && typeOf(a).canCapture && typeOf(b).capturable;
}
// Unit.canAttackUnit(): hostile, non-neutral, alive, not in the same team,
// visible through the attacker's fog of war, not docked in a host, and the
// damage matrix must allow this attacker to hurt this target type.
function canAttackUnit(world, a, b) {
  return enemies(world, a, b) && !world.isDestroyed(b) && b.hostedIn === null
    && world.isUnitVisible(world.player(a.owner), b)
    && damageAgainst(b.typeId, a.typeId) > 0;
}
function canInteractWith(world, a, b) {
  return canEmbark(b, a) || canGuard(a, b) || canCaptureUnit(a, b) || canAttackUnit(world, a, b);
}

function stopGuarding(unit) {
  unit.guarding = false;
  unit.guardUnitId = null;
  unit.guardX = unit.x;
  unit.guardY = unit.y;
}
function guardPosition(unit, x, y) {
  stopGuarding(unit);
  unit.guarding = true;
  unit.guardX = x;
  unit.guardY = y;
}
function guardUnit(unit, target) {
  stopGuarding(unit);
  unit.guarding = true;
  unit.guardUnitId = target.id;
  unit.guardX = target.x;
  unit.guardY = target.y;
}
function clearRally(unit) { unit.rally = null; }
function setRallyToUnit(unit, target) { unit.rally = { unitId: target.id, x: target.x, y: target.y }; }
function setRallyToPosition(unit, x, y) { unit.rally = { unitId: null, x, y }; }
function setRallyToUnitOrPosition(unit, r) {
  if (r && r.unitId !== null && r.unitId !== undefined) {
    const target = { id: r.unitId, x: r.x, y: r.y };
    setRallyToUnit(unit, target);
  } else {
    setRallyToPosition(unit, r ? r.x : unit.x, r ? r.y : unit.y);
  }
}
function rallyHost(world, unit) {
  const host = unit.hostedIn !== null ? world.unitById(unit.hostedIn) : null;
  if (host) setRallyToUnit(unit, host);
  else setRallyToPosition(unit, unit.x, unit.y);
}

function spiralOffset(index) {
  if (index === 0) return [0, 0];
  let radius = 1.35;
  let ring = 7;
  let n = index - 1;
  while (n >= ring) { n -= ring; ring += 4; radius += 1.35; }
  const angle = n / ring * Math.PI * 2;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
}

function moveUnitToInternal(world, player, unit, x, y, checkOnly) {
  if (!isCommandable(world, player, unit)) return false;
  const dest = world.findReachablePoint(unit, x, y);
  if (!dest) return false;
  let [dx, dy] = dest;
  if (isFlying(unit)) {
    const t = typeOf(unit);
    const dist = Math.hypot(dx - unit.x, dy - unit.y);
    const limit = Math.max(0, t.flyHeight);
    if (dist > limit && dist > 0) {
      dx = unit.x + (dx - unit.x) * limit / dist;
      dy = unit.y + (dy - unit.y) * limit / dist;
    }
  }
  if (checkOnly) return true;
  unit.orderMode = 'guard';
  guardPosition(unit, dx, dy);
  clearRally(unit);
  if (isFlying(unit)) rallyHost(world, unit);
  return true;
}

function moveUnitsTo(world, player, unitIds, x, y) {
  let moved = 0;
  let placed = 0;
  for (const id of unitIds) {
    const unit = world.unitById(id);
    if (!unit || world.isDestroyed(unit)) continue;
    const [ox, oy] = spiralOffset(placed);
    if (moveUnitToInternal(world, player, unit, x + ox, y + oy, true)
      && moveUnitToInternal(world, player, unit, x + ox, y + oy, false)) {
      placed++;
      moved++;
    }
  }
  return moved > 0;
}

function targetUnitInternal(world, player, unit, target, checkOnly) {
  if (!isCommandable(world, player, unit)) return false;
  if (!target || world.isDestroyed(target) || unit === target || unit.hostedIn === target.id) return false;
  if (!canInteractWith(world, unit, target)) return false;
  if (!world.hasPathToUnit(unit, target)) return false;
  if (isFlying(unit)) {
    const t = typeOf(unit);
    const dist = Math.hypot(target.x - unit.x, target.y - unit.y);
    if (dist >= t.flyHeight && !canEmbark(target, unit)) return false;
  }
  if (checkOnly) return true;
  unit.orderMode = 'guard';
  guardUnit(unit, target);
  clearRally(unit);
  return true;
}

function targetUnits(world, player, unitIds, target) {
  if (!target || world.isDestroyed(target) || unitIds.length === 0) return false;
  let any = false;
  let directlyTargeted = 0;
  let formations = 0;
  const tx = target.x, ty = target.y;
  for (const id of unitIds) {
    const unit = world.unitById(id);
    if (!unit || world.isDestroyed(unit)) continue;
    if (canEmbark(target, unit) && targetUnitInternal(world, player, unit, target, true)
      && targetUnitInternal(world, player, unit, target, false)) {
      any = true;
    } else if (directlyTargeted < 3 && targetUnitInternal(world, player, unit, target, true)
      && targetUnitInternal(world, player, unit, target, false)) {
      directlyTargeted++;
      if (formations === 0) formations = 1;
      any = true;
    } else {
      const [ox, oy] = spiralOffset(formations);
      if (moveUnitToInternal(world, player, unit, tx + ox, ty + oy, true)
        && moveUnitToInternal(world, player, unit, tx + ox, ty + oy, false)) {
        formations++;
        any = true;
      }
    }
  }
  return any;
}

function attackMoveInternal(world, player, unit, x, y, checkOnly) {
  if (!moveUnitToInternal(world, player, unit, x, y, checkOnly)) return false;
  if (!checkOnly) {
    unit.orderMode = 'rally';
    rallyHost(world, unit);
  }
  return true;
}

function attackUnitInternal(world, player, unit, target, checkOnly) {
  if (!unit || world.isDestroyed(unit) || !target || world.isDestroyed(target)) return false;
  if (unit.owner === target.owner && !isImmobile(target)) return false;
  if (!targetUnitInternal(world, player, unit, target, checkOnly)) return false;
  if (!checkOnly) {
    unit.orderMode = 'rally';
    rallyHost(world, unit);
  }
  return true;
}

function canRepair(world, player, unit) {
  return !!unit && !world.isDestroyed(unit) && unit.count === 0 && unit.hostedIn === null
    && unit.owner === player.id && unit.health < HEALTH_SCALE && !isFlying(unit)
    && unit.orderMode !== 'repair'
    && world.units.some(other => canEmbark(other, unit) && world.hasPathToUnit(unit, other));
}

function repairUnit(world, player, unit) {
  if (!canRepair(world, player, unit)) return false;
  let facility = null;
  let best = Infinity;
  for (const other of world.units) {
    if (!canEmbark(other, unit) || !world.hasPathToUnit(unit, other)) continue;
    const d2 = (other.x - unit.x) ** 2 + (other.y - unit.y) ** 2;
    if (d2 < best) { best = d2; facility = other; }
  }
  if (!facility) return false;
  unit.groupId = null;
  if (!targetUnitInternal(world, player, unit, facility, false)) return false;
  unit.orderMode = 'repair';
  return true;
}
function repairUnits(world, player, unitIds) {
  return unitIds.some(id => repairUnit(world, player, world.unitById(id)));
}

function canSetAuto(world, player, unit) {
  return !!unit && !world.isDestroyed(unit) && unit.count === 0
    && unit.owner === player.id && unit.orderMode !== 'auto';
}
function setAuto(world, player, unit) {
  if (!canSetAuto(world, player, unit)) return false;
  unit.orderMode = 'auto';
  if (!isFlying(unit)) {
    stopGuarding(unit);
    clearRally(unit);
  } else if (unit.guardUnitId !== null) {
    const target = world.unitById(unit.guardUnitId);
    if (target && canEmbark(target, unit)) clearRally(unit);
  }
  return true;
}

function canToggleHostedAuto(world, player, unit) {
  return !!unit && !world.isDestroyed(unit) && unit.count === 0
    && unit.owner === player.id && typeOf(unit).canCarryAircraft;
}
function toggleHostedAuto(world, player, unit) {
  if (!canToggleHostedAuto(world, player, unit)) return false;
  const enable = !unit.hostedAuto;
  unit.hostedAuto = enable;
  for (const sid of unit.subUnits) {
    const sub = world.unitById(sid);
    if (!sub || world.isDestroyed(sub)) continue;
    if (enable && sub.orderMode !== 'auto' && sub.count === 0) sub.orderMode = 'auto';
    else if (!enable && sub.orderMode === 'auto') sub.orderMode = 'guard';
  }
  for (const other of world.units) {
    const guardsHost = other.guardUnitId === unit.id;
    const ralliesHost = other.rally && other.rally.unitId === unit.id;
    if (!canEmbark(unit, other) || (!guardsHost && !ralliesHost)) continue;
    if (enable && other.orderMode !== 'auto' && other.count === 0) other.orderMode = 'auto';
    else if (!enable && other.orderMode === 'auto') other.orderMode = 'guard';
  }
  return true;
}
function toggleHostedAutoUnits(world, player, unitIds) {
  const units = unitIds.map(id => world.unitById(id));
  const enable = units.some(u => u && !world.isDestroyed(u) && typeOf(u).canCarryAircraft && !u.hostedAuto);
  let any = false;
  for (const u of units) {
    if (u && canToggleHostedAuto(world, player, u) && u.hostedAuto !== enable
      && toggleHostedAuto(world, player, u)) any = true;
  }
  return any;
}

function canStop(world, player, unit) {
  if (!unit || world.isDestroyed(unit) || unit.count !== 0 || unit.owner !== player.id) return false;
  if (unit.orderMode !== 'auto' && !isDeployed(unit)) return false;
  return unit.orderMode === 'auto' || unit.guarding
    && (!isFlying(unit) || unit.orderMode !== 'guard');
}
function stopUnit(world, player, unit) {
  if (!canStop(world, player, unit)) return false;
  unit.orderMode = 'guard';
  if (!isFlying(unit)) {
    stopGuarding(unit);
    clearRally(unit);
  } else if (unit.guardUnitId !== null) {
    const target = world.unitById(unit.guardUnitId);
    if (target && canEmbark(target, unit)) clearRally(unit);
  }
  return true;
}
function stopUnits(world, player, unitIds) {
  return unitIds.some(id => stopUnit(world, player, world.unitById(id)));
}

function formSquad(world, player, groupId, unitIds) {
  if (groupId === undefined || groupId === null || unitIds.length === 0) return false;
  if (!player.groups) player.groups = [];
  for (const id of player.groups[groupId] || []) {
    const member = world.unitById(id);
    if (member) member.groupId = null;
  }
  player.groups[groupId] = [];
  for (const id of unitIds) {
    const unit = world.unitById(id);
    if (!unit || world.isDestroyed(unit)) continue;
    if (unit.groupId !== null && unit.groupId !== undefined
      && player.groups[unit.groupId]) {
      player.groups[unit.groupId] = player.groups[unit.groupId].filter(x => x !== id);
    }
    unit.groupId = groupId;
    player.groups[groupId].push(id);
  }
  return true;
}
function assignSquad(world, player, unitIds) {
  if (!player.groups) player.groups = [];
  const selected = unitIds.map(id => world.unitById(id)).filter(u => u && !world.isDestroyed(u));
  if (selected.length === 0) return false;
  for (const group of player.groups) {
    if (!group || group.length === 0) continue;
    if (group.every(id => unitIds.indexOf(id) >= 0)) {
      return formSquad(world, player, player.groups.indexOf(group), unitIds);
    }
  }
  const empty = player.groups.findIndex(group => !group || group.length === 0);
  if (empty < 0) {
    player.groups.push([]);
    return formSquad(world, player, player.groups.length - 1, unitIds);
  }
  return formSquad(world, player, empty, unitIds);
}
function leaveSquad(world, player, unit) {
  if (!unit || unit.groupId === null || unit.groupId === undefined) return false;
  const group = player.groups && player.groups[unit.groupId];
  if (group) player.groups[unit.groupId] = group.filter(id => id !== unit.id);
  unit.groupId = null;
  return true;
}
function leaveSquadUnits(world, player, unitIds) {
  return unitIds.some(id => leaveSquad(world, player, world.unitById(id)));
}

function canSetRallyPoint(world, player, unit, x, y) {
  if (!unit || world.isDestroyed(unit) || unit.owner !== player.id || !isImmobile(unit)) return false;
  const producedBy = typeOf(unit).canProduce;
  if (!producedBy.length) return false;
  return world.grid.canDomainEnter(UNIT_TYPES[producedBy[0]].domain, Math.floor(x), Math.floor(y));
}
function setRallyPoint(world, player, unit, x, y) {
  if (!canSetRallyPoint(world, player, unit, x, y)) return false;
  unit.hasMoveTarget = true;
  unit.moveX = x;
  unit.moveY = y;
  return true;
}
function clearRallyPoint(world, player, unit) {
  if (!unit || world.isDestroyed(unit) || unit.owner !== player.id || !isImmobile(unit)) return false;
  unit.hasMoveTarget = false;
  unit.moveX = 0;
  unit.moveY = 0;
  return true;
}

function buildUnit(world, player, unit, typeId) {
  if (!unit || world.isDestroyed(unit) || unit.owner !== player.id) return false;
  const ut = UNIT_TYPES[typeId];
  const ht = typeOf(unit);
  if (!ut || player.resources < ut.cost) return false;
  if (ht.producedBy.indexOf(typeId) < 0) return false;
  if (unit.subUnits.length >= ht.capacity) return false;
  const id = world.buildUnit(unit.id, typeId);
  return typeof id === 'number' ? id > 0 : !!id;
}
function cancelBuild(world, player, unit) {
  if (!unit || world.isDestroyed(unit) || unit.owner !== player.id) return false;
  if (unit.count <= 0 || unit.count !== UNIT_TYPES[unit.typeId].cost) return false;
  player.resources += UNIT_TYPES[unit.typeId].cost;
  const host = unit.hostedIn !== null ? world.unitById(unit.hostedIn) : null;
  if (host) host.subUnits = host.subUnits.filter(id => id !== unit.id);
  world.units = world.units.filter(u => u !== unit);
  return true;
}

function applyCommand(world, frame) {
  const type = typeof frame.type === 'string' ? frame.type
    : typeof frame.id === 'number' ? commandName(frame.id) : null;
  if (!type) return false;
  const player = world.player(frame.playerId);
  if (!player) return false;
  const unit = world.unitById(frame.unitId);
  const target = world.unitById(frame.targetUnitId);
  switch (type) {
    case 'ToggleHostedAutoCommand': return toggleHostedAuto(world, player, unit);
    case 'ToggleHostedAutoGroupCommand': return toggleHostedAutoUnits(world, player, frame.unitIds);
    case 'SetAutoCommand': return setAuto(world, player, unit);
    case 'BuildUnitCommand': return buildUnit(world, player, unit, frame.unitTypeId);
    case 'CancelBuildCommand': return cancelBuild(world, player, unit);
    case 'AttackUnitCommand': return attackUnitInternal(world, player, unit, target, false);
    case 'AttackGroundCommand': return attackMoveInternal(world, player, unit, frame.targetX, frame.targetY, false);
    case 'SetRallyPointCommand': return setRallyPoint(world, player, unit, frame.rallyX, frame.rallyY);
    case 'RepairCommand': return repairUnit(world, player, unit);
    case 'RepairUnitsCommand': return repairUnits(world, player, frame.unitIds);
    // Retail command classes cross-call these two methods; keep the same dispatch.
    case 'FormSquadCommand': return assignSquad(world, player, frame.unitIds);
    case 'AssignSquadCommand': return formSquad(world, player, frame.groupId, frame.unitIds);
    case 'StopCommand': return stopUnit(world, player, unit);
    case 'StopUnitsCommand': return stopUnits(world, player, frame.unitIds);
    case 'TargetUnitUnitsCommand': return targetUnits(world, player, frame.unitIds, target);
    case 'MoveFormationCommand': return moveUnitsTo(world, player, frame.unitIds, frame.targetX, frame.targetY);
    case 'TargetUnitCommand': return targetUnitInternal(world, player, unit, target, false);
    case 'MoveToCommand': return moveUnitToInternal(world, player, unit, frame.targetX, frame.targetY, false);
    case 'ClearRallyPointCommand': return clearRallyPoint(world, player, unit);
    case 'LeaveSquadCommand': return leaveSquad(world, player, unit);
    case 'LeaveSquadUnitsCommand': return leaveSquadUnits(world, player, frame.unitIds);
    default: return false;
  }
}

module.exports = {
  applyCommand, isCommandable, isEnemyOf, sameTeam, canEmbark, canGuard, canCaptureUnit, canAttackUnit,
  moveUnitToInternal, moveUnitsTo, targetUnitInternal, targetUnits, attackUnitInternal,
  attackMoveInternal, canRepair, repairUnit, repairUnits, canSetAuto, setAuto, canStop, toggleHostedAuto,
  toggleHostedAutoUnits, stopUnit, stopUnits, formSquad, assignSquad, leaveSquad,
  leaveSquadUnits, setRallyPoint, clearRallyPoint, buildUnit, cancelBuild,
  guardPosition, guardUnit, stopGuarding, clearRally, setRallyToUnit, setRallyToPosition,
  setRallyToUnitOrPosition,
};
