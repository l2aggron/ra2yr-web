import { Rules } from './rules/Rules';
import { Art } from './art/Art';
import { IniFile } from '../data/IniFile';
import { Country } from './Country';
import { ObjectFactory } from './gameobject/ObjectFactory';
import { World } from './World';
import { GameMap } from './GameMap';
import { GameOpts, type CampaignDifficulty } from './gameopts/GameOpts';
import { OBS_COUNTRY_ID, RANDOM_COUNTRY_ID, RANDOM_COLOR_ID, RANDOM_START_POS } from './gameopts/constants';
import { isNotNullOrUndefined } from '../util/typeGuard';
import { Alliances } from './Alliances';
import { PlayerList } from './PlayerList';
import type { Player } from './Player';
import { UnitSelection } from './gameobject/selection/UnitSelection';
import { BoxedVar } from '../util/BoxedVar';
import { PlayerFactory, type DifficultyIndex } from './player/PlayerFactory';
import { PowerTrait } from './trait/PowerTrait';
import { SellTrait } from './trait/SellTrait';
import { RadarTrait } from './trait/RadarTrait';
import { ProductionTrait } from './trait/ProductionTrait';
import { MapShroudTrait } from './trait/MapShroudTrait';
import { Game } from './Game';
import { MapRadiationTrait } from './trait/MapRadiationTrait';
import { ActionFactory } from './action/ActionFactory';
import { ActionFactoryReg } from './action/ActionFactoryReg';
import { SuperWeaponsTrait } from './trait/SuperWeaponsTrait';
import { SharedDetectDisguiseTrait } from './trait/SharedDetectDisguiseTrait';
import { SharedDetectCloakTrait } from './trait/SharedDetectCloakTrait';
import { HouseSelfHealTrait } from './trait/HouseSelfHealTrait';
import { HouseAngerTrait } from './trait/HouseAngerTrait';
import { AnimToInfantryTrait } from './trait/AnimToInfantryTrait';
import { CrateGeneratorTrait } from './trait/CrateGeneratorTrait';
import { StalemateDetectTrait } from './trait/StalemateDetectTrait';
import { GameOptSanitizer } from './gameopts/GameOptSanitizer';
import { GameOptRandomGen } from './gameopts/GameOptRandomGen';
import { MapLightingTrait } from './trait/MapLightingTrait';
import { GasCloudTrait } from './trait/GasCloudTrait';
import { DiskLaserTrait } from './trait/DiskLaserTrait';
import { Prng } from './Prng';
import { Ai } from './ai/Ai';
import { BotFactory } from './bot/BotFactory';
import { BotManager } from './BotManager';
import { isHumanPlayerInfo } from './gameopts/GameOpts';
import type { MapBasic } from '../data/map/MapBasic';
import type { IniSection } from '../data/IniSection';
import { mergeMapIni, readMapHouse } from './MapHouses';
import { TeamData } from './team/TeamData';
import { AiTriggerSelection } from './team/AiTriggerSelection';
import { readAiTriggers, type AiTriggerType } from './team/AiTriggerType';
// Last: it reaches the move tasks, which must not load before the traits above (AppBootImports.test.ts).
import { HouseProduction } from "./house/HouseProduction";
interface GameMode {
    type: string;
}
interface GameModeRegistry {
    getById(modeId: string): GameMode;
}
interface PlayerInfo {
    countryId: string;
    colorId: string;
    startPos: number;
    name?: string;
}
interface HumanPlayerInfo extends PlayerInfo {
    name: string;
}
interface AiPlayerInfo extends PlayerInfo {
    difficulty: string;
}
// The map file (MapFile) as GameLoader passes it: merged into the rules, and
// read for the campaign houses.
interface GameCreationOptions {
    artOverrides?: IniFile;
    specialFlags: string[];
    basic?: MapBasic;
    houseNames?: string[];
    getSection?(name: string): IniSection | undefined;
}
interface StartingLocations {
    [key: number]: any;
}
interface MultiplayerCountry {
    name: string;
}
export class GameFactory {
    static create(gameOptions: GameCreationOptions, mapData: any, baseRules: IniFile, baseArt: IniFile, aiConfig: any, modRules: IniFile, additionalRules: IniFile[], randomSeed1: number | string, randomSeed2: number, gameOpts: GameOpts, gameModeRegistry: GameModeRegistry, skipStalemate: boolean, logger: any, speedCheat: any, debugBotIndex?: any, actionLogger?: any): Game {
        const mergedRules: IniFile = baseRules.clone().mergeWith(modRules);
        for (const additionalRule of additionalRules) {
            mergedRules.mergeWith(additionalRule);
        }
        // The map INI: house types re-read key by key, `[Countries]` appended
        // (SPEC-HSCN-2, MapHouses.mergeMapIni).
        mergeMapIni(mergedRules, gameOptions as any);
        const mergedArt: IniFile = baseArt.clone().mergeWith(gameOptions.artOverrides ?? new IniFile());
        const rules: Rules = new Rules(mergedRules, logger);
        const art: Art = new Art(rules, mergedArt, gameOptions, logger);
        const ai: Ai = new Ai(aiConfig);
        rules.applySpecialFlags(gameOptions.specialFlags as any);
        GameOptSanitizer.sanitize(gameOpts, rules);
        const baseMultiplayerRules: Rules = new Rules(baseRules);
        const multiplayerCountries: MultiplayerCountry[] = baseMultiplayerRules.getMultiplayerCountries();
        const multiplayerColors: string[] = [...baseMultiplayerRules.getMultiplayerColors().values()] as any;
        const prng: Prng = Prng.factory(randomSeed1, randomSeed2);
        const gameMap: GameMap = new GameMap(gameOptions as any, mapData, rules, prng.generateRandomInt.bind(prng));
        const world: World = new World();
        const gameMode: GameMode = gameModeRegistry.getById(gameOpts.gameMode as any);
        const playerList: PlayerList = new PlayerList();
        const alliances: Alliances = new Alliances(playerList);
        const unitSelection: UnitSelection = new UnitSelection();
        const tickCounter: BoxedVar<number> = new BoxedVar<number>(1);
        const objectFactory: ObjectFactory = new ObjectFactory(gameMap.tiles, gameMap.tileOccupation, gameMap.bridges, tickCounter);
        const actionFactory: ActionFactory = new ActionFactory();
        const botFactory: BotFactory = new BotFactory();
        const botManager: BotManager = BotManager.factory(actionFactory, botFactory, debugBotIndex, actionLogger);
        const game: Game = new Game(world, gameMap, rules, art, ai, randomSeed1, randomSeed2, gameOpts, gameMode.type, playerList, unitSelection, alliances, tickCounter, objectFactory, botManager);
        // aimd.ini, then the map, in every game mode (scenario loader 0x686B20 c:537384-537389).
        game.teamData = TeamData.read(aiConfig, gameOptions, rules);
        new ActionFactoryReg().register(actionFactory, game, undefined);
        this.setupGameTraits(game, rules, gameMap, alliances, gameOpts, skipStalemate, speedCheat);
        const productionTrait: ProductionTrait = game.traits.get(ProductionTrait) as ProductionTrait;
        const playerFactory: PlayerFactory = new PlayerFactory(rules, gameOpts, productionTrait.getAvailableObjects());
        if (gameOpts.campaign) {
            // No `@@NEUTRAL@@` house: the map's houses are all the houses
            // (SPEC-HSCN-12); the civilian house is found by side (PlayerList).
            this.createCampaignHouses(game, gameOptions, playerFactory, rules, gameOpts.campaign.difficulty,
                readAiTriggers(aiConfig, gameOptions, game.teamData, rules));
            for (const id of gameOpts.campaign.carryOver?.globals ?? []) {
                game.triggers.toggleGlobalVariable(String(id), true);
            }
            return game;
        }
        const randomGen: GameOptRandomGen = GameOptRandomGen.factory(randomSeed1, randomSeed2);
        const generatedColors: Map<PlayerInfo, string> = randomGen.generateColors(gameOpts) as any;
        const generatedCountries: Map<PlayerInfo, string> = randomGen.generateCountries(gameOpts, baseMultiplayerRules) as any;
        const generatedStartLocations: Map<PlayerInfo, number> = randomGen.generateStartLocations(gameOpts, gameMap.startingLocations as any);
        const allPlayers: (HumanPlayerInfo | AiPlayerInfo)[] = [
            ...gameOpts.humanPlayers,
            ...gameOpts.aiPlayers
        ].filter(isNotNullOrUndefined) as any;
        this.createPlayers(game, allPlayers, playerFactory, multiplayerCountries, multiplayerColors, rules, generatedCountries, generatedColors, generatedStartLocations);
        game.addPlayer(playerFactory.createNeutral(rules, "@@NEUTRAL@@"));
        const lines = readAiTriggers(aiConfig, gameOptions, game.teamData, rules, false);
        game.houseProduction = new HouseProduction(game);
        game.aiTriggers = new AiTriggerSelection(game, lines, 0, !!gameOptions.basic?.ignoreGlobalAITriggers);
        return game;
    }
    private static setupGameTraits(game: Game, rules: Rules, gameMap: GameMap, alliances: Alliances, gameOpts: GameOpts, skipStalemate: boolean, speedCheat: any): void {
        game.traits.add(new PowerTrait());
        const sellTrait: SellTrait = new SellTrait(game, rules.general);
        game.sellTrait = sellTrait;
        game.traits.add(sellTrait);
        game.traits.add(new RadarTrait());
        const productionTrait: ProductionTrait = new ProductionTrait(rules, speedCheat);
        game.traits.add(productionTrait);
        const mapShroudTrait: MapShroudTrait = new MapShroudTrait(gameMap, alliances);
        game.mapShroudTrait = mapShroudTrait;
        game.traits.add(mapShroudTrait);
        const mapRadiationTrait: MapRadiationTrait = new MapRadiationTrait(gameMap, rules);
        (game as any).mapRadiationTrait = mapRadiationTrait;
        game.traits.add(mapRadiationTrait);
        const mapLightingTrait: MapLightingTrait = new MapLightingTrait(rules.audioVisual as any, gameMap.getLighting());
        (game as any).mapLightingTrait = mapLightingTrait;
        game.traits.add(mapLightingTrait);
        // SPEC-GAS-3: one global gas particle system for the scenario, owned
        // by nobody - retail's [GasCloudSys] instance has no OwnerHouse, so a
        // gas-tick kill scores for nobody either (GasParticle.applyDamageTick).
        const gasCloudTrait: GasCloudTrait = new GasCloudTrait(undefined);
        (game as any).gasCloudTrait = gasCloudTrait;
        game.traits.add(gasCloudTrait);
        // Retail's DiskLaserClass links are global objects (SPEC-LASER-11).
        const diskLaserTrait: DiskLaserTrait = new DiskLaserTrait();
        game.diskLaserTrait = diskLaserTrait;
        game.traits.add(diskLaserTrait);
        game.traits.add(new SuperWeaponsTrait());
        game.traits.add(new SharedDetectDisguiseTrait());
        game.traits.add(new SharedDetectCloakTrait());
        game.traits.add(new HouseSelfHealTrait());
        game.traits.add(new HouseAngerTrait());
        const animToInfantryTrait: AnimToInfantryTrait = new AnimToInfantryTrait();
        game.animToInfantryTrait = animToInfantryTrait;
        game.traits.add(animToInfantryTrait);
        const crateGeneratorTrait: CrateGeneratorTrait = new CrateGeneratorTrait(gameOpts.cratesAppear);
        game.crateGeneratorTrait = crateGeneratorTrait;
        game.traits.add(crateGeneratorTrait);
        if (!skipStalemate) {
            const stalemateDetectTrait: StalemateDetectTrait = new StalemateDetectTrait();
            game.stalemateDetectTrait = stalemateDetectTrait;
            game.traits.add(stalemateDetectTrait);
        }
    }
    private static createPlayers(game: Game, allPlayers: (HumanPlayerInfo | AiPlayerInfo)[], playerFactory: PlayerFactory, multiplayerCountries: MultiplayerCountry[], multiplayerColors: string[], rules: Rules, generatedCountries: Map<PlayerInfo, string>, generatedColors: Map<PlayerInfo, string>, generatedStartLocations: Map<PlayerInfo, number>): void {
        allPlayers.forEach((playerInfo: HumanPlayerInfo | AiPlayerInfo) => {
            let playerName: string;
            let isAi: boolean;
            let aiDifficulty: string | undefined;
            let customBotId: string | undefined;
            if (isHumanPlayerInfo(playerInfo)) {
                playerName = playerInfo.name;
                isAi = false;
            }
            else {
                playerName = game.getAiPlayerName(playerInfo);
                isAi = true;
                aiDifficulty = (playerInfo as any).difficulty;
                customBotId = (playerInfo as any).customBotId;
            }
            if (playerInfo.countryId === (OBS_COUNTRY_ID as any)) {
                game.addPlayer(playerFactory.createObserver(playerName, rules));
                return;
            }
            const resolvedCountryId: string = generatedCountries.get(playerInfo) ?? playerInfo.countryId;
            const resolvedColorId: string = generatedColors.get(playerInfo) ?? playerInfo.colorId;
            const resolvedStartPos: number = generatedStartLocations.get(playerInfo) ?? playerInfo.startPos;
            this.validateResolvedValues(resolvedCountryId, resolvedColorId, resolvedStartPos);
            const countryName: string = multiplayerCountries[parseInt(resolvedCountryId)].name;
            const country: Country = Country.factory(countryName, rules as any);
            const color: string = multiplayerColors[parseInt(resolvedColorId)];
            const player = playerFactory.createCombatant(playerName, country, resolvedStartPos, color, isAi, aiDifficulty, customBotId);
            game.addPlayer(player);
        });
    }
    /**
     * The houses of a campaign game (SPEC-HSCN-3..6, SPEC-HSCN-10..12).
     * Retail HouseClass::ReadINI 0x5009B0 makes one house per `[Houses]`
     * value, in key order, named by the value (c:216873-216914); with no value
     * it makes one house per HouseType (c:216938-216950). Each house then reads
     * its section (0x500B40, MapHouses.readMapHouse). ScenarioClass::ReadMapINI
     * 0x689E90, where GameMode is 0, skips the session house assignment
     * (c:539879-539882) and takes the house that `[Basic] Player=` names, or
     * house 0 when no house has that name (c:539885-539889).
     * HouseClass::FindByName compares the names with a case-sensitive byte
     * loop (asm:474951-475000).
     *
     * The other houses are computer houses (`isAi`) with no lobby difficulty;
     * BotManager makes no bot for them in a campaign.
     * A house is neutral by its HouseType's `MultiplayPassive=` (Country.isPassive),
     * never by `Multiplay=`: sov03umd's player house has a map country with
     * `Multiplay=no` and stays the human house.
     */
    private static createCampaignHouses(game: Game, mapFile: GameCreationOptions, playerFactory: PlayerFactory, rules: Rules, slider: CampaignDifficulty, lines: AiTriggerType[]): void {
        const production = new HouseProduction(game);
        const ratios: number[] = [];
        const mapHouseNames = mapFile.houseNames ?? [];
        // No [Houses] value: one house per HouseType, the type its own.
        const houses: { name: string; countryName: string | undefined }[] = mapHouseNames.length
            ? mapHouseNames.map((name) => ({ name, countryName: this.findHouseCountry(name, mapFile.getSection?.(name), rules) }))
            : rules.getCountryNames().map((name) => ({ name, countryName: name }));
        const wanted = mapFile.basic?.player ?? "";
        // FindByName returns the first house with the name: only that one is
        // the player house when two `[Houses]` values repeat a name.
        const playerHouseIndex = Math.max(0, houses.findIndex((house) => house.name === wanted));
        houses.forEach(({ name, countryName }, index) => {
            if (countryName === undefined) {
                throw new Error("Rules have no [Countries] entry 0");
            }
            const fields = readMapHouse(mapFile.getSection?.(name), rules.colors, rules.iq.maxIqLevels, slider,
                rules.general.campaignMoneyDeltaEasy, rules.general.campaignMoneyDeltaHard);
            const country: Country = Country.factory(countryName, rules as any);
            const isAi = index !== playerHouseIndex;
            // ceiling: a house section with no `TechLevel=` keeps the house's
            // scenario tech level (ScenarioClass+0x1254, c:217002-217005), whose
            // source was not read; the port takes the mp dialog value.
            // No start location: a campaign house starts from what the map places.
            // Retail 0x5009B0 (c:216925-216931): a section with PlayerControl=yes
            // takes the slider, every other house 2 - slider (SPEC-HSCN-39, -40).
            // The section key decides, not isInPlayerControl: the player house
            // has the flag set whatever its section says.
            const difficultyIndex = (fields.playerControl ? slider : 2 - slider) as DifficultyIndex;
            const player = playerFactory.createCombatant(name, country, undefined, fields.color, isAi, undefined, undefined, fields.techLevel, difficultyIndex);
            // A campaign house has no session IQ (the skirmish MaxIQLevels of
            // PlayerFactory): it takes its section's `IQ=`.
            ratios.push(fields.ratioAITriggerTeam);
            production.setNodes(player, fields.baseNodes);
            player.iq = fields.iq;
            player.edge = fields.edge;
            // ScenarioClass::ReadMapINI sets IsInPlayerControl on the player
            // house whatever its section says (c:539893-539894, SPEC-HSCN-10).
            player.isInPlayerControl = fields.playerControl || index === playerHouseIndex;
            player.allyNames = fields.allyNames;
            player.credits = fields.credits;
            game.addPlayer(player);
        });
        this.allyCampaignHouses(game);
        game.aiTriggers = new AiTriggerSelection(game, lines, slider, !!mapFile.basic?.ignoreGlobalAITriggers, ratios);
        game.houseProduction = production;
    }
    /**
     * Each house's `Allies=` (0x500B40 via ReSource
     * HouseClass__ReadHouseNamesToBitmask, asm:198588-198632): the names in
     * order, each looked up by exact name (0x50C170, SPEC-HSCN-5), then
     * HouseClass::MakeAlly 0x4F9B70 from the reading house to the named one,
     * one direction only (c:211316, SPEC-HSCN-7). All houses exist before any
     * section is read (c:216873-216935), so a forward name works. An unknown
     * name gives -1, used as a shift count with no check: x86 `shl` masks it
     * to 31, so it names house 31 (asm:198613-198627).
     * ceiling: the bitfield is 32 bits (c:211316), so house 32 and above
     * alias houses 0..31 in retail; the port keys edges by house, which
     * matches for the 32 houses retail can name. No stock mission has more.
     */
    private static allyCampaignHouses(game: Game): void {
        const houses: Player[] = game.getAllPlayers();
        for (const house of houses) {
            for (const name of house.allyNames) {
                const named = houses.find((candidate) => candidate.name === name) ?? houses[31];
                if (named) {
                    game.alliances.makeAlly(house, named);
                }
            }
        }
    }
    /**
     * The HouseType of a map house: its section's `Country=` (0x5009B0 via
     * 0x475540, c:93601-93646), matched by `Name=` or ID case-insensitively
     * (0x5117D0); HouseType 0 when the key is absent (c:216891-216892).
     */
    private static findHouseCountry(houseName: string, section: IniSection | undefined, rules: Rules): string | undefined {
        const countryKey = section?.getString("Country") ?? "";
        if (!countryKey) {
            return rules.getCountryName(0);
        }
        const found = rules.findCountryByName(countryKey);
        if (found === undefined) {
            // ceiling: retail allocates a new HouseType with that string as
            // its ID and constructor defaults (asm:198941-198975), and takes a
            // `<Player @ A>`..`<Player @ H>` name as a spawn slot (0x510FB0);
            // the port takes HouseType 0. No stock mission names an unknown country.
            console.warn(`[GameFactory] House "${houseName}": Country=${countryKey} names no HouseType; HouseType 0 is used`);
            return rules.getCountryName(0);
        }
        return found;
    }
    private static validateResolvedValues(countryId: string, colorId: string, startPos: number): void {
        if (countryId === (RANDOM_COUNTRY_ID as any)) {
            throw new Error("Random country should have been resolved by now");
        }
        if (colorId === (RANDOM_COLOR_ID as any)) {
            throw new Error("Random color should have been resolved by now");
        }
        if (startPos === (RANDOM_START_POS as any)) {
            throw new Error("Random start location should have been resolved by now");
        }
    }
}
