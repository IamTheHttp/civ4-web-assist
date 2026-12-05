# Civ4 Empire Viewer

Offline single-file HTML viewer for Civilization IV: Beyond the Sword saves, built like the Civ3 viewer in
`../civ3-web-assist` (same player, same workflow and preferences: read its `docs/learnings/player-preferences.md`).
Save layout and parser notes: `docs/SAVE_FORMAT.md`.

## The player and the setup
- Plays **Beyond the Sword 3.19, Steam version**, no mods.
- Saves and game XML go in `local-data/` (gitignored). Never commit game files or saves.

## Rules
- **Verify, don't guess.** Check every formula and field against real saves; report what is verified and what is
  inferred. The player dislikes made-up facts and asks for references.
- Game rules come from the 3.19 SDK source (`CvGameCoreDLL`, e.g. github.com/f1rpo/Civ4CE `BtS/CvGameCoreDLL`, the
  official 3.19 commit). Cite the file and function for each formula.
- `index.html` is a build output of `build.py`. Edit `src/`, then rebuild, and commit both.
- `src/BTS.schema` differs from c4lib's upstream file only by the corrections in `docs/SAVE_FORMAT.md`; list any new
  correction there with its SDK reference.

## Verified
- 12 real saves parse to their last byte with strict enum range checks (`node tests/parse.js`).
- Happiness (`src/rules.js`, `CvCity::happyLevel`/`unhappyLevel`): angry citizens = pop − working − specialists
  (free specialists use no citizen) in **36/36** cities with angry citizens, all players, all saves
  (`node tests/rules-check.js`). The other mismatches (32/369) are off by one with 0 angry: a citizen not yet
  assigned after the city grew or shrank.
- The inflate port matches Node's zlib byte for byte on all 13 compressed streams.
- The player loaded the Steam game folder and a save of their own on the GitHub Pages site; the page works.
- Site: https://iamthehttp.github.io/civ4-web-assist/ (GitHub Pages from `main`, root; each push to `main` rebuilds it).

## Open items
- CustomAssets and mod XML: the page has no way to add them (the parser supports extra layers).
- Health, food surplus and turns to grow (`src/rules.js`) are transcribed from the SDK but not checked: the save
  stores no food or health totals. Check them against the city screen.
- The game year from the calendar.
- No browser test suite: Playwright isn't installed on this machine; `tests/page-smoke.js` runs the page's scripts
  with a stub DOM.
