import { ObjectType } from "@/engine/type/ObjectType";
import type { Game } from "@/game/Game";
import type { Player } from "@/game/Player";
import { SideType } from "@/game/SideType";
import type { SuperWeapon } from "@/game/SuperWeapon";
import { SuperWeaponType } from "@/game/type/SuperWeaponType";
import type { Building } from "@/game/gameobject/Building";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { FactoryType, type TechnoRules } from "@/game/rules/TechnoRules";
import type { Rules } from "@/game/rules/Rules";
import { hasRadioContact, isInLimbo, missionOf, type TeamMember } from "./Team";
import type { TeamType } from "./TeamTypes";
import type { AiTriggerType } from "./AiTriggerType";

export function compare(count: number, operator: number, operand: number): boolean {
    switch (operator) {
        case 0: return count < operand;
        case 1: return count <= operand;
        case 2: return count === operand;
        case 3: return count >= operand;
        case 4: return count > operand;
        case 5: return count !== operand;
        default: return false;
    }
}

export function activeCount(house: Player | undefined, name: string | undefined, rules: Rules): number {
    if (!house || !name) return 0;
    const kind = rules.buildingRules.has(name) ? ObjectType.Building
        : rules.vehicleRules.has(name) ? ObjectType.Vehicle
        : rules.infantryRules.has(name) ? ObjectType.Infantry : ObjectType.Aircraft;
    // Limbo removes transport passengers, garrisons and Bio Reactor occupants from the count.
    // Unlimbo restores them (RegisterLoss/Gain c:628091,628169, entry c:243581,237780).
    // Retail keeps Tank Bunker vehicles on the map (0x458E50). The port limbos them.
    // ceiling: exclude Technician survivors (+0x6D9, c:58351,64008,218407) once the port creates them.
    const vehicle = kind === ObjectType.Vehicle;
    return house.getOwnedObjectsByType(kind, vehicle).filter(obj => {
        if (obj.name !== name) return false;
        if (obj.limboData) return vehicle && !!obj.limboData.inTankBunker;
        const techno = obj as unknown as { isSpawned: boolean; rules: TechnoRules };
        return techno.isSpawned && (vehicle || !techno.rules.dontScore);
    }).length;
}

/** FindFactory(1, 1, 0, house). The last zero skips CanBuild, including prerequisites. */
export function hasFactory(house: Player, kind: ObjectType, member: TechnoRules): boolean {
    const naval = kind === ObjectType.Vehicle && !!member.naval;
    const factory = kind === ObjectType.Building ? FactoryType.BuildingType
        : kind === ObjectType.Infantry ? FactoryType.InfantryType
        : kind === ObjectType.Aircraft ? FactoryType.AircraftType
        : naval ? FactoryType.NavalUnitType : FactoryType.UnitType;
    for (const obj of house.buildings) {
        const b = obj as unknown as Building;
        if (isInLimbo(b) || b.rules.factory !== factory || !!b.rules.naval !== naval) continue;
        // ceiling: the port starts BuildDown directly. Trace queued Selling if it gains a separate state.
        if (b.buildStatus === BuildStatus.BuildDown) continue;
        // ceiling: verify the +0x660 writers against the port's brownout test.
        if (!(b.poweredTrait?.isPoweredOn() ?? true)) continue;
        if (b.rules.owner.some((country: string) => member.owner.includes(country))) return true;
    }
    return false;
}

/** 0x509610 accepts one matching recruit for the whole entry in a campaign. */
export function canField(game: Game, house: Player, type: TeamType): boolean {
    if (!type.taskForce) return false;
    return type.taskForce.entries.every(entry => {
        const member = game.rules.getObject(entry.typeName, entry.type) as TechnoRules;
        if (hasFactory(house, entry.type, member)) return true;
        if (!game.isCampaign) return false;
        return house.getOwnedObjectsByType(entry.type).some(object => {
            const obj = object as unknown as TeamMember;
            return obj.name === entry.typeName && obj.team?.type !== type && obj.owner === house
                && !obj.isDestroyed && (obj.healthTrait?.getHitPoints() ?? 0) > 0
                && !isInLimbo(obj) && !hasRadioContact(obj)
                && game.rules.missionControl(missionOf(obj)).recruitable
                && (obj.recruitableA || type.autocreate) && (obj.recruitableB || !type.autocreate)
                && (!obj.team || obj.team.type.priority < type.priority)
                && (obj.type !== ObjectType.Aircraft || !obj.primaryWeapon || obj.ammo !== 0);
        });
    });
}

function passes(line: AiTriggerType, house: Player, enemy: Player | undefined, game: Game): boolean {
    const test = (n: number) => compare(n, line.operator, line.operand);
    if (line.condition === -1) return true;
    if (line.condition === 1) return test(activeCount(house, line.objectName, game.rules));
    if (!enemy) return false;
    switch (line.condition) {
        case 0: return test(activeCount(enemy, line.objectName, game.rules));
        case 2: return enemy.powerTrait.power - enemy.powerTrait.drain < 100;
        case 3: return enemy.powerTrait.power < enemy.powerTrait.drain;
        case 4: return test(enemy.credits);
        case 5:
        case 6: {
            const type = line.condition === 5 ? SuperWeaponType.IronCurtain : SuperWeaponType.ChronoSphere;
            // ceiling: getAll lists granted weapons. Verify the grant byte +0x6D against retail.
            return !!house.superWeaponsTrait?.getAll().some((sw: SuperWeapon) =>
                sw.rules.type === type && sw.chargeTicks / sw.rechargeTicks <= 1 - game.rules.general.aiMinorSuperReadyPercent);
        }
        case 7: return test(activeCount(game.getCivilianPlayer(), line.objectName, game.rules));
        default: return false;
    }
}

const sides = [undefined, SideType.GDI, SideType.Nod, SideType.Yuri];

export function conditionMet(line: AiTriggerType, house: Player, enemy: Player | undefined, enoughDefence: boolean,
    ctx: { game: Game; difficulty: number; ignoreGlobal: boolean; defenceTeams: number }): boolean {
    if (!line.team1) return false;
    const { game } = ctx;
    const rules = game.rules;
    const general = rules.general;
    if (line.team1.isBaseDefense || line.team2?.isBaseDefense) {
        if (enoughDefence) return false;
    } else if (!enemy || (general.useMinDefenseRule && ctx.defenceTeams < general.minimumAIDefensiveTeams[house.difficultyIndex])) {
        return false;
    }
    if (!game.isCampaign && !line.isForSkirmish) return false;
    if ((line.isGlobal && ctx.ignoreGlobal) || !line.isEnabled || line.enabled[ctx.difficulty] === false) return false;
    if (!line.owner || (line.owner !== "<all>" && rules.getCountryNames()[Number(house.country?.id)] !== line.owner)) return false;
    if (sides[line.side] !== undefined && sides[line.side] !== Number(house.country?.side)) return false;
    if (line.techLevel > house.production!.maxTechLevel || !passes(line, house, enemy, game)) return false;
    // ceiling: 0x41FEE0 compares Fly zones (9, 1, 0). Assume one zone until the zone builder is traced.
    const available = (type: TeamType) => canField(game, house, type) && (type.max < 0 ||
        game.teams.filter(t => t.owner === house && t.type === type).length < type.max);
    return available(line.team1) && (!line.team2 || available(line.team2));
}
