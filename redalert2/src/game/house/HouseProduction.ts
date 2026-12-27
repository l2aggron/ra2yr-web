import { Mission } from '@/game/type/Mission';
import { ObjectType } from "@/engine/type/ObjectType";
import type { Game } from "@/game/Game";
import type { Player } from "@/game/Player";
import type { Building } from "@/game/gameobject/Building";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { FactoryStatus } from "@/game/gameobject/trait/FactoryTrait";
import { FactoryType, type TechnoRules } from "@/game/rules/TechnoRules";
import { coordsOf, distance3, canBeRecruited, isHumanControlled, type TeamMember } from "@/game/team/Team";
import { ProductionTrait } from "@/game/trait/ProductionTrait";
import { computerCanBuild } from "./computerCanBuild";
import { chooseHarvester } from "./chooseHarvester";
import { baseCentre, type BaseCentre } from "./baseCentre";
import type { Tile } from "@/game/map/Tile";
import { GameMath } from "@/game/math/GameMath";
import { nearByLocation } from "@/game/map/nearByLocation";
import { SpeedType } from "@/game/type/SpeedType";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { SlaveMinerTrait } from "@/game/gameobject/trait/SlaveMinerTrait";
import type { BaseNode } from "../MapHouses";
import { chooseNode, isNodeBuilt, placeNode } from "./baseNodes";
import { respondToAttack } from "./baseDefense";
import { HouseFactory } from "./HouseFactory";

const kinds = [ObjectType.Vehicle, ObjectType.Infantry, ObjectType.Aircraft];

function computer(house: Player, game: Game): boolean {
    return !house.isNeutral && !isHumanControlled(house, game.isCampaign);
}

/** One pass in scenario order. AI triggers (3.4) precede the chooser for the same house. */
export function updateComputerHouses(game: Game): void {
    for (const house of game.getAllPlayers()) {
        if (!computer(house, game)) continue;
        game.aiTriggers?.update(house);
        game.houseProduction?.chooseFor(house);
    }
}

function kindOf(factory: FactoryType): ObjectType | undefined {
    switch (factory) {
        case FactoryType.BuildingType: return ObjectType.Building;
        case FactoryType.UnitType:
        case FactoryType.NavalUnitType: return ObjectType.Vehicle;
        case FactoryType.InfantryType: return ObjectType.Infantry;
        case FactoryType.AircraftType: return ObjectType.Aircraft;
    }
}

export class HouseProduction {
    private readonly choices = new Map<Player, Map<ObjectType, TechnoRules>>();
    private readonly noOre = new Set<Player>();
    private readonly latched = new Set<Player>();
    // Insertion order is FactoryClass creation order, including after a building starts again.
    private readonly items = new Map<Building, HouseFactory>();

    constructor(private readonly game: Game) {}

    respondToAttack(victim: any, attacker: any): void {
        respondToAttack(this.game, victim, attacker);
    }

    readonly nodes = new Map<Player, BaseNode[]>();

    setNodes(house: Player, nodes: BaseNode[]): void {
        // ceiling: implement numeric placeholders and WallTower selection for maps using them.
        const known = nodes.filter(node => {
            if (this.game.rules.hasObject(node.name, ObjectType.Building)) return true;
            console.warn(`Unknown base node ${node.name} for ${house.name} at ${node.rx},${node.ry}`);
            return false;
        });
        if (known.length) this.nodes.set(house, known);
    }

    isNodeBuilt(house: Player, node: BaseNode): boolean {
        return isNodeBuilt(this.game, house, node);
    }

    // 0x42EB50. Campaign scans ignore the placed byte and the attempt counter.
    private firstUnbuilt(house: Player, name?: string): BaseNode | undefined {
        return this.nodes.get(house)?.find(n => (!name || n.name === name) && !this.isNodeBuilt(house, n));
    }

    private readonly centres = new Map<Player, BaseCentre>();
    private readonly overrides = new Map<Player, Tile>();

    recalculate(house: Player): void {
        this.centres.set(house, baseCentre(this.game, house, this.overrides.get(house)));
    }

    base(house: Player): BaseCentre {
        const cached = this.centres.get(house);
        return { tile: this.overrides.get(house) ?? cached?.tile, radius: cached?.radius ?? 0 };
    }

    setCentre(house: Player, tile?: Tile): void {
        if (tile) this.overrides.set(house, tile);
        else this.overrides.delete(house);
    }

    // 0x500200. The three zone scores of Infantry and Unit are all zero.
    postFor(unit: any, exit: Tile = unit.tile, house: Player = unit.owner): Tile | undefined {
        const { tile, radius } = this.base(house);
        const distance = this.game.generateRandomInt(0, Math.min(2048, Math.max(768, radius)));
        // ceiling: replace the range draw with the low byte of State() when exposed.
        const facing = this.game.generateRandomInt(0, 255) << 8;
        if (!tile) return undefined;
        const angle = (((facing << 16) >> 16) - 0x3fff) * -0.0000958767;
        const rx = tile.rx + Math.floor((128 + GameMath.cos(angle) * distance) / 256);
        const ry = tile.ry + Math.floor((128 - GameMath.sin(angle) * distance) / 256);
        const map = this.game.map;
        let origin = rx < 0 || ry < 0 || rx >= 512 || ry >= 512 ? tile :
            map.tiles.getByMapCoords(rx, ry) ?? map.tiles.getPlaceholderTile(rx, ry);
        if (!map.isWithinBounds(origin)) origin = map.clampWithinBounds(origin);
        const islands = map.terrain.getIslandIdMap(SpeedType.Track, false, false);
        // ceiling: a barracks footprint can have no graph node. Use its first exit
        // cell in that case, until Terrain models the linked unit on the footprint.
        const zone = islands.get(unit.tile, false) ?? islands.get(exit, false);
        if (zone === undefined) return undefined;
        return nearByLocation(this.game, origin, SpeedType.Track, zone);
    }

    assignPost(unit: any, exit?: Tile, house: Player = unit.owner, hasFactory = true): void {
        const tile = this.postFor(unit, exit, house);
        if (tile && hasFactory) {
            unit.guardMode = true;
            unit.guardArea = { tile, onBridge: this.game.map.tileOccupation.getBridgeOnTile(tile), housePost: true };
        }
    }

    // ceiling: only campaign HouseProduction releases. The skirmish bot gives its own orders.
    release(unit: any, building: Building, exit: Tile): void {
        if (unit.isInfantry()) {
            // Area Guard comes first and stays when a building with no Factory gives no post (c:59254-59262).
            unit.guardMode = true;
            this.assignPost(unit, exit, building.owner, !!building.rules.factory);
        }
        // ceiling: Jumpjet ProcessFactoryExit and ProcessLanding (asm 1362376..1362515,
        // 587884..588023) do not establish a PerCellProcess call on leaving the cell.
        // ConsideredAircraft use a plain MoveTask, which never clears a pending exit.
        else if (building.rules.weaponsFactory && !building.rules.naval && !unit.rules.consideredAircraft) {
            unit.awaitingHouseExit = true;
        }
    }

    clearGate(unit: any): void {
        if (!unit.awaitingHouseExit) return;
        unit.awaitingHouseExit = false;
        if (unit.team || unit.rules.harvester || unit.rules.weeder || !computer(unit.owner, this.game)) return;
        if (unit.rules.enslaves && unit.rules.deploysInto) {
            unit.traits.get(SlaveMinerTrait).scanAtExit(unit, this.game);
            return;
        }
        this.assignPost(unit);
    }

    returnToPost(unit: any): void {
        const post = unit.guardArea;
        if (!post?.housePost) return;
        // ceiling: stagger passes by id and use the midpoint of Random(1,5)
        // instead of drawing a new delay after each pass (asm 374372..374391).
        const period = Math.trunc(this.game.rules.missionControl(Mission.AreaGuard).rate * 900) + 3;
        if ((this.game.currentTick + unit.id) % period !== 0) return;
        // ceiling: retail drops a passive target outside stray (asm 374216..374237).
        // Wait for the attack task to finish before returning.
        if (!unit.unitOrderTrait.isIdle() || !unit.moveTrait || unit.moveTrait.isDisabled()
            || unit.tile === post.tile || !computer(unit.owner, this.game)) return;
        const range = unit.armedTrait?.computeGuardScanRange() ?? Math.min(16, 2 * (unit.rules.guardRange || 0));
        const stray = Math.trunc(1.1 * range * 256);
        if (distance3(coordsOf(unit), coordsOf(post.tile)) > stray) {
            unit.unitOrderTrait.addTask(new MoveTask(this.game, post.tile, !!post.onBridge));
        }
    }

    item(building: Building): HouseFactory | undefined {
        return this.items.get(building);
    }

    *itemsFor(house: Player): Iterable<HouseFactory> {
        for (const [building, item] of this.items) {
            if (building.owner === house) yield item;
        }
    }

    choice(house: Player, kind: ObjectType): TechnoRules | undefined {
        return this.choices.get(house)?.get(kind);
    }

    markNoOre(house: Player): void {
        this.noOre.add(house);
    }

    chooseFor(house: Player): void {
        if (house.iq >= this.game.rules.iq.production) this.latched.add(house);
        if (this.game.currentTick % 8 !== 0) return;
        let open = this.choices.get(house);
        if (!open) this.choices.set(house, open = new Map());
        const nodes = this.nodes.get(house);
        if (nodes && !open.has(ObjectType.Building)
            && [...house.buildings].some(b => this.game.rules.ai.buildConst.includes(b.name))) {
            const node = this.firstUnbuilt(house);
            // ceiling: naval refusal pruning and action 30 need the naval flag
            // and plan centre (absent in the 14 maps).
            const type = node && chooseNode(this.game, house, nodes, node);
            if (type) open.set(ObjectType.Building, type);
        }
        for (const kind of kinds) {
            if (open.has(kind)) continue;
            const harvester = kind === ObjectType.Vehicle
                ? chooseHarvester(house, this.game, this.noOre.has(house)) : undefined;
            const type = harvester ?? this.chooseType(house, kind);
            if (type) open.set(kind, type);
        }
    }

    private chooseType(house: Player, kind: ObjectType): TechnoRules | undefined {
        const game = this.game;
        const demand = new Map<string, { type: TechnoRules; missed: number; oldest: number }>();
        for (const team of game.teams) {
            if (team.owner !== house || !((team.type.reinforce && !team.isFullStrength)
                || (!team.isForcedActive && !team.isHasBeen))) continue;
            for (const entry of team.missingTypes()) {
                if (entry.type !== kind) continue;
                const need = demand.get(entry.typeName);
                if (need) {
                    need.missed++;
                    need.oldest = Math.min(need.oldest, team.creationTick);
                } else {
                    const type = game.rules.getObject(entry.typeName, kind) as TechnoRules;
                    demand.set(entry.typeName, { type, missed: 1, oldest: team.creationTick });
                }
            }
        }
        for (const obj of house.getOwnedObjectsByType(kind, true)) {
            const need = demand.get(obj.name);
            if (need?.missed && canBeRecruited(obj as unknown as TeamMember, house, game)) need.missed--;
        }
        let earliest: TechnoRules | undefined;
        let firstTick = Infinity;
        let maximum = 0;
        const list: TechnoRules[] = [];
        for (const { type, missed, oldest } of [...demand.values()].sort((a, b) => a.type.index - b.type.index)) {
            if (!missed || !computerCanBuild(house, type)
                || game.sellTrait.computePurchaseValue(type, house) > house.credits) continue;
            if (oldest < firstTick) {
                earliest = type;
                firstTick = oldest;
            }
            // asm:453392-453405. A smaller count skips only the restart.
            if (missed > maximum) {
                maximum = missed;
                list.length = 0;
            }
            list.push(type);
        }
        const r = game.generateRandomInt(0, 2147483646);
        if (game.rules.general.fillEarliestTeamProbability[house.difficultyIndex] * 0.01
            > r * 4.656612877414201e-10) return earliest;
        return list.length ? list[game.generateRandomInt(0, list.length - 1)] : undefined;
    }

    tickItems(): void {
        for (const [building, item] of this.items) item.tick(this.game.currentTick, building.owner);
    }

    abandon(building: Building, oldOwner: Player): void {
        const item = this.item(building);
        if (!item) return;
        item.refund(oldOwner, this.game.sellTrait.computePurchaseValue(item.rules, oldOwner));
        this.choices.get(oldOwner)?.delete(item.rules.type);
        this.items.delete(building);
    }

    /** 0x4500F0. Completion precedes the gates for starting another item. */
    updateBuilding(building: Building): void {
        const house: Player = building.owner;
        const trait = building.factoryTrait!;
        if (trait.isCloningVats || building.warpedOutTrait.isActive() || !computer(house, this.game)) return;
        const kind = kindOf(trait.type);
        if (kind === undefined) return;
        const item = this.item(building);
        const now = this.game.currentTick;
        if (item) {
            if (!item.isComplete || now < item.retryAt) return;
            // ceiling: Delivering approximates the radio link until the port models its release frame.
            const busy = kind === ObjectType.Infantry && trait.status === FactoryStatus.Delivering;
            if (!busy) this.choices.get(house)?.delete(kind);
            const answer = kind === ObjectType.Building
                ? placeNode(this.game, house, item, this.nodes.get(house), this.firstUnbuilt(house, item.rules.name), this.base(house).tile)
                : busy ? "blocked" : trait.deliver(building, item, this.game, true);
            if (answer === "blocked") {
                item.retryAt = now + Math.trunc(this.game.rules.general.placementDelay * 900);
                return;
            }
            if (answer === "refused") this.abandon(building, house);
            else {
                this.items.delete(building);
                house.addUnitsBuilt(item.rules, 1);
            }
            return;
        }
        if ((!house.productionBegun && !this.latched.has(house))
            || building.buildStatus !== BuildStatus.Ready || house.credits <= 10) return;
        const type = this.choice(house, kind);
        if (!type || (kind === ObjectType.Vehicle && building.rules.naval !== type.naval)) return;
        const production = house.production!;
        const timing = this.game.traits.get(ProductionTrait) as ProductionTrait;
        // ProductionTrait maintains this private factor on every power change.
        const frames = timing.getBuildTimeFrames(type, production.getFactoryCount(trait.type), production["buildSpeedModifier"]);
        const price = this.game.sellTrait.computePurchaseValue(type, house);
        this.items.set(building, new HouseFactory(type, price, frames, now));
    }

    private centreState(house: Player): number[] {
        const base = this.centres.get(house);
        const override = this.overrides.get(house);
        return [base?.tile?.rx ?? -1, base?.tile?.ry ?? -1, base?.radius ?? 0,
            override?.rx ?? -1, override?.ry ?? -1];
    }

    debugState() {
        return {
            houses: this.game.getAllPlayers().map((house: Player) => ({
                centre: this.centreState(house),
                noOre: this.noOre.has(house),
                latched: this.latched.has(house),
                nodes: (this.nodes.get(house) ?? []).map(n => [
                    this.game.rules.getObject(n.name, ObjectType.Building).index, n.rx, n.ry,
                ]),
                choices: [ObjectType.Building, ...kinds].map(kind => this.choice(house, kind)?.index ?? -1),
            })),
            items: [...this.items].map(([building, item]) => ({
                building: building.id, kind: item.rules.type, index: item.rules.index,
                stage: item.stage, rate: item.rate, timerStart: item.timerStart, price: item.creditsEach,
                balance: item.balance, onHold: item.onHold, retryAt: item.retryAt,
            })),
        };
    }

    pushHash(out: number[]): void {
        const { houses, items } = this.debugState();
        out.push(houses.length);
        for (const h of houses) {
            out.push(+h.latched, +h.noOre, ...h.choices, ...h.centre, h.nodes.length);
            for (const node of h.nodes) out.push(...node);
        }
        out.push(items.length);
        for (const i of items) out.push(i.building, i.kind, i.index, i.stage, i.rate, i.timerStart,
            i.price, i.balance, +i.onHold, i.retryAt);
    }
}
