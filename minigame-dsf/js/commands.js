// Command ids transcribed from com.desertstormfront.command.GameCommand.commandClasses.
// The list order is the byte index used by both the Java binary protocol and the
// WebSocket JSON transport, so it must never be reordered.
const COMMAND_NAMES = Object.freeze([
  'ToggleHostedAutoCommand',
  'ToggleHostedAutoGroupCommand',
  'SetAutoCommand',
  'BuildUnitCommand',
  'CancelBuildCommand',
  'AttackUnitCommand',
  'AttackGroundCommand',
  'SetRallyPointCommand',
  'RepairCommand',
  'RepairUnitsCommand',
  'FormSquadCommand',
  'AssignSquadCommand',
  'StopCommand',
  'StopUnitsCommand',
  'TargetUnitUnitsCommand',
  'MoveFormationCommand',
  'TargetUnitCommand',
  'MoveToCommand',
  'ClearRallyPointCommand',
  'LeaveSquadCommand',
  'LeaveSquadUnitsCommand',
]);

const COMMAND_IDS = Object.freeze(COMMAND_NAMES.reduce((map, name, id) => {
  map[name] = id;
  return map;
}, {}));

function commandName(id) {
  return COMMAND_NAMES[id] || null;
}

function encodeCommand(command) {
  if (!command || typeof command.type !== 'string' || !(command.type in COMMAND_IDS)) {
    throw new Error('unknown command type: ' + (command && command.type));
  }
  const out = { id: COMMAND_IDS[command.type] };
  for (const key of Object.keys(command)) {
    if (key !== 'type' && key !== 'id') out[key] = command[key];
  }
  return out;
}

function decodeCommand(frame) {
  if (!frame || typeof frame.id !== 'number' || !COMMAND_NAMES[frame.id]) {
    throw new Error('unknown command id: ' + (frame && frame.id));
  }
  const out = { type: COMMAND_NAMES[frame.id] };
  for (const key of Object.keys(frame)) {
    if (key !== 'id' && key !== 'type') out[key] = frame[key];
  }
  return out;
}

module.exports = { COMMAND_NAMES, COMMAND_IDS, commandName, encodeCommand, decodeCommand };
