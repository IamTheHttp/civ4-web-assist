// Parse saves with the schema and report how far each one got.
// Usage: node tests/parse.js [--game <install root>] [--override rel=file] [--lenient] [--dump <path.in.tree>] <save>...
// --override <path relative to Assets/XML>=<file> puts one file in a CustomAssets layer above the game's.
// The install root holds the three XML folders: a Steam install ("Assets", "Warlords/Assets",
// "Beyond the Sword/Assets") or the local-data/game layout ("Civ4", "Warlords", "BtS").
const fs = require('fs');
const path = require('path');
const Civ4Save = require('../src/civ4save.js');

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

async function main() {
  const args = process.argv.slice(2);
  let game = path.join(__dirname, '..', 'local-data', 'game'), lenient = false, dump = null;
  const overrides = new Map();
  const saves = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--game') game = args[++i];
    else if (args[i] === '--lenient') lenient = true;
    else if (args[i] === '--override') {
      const [rel, file] = args[++i].split('=');
      overrides.set(rel.toLowerCase(), () => fs.readFileSync(file, 'latin1'));
    }
    else if (args[i] === '--dump') dump = args[++i];
    else saves.push(args[i]);
  }
  const schema = fs.readFileSync(path.join(__dirname, '..', 'src', 'BTS.schema'), 'utf8');
  const layers = layersFor(game);
  if (overrides.size) layers.unshift({ name: 'CustomAssets', files: overrides });
  let failed = 0;
  for (const f of saves) {
    const name = path.basename(f);
    const t = Date.now();
    try {
      const r = await Civ4Save.parseSave(schema, new Uint8Array(fs.readFileSync(f)), layers, { strictEnums: !lenient });
      const left = r.length - r.consumed;
      const ok = left === 0;
      if (!ok) failed++;
      console.log(`${ok ? 'OK  ' : 'LEFT'} ${name}: ${r.consumed}/${r.length} bytes, ${Date.now() - t} ms` +
        (r.warnings.length ? `, ${r.warnings.length} enum warnings: ${r.warnings[0]}` : ''));
      if (dump) {
        let v = r.tree;
        for (const k of dump.split('.')) v = v[k];
        console.log(JSON.stringify(v, null, 1).slice(0, 4000));
      }
    } catch (e) {
      failed++;
      console.log(`FAIL ${name}: ${e.message}`);
    }
  }
  process.exit(failed ? 1 : 0);
}
main();
