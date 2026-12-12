// Golden parity gate for generated map, i18n and command index data.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const map = require('../maps/skirmish001.js');
const messages = require('../js/i18n.js');
const { COMMAND_NAMES, encodeCommand, decodeCommand } = require('../js/commands.js');

const root = path.join(__dirname, '..', '..');
function source(relative) {
  const deployed = path.join('D:/desertstormfront', relative);
  if (fs.existsSync(deployed)) return deployed;
  const local = path.join(root, relative);
  if (fs.existsSync(local)) return local;
  throw new Error('source not found: ' + relative);
}

function parseProperties(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.charAt(0) === '#' || line.charAt(0) === '!') continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    value = value.replace(/\\u([0-9a-fA-F]{4})/g, (m, hex) => String.fromCharCode(parseInt(hex, 16)));
    value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t');
    value = value.replace(/\\:/g, ':').replace(/\\=/g, '=').replace(/\\\\/g, '\\');
    out[key] = value;
  }
  return out;
}

function parseJavaCommandNames(src) {
  const match = src.match(/Arrays\.asList\(([^;]*?)\);/);
  assert.ok(match, 'GameCommand.java must declare commandClasses with Arrays.asList');
  return match[1].split(',').map(s => s.trim().replace(/\.class$/, '')).filter(Boolean);
}

const worldSource = fs.readFileSync(source('data/config_dsf/skirmish_001.world'), 'latin1');
const worldLines = worldSource.split(/\r?\n/);
assert.deepStrictEqual(map.lines, worldLines, 'maps/skirmish001.js must match the official .world source line-for-line');

const properties = fs.readFileSync(source('data/shared/MessagesBundle_zh.properties'), 'utf8');
const expectedMessages = parseProperties(properties);
const expectedKeys = Object.keys(expectedMessages).sort();
const actualKeys = Object.keys(messages).sort();
assert.deepStrictEqual(actualKeys, expectedKeys, 'js/i18n.js keys must match MessagesBundle_zh.properties');
let messageMismatches = 0;
for (const key of expectedKeys) {
  if (messages[key] !== expectedMessages[key]) {
    if (messageMismatches < 10) console.error(`i18n mismatch ${key}: ${JSON.stringify(messages[key])} != ${JSON.stringify(expectedMessages[key])}`);
    messageMismatches++;
  }
}
assert.strictEqual(messageMismatches, 0, `i18n value mismatches: ${messageMismatches}`);

const javaCommandSrc = fs.readFileSync(path.join(root, 'src', 'com', 'desertstormfront', 'command', 'GameCommand.java'), 'utf8');
const javaCommands = parseJavaCommandNames(javaCommandSrc);
assert.deepStrictEqual([...COMMAND_NAMES], javaCommands, 'JS command ids must match Java commandClasses order');
assert.strictEqual(COMMAND_NAMES.length, 21, 'Retail GameCommand must contain 21 commands');
for (const name of COMMAND_NAMES) {
  const decoded = decodeCommand(encodeCommand({ type: name, unit: 7 }));
  assert.strictEqual(decoded.type, name, `${name} JSON round-trip must preserve type`);
  assert.strictEqual(decoded.unit, 7, `${name} JSON round-trip must preserve fields`);
}

console.log('PARITY_OK map lines', worldLines.length, 'i18n', expectedKeys.length, 'commands', COMMAND_NAMES.length);
