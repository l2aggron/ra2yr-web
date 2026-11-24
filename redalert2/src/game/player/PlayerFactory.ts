import { Player } from '@/game/Player';
import { Country } from '@/game/Country';
import { PowerTrait } from './trait/PowerTrait';
import { RadarTrait } from './trait/RadarTrait';
import { Production } from './production/Production';
import { SideType } from '../SideType';
import { SuperWeaponsTrait } from './trait/SuperWeaponsTrait';
import { SharedDetectDisguiseTrait } from './trait/SharedDetectDisguiseTrait';
export class PlayerFactory {
    private rules: any;
    private gameOpts: any;
    private allAvailableObjects: any;
    constructor(rules: any, gameOpts: any, allAvailableObjects: any) {
        this.rules = rules;
        this.gameOpts = gameOpts;
        this.allAvailableObjects = allAvailableObjects;
    }
    createCombatant(id: any, country: any, team: any, color: any, isAi: boolean, aiDifficulty: any, customBotId?: string): Player {
        let player = new Player(id, country, team, color);
        player.isAi = isAi;
        // Retail AssignSessionHouses (gamemd.exe.asm:1115326-1115332): in a
        // skirmish or multiplayer session a computer house gets IQ =
        // [IQ] MaxIQLevels, with no difficulty term. A human house keeps 0.
        player.iq = isAi ? this.rules.iq.maxIqLevels : 0;
        player.aiDifficulty = aiDifficulty;
        player.customBotId = customBotId;
        player.powerTrait = new PowerTrait(player);
        player.traits.add(player.powerTrait);
        player.radarTrait = new RadarTrait();
        player.traits.add(player.radarTrait);
        player.superWeaponsTrait = new SuperWeaponsTrait();
        player.traits.add(player.superWeaponsTrait);
        player.production = Production.factory(player, this.rules, this.gameOpts, this.allAvailableObjects);
        player.sharedDetectDisguiseTrait = new SharedDetectDisguiseTrait();
        return player;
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
        // ReadFromINI, gamemd.exe.asm:456783-456796); this engine reads no map
        // house section, so the neutral house keeps the constructor's 0. That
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
