# Save format

## Container
A `.CivBeyondSwordSave` file has three parts:
1. **Uncompressed**: GameHeader, then CvInitCore. GameHeader is: uint32 version (300–399 for BtS), RequiredMod,
   ModMd5, uint32 checksum dword, LockModifiedAssetsText, four LMA MD5 strings (each string: uint32 length + bytes),
   then uint32 `CvInitCoreMd5Size`. The header length changes with these strings (Lock Modified Assets saves are longer).
2. **Compressed**: one zlib stream in chunks. Each chunk is a uint32 length and that many bytes; a zero length ends
   the list. The first chunk length is at `end of CvInitCoreMd5Size + 4 + CvInitCoreMd5Size`. The stream is flushed
   without a final deflate block, so the chunk list, not zlib, marks its end.
3. **Footer**: undocumented bytes, one checksum byte, then the MD5 checksum string.

`src/civ4save.js` joins the chunks, inflates them, and builds one buffer: header, 4 zero bytes, inflated data, footer.
The schema reads the 4 zero bytes as `CvGameAI.Pad`. Checked on 12 real saves: each parses to its last byte.

## Schema
`src/BTS.schema` describes every field in read order (the SDK's `read()` functions). Array sizes come from the game
XML: `NUM_<NAME>_TYPES` is the number of entries in the XML file the schema imports for `<Name>Types`. The XML loads
the way the game loads it: a file in `Beyond the Sword/Assets/XML` masks the same path in `Warlords`, which masks
the base game's `Assets/XML` (c4lib `doc/XML Loading Algorithm.txt`).

Enum values are range-checked; a value out of range means the parse is misaligned. `PlayerTypes` and `TeamTypes`
are the slots 0 to MAX_PLAYERS−1 and MAX_TEAMS−1. `PlayerVoteTypes` also takes 0 to MAX_TEAMS−1: a team vote stores
the team (`CvGame.cpp`, `isTeamVote`).

Corrections to c4lib's schema (each checked against the 3.19 SDK):
- `CvGameRecord.MapName` is `string_type` (`CvString m_szMapName`, `CvStatistics.h`); c4lib has `string`.
- `PlotExtraYield.ExtraYield` is `int32` (`CvStructs.cpp`, `PlotExtraYield::read`); c4lib has `int32_YieldTypes`.
- `PlayerVoteData.ID` is `int32`, a vote id (`CvPlayer::getVote(int iId)`); c4lib has `enum32_PlayerTypes`. The Gandhi
  save holds 114688 there.

## Stored units
The SDK keeps these city values × 100: `CommerceRate` (`getCommerceRateTimes100`), `Maintenance`
(`getMaintenanceTimes100`), `Culture` (`getCultureTimes100`). `BaseYieldRate` is plain. Default city names are
`TXT_KEY_…` keys into the text XML; renamed cities store the name.

## Test saves
From c4lib's `test/data/saves` (8) and civ4save's `tests/saves` (6). `not-a-real` is a 9-byte junk file. The survivor
save needs civ4save's `custom_xml/AiSurvivorBuildingInfos.xml` (158 buildings, no Apostolic Palace).
