import { weaponShooter } from '@/game/WeaponTargeting';
import { DeathType } from '@/game/gameobject/common/DeathType';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyTick } from './interface/NotifyTick';
import { GameObject } from '@/game/gameobject/GameObject';
import { isOnContactWarFactoryCell } from '@/game/gameobject/task/move/ExitFactoryTask';
import { GattlingTrait } from '@/game/gameobject/trait/GattlingTrait';
import { World } from '@/game/World';
import { TemporalWarpStartEvent } from '@/game/event/TemporalWarpStartEvent';
import { fnv32a, pushHashString } from '@/util/math';
export class TemporalTrait {
    private gameObject: GameObject;
    private ticksWhenWarpedOut: boolean = true;
    private attackers: Set<GameObject> = new Set();
    private currentTarget?: GameObject;
    private currentWeapon?: any;
    private eraseTicks?: number;
    constructor(gameObject: GameObject) {
        this.gameObject = gameObject;
    }
    [NotifyTick.onTick](gameObject: GameObject, world: World): void {
        const attacker = gameObject.limboData?.bunker ?? gameObject;
        if (attacker.attackTrait && (!attacker.attackTrait.currentTarget || attacker.warpedOutTrait.isActive())) {
            this.releaseCurrentTarget(world);
        }
        if (this.eraseTicks !== undefined) {
            for (const attacker of this.attackers) {
                const weapon = attacker.temporalTrait.currentWeapon;
                if (!weapon) {
                    throw new Error(`Attacker "${attacker.name}" is no longer targeting "${gameObject.name}"`);
                }
                const damage = weapon.rules.damage;
                this.eraseTicks -= damage;
                if (this.eraseTicks <= 0) {
                    gameObject.deathType = DeathType.Temporal;
                    // Retail TemporalClass::Update @0x71A760 finishes an erase in
                    // two steps. First it hands the eraser its own experience
                    // (Veterancy.Add(ownCost, TargetType->GetCost), the raw cost
                    // and no open-topped test), so a Chrono Legionnaire riding a
                    // Battle Fortress is promoted by what it erases.
                    attacker.veteranTrait?.addKillScore(gameObject.rules.cost, attacker, world);
                    // Then RegisterDestruction(eraser), whose open-topped branch
                    // moves the kill credit to the transport. Here the object
                    // that fired is the gunner weapon's owner, which already is
                    // the transport for a gunner shot and the eraser otherwise.
                    const killer = weapon.effectSource === attacker && weapon.gameObject
                        ? weapon.gameObject
                        : attacker;
                    world.destroyObject(gameObject, { player: weaponShooter(killer, weapon).owner, obj: killer, weapon }, true);
                    this.eraseTicks = undefined;
                    break;
                }
            }
        }
    }
    getTarget(): GameObject | undefined {
        return this.currentTarget;
    }
    /**
     * TemporalClass::CanWarpTarget 0x71AE50, in retail order: a target whose
     * type is not Warpable, an Iron Curtained target, or a vehicle in contact
     * with its own war factory on the factory cell is not warpable.
     */
    canWarpTarget(target: GameObject, world: World): boolean {
        return target.rules.warpable !== false &&
            !target.invulnerableTrait?.isActive() &&
            !isOnContactWarFactoryCell(target, world.map);
    }
    /**
     * TemporalClass::Fire 0x71AF20 order: release spawns and captured units,
     * let go of the previous target, then the CanWarpTarget gate, then link
     * and take one RateDown frame off a gattling target. At the first link
     * (no other temporal holds the target) retail calls NotifyUnderAttack for a
     * building target before it warps the target out (c:654454-654467,
     * asm:1367509-1367548): the port dispatches a TemporalWarpStartEvent there,
     * and the trigger code applies the building gates (SPEC-TRIG-124).
     */
    updateTarget(target: GameObject, weapon: any, world: World): void {
        target.airSpawnTrait?.releaseForErase(target, world);
        target.mindControllerTrait?.releaseAll(world);
        if (this.currentTarget !== target) {
            this.releaseCurrentTarget(world);
        }
        if (!this.canWarpTarget(target, world)) {
            this.releaseCurrentTarget(world);
            return;
        }
        if (this.currentTarget !== target) {
            this.currentTarget = target;
            this.currentWeapon = weapon;
            const attackerCount = target.temporalTrait.attackers.size;
            target.temporalTrait.attackers.add(this.gameObject);
            if (!attackerCount) {
                world.events.dispatch(new TemporalWarpStartEvent(target, this.gameObject));
                target.warpedOutTrait.setActive(true, true, world);
                const currentTask = target.unitOrderTrait.getCurrentTask();
                if ((currentTask && currentTask instanceof AttackTask) ||
                    currentTask instanceof MoveTask) {
                    currentTask.cancel();
                }
                target.temporalTrait.eraseTicks = 10 * target.healthTrait.maxHitPoints;
            }
        }
        target.traits.find(GattlingTrait)?.rateDown(target, 1);
    }
    releaseCurrentTarget(world: World): void {
        if (this.currentTarget) {
            if (!this.currentTarget.isDisposed) {
                const attackers = this.currentTarget.temporalTrait.attackers;
                attackers.delete(this.gameObject);
                if (!attackers.size) {
                    this.currentTarget.warpedOutTrait.expire(world);
                    this.currentTarget.temporalTrait.eraseTicks = undefined;
                }
            }
            this.currentTarget = undefined;
            this.currentWeapon = undefined;
        }
    }
    [NotifyDestroy.onDestroy](gameObject: GameObject, world: World): void {
        this.releaseCurrentTarget(world);
    }
    dispose(): void {
        this.gameObject = undefined;
        this.attackers.clear();
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. The weapon goes in as its name. Skipped:
     * ticksWhenWarpedOut (a constant the tick loop reads).
     */
    getHash(): number {
        const out = [this.attackers.size];
        for (const attacker of this.attackers) {
            out.push(attacker.id);
        }
        out.push(this.currentTarget?.id ?? -1);
        pushHashString(out, this.currentWeapon?.name);
        out.push(this.eraseTicks ?? -1);
        return fnv32a(out);
    }
    debugGetState(): { attackers: number[]; currentTarget: number; currentWeapon: string | null; eraseTicks: number } {
        return {
            attackers: [...this.attackers].map((attacker) => attacker.id),
            currentTarget: this.currentTarget?.id ?? -1,
            currentWeapon: this.currentWeapon?.name ?? null,
            eraseTicks: this.eraseTicks ?? -1,
        };
    }
}
