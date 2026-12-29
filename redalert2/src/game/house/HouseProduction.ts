import { deployGuardMcvs, gatherEscort } from './mcv';
import { addFoundation, removeFoundation, spaced, type BaseEdge } from './baseEdge';
import { generatePlan } from './basePlan';
import { isVehicleBuilding } from '../houseTracking';
import { isQuietAi, isRetailAiHouse } from './isRetailAiHouse';
import { Mission } from '@/game/type/Mission';
import { ObjectType } from "@/engine/type/ObjectType";
import type { Game } from "@/game/Game";
import type { Player } from "@/game/Player";
import type { Building } from "@/game/gameobject/Building";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { FactoryStatus } from "@/game/gameobject/trait/FactoryTrait";
import { FactoryType, type TechnoRules } from "@/game/rules/TechnoRules";
import type { Vehicle } from "@/game/gameobject/Vehicle";
import { queueScatter } from "@/game/gameobject/unit/scatterContent";
import { canScatterForPlacement, coordsOf, distance3, canBeRecruited, isInLimbo, isLive, missionOf, type TeamMember } from "@/game/team/Team";
import { ProductionTrait } from "@/game/trait/ProductionTrait";
import { computerCanBuild } from "./computerCanBuild";
import { UnitDeployUndeployEvent } from '../event/UnitDeployUndeployEvent';
import { AutoRepairTrait } from '../gameobject/trait/AutoRepairTrait';
import { BuildingRepairStartEvent } from '../event/BuildingRepairStartEvent';
import { isFreedSlave } from '../gameobject/unit/isEnslaved';
import { hasFactory } from '../team/aiTriggerConditions';
import { chooseHarvester, countryHarvester, countryVehicle, refinery } from "./chooseHarvester";
import { baseCentre, type BaseCentre } from "./baseCentre";
import type { Tile } from "@/game/map/Tile";
import { X87Chop } from '@/game/math/X87Chop';
import { GameMath } from "@/game/math/GameMath";
import { nearByLocation } from "@/game/map/nearByLocation";
import { SpeedType } from "@/game/type/SpeedType";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { SlaveMinerTrait } from "@/game/gameobject/trait/SlaveMinerTrait";
import type { BaseNode } from "../MapHouses";
import { canReplace, chooseNode, isNodeBuilt, placeNode } from "./baseNodes";
import { respondToAttack } from "./baseDefense";
import { HouseFactory } from "./HouseFactory";

const kinds = [ObjectType.Vehicle, ObjectType.Infantry, ObjectType.Aircraft];

/** One pass in scenario order. AI triggers (3.4) precede the chooser for the same house. */
export function updateComputerHouses(game: Game, step?: (house: Player) => void, checkDefeat = false): void {
    for (const house of game.getAllPlayers()) {
        const computer = isRetailAiHouse(house, game) && (game.isCampaign || !house.defeated);
        if (computer) {
            if (!game.isCampaign) game.houseProduction?.beginPass(house);
            game.aiTriggers?.update(house);
        }
        // HouseClass::Update 0x4F8440 checks defeat between selection and the AI timer.
        if (checkDefeat && house.isCombatant()) game.updateDefeatedPlayers([house]);
        if (!computer || (!game.isCampaign && house.defeated)) continue;
        if (!game.isCampaign) step?.(house);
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

type Economy = ReturnType<HouseProduction['economy']>;

export class HouseProduction {
    private readonly states = new Map<Player, {
        mode: number; aiMode: number; repairUntil: number; navalAllowed: boolean; guards: Map<number, { since: number; next: number; stopping: boolean }>;
    }>();

    state(house: Player) {
        let value = this.states.get(house);
        if (!value) this.states.set(house, value = {
            mode: 0, aiMode: 0, repairUntil: -1, navalAllowed: true, guards: new Map(),
        });
        return value;
    }

    // 0x509700, before ExitObject clears the selected type, even on a retry.
    exitAttempt(house: Player, building: boolean): void {
        const state = this.state(house);
        const { general, ai } = this.game.rules;
        if (house.credits >= general.aiAlternateProductionCreditCutoff) {
            state.mode = 0;
            return;
        }
        if (state.mode === 2) {
            const owns = (names: string[]) => [...house.buildings].some(b => names.includes(b.name));
            if (owns(ai.buildBarracks) && owns(ai.buildWeapons) && house.powerTrait.drain <= house.powerTrait.power
                && this.game.generateRandomInt(0,1)) return;
        }
        state.mode = building ? 2 : 1;
    }

    private parent(house: Player) {
        const country = house.country!;
        return this.game.rules.findCountryByName(country.parentCountry || country.name);
    }

    economy(house: Player) {
        const { rules } = this.game;
        const parent = this.parent(house);
        const side = Number(house.country!.side);
        const mcv = parent && countryVehicle(this.game, parent, rules.general.baseUnit);
        let gather = false, dest = false, war = false, base = false;
        for (const obj of house.getOwnedObjects()) {
            if (isFreedSlave(obj)) continue;
            const r = (obj as unknown as {rules: TechnoRules}).rules;
            gather ||= r.resourceGatherer;
            dest ||= r.resourceDestination;
            war ||= r.weaponsFactory && !r.naval;
            base ||= rules.ai.buildConst.includes(r.name) || r === mcv;
        }
        return { gather, dest, war, base,
            harvester: parent && countryHarvester(this.game,parent),
            refinery: parent && refinery(this.game,parent,side),
            weapons: parent && refinery(this.game,parent,side,rules.ai.buildWeapons) };
    }

    // 0x4F6540. Only the final refinery comparison is strict.
    fine(house: Player, e: Economy): boolean {
        const {dest,gather,war,base,harvester:h,refinery:r,weapons:f} = e;
        if (dest && gather) return true;
        if (!f) return false;
        const cost = (type: TechnoRules) => this.game.sellTrait.computePurchaseValue(type,house);
        const m = house.credits;
        if (r && !h) return gather || (base && m >= cost(r));
        if (!h) return false;
        if (r && !dest) return base && m > cost(r);
        if (!r && gather) return true;
        if (war && m >= cost(h)) return true;
        return base && (m >= cost(f)+cost(h) || (!!r && m >= cost(r)));
    }

    needsMoney(house: Player, e: Economy): boolean {
        if (this.fine(house,e)) return false;
        if (e.dest) {
            // 0x4FD9A0 bounds the global array by this house's building count.
            const names = this.game.rules.ai.buildRefineries;
            let left = house.buildings.size;
            for (const b of this.game.getWorld().getAllObjects()) {
                if (!left) break;
                if (!b.isBuilding()) continue;
                left--;
                if (b.buildStatus === BuildStatus.BuildUp && (b.name === names[0] || b.name === names[1])) return false;
            }
        }
        const target = e.dest ? e.harvester : e.refinery ?? e.weapons;
        if (!target) return true;
        if (this.choice(house,target.type) !== target)
            return house.credits < this.game.sellTrait.computePurchaseValue(target,house);
        for (const item of this.itemsFor(house)) {
            // 0x4FDB13 tests type+0x5EC (ResourceGatherer).
            const matches = e.dest ? item.rules.type === ObjectType.Vehicle && item.rules.resourceGatherer
                : item.rules === target;
            if (matches) return house.credits < item.balance;
        }
        return true;
    }

    // 0x4FDD10 counts the sale immediately. SellTrait pays at the end of BuildDown.
    raiseMoney(house: Player, e: Economy): void {
        const game = this.game;
        const target = e.dest && e.war && e.harvester ? e.harvester :
            e.refinery ?? (e.war ? e.harvester : e.weapons);
        if (!target) return;
        const price = game.sellTrait.computePurchaseValue(target,house);
        const nodes = this.nodes.get(house) ?? [];
        let refunds = 0;
        // A new pass can see the same sales before SellTrait posts their credits.
        for (const b of house.buildings as unknown as Set<Building>) {
            if (b.buildStatus === BuildStatus.BuildDown) refunds += game.sellTrait.computeRefundValue(b);
        }
        if (refunds && house.credits + refunds > price) return;
        for (let i = nodes.length-1; i >= 0; i--) {
            const node = nodes[i];
            if (!this.isNodeBuilt(house,node)) continue;
            const tile = game.map.tiles.getByMapCoords(node.rx,node.ry)!;
            for (const obj of game.map.getGroundObjectsOnTile(tile)) {
                if (obj.owner !== house || obj.name !== node.name) continue;
                if (obj.isBuilding()) {
                    if (obj.rules.unsellable || obj.buildStatus === BuildStatus.BuildDown) continue;
                    // ceiling: the port has no building upgrade slots.
                    refunds += game.sellTrait.computeRefundValue(obj);
                    game.sellTrait.sell(obj,true);
                    if (obj.rules.gate || obj.rules.wall) nodes.splice(i,1);
                } else if (obj.isOverlay()) {
                    game.sellTrait.sell(obj,true);
                    nodes.splice(i,1);
                }
                break;
            }
            if (house.credits + refunds <= price) continue;
            for (const b of this.items.keys()) if (b.owner === house) this.abandon(b,house);
            const open = new Map<ObjectType,TechnoRules>();
            this.choices.set(house,open);
            if (target === e.harvester) {
                this.state(house).mode = 2;
                open.set(ObjectType.Vehicle,target);
            } else {
                let slot = nodes.findIndex(n => !this.isNodeBuilt(house,n));
                if (slot < 0 && nodes.length) slot = 1;
                if (slot <= 0) break;
                nodes.splice(slot,0,{name:target.name,rx:0,ry:0});
                this.state(house).mode = 1;
                this.autoBuild(house,open);
            }
            if (i > 0) return;
            break;
        }
        game.allToHunt(house);
    }

    aiStep(house: Player): void {
        const state = this.state(house);
        const sale = () => {
            for (const obj of [...house.buildings] as unknown as Building[])
                if (!isInLimbo(obj) && !obj.isDestroyed && obj.buildStatus !== BuildStatus.BuildDown) this.game.sellTrait.sell(obj,true);
            this.game.allToHunt(house);
        };
        if (state.aiMode === 4) sale();
        else {
            const until = (this.lastAttack.get(house) ?? 0) + 900;
            if (state.aiMode === 0 && house.credits < 25) state.aiMode = 1;
            if (state.aiMode === 1 && house.credits >= 25) state.aiMode = 0;
            if (state.aiMode === 3 && until < this.game.currentTick) state.aiMode = 0;
            if (until > this.game.currentTick) state.aiMode = 3;
        }
        const e = this.economy(house);
        const rescue = this.needsMoney(house,e);
        const factories = [...house.buildings] as unknown as Building[];
        if (state.aiMode !== 3 && !factories.some(b =>
            !isInLimbo(b) && !b.isDestroyed && b.rules.factory !== FactoryType.None)) sale();
        if (rescue) this.raiseMoney(house,e);
    }

    repair(house: Player): void {
        const { rules,currentTick } = this.game;
        const state = this.state(house);
        if (currentTick <= state.repairUntil || house.iq < rules.iq.repairSell || house.credits < rules.ai.creditReserve) return;
        for (const b of house.buildings as unknown as Set<Building>) {
            if (isInLimbo(b) || b.buildStatus !== BuildStatus.Ready || !b.rules.repairable || b.healthTrait.health >= 100) continue;
            const repair = b.traits.get(AutoRepairTrait);
            if (!repair?.isDisabled()) continue;
            repair.setDisabled(false);
            this.game.events.dispatch(new BuildingRepairStartEvent(b));
            const d = rules.difficulty[house.difficultyIndex].repairDelay;
            // 0x450630 converts both products with _ftol (chop).
            const frames = (scale: number) => Math.trunc(X87Chop.mul(d, scale));
            state.repairUntil = currentTick + this.game.generateRandomInt(frames(225), frames(1800));
            return;
        }
    }

    // 0x5214F7. Focus must be on this cell. Already deployed guards stay put.
    // +0x674 is the locomotor. The moving branch stops it and defers deployment.
    deployGuards(house: Player): void {
        const state = this.state(house);
        const now = this.game.currentTick;
        const delay = this.game.rules.general.aiAutoDeployFrameDelay[house.difficultyIndex];
        // Stock .030 is float32. The x87 chop gives 26 and the timer adds one frame.
        const period = Math.trunc(this.game.rules.missionControl(Mission.Guard).rate * 900) + 1;
        const next: typeof state.guards = new Map();
        // ceiling: retail draws for every infantryman on Guard. We draw only for
        // deployable guards in house order. The random streams already differ.
        for (const u of house.getOwnedObjectsByType(ObjectType.Infantry) as any[]) {
            const r = u.rules;
            if (!u.deployerTrait || !r.deployer || !r.deployFire || r.undeployDelay >= 0 || r.immuneToRadiation ||
                u.deployerTrait.isDeployed()) continue;
            // A cancelled move walks on to its cell. Retail's man has Guard from the cancel on (+0xC0).
            const tasks = u.unitOrderTrait.getTasks();
            const halting = tasks.length > 0 && !u.guardMode &&
                tasks.every((t: any) => t.getMission() === Mission.Move && !isLive(t));
            if (!halting && missionOf(u) !== Mission.Guard) continue;
            const moving = halting || u.isMoving;
            const guard = state.guards.get(u.id) ?? { since: now, next: now, stopping: false };
            next.set(u.id, guard);
            const pass = now >= guard.next;
            if (pass) guard.next = now + period + this.game.generateRandomInt(0, 2);
            if (u.team) continue;
            if (guard.stopping) {
                // +0x6E4: deploy on arrival even between Guard passes.
                if (moving) continue;
                guard.stopping = false;
            } else {
                if (!pass || guard.since + delay >= now || (u.guardArea?.tile && u.guardArea.tile !== u.tile)) continue;
                if (moving) {
                    u.unitOrderTrait.clearOrders();
                    u.unitOrderTrait.cancelAllTasks();
                    guard.stopping = true;
                    continue;
                }
            }
            u.deployerTrait.toggleDeployed();
            if (u.deployerTrait.isDeployed())
                this.game.events.dispatch(new UnitDeployUndeployEvent(u, 'deploy'));
        }
        state.guards = next;
    }

    private readonly choices = new Map<Player, Map<ObjectType, TechnoRules>>();
    private readonly noOre = new Set<Player>();
    private readonly latched = new Set<Player>();
    // Insertion order is FactoryClass creation order, including after a building starts again.
    private readonly items = new Map<Building, HouseFactory>();

    constructor(private readonly game: Game) {}

    respondToAttack(victim: any, attacker: any): void {
        if (isQuietAi(victim.owner, this.game)) return;
        // BuildingClass::ProcessAttack, asm 118136-118145.
        if (!this.game.isCampaign && attacker && victim.isBuilding() && !isVehicleBuilding(victim))
            this.lastAttack.set(victim.owner, this.game.currentTick);
        respondToAttack(this.game, victim, attacker);
    }

    // RegisterGain 0x502A80 / RegisterLoss 0x5025F0 sample the price at each
    // transition. A factory plant can change it while the unit is alive.
    readonly forces = new Map<Player, number[]>();

    trackForce(house: Player, rules: TechnoRules, sign: 1 | -1): void {
        if (this.game.isCampaign || !house) return;
        let category: number;
        switch (rules.type) {
            case ObjectType.Aircraft: category = 0; break;
            case ObjectType.Vehicle: category = rules.consideredAircraft || rules.spawns ? 0 : 1; break;
            case ObjectType.Infantry: category = rules.consideredAircraft ? 0 : 2; break;
            default: return;
        }
        let values = this.forces.get(house);
        if (!values) this.forces.set(house, values = [0,0,0]);
        values[category] += sign * this.game.sellTrait.computePurchaseValue(rules, house);
    }

    readonly nodes = new Map<Player, BaseNode[]>();

    readonly baseSpawnCells = new Map<Player, Tile>();

    readonly edges = new Map<Player, BaseEdge>();
    readonly lastAttack = new Map<Player, number>();

    trackBuilding(b: Building, added: boolean): void {
        if (this.game.isCampaign) return;
        const house = b.owner;
        if (added) {
            const nodes = this.nodes.get(house);
            const node = nodes?.find(n => n.name === b.name && n.rx === b.tile.rx && n.ry === b.tile.ry)
                ?? (b.rules.undeploysInto && nodes?.find(n => n.name === b.name && !n.placed));
            if (node) {
                node.placed = true;
                node.attempts = 0;
            }
        }
        if (!spaced(b)) return;
        let edge = this.edges.get(house);
        if (!edge) this.edges.set(house, edge = { marks: new Set(), cells: new Set() });
        if (added) addFoundation(this.game, edge, b);
        else removeFoundation(this.game, edge, b);
    }

    private generateBasePlan(house: Player): void {
        this.nodes.set(house, generatePlan(this.game, house));
    }

    // 0x7393C0. Guard retries after the final placement check fails.
    clearYardFoundation(unit: Vehicle): void {
        const game = this.game;
        const yard = unit.rules.deploysInto;
        if (game.isCampaign || !yard || !isRetailAiHouse(unit.owner, game) ||
            !(game.rules.getBuilding(yard) as TechnoRules).constructionYard) return;
        const art = game.art.getObject(yard, ObjectType.Building);
        for (let x = 0; x < art.foundation.width; x++) {
            for (let y = 0; y < art.foundation.height; y++) {
                const tile = game.map.tiles.getByMapCoords(unit.tile.rx + x - 1, unit.tile.ry + y - 1);
                if (!tile) continue;
                for (const other of game.map.getGroundObjectsOnTile(tile)) {
                    if (other !== unit && other.isTechno() && !other.isBuilding() && other.owner === unit.owner &&
                        other.tile === tile && canScatterForPlacement(other, tile)) queueScatter(game, other);
                }
            }
        }
    }

    // TechnoClass::Deploy, asm 1420960-1421014.
    yardDeployed(yard: Building): void {
        const house = yard.owner;
        if (this.game.isCampaign || !yard.rules.constructionYard) return;
        if (!isRetailAiHouse(house, this.game)) return;
        const tile = yard.tile;
        this.baseSpawnCells.set(house, tile);
        if (!this.nodes.get(house)?.length) this.generateBasePlan(house);
        const first = this.nodes.get(house)![0];
        if (first) {
            first.rx = tile.rx;
            first.ry = tile.ry;
        }
        this.centres.set(house, { tile, radius: this.base(house).radius });
        house.productionBegun = house.aiTriggersActive = true;
        this.latched.add(house);
        gatherEscort(this.game, house, tile);
    }

    setNodes(house: Player, nodes: BaseNode[]): void {
        // ceiling: campaign maps with numeric placeholders need a separate reader.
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
        return this.nodes.get(house)?.find(n => {
            if ((name && n.name !== name) || this.isNodeBuilt(house, n)) return false;
            if (!name && !this.game.isCampaign && n.placed) {
                if (!canReplace(this.game, house, n, this.lastAttack.get(house) ?? 0)) return false;
                n.rx = n.ry = 0;
            }
            return true;
        });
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
        if (!this.game.isCampaign && !isRetailAiHouse(house, this.game)) return;
        const tile = this.postFor(unit, exit, house);
        if (tile && hasFactory) {
            unit.guardMode = true;
            unit.guardArea = { tile, onBridge: this.game.map.tileOccupation.getBridgeOnTile(tile), housePost: true };
        }
    }

    // Bot seats issue their own orders.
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
        if (unit.team || unit.rules.harvester || unit.rules.weeder || !isRetailAiHouse(unit.owner, this.game)) return;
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
            || unit.tile === post.tile || !isRetailAiHouse(unit.owner, this.game)) return;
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

    beginPass(house: Player): void {
        if (house.iq >= this.game.rules.iq.production) this.latched.add(house);
        if (!this.game.isCampaign && this.latched.has(house)) {
            house.productionBegun = true;
            deployGuardMcvs(this.game, house);
        }
    }

    chooseFor(house: Player): void {
        if (this.game.isCampaign) this.beginPass(house);
        if (!this.game.isCampaign) {
            this.repair(house);
            this.deployGuards(house);
        }
        if (this.game.currentTick % 8 !== 0) return;
        let open = this.choices.get(house);
        if (!open) this.choices.set(house, open = new Map());
        const mode = this.game.isCampaign ? 0 : this.state(house).mode;
        if (mode !== 2) this.autoBuild(house,open);
        const building = open.get(ObjectType.Building);
        if (mode === 1 && building && this.usableFactory(house,building)) return;
        for (const kind of kinds) {
            if (mode === 2 && kind === ObjectType.Infantry) {
                const parent = this.parent(house);
                const unit = open.get(ObjectType.Vehicle);
                if (unit && parent && unit === countryHarvester(this.game,parent)) break;
            }
            if (open.has(kind)) continue;
            const harvester = kind === ObjectType.Vehicle
                ? chooseHarvester(house, this.game, this.noOre.has(house)) : undefined;
            const type = harvester ?? this.chooseType(house, kind);
            if (type) open.set(kind, type);
        }
        if (mode === 2 && (kinds.every(k => !open.has(k)) ||
            kinds.some(k => open.has(k) && !this.usableFactory(house,open.get(k)!)))) this.autoBuild(house,open);
    }

    // FindFactory(1,1,1,house) also requires a positive CanBuild (asm 876839-876848).
    private usableFactory(house: Player, type: TechnoRules): boolean {
        if (!hasFactory(house,type.type,type) || !house.production!.isAvailableForProduction(type)) return false;
        if (!Number.isFinite(type.buildLimit)) return true;
        const built = type.buildLimit < 0 ? house.getLimitedUnitsBuilt(type.name)
            : house.getOwnedObjectsByType(type.type,true).filter(obj => obj.name === type.name).length;
        return built < Math.abs(type.buildLimit);
    }

    private autoBuild(house: Player, open: Map<ObjectType,TechnoRules>): void {
        const nodes = this.nodes.get(house);
        if (nodes && !open.has(ObjectType.Building)
            && [...house.buildings].some(b => this.game.rules.ai.buildConst.includes(b.name))) {
            let node = this.firstUnbuilt(house);
            // 0x4FE3E0 removes one naval node after a refused exit, then scans once more.
            if (!this.game.isCampaign && node && node.pseudo !== -1 && !this.state(house).navalAllowed &&
                (this.game.rules.getBuilding(node.name) as TechnoRules).naval) {
                nodes.splice(nodes.indexOf(node), 1);
                node = this.firstUnbuilt(house);
            }
            const type = node && chooseNode(this.game, house, nodes, node);
            if (type) open.set(ObjectType.Building, type);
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
        for (const [building, item] of this.items) {
            if (!isQuietAi(building.owner, this.game)) item.tick(this.game.currentTick, building.owner);
        }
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
        if (trait.isCloningVats || building.warpedOutTrait.isActive() || !isRetailAiHouse(house, this.game)) return;
        const kind = kindOf(trait.type);
        if (kind === undefined) return;
        const item = this.item(building);
        const now = this.game.currentTick;
        if (item) {
            if (!item.isComplete || now < item.retryAt) return;
            // ceiling: Delivering approximates the radio link until the port models its release frame.
            const busy = kind === ObjectType.Infantry && trait.status === FactoryStatus.Delivering;
            if (!busy && !this.game.isCampaign && (kind === ObjectType.Building || kind === ObjectType.Aircraft ||
                (!building.rules.hospital && !building.rules.armory))) this.exitAttempt(house,kind === ObjectType.Building);
            if (!busy) this.choices.get(house)?.delete(kind);
            const answer = kind === ObjectType.Building
                ? placeNode(this.game, house, item, this.nodes.get(house), this.firstUnbuilt(house, item.rules.name), this.base(house).tile)
                : busy ? "blocked" : trait.deliver(building, item, this.game, true);
            if (answer === "blocked") {
                item.retryAt = now + Math.trunc(this.game.rules.general.placementDelay * 900);
                return;
            }
            if (answer === "refused") {
                if (!this.game.isCampaign && kind === ObjectType.Building && item.rules.naval) {
                    this.state(house).navalAllowed = false;
                }
                this.abandon(building, house);
            }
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

    private economyState(house: Player): number[] {
        const s = this.states.get(house);
        return [s?.mode ?? 0,s?.aiMode ?? 0,s?.repairUntil ?? -1,Number(s?.navalAllowed ?? true),
            s?.guards.size ?? 0,...[...s?.guards ?? []].flatMap(([id,g]) => [id,g.since,g.next,g.stopping ? 1 : 0])];
    }

    debugState() {
        return {
            houses: this.game.getAllPlayers().map((house: Player) => ({
                ...this.game.isCampaign ? {} : { forces: [...this.forces.get(house) ?? [0,0,0]] },
                ...this.game.isCampaign ? {} : { economy: this.economyState(house) },
                lastAttack: this.lastAttack.get(house) ?? 0,
                marks: [...this.edges.get(house)?.marks ?? []].flatMap(t => [t.rx, t.ry]),
                edge: [...this.edges.get(house)?.cells ?? []].flatMap(t => [t.rx, t.ry]),
                centre: this.centreState(house),
                spawn: [this.baseSpawnCells.get(house)?.rx ?? -1, this.baseSpawnCells.get(house)?.ry ?? -1],
                noOre: this.noOre.has(house),
                latched: this.latched.has(house),
                nodes: (this.nodes.get(house) ?? []).map(n => [
                    n.pseudo ?? this.game.rules.getObject(n.name, ObjectType.Building).index, n.rx, n.ry,
                    ...this.game.isCampaign ? [] : [Number(!!n.placed), n.attempts ?? 0],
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
            out.push(+h.latched, +h.noOre, ...h.choices, ...h.centre, ...h.spawn, h.nodes.length);
            if (!this.game.isCampaign) {
                out.push(...h.economy!, ...h.forces!, h.lastAttack, h.marks.length);
                for (const value of h.marks) out.push(value);
                out.push(h.edge.length);
                for (const value of h.edge) out.push(value);
            }
            for (const node of h.nodes) out.push(...node);
        }
        out.push(items.length);
        for (const i of items) out.push(i.building, i.kind, i.index, i.stage, i.rate, i.timerStart,
            i.price, i.balance, +i.onHold, i.retryAt);
    }
}
