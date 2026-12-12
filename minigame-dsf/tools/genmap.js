// Convert an official .world text map into a JS module exporting an array of lines.
// Usage: node genmap.js <input.world> <output.js> <exportName>
const fs = require('fs');
const [, , input, output, exportName] = process.argv;
if (!input || !output || !exportName) {
  console.error('usage: node genmap.js <input.world> <output.js> <exportName>');
  process.exit(1);
}
const text = fs.readFileSync(input, 'latin1');
const lines = text.split(/\r?\n/);
const body = lines
  .map((l) => JSON.stringify(l))
  .join(',\n  ');
const out = '// Generated from official .world map. Do not edit by hand.\n'
  + 'module.exports = {\n  name: ' + JSON.stringify(exportName) + ',\n  lines: [\n  '
  + body + '\n  ]\n};\n';
fs.writeFileSync(output, out, 'utf8');
console.log('wrote', output, 'lines=', lines.length);
