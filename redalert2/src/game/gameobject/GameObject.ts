import { ObjectType } from '@/engine/type/ObjectType';
import { Traits } from '@/game/Traits';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { fnv32a, pushHashDouble, pushHashString } from '@/util/math';
import { traitHashParts, type ObjectHashParts } from '@/game/HashParts';
import { NotifyOwnerChange } from '@/game/gameobject/trait/interface/NotifyOwnerChange';
import { NotifySpawn } from '@/game/gameobject/trait/interface/NotifySpawn';
import { NotifyUnspawn } from '@/game/gameobject/trait/interface/NotifyUnspawn';
import { NotifyAttack } from '@/game/gameobject/trait/interface/NotifyAttack';
import { DeathType } from '@/game/gameobject/common/DeathType';
export class GameObject {
    public traits: Traits;
    public cachedTraits: {
        tick: any[];
    };
    public isCrashing: boolean;
    public isDestroyed: boolean;
    public deathType: DeathType;
    public isDisposed: boolean;
    public isSpawned: boolean;
    public type: ObjectType;
    public name: string;
    public rules: any;
    public art: any;
    public id: number;
    public position: any;
    [key: string]: any;
    get tile() {
        return this.position.tile;
    }
    get tileElevation() {
        return this.position.tileElevation;
    }
    constructor(type: ObjectType, name: string, rules: any, art: any) {
        this.traits = new Traits();
        this.cachedTraits = { tick: [] };
        this.isCrashing = false;
        this.isDestroyed = false;
        this.deathType = DeathType.Normal;
        this.isDisposed = false;
        this.isSpawned = false;
        this.type = type;
        this.name = name;
        this.rules = rules;
        this.art = art;
    }
    getFoundation() {
        return { width: 1, height: 1 };
    }
    isSmudge() {
        return this.type === ObjectType.Smudge;
    }
    isOverlay() {
        return this.type === ObjectType.Overlay;
    }
    isTerrain() {
        return this.type === ObjectType.Terrain;
    }
    isProjectile() {
        return this.type === ObjectType.Projectile;
    }
    isDebris() {
        return this.type === ObjectType.Debris;
    }
    isBuilding() {
        return false;
    }
    isInfantry() {
        return false;
    }
    isVehicle() {
        return false;
    }
    isAircraft() {
        return false;
    }
    isUnit() {
        return false;
    }
    isTechno() {
        return false;
    }
    update(deltaTime: number) {
        for (const trait of this.cachedTraits.tick) {
            trait[NotifyTick.onTick](this, deltaTime);
        }
    }
    onSpawn(data: any) {
        this.isSpawned = true;
        this.traits.filter(NotifySpawn).forEach((trait) => {
            trait[NotifySpawn.onSpawn](this, data);
        });
    }
    onUnspawn(data: any) {
        this.isSpawned = false;
        this.traits.filter(NotifyUnspawn).forEach((trait) => {
            trait[NotifyUnspawn.onUnspawn](this, data);
        });
    }
    onDestroy(data: any, type: any, reason: any) {
        this.traits.filter(NotifyDestroy).forEach((trait) => {
            trait[NotifyDestroy.onDestroy](this, data, type, reason);
        });
    }
    onOwnerChange(data: any, owner: any) {
        this.traits.filter(NotifyOwnerChange).forEach((trait) => {
            trait[NotifyOwnerChange.onChange](this, data, owner);
        });
    }
    onAttack(data: any, target: any) {
        this.traits.filter(NotifyAttack).forEach((trait) => {
            trait[NotifyAttack.onAttack](this, target, data);
        });
    }
    addTrait(trait: any) {
        this.traits.add(trait);
        if (trait[NotifyTick.onTick]) {
            this.cachedTraits.tick.push(trait);
        }
    }
    getUiName() {
        return this.rules.uiName;
    }
    /**
     * SPEC-NET-HASHCOV-7, in the order `foldObjectParts` and `debugGetState` read: the id, the
     * owner house by name (-1 for none), the position, the class fields (`getHashFields`), then
     * each trait's hash.
     * ceiling: `Game.getHash` walks `World.getAllObjects()`, so an object in limbo outside the
     * world (a garrison occupant, a bunkered tank) is not hashed, except a passenger, which
     * `TransportTrait` folds. Upgrade path: row 8.2c-4.
     */
    getHash() {
        const pos = this.position.worldPosition;
        const out: number[] = [this.id];
        pushHashString(out, this.owner?.name);
        pushHashDouble(out, pos.x);
        pushHashDouble(out, pos.y);
        pushHashDouble(out, pos.z);
        out.push(this.getFieldsHash());
        for (const trait of this.traits.getAll()) {
            out.push(trait.getHash?.() ?? 0);
        }
        return fnv32a(out);
    }
    /**
     * Appends the hash terms of the class's own simulation fields (outside traits), in the key
     * order of `debugGetFields`. A subclass calls `super.getHashFields(out)` first. The base
     * object folds none. Skipped: isCrashing (set by CrashableTrait once the hit points reach 0,
     * which HealthTrait folds) and deathType (set on the death that removes the object).
     */
    getHashFields(_out: number[]): void {}
    /** The fields `getHashFields` folds, as JSON values, in the same key order. */
    debugGetFields(): Record<string, unknown> {
        return {};
    }
    getFieldsHash(): number {
        const out: number[] = [];
        this.getHashFields(out);
        return fnv32a(out);
    }
    getHashParts(): ObjectHashParts {
        const pos = this.position.worldPosition;
        return {
            id: this.id,
            type: ObjectType[this.type],
            name: this.name,
            owner: this.owner?.name ?? null,
            position: [pos.x, pos.y, pos.z],
            fields: this.getFieldsHash(),
            traits: traitHashParts(this.traits.getAll()),
        };
    }
    debugGetState() {
        return {
            id: this.id,
            owner: this.owner?.name ?? null,
            position: this.position.worldPosition.toArray(),
            fields: this.debugGetFields(),
            traits: this.traits.getAll().reduce((acc, trait) => {
                const state = trait.debugGetState?.();
                if (state !== undefined) {
                    acc[trait.constructor.name] = state;
                }
                return acc;
            }, {}),
        };
    }
    dispose() {
        this.isDisposed = true;
        this.traits.dispose();
        this.cachedTraits.tick.length = 0;
    }
}
