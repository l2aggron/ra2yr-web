import { updateBaseEdge } from "@/game/house/houseEdge";
import { QueueType, ProductionQueue } from './ProductionQueue';
import { BuildCat, FactoryType } from '../../rules/TechnoRules';
import { ObjectType } from '@/engine/type/ObjectType';
import { EventDispatcher } from '@/util/event';
import { fnv32a, pushHashDouble, pushHashString } from '@/util/math';
import { PrereqCategory } from '@/game/rules/GeneralRules';
import { SideType } from '@/game/SideType';
const PREREQ_MAP = new Map()
    .set("POWER", PrereqCategory.Power)
    .set("FACTORY", PrereqCategory.Factory)
    .set("BARRACKS", PrereqCategory.Barracks)
    .set("RADAR", PrereqCategory.Radar)
    .set("TECH", PrereqCategory.Tech)
    .set("PROC", PrereqCategory.Proc);
export function productionTechLevel(production: Production, type: { techLevel: number }): number {
    return production.techLevels?.get(type) ?? type.techLevel;
}

export class Production {
    // The map is shared by this game's production instances, never the rules.
    declare techLevels?: Map<any, number>;
    private player: any;
    /** The highest TechLevel the house may build: a campaign house's own `TechLevel=` (house+0x1D4), else the mp dialog value. */
    public readonly maxTechLevel: number;
    private gameOpts: any;
    private rules: any;
    private allAvailableObjects: any[];
    private buildSpeedModifier: number;
    private queues: Map<QueueType, ProductionQueue>;
    private _onQueueUpdate: EventDispatcher<any>;
    private primaryFactories: Map<any, any>;
    private factoryCounts: Map<any, number>;
    private veteranTypes: Set<any>;
    private stolenTech: Set<SideType>;
    static factory(player: any, rules: any, gameOpts: any, availableObjects: any[], techLevel: number = rules.mpDialogSettings.techLevel): Production {
        const production = new Production(player, techLevel, gameOpts, rules, availableObjects);
        const maxQueueSize = rules.general.maximumQueuedObjects + 1;
        production.addQueue(QueueType.Structures, new ProductionQueue(QueueType.Structures, 1, 1));
        production.addQueue(QueueType.Armory, new ProductionQueue(QueueType.Armory, 1, 1));
        production.addQueue(QueueType.Infantry, new ProductionQueue(QueueType.Infantry, maxQueueSize, maxQueueSize));
        production.addQueue(QueueType.Vehicles, new ProductionQueue(QueueType.Vehicles, maxQueueSize, maxQueueSize));
        production.addQueue(QueueType.Ships, new ProductionQueue(QueueType.Ships, maxQueueSize, maxQueueSize));
        production.addQueue(QueueType.Aircrafts, new ProductionQueue(QueueType.Aircrafts, 0, maxQueueSize));
        return production;
    }
    constructor(player: any, techLevel: number, gameOpts: any, rules: any, availableObjects: any[]) {
        this.player = player;
        this.maxTechLevel = techLevel;
        this.gameOpts = gameOpts;
        this.rules = rules;
        this.allAvailableObjects = availableObjects;
        this.buildSpeedModifier = 1;
        this.queues = new Map();
        this._onQueueUpdate = new EventDispatcher();
        this.primaryFactories = new Map();
        this.factoryCounts = new Map();
        this.veteranTypes = new Set();
        this.stolenTech = new Set();
    }
    get onQueueUpdate() {
        return this._onQueueUpdate.asEvent();
    }
    addQueue(type: QueueType, queue: ProductionQueue) {
        this.queues.set(type, queue);
        queue.onUpdate.subscribe(() => this._onQueueUpdate.dispatch(this, queue));
    }
    getQueue(type: QueueType): ProductionQueue {
        const queue = this.queues.get(type);
        if (!queue) {
            throw new Error("No queue found with type " + QueueType[type]);
        }
        return queue;
    }
    getAllQueues(): ProductionQueue[] {
        return [...this.queues.values()];
    }
    getQueueTypeForObject(object: any): QueueType {
        if (object.type === ObjectType.Building) {
            return object.buildCat === BuildCat.Combat
                ? QueueType.Armory
                : QueueType.Structures;
        }
        if (object.type === ObjectType.Infantry) {
            return QueueType.Infantry;
        }
        if (object.type === ObjectType.Vehicle) {
            return object.naval ? QueueType.Ships : QueueType.Vehicles;
        }
        if (object.type === ObjectType.Aircraft) {
            return QueueType.Aircrafts;
        }
        throw new Error("Unsupported object type " + ObjectType[object.type]);
    }
    getQueueForObject(object: any): ProductionQueue {
        return this.getQueue(this.getQueueTypeForObject(object));
    }
    getQueueTypeForFactory(type: FactoryType): QueueType {
        if (type === FactoryType.InfantryType)
            return QueueType.Infantry;
        if (type === FactoryType.UnitType)
            return QueueType.Vehicles;
        if (type === FactoryType.AircraftType)
            return QueueType.Aircrafts;
        if (type === FactoryType.NavalUnitType)
            return QueueType.Ships;
        throw new Error("Unsupported factory type " + FactoryType[type]);
    }
    getFactoryTypeForQueueType(type: QueueType): FactoryType {
        if (type === QueueType.Structures || type === QueueType.Armory) {
            return FactoryType.BuildingType;
        }
        if (type === QueueType.Infantry)
            return FactoryType.InfantryType;
        if (type === QueueType.Vehicles)
            return FactoryType.UnitType;
        if (type === QueueType.Aircrafts)
            return FactoryType.AircraftType;
        if (type === QueueType.Ships)
            return FactoryType.NavalUnitType;
        throw new Error("Unsupported queue type " + QueueType[type]);
    }
    getQueueForFactory(type: FactoryType): ProductionQueue {
        return this.getQueue(this.getQueueTypeForFactory(type));
    }
    // Retail HouseClass::CanBuild (0x4F7870) opens with two short-circuits that
    // jump straight to the build-limit switch, past the prerequisite, tech
    // level and factory machinery alike. Skipping the factory is the point of
    // the Secret Lab: an Allied player dealt TTNK builds a Soviet Tesla Tank,
    // which hasFactoryFor would refuse because no Allied war factory shares an
    // Owner= entry with it -- and refuse again with no war factory at all.
    isAvailableForProduction(object: any): boolean {
        if (this.hasPrerequisiteOverride(object) || this.hasSecretLabFor(object)) {
            return !(object.buildLimit === 0 && !this.player.isAi);
        }
        const level = productionTechLevel(this, object);
        return (object.isAvailableTo(this.player.country) &&
            level !== -1 &&
            level <= this.maxTechLevel &&
            !(object.buildLimit === 0 && !this.player.isAi) &&
            !this.isSuperWeaponBuildingBanned(object) &&
            this.hasFactoryFor(object) &&
            this.meetsPrerequisites(object) &&
            this.meetsStolenTech(object));
    }
    getAvailableObjects(): any[] {
        return this.allAvailableObjects.filter(obj => this.isAvailableForProduction(obj));
    }
    // Retail HouseClass::CanBuild (0x4F7870) rejects a BUILDING type with a
    // DisableableFromShell super weapon while the Superweapons option is off,
    // unless the type is listed in [AI] BuildTech -- which in stock rules is
    // exactly NATECH,GATECH,YATECH, so the battle labs (and the whole tech tree
    // above them) stay buildable while their Force Shield is withheld. The
    // withholding itself happens at the grant, in SuperWeaponTrait, mirroring
    // HouseClass::UpdateSuperWeaponsOwned (0x50AF10).
    private isSuperWeaponBuildingBanned(object: any): boolean {
        return (object.type === ObjectType.Building &&
            !!object.superWeapon &&
            !this.gameOpts.superWeapons &&
            !this.rules.ai.buildTech.includes(object.name) &&
            this.rules.getSuperWeapon(object.superWeapon).disableableFromShell);
    }
    // pType->PrerequisiteOverride (+0x654), an OR list of building types --
    // the key's only use anywhere in the exe. Stock rules: the Navy SEAL off
    // any Pentagon, the Chrono Legionnaire off the Smithsonian, the Yuri Clone
    // off the Kremlin.
    private hasPrerequisiteOverride(object: any): boolean {
        const override: string[] = object.prerequisiteOverride;
        if (!override?.length) {
            return false;
        }
        for (const building of this.player.buildings) {
            if (override.includes(building.name)) {
                return true;
            }
        }
        return false;
    }
    // The second short-circuit: any owned building whose GetSecretProduction()
    // is this very type. The bonus is dealt once at scenario start
    // (SecretLab.drawSecretLabProduction), so it travels with the lab when the
    // lab is captured.
    private hasSecretLabFor(object: any): boolean {
        for (const building of this.player.buildings) {
            if (building.secretProduction === object) {
                return true;
            }
        }
        return false;
    }
    hasFactoryFor(object: any): boolean {
        if (object.owner.length) {
            const factoryType = this.getFactoryTypeFor(object);
            return !!Array.from(this.player.buildings).find((building: any) => building.factoryTrait?.type === factoryType &&
                (factoryType !== FactoryType.UnitType || building.rules.naval === object.naval) &&
                !!building.rules.owner.find((owner: string) => object.owner.includes(owner)));
        }
        return true;
    }
    meetsStolenTech(object: any): boolean {
        // stolenTech stores raw AIBasePlanningSide indices from the infiltrated
        // battle lab (AgentTrait): 0/1 coincide with SideType.GDI/Nod, but YR's
        // third side (YATECH) is index 2 — NOT SideType.Yuri. Without the third
        // check, YR's Psi Commando (PTROOP, RequiresStolenThirdTech=yes) leaks
        // into every barracks at tech 9.
        const THIRD_SIDE_TECH = 2;
        return (!object.requiresStolenAlliedTech || this.stolenTech.has(SideType.GDI)) &&
            (!object.requiresStolenSovietTech || this.stolenTech.has(SideType.Nod)) &&
            (!object.requiresStolenThirdTech || this.stolenTech.has(THIRD_SIDE_TECH));
    }
    getFactoryTypeFor(object: any): FactoryType {
        if (object.type === ObjectType.Building)
            return FactoryType.BuildingType;
        if (object.type === ObjectType.Infantry)
            return FactoryType.InfantryType;
        if (object.type === ObjectType.Aircraft)
            return FactoryType.AircraftType;
        return object.naval ? FactoryType.NavalUnitType : FactoryType.UnitType;
    }
    meetsPrerequisites(object: any): boolean {
        const buildingNames = Array.from(this.player.buildings).map((b: any) => b.name);
        for (const prereq of object.prerequisite) {
            const upperPrereq = prereq.toUpperCase();
            if (PREREQ_MAP.has(upperPrereq)) {
                const category = PREREQ_MAP.get(upperPrereq);
                if (category === undefined) {
                    throw new Error("Unknown prereqName " + upperPrereq);
                }
                const prereqBuildings = this.rules.general.prereqCategories.get(category);
                if (prereqBuildings === undefined) {
                    throw new Error(`Missing prerequisite category ${category} in rules`);
                }
                let hasPrereq = false;
                for (const building of prereqBuildings) {
                    if (buildingNames.indexOf(building) !== -1) {
                        hasPrereq = true;
                        break;
                    }
                }
                if (!hasPrereq && category === PrereqCategory.Proc) {
                    // Retail [General] PrerequisiteProcAlternate=SMIN: an
                    // undeployed Slave Miner counts as a refinery, so Yuri keeps
                    // building while every miner is still packed up.
                    const alternates: string[] = this.rules.general.prerequisiteProcAlternate;
                    hasPrereq = this.player
                        .getOwnedObjectsByType(ObjectType.Vehicle)
                        .some((unit: any) => alternates.includes(unit.name));
                }
                if (!hasPrereq)
                    return false;
            }
            else if (buildingNames.indexOf(upperPrereq) === -1) {
                return false;
            }
        }
        return true;
    }
    getPrimaryFactory(type: FactoryType): any {
        return this.primaryFactories.get(type);
    }
    setPrimaryFactory(building: any, map: any) {
        if (building.rules.factory) {
            this.primaryFactories.set(building.rules.factory, building);
            updateBaseEdge(building, map);
        }
    }
    isPrimaryFactory(building: any): boolean {
        return this.getPrimaryFactory(building.rules.factory) === building;
    }
    incrementFactoryCount(type: FactoryType) {
        this.factoryCounts.set(type, (this.factoryCounts.get(type) ?? 0) + 1);
    }
    decrementFactoryCount(type: FactoryType) {
        if (!this.factoryCounts.get(type)) {
            throw new Error(`Can't decrement factory count ${FactoryType[type]}. Already 0`);
        }
        this.factoryCounts.set(type, this.factoryCounts.get(type)! - 1);
    }
    getFactoryCount(type: FactoryType): number {
        return this.factoryCounts.get(type) ?? 0;
    }
    crownPrimaryFactoryHeir(type: FactoryType) {
        const heir = Array.from(this.player.buildings).find((building: any) => building.rules.factory === type);
        if (heir) {
            this.primaryFactories.set(type, heir);
        }
        else {
            this.primaryFactories.delete(type);
        }
    }
    hasAnyFactory(): boolean {
        return this.primaryFactories.size > 0;
    }
    addVeteranType(type: any) {
        this.veteranTypes.add(type);
    }
    hasVeteranType(type: any): boolean {
        return this.veteranTypes.has(type);
    }
    addStolenTech(type: SideType) {
        this.stolenTech.add(type);
    }
    /**
     * SPEC-NET-HASHCOV-7, in debugGetState key order: buildSpeedModifier as a double; the
     * queues count, then each `ProductionQueue.getHash()` in insertion order; primaryFactories
     * count, then per entry the factory type and the building id; factoryCounts count, then
     * type and count; veteranTypes count, then each type; stolenTech count, then each side.
     * Skipped: player, gameOpts, rules, allAvailableObjects, maxTechLevel (constructor).
     */
    getHash(): number {
        const out: number[] = [];
        pushHashDouble(out, this.buildSpeedModifier);
        out.push(this.queues.size);
        for (const queue of this.queues.values()) {
            out.push(queue.getHash());
        }
        out.push(this.primaryFactories.size);
        for (const [type, building] of this.primaryFactories) {
            out.push(type, building?.id ?? -1);
        }
        out.push(this.factoryCounts.size);
        for (const [type, count] of this.factoryCounts) {
            out.push(type, count);
        }
        out.push(this.veteranTypes.size, ...this.veteranTypes);
        out.push(this.stolenTech.size, ...this.stolenTech);
        if (this.techLevels) {
            for (const [type, level] of [...this.techLevels].sort(([a], [b]) =>
                a.type - b.type || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
                out.push(type.type, level);
                pushHashString(out, type.name);
            }
        }
        return fnv32a(out);
    }
    debugGetState() {
        return {
            buildSpeedModifier: this.buildSpeedModifier,
            queues: [...this.queues.values()].map((queue) => queue.debugGetState()),
            primaryFactories: [...this.primaryFactories].map(([type, building]) => [type, building?.id ?? -1]),
            factoryCounts: [...this.factoryCounts],
            veteranTypes: [...this.veteranTypes],
            stolenTech: [...this.stolenTech],
        };
    }
    dispose() {
        this.queues.clear();
        this.player = undefined;
    }
}
