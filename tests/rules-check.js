// Checks the happiness rule against what each save records: a city's citizens are workers, specialists or angry
// (CvCity::visiblePopulation), so pop - working - specialists should equal the computed angry citizens.
// Usage: node tests/rules-check.js [--game <dir>] [--verbose] <save>...
const fs = require('fs');
const path = require('path');
const Civ4Save = require('../src/civ4save.js');
const Rules = require('../src/rules.js');
const { layersFor } = require('./layers.js');

(async () => {
  const args = process.argv.slice(2);
  let game = path.join(__dirname, '..', 'local-data', 'game'), verbose = false;
  const saves = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--game') game = args[++i];
    else if (args[i] === '--verbose') verbose = true;
    else saves.push(args[i]);
  }
  const schema = fs.readFileSync(path.join(__dirname, '..', 'src', 'BTS.schema'), 'utf8');
  const layers = layersFor(game);
  let total = 0, match = 0, idle = 0, totalA = 0, matchA = 0;
  for (const f of saves) {
    let r;
    try { r = await Civ4Save.parseSave(schema, new Uint8Array(fs.readFileSync(f)), layers, {}); } catch (e) { continue; }
    const model = await Rules.build(r);
    let t = 0, m = 0, angryCities = 0, tA = 0, mA = 0;
    model.players.forEach((cities, owner) => {
      (cities || []).forEach((x) => {
        const c = x.city;
        if (c.Population === 0) return;
        // Free specialists (CvCity::totalFreeSpecialists, without the per-improvement ones) use no citizen.
        const P = r.tree.CvPlayerAI[owner].CvPlayer;
        const area = r.tree.CvMap.Areas.Data.find((a) => a.ID === r.tree.CvMap.MapPlots[c.Y * r.tree.CvMap.GridWidth + c.X].Area);
        const free = c.FreeSpecialist + (area ? area.FreeSpecialist[owner] : 0) + P.FreeSpecialist;
        const recorded = c.Population - c.WorkingPopulation - Math.max(0, c.SpecialistPopulation - free);
        t++;
        if (recorded === x.angry) m++;
        if (x.angry > 0 || recorded > 1) { tA++; if (recorded === x.angry) mA++; }
        else if (recorded > x.angry && x.angry === 0) idle++;
        if (x.angry > 0) angryCities++;
        if (verbose && recorded !== x.angry) {
          console.log(`  p${owner} ${c.Name}: pop ${c.Population} work ${c.WorkingPopulation} spec ${c.SpecialistPopulation}` +
            ` → recorded ${recorded}, computed angry ${x.angry} (happy ${x.happy}, unhappy ${x.unhappy})`);
        }
      });
    });
    total += t; match += m;
    console.log(`${path.basename(f)}: ${m}/${t} cities match; angry or 2+ unassigned: ${mA}/${tA}`);
    totalA += tA; matchA += mA;
  }
  console.log(`ALL: ${match}/${total} match; cities with angry citizens or 2+ unassigned: ${matchA}/${totalA}`);
})();
