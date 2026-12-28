import { ObjectType } from '@/engine/type/ObjectType';
import { SideType } from '../SideType';
import type { Game } from '../Game';
import type { Player } from '../Player';
import type { BaseNode } from '../MapHouses';
import type { TechnoRules } from '../rules/TechnoRules';
import type { AiRules } from '../rules/AiRules';

export function prerequisitesMet(ai: AiRules, type: TechnoRules, owned: Set<string>): boolean {
    const groups: Record<string, readonly string[]> = {
        POWER: ai.buildPower, FACTORY: ai.buildWeapons, BARRACKS: ai.buildBarracks,
        RADAR: ai.buildRadar, TECH: ai.buildTech, PROC: ai.buildRefineries,
    };
    return type.prerequisite.every(key => (groups[key.toUpperCase()] ?? [key]).some(n => owned.has(n)));
}

// FirstBuildableFromArray 0x5051E0 ignores tech level and AIBuildThis.
export function baseSelection(game: Game, house: Player) {
    const { rules } = game;
    const { ai } = rules;
    const country = house.country!;
    const parent = rules.findCountryByName(country.parentCountry || country.name) ?? country.name;
    const side = [SideType.GDI, SideType.Nod, SideType.Yuri, SideType.Civilian, SideType.Mutant].indexOf(Number(country.side));
    const allowed = (t: TechnoRules) => t.owner.includes(parent)
        && (t.planningSideRaw === -1 || t.planningSideRaw === side)
        && (!t.requiredHouses.length || t.requiredHouses.includes(parent)) && !t.forbiddenHouses.includes(parent)
        && (game.gameOpts.superWeapons || !t.superWeapon || ai.buildTech.includes(t.name)
            || !rules.getSuperWeapon(t.superWeapon).disableableFromShell);
    const first = (names: readonly string[]) => names.find(n =>
        rules.buildingRules.has(n) && allowed(rules.getBuilding(n) as TechnoRules));
    return { first, allowed, parent, side };
}

// 0x5054B0. Each pass reads the plan as it stood at the start of that pass.
export function generatePlan(game: Game, house: Player,
    draw = (lo: number, hi: number) => game.generateRandomInt(lo, hi)): BaseNode[] {
    const { rules } = game;
    const { ai, general } = rules;
    const { first, allowed, parent, side } = baseSelection(game, house);
    const candidates = ([...rules.buildingRules.values()] as TechnoRules[]).filter(t =>
        t.aiBuildThis && t.techLevel <= (house.production?.maxTechLevel ?? rules.mpDialogSettings.techLevel) && allowed(t));
    const plan: string[] = [];
    const used = new Set<string>();
    const yard = first(ai.buildConst);
    if (yard && candidates.some(t => t.name === yard)) {
        plan.push(yard);
        used.add(yard);
    }
    const power = first(ai.buildPower);
    if (power) plan.push(power);
    [first(ai.buildBarracks), first(ai.buildWeapons)].forEach((name, i) => {
        const j = candidates.findIndex(t => t.name === name);
        if (j >= 0 && candidates[i]) [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    });
    let remaining = candidates.length - 1;
    while (remaining > 0) {
        const owned = new Set(plan);
        const next = candidates.filter(t => !used.has(t.name) && t.name !== 'GAPLUG' && prerequisitesMet(ai, t, owned));
        if (!next.length) {
            const plug = candidates.find(t => t.name === 'GAPLUG' && !used.has(t.name));
            if (!plug) break;
            next.push(plug);
        }
        for (const t of next) {
            used.add(t.name);
            remaining--;
            plan.push(t.name);
        }
    }
    const d = house.difficultyIndex;
    const refinery = first(ai.buildRefineries);
    const harvests = general.harvesterUnit.some(n => rules.hasObject(n, ObjectType.Vehicle) &&
        (rules.getObject(n, ObjectType.Vehicle) as TechnoRules).owner.includes(parent));
    const extras = harvests ? general.aiExtraRefineries[d] : general.aiSlaveMinerNumber[d] - 1;
    const k = refinery ? plan.indexOf(refinery) : -1;
    if (refinery && k >= 0 && k < plan.length - 1) {
        for (let i = 0; i < extras; i++) plan.splice(draw(k, plan.length - 1) + 1, 0, refinery);
    }
    for (let i = 0; i < (general.baseDefenseCounts[side]?.[d] ?? 0); i++)
        plan.splice(draw(3, plan.length - 1) + 1, 0, '-1');
    return plan.map(name => ({ name, pseudo: name === '-1' ? -1 : undefined, rx: 0, ry: 0, placed: false, attempts: 0 }));
}
