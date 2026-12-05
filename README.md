# Civ4 Empire Viewer

An offline web page for **Civilization IV: Beyond the Sword** (3.19). It reads a save (`.CivBeyondSwordSave`) and the
game's XML files and shows the game, the players and your cities in sortable tables: happiness, health, food
surplus and turns to grow per city, with the game's own rules from the 3.19 SDK.

Everything runs in your browser. The page uploads nothing.

## Use it
Open https://iamthehttp.github.io/civ4-web-assist/ (or `index.html` from a clone), then:
1. **Game folder**: pick the folder that holds `Beyond the Sword` and `Warlords`. On Steam it is
   `steamapps/common/Sid Meier's Civilization IV Beyond the Sword`. The page reads only the XML files in it.
2. **Save**: pick a save from `Documents/My Games/Beyond the Sword/Saves`.
3. Optional, Edge or Chrome: **Watch autosave folder…** and pick `Saves/single/auto`. The newest save loads by itself.

The page keeps the game XML in your browser (IndexedDB), so step 1 is needed only once. It also remembers the
watched folder: after a refresh, **Resume watching** asks for access with one click.

Saves of mods or of games with changed XML in `CustomAssets` don't load yet.

## Develop
- Build: `python3 build.py` inlines the scripts in `src/` and `src/BTS.schema` into `src/template.html` and writes `index.html`.
- Test data goes in `local-data/` (gitignored): the game XML in `local-data/game/{BtS,Warlords,Civ4}/Assets/XML`, saves in
  `local-data/saves/`.
- Parser test: `node tests/parse.js local-data/saves/*.CivBeyondSwordSave` parses each save to its last byte.
  `--override Buildings/CIV4BuildingInfos.xml=<file>` adds a CustomAssets file.
- Happiness check: `node tests/rules-check.js local-data/saves/*.CivBeyondSwordSave` compares the computed angry
  citizens with the citizens the save leaves unassigned.
- Page test without a browser: `node tests/page-smoke.js <game folder> <save>` runs the page's scripts with a stub DOM
  and prints the tables.

The save layout and how the parser reads it: `docs/SAVE_FORMAT.md`.

## Credits
- `src/BTS.schema` is the schema from [c4lib](https://github.com/hankinsohl/c4lib) by David Hankins (MIT license), with
  the corrections listed in `docs/SAVE_FORMAT.md`.
- `src/inflate.js` is a JavaScript port of `puff.c` by Mark Adler (zlib contrib/puff, zlib license).
- Game rules come from the Beyond the Sword 3.19 SDK source that Firaxis released for modding.
- No game files are included. You load your own game folder and saves.

## Disclaimer
Not affiliated with or endorsed by Firaxis Games, 2K or Take-Two Interactive Software. CIV and CIVILIZATION are
registered trademarks of Take-Two Interactive Software, Inc.
