// Decode the original MessagesBundle_zh.properties into a CommonJS module so
// the mini game can render the same Chinese strings without a properties parser.
const fs = require('fs');
const path = require('path');

const source = process.argv[2] || 'D:/desertstormfront/data/shared/MessagesBundle_zh.properties';
const target = path.join(__dirname, '..', 'js', 'i18n.js');
const text = fs.readFileSync(source, 'utf8');
const messages = {};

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
  messages[key] = value;
}

const out = '// Generated from MessagesBundle_zh.properties by tools/gen-i18n.js. Do not edit by hand.\n'
  + 'module.exports = ' + JSON.stringify(messages, null, 2) + ';\n';
fs.writeFileSync(target, out, 'utf8');
console.log('wrote js/i18n.js', Object.keys(messages).length, 'messages');
