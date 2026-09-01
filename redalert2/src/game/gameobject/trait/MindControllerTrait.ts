import { NotifyUnspawn } from './interface/NotifyUnspawn';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyTick } from './interface/NotifyTick';
import { GameObject } from '@/game/gameobject/GameObject';
import { World } from '@/game/World';
export class MindControllerTrait {
    private gameObject: GameObject;
    private maxCapacity: number;
    private targets: GameObject[];
    // Retail Mastermind overload (CaptureManagerClass::HandleOverload): ticks
    // left until the next overload hit; 0 while not overloading.
    private overloadTimer: number = 0;
    // Set when the overload damage itself killed the controller, so the sound
    // layer plays MasterMindOverloadDeathSound instead of DieSound.
    public diedOfOverload: boolean = false;
    constructor(gameObject: GameObject, maxCapacity: number = 1) {
        this.gameObject = gameObject;
        this.maxCapacity = maxCapacity;
        this.targets = [];
    }
    /**
     * [General] OverloadCount/OverloadDamage/OverloadFrames: the controller
     * falls into the first tier whose count is >= the number of units it holds
     * (the last tier past the end) and takes damage[tier] raw hit points every
     * frames[tier] ticks. Retail YR: 3,6,10,50 / 0,50,100,500 / 30,60,60,60 -
     * up to three units are free, the fourth starts the burn.
     */
    [NotifyTick.onTick](gameObject: GameObject, game: any): void {
        const overload = game.rules.general.mindControlOverload;
        const controlled = this.targets.length;
        if (!controlled || !overload?.count.length || gameObject.isDestroyed) {
            this.overloadTimer = 0;
            return;
        }
        let tier = overload.count.findIndex((count: number) => controlled <= count);
        if (tier === -1) {
            tier = overload.count.length - 1;
        }
        if (this.overloadTimer <= 0) {
            this.overloadTimer = overload.frames[tier] ?? 0;
        }
        if (this.overloadTimer > 0) {
            this.overloadTimer--;
            if (this.overloadTimer > 0) {
                return;
            }
        }
        const damage = overload.damage[tier] ?? 0;
        if (damage > 0 && gameObject.healthTrait) {
            // Self-inflicted: no attacker, so no retaliation and no kill credit.
            gameObject.healthTrait.inflictDamage(damage, undefined as any, game);
            if (!gameObject.healthTrait.health) {
                this.diedOfOverload = true;
                game.destroyObject(gameObject, undefined);
            }
        }
    }
    getHash(): number {
        return this.overloadTimer;
    }
    isActive(): boolean {
        return this.targets.length > 0;
    }
    isAtCapacity(): boolean {
        return this.targets.length === this.maxCapacity;
    }
    getTargets(): GameObject[] {
        return this.targets;
    }
    control(target: GameObject, world: World): void {
        if (!this.gameObject) {
            throw new Error("Trait already disposed");
        }
        if (!target.mindControllableTrait) {
            throw new Error(`Target "${target.name}" cannot be mind controlled`);
        }
        if (target.isDisposed) {
            throw new Error(`Target "${target.name}" is disposed`);
        }
        target.mindControllableTrait.controlBy(this.gameObject, world);
        this.targets.push(target);
        while (this.targets.length > this.maxCapacity) {
            const oldestTarget = this.targets.shift();
            oldestTarget.mindControllableTrait.restore(world);
        }
    }
    cleanTarget(target: GameObject): void {
        const index = this.targets.indexOf(target);
        if (index !== -1) {
            this.targets.splice(index, 1);
        }
    }
    /** Free every controlled unit (retail CaptureManager::FreeAll — e.g. a drained Psychic Tower). */
    releaseAll(world: World): void {
        for (const target of this.targets) {
            target.mindControllableTrait.restore(world);
        }
        this.targets.length = 0;
    }
    [NotifyUnspawn.onUnspawn](gameObject: GameObject, world: World): void {
        this.releaseAll(world);
    }
    // A controller destroyed while limboed (a passenger inside a destroyed
    // transport) never gets onUnspawn: Game.destroyObject only drops it from
    // its owner. Release here too.
    [NotifyDestroy.onDestroy](gameObject: GameObject, world: World): void {
        this.releaseAll(world);
    }
    dispose(): void {
        this.gameObject = undefined;
    }
}
