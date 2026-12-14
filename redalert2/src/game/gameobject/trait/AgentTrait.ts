import { X87Chop } from "@/game/math/X87Chop";
import { FactoryType } from "@/game/rules/TechnoRules";
import { RadarEventType } from "@/game/rules/general/RadarRules";
import { RadarTrait } from "@/game/trait/RadarTrait";
import { clamp } from "@/util/math";

/** The effect branch of BuildingClass::Infiltrate 0x4571E0 that ran; the first match of R, P, T, S, C, F wins. */
export enum InfiltrationBranch { Radar, Power, TechSteal, SuperWeapon, Cash, Veteran, None }

/** Facts of one infiltration that the EVA lines depend on (SPEC-TRIG-82..85). */
export interface InfiltrationOutcome {
    branch: InfiltrationBranch;
    /** RadarEventClass::Create made the type 9 event of the victim (retail v14 for the victim). */
    victimEvent: boolean;
    /** Same for the spy owner. */
    spyEvent: boolean;
    /** The victim owns a SpySat building; retail flag +22394 (ceiling: powered state is not checked, row 1.8n-5). */
    victimSpySat: boolean;
}

export class AgentTrait {
    infiltrate(agent: any, target: any, game: any): InfiltrationOutcome {
        // Retail raises event 9 once, before the effect (c:74178-74183), at the building's top-left cell.
        // ceiling: retail does it only when the victim or the spy is human (IsHumanPlayer) and in the local pool; the
        // port creates one event per side for every house, as SPEC-TRIG-70 / -76 do. Upgrade: gate on the local player.
        const radar = game.traits.get(RadarTrait);
        const victimEvent = radar.addEventForPlayer(RadarEventType.BuildingInfiltrated, target.owner, target.tile, game, true);
        const spyEvent = radar.addEventForPlayer(RadarEventType.BuildingInfiltrated, agent.owner, target.tile, game, true);
        const victimSpySat = [...target.owner.buildings].some((b: any) => b.rules.spySat);
        const outcome = (branch: InfiltrationBranch): InfiltrationOutcome => ({ branch, victimEvent, spyEvent, victimSpySat });
        // The branches are an if/else chain in retail (c:74185-74292): only the first matching one takes effect.
        if (target.rules.radar) {
            if (!victimSpySat) {
                game.mapShroudTrait.resetShroud(target.owner, game);
            }
            return outcome(InfiltrationBranch.Radar);
        }
        if (target.rules.power > 0) {
            const blackoutTime = game.rules.general.spyPowerBlackout;
            target.owner.powerTrait?.setBlackoutFor(blackoutTime, game);
            return outcome(InfiltrationBranch.Power);
        }
        if (game.rules.ai.buildTech.includes(target.name)) {
            const side = target.rules.aiBasePlanningSide;
            if (side !== undefined) {
                agent.owner.production.addStolenTech(side);
            }
            return outcome(InfiltrationBranch.TechSteal);
        }
        if (target.superWeaponTrait) {
            target.superWeaponTrait.getSuperWeapon(target)?.resetTimer();
            return outcome(InfiltrationBranch.SuperWeapon);
        }
        if (target.rules.storage > 0) {
            // Retail n = Math::RoundToInt(AvailableMoney x float32 SpyMoneyStealPercent) (c:74226-74229, asm:151224-151226,
            // asm:1659697): the fmul and the fistp both run under control word 0x0E7F, so the exact product is cut toward zero.
            // ceiling: retail has no clamp on p; the clamp keeps credits non-negative (Player.credits throws). Upgrade: model TakeMoney for p > 1.
            const stealPercent = clamp(game.rules.general.spyMoneyStealPercent, 0, 1);
            const stolenAmount = Math.trunc(X87Chop.mul(target.owner.credits, stealPercent));
            target.owner.credits -= stolenAmount;
            agent.owner.credits += stolenAmount;
            return outcome(InfiltrationBranch.Cash);
        }
        if (target.factoryTrait &&
            [FactoryType.InfantryType, FactoryType.UnitType].includes(target.factoryTrait.type)) {
            agent.owner.production?.addVeteranType(target.factoryTrait.type);
            return outcome(InfiltrationBranch.Veteran);
        }
        return outcome(InfiltrationBranch.None);
    }
}
