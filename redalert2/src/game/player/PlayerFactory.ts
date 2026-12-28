import { Player } from '@/game/Player';
import { Country } from '@/game/Country';
import { PowerTrait } from './trait/PowerTrait';
import { RadarTrait } from './trait/RadarTrait';
import { Production } from './production/Production';
import { SideType } from '../SideType';
import { SuperWeaponsTrait } from './trait/SuperWeaponsTrait';
import { SharedDetectDisguiseTrait } from './trait/SharedDetectDisguiseTrait';
import { AiDifficulty } from '@/game/gameopts/GameOpts';
import { OBS_COUNTRY_ID } from '@/game/gameopts/constants';
import { SUPALOSA_BOTS } from '@/game/ai/thirdpartbot/builtIn/botProfiles';
import { X87Chop } from '@/game/math/X87Chop';

/** Retail difficulty index of the section a skirmish house takes (HouseClass+0x184). */
export enum DifficultyIndex {
    Easy = 0,
    Normal = 1,
    Difficult = 2,
}
export class PlayerFactory {
    private rules: any;
    private gameOpts: any;
    private allAvailableObjects: any;
    constructor(rules: any, gameOpts: any, allAvailableObjects: any) {
        this.rules = rules;
        this.gameOpts = gameOpts;
        this.allAvailableObjects = allAvailableObjects;
    }
    /**
     * `techLevel`: a campaign house's own `TechLevel=`; absent, production takes the mp dialog value.
     * `campaignIndex`: set for a campaign house, the index it takes from the slider (SPEC-DIFF-14);
     * it selects the campaign branch of AssignHandicap.
     */
    createCombatant(id: any, country: any, team: any, color: any, isAi: boolean, aiDifficulty: any, customBotId?: string, techLevel?: number, campaignIndex?: DifficultyIndex): Player {
        let player = new Player(id, country, team, color);
        player.isAi = isAi;
        // Retail AssignSessionHouses (gamemd.exe.asm:1115326-1115332): in a
        // skirmish or multiplayer session a computer house gets IQ =
        // [IQ] MaxIQLevels, with no difficulty term. A human house keeps 0.
        player.iq = isAi ? this.rules.iq.maxIqLevels : 0;
        player.aiDifficulty = aiDifficulty;
        player.customBotId = customBotId;
        if (campaignIndex === undefined) {
            // A Supalosa seat is Custom in the lobby; its house keeps the handicap of its level.
            const level = SUPALOSA_BOTS.get(customBotId ?? '')?.difficulty ?? aiDifficulty;
            this.assignHandicap(player, this.difficultyIndexFor(isAi, level));
        }
        else {
            this.assignCampaignHandicap(player, campaignIndex);
        }
        player.powerTrait = new PowerTrait(player);
        player.traits.add(player.powerTrait);
        player.radarTrait = new RadarTrait();
        player.traits.add(player.radarTrait);
        player.superWeaponsTrait = new SuperWeaponsTrait();
        player.traits.add(player.superWeaponsTrait);
        player.production = Production.factory(player, this.rules, this.gameOpts, this.allAvailableObjects, techLevel ?? this.rules.mpDialogSettings.techLevel);
        player.sharedDetectDisguiseTrait = new SharedDetectDisguiseTrait();
        return player;
    }
    /**
     * Retail SessionClass::AssignHouses 0x687F10. A human house takes index 1,
     * [Normal] (asm:1115210-1115220). A computer house takes its slot value
     * (asm:1115330-1115351), stepped one toward [Easy] when [AI] CompEasyBonus
     * is set, more than one human plays and the index is above 0.
     * The skirmish label maps onto the index the strong-is-low way:
     * Brutal -> 0 ([Easy], the bonus section), Easy -> 2 ([Difficult]),
     * every other lobby value -> 1 (SPEC-DIFF-2..4).
     */
    private difficultyIndexFor(isAi: boolean, aiDifficulty: AiDifficulty | undefined): DifficultyIndex {
        if (!isAi) {
            return DifficultyIndex.Normal;
        }
        let d = aiDifficulty === AiDifficulty.Brutal
            ? DifficultyIndex.Easy
            : aiDifficulty === AiDifficulty.Easy
                ? DifficultyIndex.Difficult
                : DifficultyIndex.Normal;
        // Retail compares Game_PlayerCount > 1 (asm:1115335-1115338).
        // Unverified: whether retail counts an observer in Game_PlayerCount is
        // not proven from the binary. Excluding observers is a recorded guess
        // (SPEC-DIFF-4 standing note), not a retail fact.
        if (this.rules.ai.compEasyBonus && d > 0 && this.countPlayingHumans() > 1) {
            d--;
        }
        return d;
    }
    private countPlayingHumans(): number {
        return this.gameOpts.humanPlayers.filter((info: any) => info && info.countryId !== OBS_COUNTRY_ID).length;
    }
    /**
     * Retail HouseClass::AssignHandicap 0x4F6EC0, the multiplayer branch
     * (GameMode_Current != 0): firepower = FirePower[d] x HouseType Firepower
     * (asm:440136-440138), rof = ROF[d] x HouseType ROF (asm:440154-440156),
     * x87 products under chop. The other seven fields are written there and
     * read by nothing but the sync checksum, so they are not copied
     * (SPEC-DIFF-8).
     * A campaign house takes assignCampaignHandicap instead.
     */
    private assignHandicap(player: Player, d: DifficultyIndex): void {
        const section = this.rules.difficulty[d];
        const country = player.country!;
        player.difficultyIndex = d;
        player.firepowerMultiplier = X87Chop.mul(section.firePower, country.firepowerMult);
        player.rofMultiplier = X87Chop.mul(section.rof, country.rofMult);
    }
    /**
     * Retail HouseClass::AssignHandicap 0x4F6EC0, the campaign branch
     * (GameMode_Current == 0, c:208997-209007): firepower = FirePower[d] and
     * rof = ROF[d], copied without the HouseType multiplier (SPEC-HSCN-39).
     */
    private assignCampaignHandicap(player: Player, d: DifficultyIndex): void {
        const section = this.rules.difficulty[d];
        player.difficultyIndex = d;
        player.firepowerMultiplier = section.firePower;
        player.rofMultiplier = section.rof;
    }
    createObserver(id: any, rules: any): Player {
        let player = new Player(id, undefined, undefined, rules.colors.get("LightGrey"));
        player.radarTrait = new RadarTrait();
        player.traits.add(player.radarTrait);
        player.radarTrait.setDisabled(false);
        return player;
    }
    createNeutral(rules: any, id: any): Player {
        let neutralCountryRule = [...rules.countryRules.values()].find((country) => country.side === SideType.Civilian);
        if (!neutralCountryRule) {
            throw new Error("Missing neutral country. No country found in rules with Civilian side");
        }
        let country = new Country(neutralCountryRule);
        let player = new Player(id, country, undefined, rules.colors.get("LightGrey"));
        // ceiling: retail gives a map house its map-ini `IQ=` (HouseClass::
        // ReadFromINI, gamemd.exe.asm:456783-456796). A campaign house reads
        // its section (GameFactory, MapHouses.readMapHouse); this skirmish
        // neutral house reads none and keeps the constructor's 0. That
        // is the [Neutral] IQ= of 46 of the 53 stock multiplayer maps: read on
        // 2026-11-25 out of the retail archives as gameres-export holds them
        // (40 RA2 .mmx, 13 YR .yro, the .map inside each through MixFile).
        // .mmx: 36 state IQ=0, bermuda IQ=5, hailmary, kaliforn and tsunami
        // have no [Neutral] section. .yro: 10 state IQ=0, ice_age, mojosprt
        // and transylv have no [Neutral] section. Reading the map's house
        // sections would carry the rest.
        player.powerTrait = new PowerTrait(player);
        player.traits.add(player.powerTrait);
        return player;
    }
}
