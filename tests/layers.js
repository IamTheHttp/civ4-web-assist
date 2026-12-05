// Builds XML layers (BtS, Warlords, base game) from an install folder for the Node tests.
const fs = require('fs');
const path = require('path');

function walk(dir, base, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else if (/\.xml$/i.test(e.name)) {
      out.set(path.relative(base, p).split(path.sep).join('/').toLowerCase(), () => fs.readFileSync(p, 'latin1'));
    }
  }
  return out;
}

function layersFor(rootDir) {
  const tries = [
    ['BtS', ['Beyond the Sword/Assets/XML', 'BtS/Assets/XML']],
    ['Warlords', ['Warlords/Assets/XML']],
    ['Vanilla', ['Assets/XML', 'Civ4/Assets/XML']],
  ];
  const layers = [];
  for (const [name, cands] of tries) {
    const dir = cands.map((c) => path.join(rootDir, c)).find((d) => fs.existsSync(d));
    if (dir) layers.push({ name, files: walk(dir, dir, new Map()) });
  }
  return layers;
}

module.exports = { layersFor, walk };
