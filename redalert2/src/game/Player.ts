import { Color } from '@/util/Color';
import { ObjectType } from '@/engine/type/ObjectType';
import { Traits } from '@/game/Traits';
import type { CloakSensorMap } from './player/CloakSensorMap';
import { fnv32a, pushHashDouble, pushHashString } from '@/util/math';
import { traitHashParts, type PlayerHashParts } from '@/game/HashParts';
import { Country } from '@/game/Country';
import type { Production } from '@/game/player/production/Production';
interface PlayerOwnedObject {
    id: string;
    name: string;
    type: ObjectType;
    owner: Player;
    buildLimit: number;
    dontScore?: boolean;
    limboData?: any;
}
/** What addUnitsBuilt reads of a completed object's type (TechnoRules): its ObjectType, its index in its type list. */
interface BuiltType {
    type: ObjectType;
    name: string;
    buildLimit: number;
    dontScore?: boolean;
    index: number;
}
/** The four categories of the last-built index, retail HouseClass +620 building, +628 unit, +624 infantry, +632 aircraft. */
const JUST_BUILT_TYPES: readonly ObjectType[] = [ObjectType.Building, ObjectType.Vehicle, ObjectType.Infantry, ObjectType.Aircraft];
/**
 * Retail AngerStruct, one element of HouseClass+0x5604 AngerNodes: the anger
 * this house holds toward `house`. The HouseClass constructor (gamemd.exe.asm:
 * 438379-438543) gives every existing house a zero node for the new house and
 * the new house a zero node for every existing one, in array order; no house
 * holds a node for itself. Game.addPlayer does the same (SPEC-TGT-37).
 */
export interface AngerNode {
    house: Player;
    anger: number;
}
export class Player {
    /** Last selection command, including foreign ids that cannot receive orders. */
    previousSelection: number[] = [];
    private _credits: number = 0;
    public readonly name: string;
    public readonly country?: Country;
    public readonly startLocation: any;
    public readonly color: Color;
    public isAi: boolean = false;
    // Retail HouseClass+0x24C IQLevel2, the house IQ that CellClass::
    // ScatterContent (0x481670) compares with [IQ] Scatter. The constructor
    // starts every house at 0 (HouseClass::Construct, gamemd.exe.asm:437721,
    // :437857, :437897-437899); PlayerFactory raises a computer house.
    public iq: number = 0;
    /**
     * Retail HouseClass+0x1E0, a map house's `Edge=` (North 0, East 1, South 2,
     * West 3, Air 4; -1 = none). GameFactory sets it for a campaign house.
     * ceiling: no reader yet; retail's readers (paradrop, spy plane, house
     * anger) come with their rows.
     */
    public edge: number = -1;
    public baseEdge = 0;
    /**
     * Retail HouseClass+0x1ED IsInPlayerControl, a map house's `PlayerControl=`
     * (0x500B40 c:217007-217008). Stored only; what it grants is row 1.2b.
     */
    public isInPlayerControl: boolean = false;
    /** A map house's raw `Allies=` names, for the alliances of row 1.2b (SPEC-HSCN-7). */
    public allyNames: string[] = [];
    // SPEC-HSCN-73. ceiling: campaign factory AI (c:68167) and the AI trigger driver
    // (c:623445) will read these orders when row 3.4 supplies those readers.
    public hateUntil = 0;
    public quietAi = false;
    public productionBegun = false;
    // Action 6 sets HouseClass+0x249.
    public allToHunt = false;
    public aiTriggersActive = false;
    public defeated: boolean = false;
    public resigned: boolean = false;
    public dropped: boolean = false;
    private objectsByType: Map<ObjectType, Set<PlayerOwnedObject>> = new Map();
    private objectsById: Map<string, PlayerOwnedObject> = new Map();
    public readonly traits: Traits = new Traits();
    /** Retail PointTotal (house +0x54E8): kills, captures and ore, live during the game. */
    public score: number = 0;
    /**
     * The score screen's Score: `score` clamped at 0, plus the random bonus of a house that is
     * not defeated (retail MPScore 0x5C98A0). Set once by `Game.finalizeScores()`, from `Game.end()` or the
     * Quit path of the game screen; undefined before it.
     */
    public finalScore?: number;
    private limitedUnitsBuiltByName: Map<string, number> = new Map();
    private unitsBuiltByType: Map<ObjectType, number> = new Map();
    private scoredBuilt: number = 0;
    private missionKills = 0;
    private unitsKilledByType: Map<ObjectType, number> = new Map();
    private unitsLostByType: Map<ObjectType, number> = new Map();
    /**
     * Retail HouseClass +620 / +628 / +624 / +632: the type index of the last building, vehicle, infantryman and
     * aircraft the house completed, -1 from the constructor 0x4F54A0 (c:207880-207883). Events 19-22 read it
     * (SPEC-TRIG-120); `addUnitsBuilt` and the building capture in Game.changeObjectOwner write it.
     */
    private justBuiltByType: Map<ObjectType, number> = new Map(JUST_BUILT_TYPES.map(type => [type, -1]));
    public buildingsCaptured: number = 0;
    public cratesPickedUp: number = 0;
    public cheerCooldownTicks: number = 0;
    public readonly isObserver: boolean;
    public readonly isNeutral: boolean;
    /**
     * Retail HouseClass+0x1FB (YRpp `HasThreatNode`): the house scores targets
     * with its units' own threat coefficients instead of the [General] Dumb*
     * set (TechnoClass::ThreatCoefficients @0x70CD10). The HouseClass
     * constructor @0x4F54A0 sets it for every house built from a house type
     * (gamemd.exe.asm:438765-438768).
     *
     * ceiling: the second writer, HouseClass::AcquiredThreatNode @0x509130
     * (a building with IsThreatRatingNode=yes), is not modelled - no house
     * without a type owns a unit, so it could never change the value.
     */
    public readonly hasThreatNode: boolean;
    /** Retail HouseClass+0x5604 AngerNodes, in player-list order (SPEC-TGT-37). */
    public readonly angerNodes: AngerNode[] = [];
    /**
     * Retail HouseClass+0x5600 EnemyHouseIndex (-1 = none): the house that
     * updateAnger last picked. ThreatCoefficients @0x70CD10 adds
     * [General] EnemyHouseThreatBonus to a candidate of this house
     * (SPEC-TGT-22).
     */
    public enemyHouse?: Player;
    public aiDifficulty?: any;
    /**
     * Retail HouseClass+0x184 `AIDifficulty`: the index of the difficulty
     * section the house took, 0 = [Easy], 1 = [Normal], 2 = [Difficult].
     * HouseClass::AssignHandicap 0x4F6EC0 writes it; PlayerFactory assigns it
     * (SPEC-DIFF-2..4). Not the lobby enum `aiDifficulty`.
     */
    public difficultyIndex: number = 1;
    /** Retail HouseClass+0x188, FirePower[d] x the country Firepower (SPEC-DIFF-6). */
    public firepowerMultiplier: number = 1;
    /** Retail HouseClass+0x1A8, ROF[d] x the country ROF (SPEC-DIFF-5). */
    public rofMultiplier: number = 1;
    public customBotId?: string;
    public powerTrait?: any;
    public radarTrait?: any;
    public superWeaponsTrait?: any;
    public sharedDetectDisguiseTrait?: any;
    public cloakSensors?: CloakSensorMap;
    public production?: Production;
    get credits(): number {
        return this._credits;
    }
    set credits(value: number) {
        if (value < 0) {
            throw new RangeError("Can't set credits to a negative value");
        }
        this._credits = value;
    }
    constructor(name: string, country?: Country, startLocation?: any, color: Color = new Color(255, 0, 0)) {
        this.name = name;
        this.country = country;
        this.startLocation = startLocation;
        this.color = color;
        this.isObserver = !country;
        this.isNeutral = !!country && country.isPassive();
        this.hasThreatNode = !!country;
    }
    getOrCreateObjectsForType(type: ObjectType): Set<PlayerOwnedObject> {
        let objects = this.objectsByType.get(type);
        if (!objects) {
            objects = new Set();
            this.objectsByType.set(type, objects);
        }
        return objects;
    }
    addOwnedObject(object: PlayerOwnedObject): void {
        const objects = this.getOrCreateObjectsForType(object.type);
        objects.add(object);
        object.owner = this;
        this.objectsById.set(object.id, object);
    }
    removeOwnedObject(object: PlayerOwnedObject): void {
        const objects = this.objectsByType.get(object.type);
        if (!objects || !objects.has(object)) {
            throw new Error(`GameObject ${object.name} does not belong to player ${this.name}`);
        }
        objects.delete(object);
        this.objectsById.delete(object.id);
    }
    getOwnedObjectById(id: string): PlayerOwnedObject | undefined {
        return this.objectsById.get(id);
    }
    getOwnedObjectsByType(type: ObjectType, includeLimbo: boolean = false): PlayerOwnedObject[] {
        let objects = [...(this.objectsByType.get(type) || new Set())];
        if (!includeLimbo) {
            objects = objects.filter(obj => !obj.limboData);
        }
        return objects;
    }
    getOwnedObjects(includeLimbo: boolean = false): PlayerOwnedObject[] {
        let objects: PlayerOwnedObject[] = [];
        [...this.objectsByType.values()].forEach(set => {
            set.forEach(obj => objects.push(obj));
        });
        if (!includeLimbo) {
            objects = objects.filter(obj => !obj.limboData);
        }
        return objects;
    }
    /**
     * True when an owned object passes `predicate`. Walks the owned sets in
     * place, so a per-tick caller (the defeat check, SPEC-END-1) copies
     * nothing. `type` restricts the walk to one object type. The answer of a
     * `some` does not depend on the walk order.
     */
    hasOwnedObject(predicate: (obj: PlayerOwnedObject) => boolean, includeLimbo: boolean = false, type?: ObjectType): boolean {
        if (type !== undefined) {
            const objects = this.objectsByType.get(type);
            return !!objects && Player.setHas(objects, predicate, includeLimbo);
        }
        for (const objects of this.objectsByType.values()) {
            if (Player.setHas(objects, predicate, includeLimbo)) {
                return true;
            }
        }
        return false;
    }
    private static setHas(objects: Set<PlayerOwnedObject>, predicate: (obj: PlayerOwnedObject) => boolean, includeLimbo: boolean): boolean {
        for (const obj of objects) {
            if ((includeLimbo || !obj.limboData) && predicate(obj)) {
                return true;
            }
        }
        return false;
    }
    removeAllOwnedObjects(): void {
        this.objectsByType.forEach(set => set.clear());
        this.objectsById.clear();
    }
    get buildings(): Set<PlayerOwnedObject> {
        return this.getOrCreateObjectsForType(ObjectType.Building);
    }
    addUnitsBuilt(object: BuiltType, count: number): void {
        // Retail JustBuilt 0x4FB6B0 (c:212564-212611) writes the last-built index of the category before its
        // DontScore test, so a DontScore type sets it too (SPEC-TRIG-120).
        this.setJustBuilt(object.type, object.index);
        this.unitsBuiltByType.set(object.type, (this.unitsBuiltByType.get(object.type) ?? 0) + count);
        // Score screen Built column (HouseClass::JustBuilt): DontScore types are not counted.
        if (!object.dontScore) {
            this.scoredBuilt += count;
        }
        if (object.buildLimit < 0) {
            this.limitedUnitsBuiltByName.set(object.name, (this.limitedUnitsBuiltByName.get(object.name) ?? 0) + count);
        }
    }
    /** The last-built type index of category `type` (building, vehicle, infantry, aircraft); -1 before any. */
    getJustBuilt(type: ObjectType): number {
        return this.justBuiltByType.get(type) ?? -1;
    }
    /** Writes the last-built index of `type`; another ObjectType has no such field and is ignored. */
    setJustBuilt(type: ObjectType, index: number): void {
        if (this.justBuiltByType.has(type)) {
            this.justBuiltByType.set(type, index);
        }
    }
    getUnitsBuilt(type?: ObjectType): number {
        if (type !== undefined) {
            return this.unitsBuiltByType.get(type) ?? 0;
        }
        return [...this.unitsBuiltByType.values()].reduce((sum, count) => sum + count, 0);
    }
    /** The score screen's Built value: objects completed by factories and placements, DontScore types excluded. */
    getScoredBuilt(): number {
        return this.scoredBuilt;
    }
    getLimitedUnitsBuilt(name: string): number {
        return this.limitedUnitsBuiltByName.get(name) ?? 0;
    }
    getMissionKills(): number {
        return this.missionKills;
    }
    addUnitsKilled(type: ObjectType, count: number, capture = false): void {
        // SetOwningHouse increments only the multiplayer totals (c:635198-635215).
        if (!capture) this.missionKills += count;
        this.unitsKilledByType.set(type, (this.unitsKilledByType.get(type) ?? 0) + count);
    }
    getUnitsKilled(type?: ObjectType): number {
        if (type !== undefined) {
            return this.unitsKilledByType.get(type) ?? 0;
        }
        return [...this.unitsKilledByType.values()].reduce((sum, count) => sum + count, 0);
    }
    addUnitsLost(type: ObjectType, count: number): void {
        this.unitsLostByType.set(type, (this.unitsLostByType.get(type) ?? 0) + count);
    }
    getUnitsLost(type?: ObjectType): number {
        if (type !== undefined) {
            return this.unitsLostByType.get(type) ?? 0;
        }
        return [...this.unitsLostByType.values()].reduce((sum, count) => sum + count, 0);
    }
    addAngerNode(house: Player): void {
        this.angerNodes.push({ house, anger: 0 });
    }
    /** The anger this house holds toward `house`; 0 without a node. */
    angerToward(house: Player): number {
        return this.angerNodes.find(node => node.house === house)?.anger ?? 0;
    }
    /**
     * Retail HouseClass::UpdateAngerNodes @0x504790 (gamemd.exe.asm:
     * 462471-462570), line by line (SPEC-TGT-38):
     * 1. `amount` is added to every node whose house is `house` (an int add);
     *    a house holds no node for itself, so `house === this` adds nothing.
     * 2. The nodes are walked in order. The best starts at 0 and a node wins
     *    only on a strict `>`, so only positive anger counts and the first of
     *    equal nodes keeps it. A node is skipped when its house is defeated
     *    (+0x1F5), is this house (same ArrayIndex) or is allied to this house
     *    (this house's +0x5788 bit for it).
     * 3. The winner becomes the enemy; no winner leaves no enemy.
     * There is no random draw.
     *
     * `isAllied` answers this house's alliance bit for another house. A caller
     * that still counts a broken alliance (MakeEnemy @0x4F9F90 adds before it
     * clears the bit) passes its own answer.
     */
    updateAnger(amount: number, house: Player, isAllied: (other: Player) => boolean): void {
        for (const node of this.angerNodes) {
            if (node.house === house) {
                node.anger = (node.anger + amount) | 0;
            }
        }
        let best = 0;
        let enemy: Player | undefined;
        for (const node of this.angerNodes) {
            if (node.anger > best && !node.house.defeated && node.house !== this && !isAllied(node.house)) {
                best = node.anger;
                enemy = node.house;
            }
        }
        this.enemyHouse = enemy;
    }
    isCombatant(): boolean {
        return !this.isNeutral && !this.isObserver && !this.defeated;
    }
    canProduceVeteran(object: PlayerOwnedObject): boolean {
        if (!this.production || !this.country) {
            throw new Error("Non-combatants can't produce units");
        }
        const queueType = this.production.getQueueTypeForObject(object);
        const factoryType = this.production.getFactoryTypeForQueueType(queueType);
        return (this.production.hasVeteranType(factoryType) ||
            this.country.hasVeteranUnit(object.type, object.name));
    }
    /**
     * SPEC-NET-HASHCOV-7, in the order `foldPlayerParts` reads: credits as a double, the enemy
     * index, the anger nodes, the fields (`getHashFields`), the production (`Production.getHash`,
     * -1 for none), then each trait's hash.
     */
    getHash(): number {
        const out: number[] = [];
        pushHashDouble(out, this.credits);
        out.push(
            this.enemyIndex(),
            ...this.angerNodes.map(node => node.anger),
            this.getFieldsHash(),
            this.production?.getHash() ?? -1,
            ...this.traits.getAll().map(trait => trait.getHash?.() ?? 0)
        );
        return fnv32a(out);
    }
    /**
     * Retail stores EnemyHouseIndex; the node position names the same house on every client
     * because the nodes follow the player list. -1 for no enemy.
     */
    private enemyIndex(): number {
        return this.enemyHouse ? this.angerNodes.findIndex(node => node.house === this.enemyHouse) : -1;
    }
    /**
     * SPEC-NET-HASHCOV-7, in debugGetFields key order: defeated, resigned, dropped, score,
     * baseEdge, cheerCooldownTicks, then limitedUnitsBuiltByName as its size and per entry the name and
     * the count (BuildLimit reads it).
     * Skipped: the score-screen counters (unitsBuiltByType, scoredBuilt, missionKills, unitsKilledByType,
     * unitsLostByType, buildingsCaptured, cratesPickedUp, finalScore), which only the score
     * screen and the diplomacy screen read, apart from the losses that events 15 and 16 read, and the
     * last-built indexes (justBuiltByType) that events 19-22 read: those conditions fold the value they
     * read (SPEC-NET-HASHCOV-8, row 1.4b-2c-1 AC-19); the owned-object sets (each object folds its owner);
     * the constructor and setup fields (name, country, color, iq, edge, difficulty and
     * multipliers, isAi, allyNames, hasThreatNode).
     */
    private getHashFields(out: number[]): void {
        out.push(this.defeated ? 1 : 0, this.resigned ? 1 : 0, this.dropped ? 1 : 0, this.score, this.baseEdge, this.cheerCooldownTicks);
        out.push(this.limitedUnitsBuiltByName.size);
        for (const [name, count] of this.limitedUnitsBuiltByName) {
            pushHashString(out, name);
            out.push(count);
        }
        if (this.previousSelection.length) out.push(0x1f3, this.previousSelection.length, ...this.previousSelection);
        if (this.hateUntil) out.push(0x5640, this.hateUntil);
        if (this.quietAi) out.push(0x514149);
        if (this.productionBegun) out.push(0x1ee);
        if (this.allToHunt) out.push(0x249);
        if (this.aiTriggersActive) out.push(0x1f2);
        if (this.cloakSensors) out.push(this.cloakSensors.getHash());
    }
    private getFieldsHash(): number {
        const out: number[] = [];
        this.getHashFields(out);
        return fnv32a(out);
    }
    debugGetFields(): Record<string, unknown> {
        return {
            defeated: this.defeated,
            resigned: this.resigned,
            dropped: this.dropped,
            score: this.score,
            baseEdge: this.baseEdge,
            cheerCooldownTicks: this.cheerCooldownTicks,
            limitedUnitsBuiltByName: [...this.limitedUnitsBuiltByName],
            ...(this.previousSelection.length ? { previousSelection: [...this.previousSelection] } : {}),
            ...(this.hateUntil ? { hateUntil: this.hateUntil } : {}),
            ...(this.productionBegun ? { productionBegun: true } : {}),
            ...(this.allToHunt ? { allToHunt: true } : {}),
            cloakSensors: this.cloakSensors?.debugGetState() ?? [],
            ...(this.aiTriggersActive ? { aiTriggersActive: true } : {}),
        };
    }
    getHashParts(): PlayerHashParts {
        return {
            name: this.name,
            credits: this.credits,
            enemyIndex: this.enemyIndex(),
            anger: this.angerNodes.map(node => node.anger),
            fields: this.getFieldsHash(),
            production: this.production?.getHash() ?? -1,
            traits: traitHashParts(this.traits.getAll()),
        };
    }
    debugGetState(): Record<string, any> {
        return {
            name: this.name,
            credits: this.credits,
            fields: this.debugGetFields(),
            production: this.production?.debugGetState() ?? null,
            traits: this.traits.getAll().reduce((acc, trait) => {
                const state = trait.debugGetState?.();
                if (state !== undefined) {
                    acc[trait.constructor.name] = state;
                }
                return acc;
            }, {} as Record<string, any>)
        };
    }
    dispose(): void {
        this.traits.dispose();
        this.production?.dispose();
    }
}
