// Game rules transcribed from the Beyond the Sword 3.19 SDK (CvGameCoreDLL). Each function names its source.
// build(result) takes a parsed save (Civ4Save.parseSave) and returns a model with per-city happiness, health and food.
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const Xml = isNode ? require('./xml.js') : root.Xml;

  const ORDER_TRAIN = 0;
  const YIELD_FOOD = 0;

  // Integer division as C++ does it (truncates toward zero).
  const idiv = (a, b) => Math.trunc(a / b);

  async function loadInfos(env) {
    const rows = async (file, path) => {
      const d = await env.doc(file);
      if (!d) throw new Error(`Missing XML file ${file}`);
      return Xml.select(d.doc, path);
    };
    const int = (el, tag) => parseInt(Xml.childText(el, tag) || '0', 10);
    const bool = (el, tag) => Xml.childText(el, tag) === '1';

    const defines = {};
    for (const file of ['GlobalDefines.xml', 'GlobalDefinesAlt.xml']) {
      const d = await env.doc(file);
      if (!d) continue;
      for (const def of Xml.select(d.doc, 'Civ4Defines/Define')) {
        const iv = Xml.childText(def, 'iDefineIntVal');
        if (iv !== undefined) defines[Xml.childText(def, 'DefineName')] = parseInt(iv, 10);
      }
    }
    const handicaps = (await rows('GameInfo/CIV4HandicapInfo.xml', 'Civ4HandicapInfo/HandicapInfos/HandicapInfo'))
      .map((e) => ({ happy: int(e, 'iHappyBonus'), health: int(e, 'iHealthBonus'), aiGrowth: int(e, 'iAIGrowthPercent'),
        aiPerEra: int(e, 'iAIPerEraModifier') }));
    const speeds = (await rows('GameInfo/CIV4GameSpeedInfo.xml', 'Civ4GameSpeedInfo/GameSpeedInfos/GameSpeedInfo'))
      .map((e) => ({ growth: int(e, 'iGrowthPercent'), hurryAnger: int(e, 'iHurryConscriptAngerPercent') }));
    const eras = (await rows('GameInfo/CIV4EraInfos.xml', 'Civ4EraInfos/EraInfos/EraInfo'))
      .map((e) => ({ growth: int(e, 'iGrowthPercent') }));
    const worlds = (await rows('GameInfo/CIV4WorldInfo.xml', 'Civ4WorldInfo/WorldInfos/WorldInfo'))
      .map((e) => ({ targetCities: int(e, 'iTargetNumCities') }));
    const civicOptions = env.enums.CivicOptionTypes;
    const civics = (await rows('GameInfo/CIV4CivicInfos.xml', 'Civ4CivicInfos/CivicInfos/CivicInfo'))
      .map((e) => ({ option: civicOptions.indexOf(Xml.childText(e, 'CivicOptionType')), anger: int(e, 'iCivicPercentAnger') }));
    const units = (await rows('Units/CIV4UnitInfos.xml', 'Civ4UnitInfos/UnitInfos/UnitInfo'))
      .map((e) => ({ food: bool(e, 'bFood'), military: bool(e, 'bMilitaryProduction') }));
    return { defines, handicaps, speeds, eras, worlds, civics, units };
  }

  async function build(result) {
    const T = result.tree, ic = T.CvInitCore, game = T.CvGameAI.CvGame, map = T.CvMap;
    const info = await loadInfos(result.env);
    const D = (name) => {
      if (!(name in info.defines)) throw new Error(`GlobalDefines has no ${name}`);
      return info.defines[name];
    };
    const MAX_PLAYERS = result.consts.MAX_PLAYERS, MAX_CIV_PLAYERS = MAX_PLAYERS - 1, BARBARIAN = MAX_PLAYERS - 1;
    const speed = info.speeds[ic.GameSpeed];
    const players = T.CvPlayerAI.map((pa) => pa.CvPlayer);
    const teams = T.CvTeamAI.map((ta) => ta.CvTeam);
    const teamOf = (p) => ic.Team[p];
    const atWar = (ta, tb) => ta >= 0 && tb >= 0 && !!teams[ta].AtWar[tb];
    const numCities = (p) => players[p].Cities.Count;
    const isHuman = (p) => ic.SlotStatus[p] === 3;
    const stateReligion = (p) => (players[p].StateReligionCount > 0 ? players[p].LastStateReligion : -1);
    const areas = new Map(map.Areas.Data.map((a) => [a.ID, a]));
    const plotAt = (x, y) => map.MapPlots[y * map.GridWidth + x];
    const gameNumCities = players.reduce((n, p) => n + p.Cities.Count, 0);

    function cityModel(owner, city, allCities) {
      const P = players[owner], team = teamOf(owner);
      const handicap = info.handicaps[ic.Handicap[owner]];
      const plot = plotAt(city.X, city.Y);
      const area = areas.get(plot.Area);
      const pop = city.Population;
      const DIV = D('PERCENT_ANGER_DIVISOR');

      // CvCity::findPopulationRank: 1 + cities bigger, or as big with a lower id.
      const rank = 1 + allCities.filter((c) => c.Population > pop || (c.Population === pop && c.ID < city.ID)).length;
      const largestCity = rank <= info.worlds[ic.WorldSize].targetCities ? P.LargestCityHappiness : 0;
      const military = city.MilitaryHappinessUnits * P.HappyPerMilitaryUnit;
      const sr = stateReligion(owner);
      const stateRel = sr >= 0 ? city.StateReligionHappiness[sr] : 0;
      // CvCity::getCommerceHappiness: per commerce type, happiness per 100% × the slider.
      const commerceHappy = city.CommerceHappinessPer.reduce((s, per, i) => s + idiv(per * P.CommercePercent[i], 100), 0);
      const areaHappy = area ? area.BuildingHappiness[owner] : 0;
      const extra = city.ExtraHappiness + P.ExtraHappiness;
      let vassalHappy = 0, vassalUnhappy = 0;
      for (let t = 0; t < teams.length; t++) {
        if (t === team) continue;
        if (teams[t].Vassal[team]) vassalHappy += D('VASSAL_HAPPINESS');
        if (teams[team].Vassal[t]) vassalUnhappy += D('VASSAL_HAPPINESS');
      }

      // Percent anger (CvCity::unhappyLevel and the get*PercentAnger helpers).
      const anger = {};
      anger.crowding = pop > 0 ? idiv(pop * DIV, Math.max(1, pop)) + 1 : 0;
      anger.noMilitary = city.MilitaryHappinessUnits === 0 ? D('NO_MILITARY_PERCENT_ANGER') : 0;
      {
        let total = 0, angry = 0;
        const culture = (p) => (plot.CultureCount > 0 ? plot.Culture[p] || 0 : 0);
        for (let p = 0; p < MAX_PLAYERS; p++) if (players[p].Alive) total += culture(p);
        if (total > 0) {
          for (let p = 0; p < MAX_PLAYERS; p++) {
            if (!players[p].Alive || teamOf(p) === team) continue;
            let c = culture(p);
            if (c > 0) {
              if (atWar(teamOf(p), team)) c = idiv(c * Math.max(0, D('AT_WAR_CULTURE_ANGER_MODIFIER') + 100), 100);
              angry += c;
            }
          }
          anger.culture = idiv(D('CULTURE_PERCENT_ANGER') * angry, total);
        } else anger.culture = 0;
      }
      {
        const religionCount = city.HasReligion.filter(Boolean).length;
        anger.religion = 0;
        if (gameNumCities > 0 && religionCount > 0) {
          let count = 0;
          for (let p = 0; p < MAX_PLAYERS; p++) {
            if (!players[p].Alive || !atWar(teamOf(p), team)) continue;
            const r = stateReligion(p);
            if (r >= 0 && city.HasReligion[r]) count += players[p].HasReligionCount[r];
          }
          anger.religion = idiv(idiv(D('RELIGION_PERCENT_ANGER') * count, gameNumCities), religionCount);
        }
      }
      const timerAnger = (timer, divisor, popAnger, modifier) => {
        if (timer === 0) return 0;
        let len = idiv(D(divisor) * speed.hurryAnger, 100);
        if (modifier !== undefined) len = idiv(len * Math.max(0, 100 + modifier), 100);
        len = Math.max(1, len);
        return idiv((idiv(timer - 1, len) + 1) * D(popAnger) * DIV, Math.max(1, pop)) + 1;
      };
      anger.hurry = timerAnger(city.HurryAngerTimer, 'HURRY_ANGER_DIVISOR', 'HURRY_POP_ANGER', city.HurryAngerModifier);
      anger.conscript = timerAnger(city.ConscriptAngerTimer, 'CONSCRIPT_ANGER_DIVISOR', 'CONSCRIPT_POP_ANGER');
      anger.defy = timerAnger(city.DefyResolutionAngerTimer, 'DEFY_RESOLUTION_ANGER_DIVISOR', 'DEFY_RESOLUTION_POP_ANGER');
      anger.warWeariness = idiv(P.WarWearinessPercentAnger *
        Math.max(0, city.WarWearinessModifier + P.WarWearinessModifier + 100), 100);
      // CvPlayer::getCivicPercentAnger: a civic you don't run that other civs run, weighted by their cities.
      anger.civics = 0;
      info.civics.forEach((cv, ci) => {
        if (cv.anger === 0 || P.Civics[cv.option] === ci) return;
        let count = 0, possible = 0;
        for (let p = 0; p < MAX_CIV_PLAYERS; p++) {
          if (!players[p].Alive || teamOf(p) === team) continue;
          if (players[p].Civics[cv.option] === ci) count += numCities(p);
          possible += numCities(p);
        }
        if (possible) anger.civics += idiv(cv.anger * count, possible);
      });

      // CvCity::happyLevel
      const happyParts = {
        largestCity, military, stateReligion: stateRel, buildings: city.BuildingGoodHappiness,
        extraBuildings: city.ExtraBuildingGoodHappiness, features: city.FeatureGoodHappiness,
        bonuses: city.BonusGoodHappiness, religions: city.ReligionGoodHappiness, commerce: commerceHappy,
        areaBuildings: areaHappy, playerBuildings: P.BuildingHappiness, extra, handicap: handicap.happy,
        vassal: vassalHappy,
      };
      let happy = Object.values(happyParts).reduce((s, v) => s + Math.max(0, v), 0);
      if (city.HappinessTimer > 0) happy += D('TEMP_HAPPY');
      happy = Math.max(0, happy);

      // CvCity::unhappyLevel
      let unhappy = 0;
      if (!(city.NoUnhappinessCount > 0)) {
        const pct = Object.values(anger).reduce((s, v) => s + v, 0);
        unhappy = idiv(pct * pop, DIV);
        const negatives = [largestCity, military, stateRel, city.BuildingBadHappiness, city.ExtraBuildingBadHappiness,
          city.FeatureBadHappiness, city.BonusBadHappiness, city.ReligionBadHappiness, commerceHappy, areaHappy,
          P.BuildingHappiness, extra, handicap.happy];
        for (const v of negatives) unhappy -= Math.min(0, v);
        unhappy += Math.max(0, vassalUnhappy);
        unhappy += Math.max(0, city.EspionageHappinessCounter);
      }
      unhappy = Math.max(0, unhappy);
      const angryPop = Math.min(Math.max(unhappy - happy, 0), pop); // CvCity::angryPopulation

      // CvCity::goodHealth / badHealth
      const pos = (v) => Math.max(0, v), neg = (v) => Math.min(0, v);
      const buildingOnlyHealthy = P.BuildingOnlyHealthyCount > 0 || city.BuildingOnlyHealthyCount > 0;
      const goodBld = city.BuildingGoodHealth + (area ? area.BuildingGoodHealth[owner] : 0) + P.BuildingGoodHealth +
        city.ExtraBuildingGoodHealth;
      const badBld = buildingOnlyHealthy ? 0 : city.BuildingBadHealth + (area ? area.BuildingBadHealth[owner] : 0) +
        P.BuildingBadHealth + city.ExtraBuildingBadHealth;
      const extraHealth = P.ExtraHealth + city.ExtraHealth;
      const good = pos(city.FreshWaterGoodHealth) + pos(city.FeatureGoodHealth) + pos(city.PowerGoodHealth) +
        pos(city.BonusGoodHealth) + pos(goodBld) + pos(extraHealth) + pos(handicap.health);
      const badTotal = -pos(city.EspionageHealthCounter) + neg(city.FreshWaterBadHealth) + neg(city.FeatureBadHealth) +
        neg(city.PowerBadHealth) + neg(city.BonusBadHealth) + neg(badBld) + neg(extraHealth) + neg(handicap.health) +
        neg(city.ExtraBuildingBadHealth);
      const noUnhealthyPop = P.NoUnhealthyPopulationCount > 0 || city.NoUnhealthyPopulationCount > 0;
      const unhealthyPop = noUnhealthyPop ? 0 : Math.max(0, pop);
      const bad = unhealthyPop - badTotal;
      const healthRate = Math.min(0, good - bad);

      // CvCity::getYieldRate(YIELD_FOOD) and foodDifference
      const areaClean = area ? area.CleanPowerCount[team] > 0 : false;
      const powered = city.PowerCount > 0 || areaClean;
      let mod = city.YieldRateModifier[YIELD_FOOD] + (powered ? city.PowerYieldRateModifier[YIELD_FOOD] : 0) +
        city.BonusYieldRateModifier[YIELD_FOOD] + (area ? area.YieldRateModifier[owner][YIELD_FOOD] : 0) +
        P.YieldRateModifier[YIELD_FOOD];
      if (city.ID === P.CapitalCityID) mod += P.CapitalYieldRateModifier[YIELD_FOOD];
      const foodRate = idiv(city.BaseYieldRate[YIELD_FOOD] * Math.max(0, mod + 100), 100);
      const consumption = pop * D('FOOD_CONSUMPTION_PER_POPULATION') - healthRate;
      const head = city.OrderQueue.Data[0];
      let foodProduction = false;
      if (head && head.OrderType === ORDER_TRAIN) {
        const u = info.units[head.Data1];
        foodProduction = !!u && (u.food || (P.MilitaryFoodProductionCount > 0 && u.military));
      }
      const disorder = city.OccupationTimer > 0 || P.AnarchyTurns > 0;
      let foodDiff = disorder ? 0 : foodProduction ? Math.min(0, foodRate - consumption) : foodRate - consumption;

      // CvPlayer::getGrowthThreshold
      let threshold = D('BASE_CITY_GROWTH_THRESHOLD') + pop * D('CITY_GROWTH_MULTIPLIER');
      threshold = idiv(threshold * speed.growth, 100);
      threshold = idiv(threshold * info.eras[ic.Era].growth, 100);
      if (!isHuman(owner) && owner !== BARBARIAN) {
        const h = info.handicaps[game.Handicap];
        threshold = idiv(threshold * h.aiGrowth, 100);
        threshold = idiv(threshold * Math.max(0, h.aiPerEra * P.CurrentEra + 100), 100);
      }
      threshold = Math.max(1, threshold);
      const turnsToGrow = foodDiff > 0 ? Math.max(1, Math.ceil((threshold - city.Food) / foodDiff)) : null;

      return { happy, unhappy, angry: angryPop, happyParts, anger, good, bad, healthRate, foodRate, consumption,
        foodDiff, threshold, turnsToGrow, foodProduction, disorder, rank };
    }

    const model = { players: [] };
    players.forEach((P, owner) => {
      if (!P.EverAlive) return;
      const cities = P.Cities.Data.map((c) => c.CvCity);
      model.players[owner] = cities.map((c) => ({ city: c, ...cityModel(owner, c, cities) }));
    });
    return model;
  }

  const api = { build, loadInfos };
  if (isNode) module.exports = api;
  else root.Civ4Rules = api;
})(this);
