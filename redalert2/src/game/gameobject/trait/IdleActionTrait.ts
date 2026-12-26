import { NotifyTick } from './interface/NotifyTick';
import { GameObject } from '@/game/gameobject/GameObject';
import { World } from '@/game/World';
import { PANIC_RUN_FRAMES, isFallingDown, isHumanHouse } from '@/game/gameobject/unit/crush';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { queueScatter } from '@/game/gameobject/unit/scatterContent';
import { X87Chop } from '@/game/math/X87Chop';
import { fnv32a, pushHashDouble } from '@/util/math';
/**
 * The idle timer and the idle action of an infantryman, retail
 * InfantryClass::ProcessIdleAction 0x51CDB0 (vtable +0x478, c:239553-239660).
 * ceiling: retail calls it from Mission_Guard 0x4D5070 and Mission_AreaGuard
 * 0x4D6AA0 behind the gate 0x5216D0 (asm:513233-513307: timer expired,
 * locomotor standing, not prone +0x6DB, +0x68D clear, and the sequence +0x6C4
 * not Deploy..DeployedIdle 27..30 and one of Ready 0, Guard 1, 16). This engine
 * has no mission layer and reads the gate as "no task", "not prone", "not
 * deployed" and "not falling"; the run comes in the tick the timer runs out,
 * not in the next Guard pass. +0x68D and the other sequences (Paradrop 33 on
 * the ground, Panic 37, Cheer 32, Idle1/Idle2 9/10) are not read: the sequence
 * is the renderer's here. A mission layer moves the call there and completes
 * the gate.
 */
export class IdleActionTrait {
    private cooldownTicks: number = Number.POSITIVE_INFINITY;
    private _actionDueThisTick: boolean = false;
    private idle: boolean = false;
    [NotifyTick.onTick](gameObject: GameObject, world: World): void {
        this._actionDueThisTick = false;
        let isIdle = !gameObject.unitOrderTrait.hasTasks();
        if (isIdle && gameObject.isSpawned && !gameObject.isDestroyed && gameObject.isInfantry() &&
            gameObject.zone === ZoneType.Ground && !gameObject.onBridge && !isFallingDown(gameObject)) {
            // ceiling: add the LaserFence frame and FirestormWall shield exceptions when their rules exist.
            const building = world.map.getGroundObjectsOnTile(gameObject.tile).find(obj => obj.isBuilding() && !obj.isDestroyed);
            if (building && !building.rules.invisibleInGame && building !== gameObject.slaveOwnerMiner &&
                !building.gateTrait?.isOpen()) {
                queueScatter(world as any, gameObject);
                isIdle = false;
            }
        }
        if (isIdle && !this.idle) {
            this.resetCooldown(world);
        }
        else if (isIdle) {
            if (this.cooldownTicks === 0) {
                // The gate 0x5216D0 (asm:513233-513307) refuses a prone infantryman
                // (+0x6DB) and any sequence +0x6C4 but Ready (0), Guard (1) and 16; it
                // refuses Deploy..DeployedIdle (27..30) first. The action waits, with the
                // timer still run out. Deployed and falling (paradrop, Magnetron) are the
                // sequence tests this engine can read, as PanicTrait reads them.
                const infantry: any = gameObject;
                if (!infantry.panicTrait?.prone &&
                    infantry.stance !== StanceType.Deployed &&
                    !isFallingDown(infantry)) {
                    this.doIdleAction(gameObject, world);
                }
            }
            else {
                this.cooldownTicks--;
            }
        }
        else {
            this.cooldownTicks = Number.POSITIVE_INFINITY;
        }
        this.idle = isIdle;
    }
    /**
     * Retail 0x51CDB0, in its order:
     * 1. the timer (+0x168) is re-armed from one synchronous draw
     *    (c:239575-239583; resetCooldown);
     * 2. a `Fraidycat` (+0xEBF) of a house that is not human (0x50B730) with
     *    a panic counter (+0x6D4) above 50 calls Scatter(empty coordinate, 1, 0)
     *    and returns with no roll (c:239584-239586, c:239654-239657);
     * 3. v = Range(0, 10); a `COW` draws a second Range(0, 10), and a value
     *    below 5 sets v = 8 (`__strcmpi`, c:239588-239591);
     * 4. v = 8 turns to Range(0, 7) and then runs (Scatter) IF the type is
     *    `COW`, OR the house is not human and the type is `Fraidycat`
     *    (c:239626-239639). 1, 2, 7 play Idle2; 3, 4, 5 play Idle1; 6, 9, 10
     *    turn; 0 does nothing.
     * The run is queueScatter with no coordinate, the call PanicTrait makes
     * for retail's Scatter(&A8F200, 1, 0).
     * ceiling: the 0..10 roll is drawn only for a `COW` and for a `Fraidycat`
     * of a house that is not human, where it decides the run (task 5.5cd,
     * decision F2). The turns and the Idle1/Idle2 choice are the renderer's
     * (Infantry.ts, on Math.random), so every other infantryman only raises
     * actionDueThisTick. When the turn moves into the simulation, the roll and
     * the Range(0, 7) facing draw become universal, as in retail.
     */
    doIdleAction(gameObject: GameObject, world: World): void {
        this.resetCooldown(world);
        if (!gameObject.isInfantry()) {
            return;
        }
        const infantry: any = gameObject;
        const fraidycat = !!infantry.rules.fraidycat;
        const human = isHumanHouse(infantry.owner);
        if (fraidycat && !human && infantry.panicTrait.frames > PANIC_RUN_FRAMES) {
            queueScatter(world as any, infantry);
            return;
        }
        const cow = String(infantry.rules.name).toUpperCase() === 'COW';
        if (cow || (fraidycat && !human)) {
            let roll = world.generateRandomInt(0, 10);
            if (cow && world.generateRandomInt(0, 10) < 5) {
                roll = 8;
            }
            if (roll === 8) {
                queueScatter(world as any, infantry);
                return;
            }
        }
        this._actionDueThisTick = true;
    }
    actionDueThisTick(): boolean {
        return this._actionDueThisTick;
    }
    /**
     * Retail 0x51CDB0 step 1 (c:239575-239583): the timer runs
     * trunc((f*1800 - f*450) * r + f*450) frames, f = IdleActionFrequency
     * (Rules+0x1710, stock .15), r one synchronous draw in [0, 1): stock 67..269.
     * The arithmetic runs under the game's chop rounding (X87Chop). One retail
     * frame is one tick here.
     */
    private resetCooldown(world: World): void {
        const f = world.rules.audioVisual.idleActionFrequency;
        const low = X87Chop.mul(f, 450);
        const span = X87Chop.sub(X87Chop.mul(f, 1800), low);
        this.cooldownTicks = Math.trunc(X87Chop.add(X87Chop.mul(span, world.generateRandom()), low));
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. cooldownTicks is POSITIVE_INFINITY while
     * the unit has tasks, so it goes in as a double. Skipped: _actionDueThisTick (render only,
     * the idle animation in Infantry.ts; reset every tick).
     */
    getHash(): number {
        const out: number[] = [];
        pushHashDouble(out, this.cooldownTicks);
        out.push(this.idle ? 1 : 0);
        return fnv32a(out);
    }
    debugGetState(): { cooldownTicks: number | string; idle: boolean } {
        const ticks = this.cooldownTicks;
        return { cooldownTicks: Number.isFinite(ticks) ? ticks : String(ticks), idle: this.idle };
    }
}
