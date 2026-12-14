import { NotifyTick } from './interface/NotifyTick';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyUnspawn } from './interface/NotifyUnspawn';

/**
 * Retail YR Floating Disc drain (TechnoClass.drainTarget): a DrainWeapon=yes
 * weapon does not shoot — it links the disc to a Drainable=yes building. While
 * the link holds, a ResourceDestination victim streams DrainMoneyAmount credits
 * to the drainer's owner every DrainMoneyFrameDelay ticks; power buildings and
 * defenses are handled on the victim's DrainableTrait. The link breaks when the
 * building under the drainer stops being the drained one, when the target dies
 * or turns friendly, or when the disc dies.
 * Modelled on TemporalTrait (the other channelled weapon in the engine).
 */
export class DrainTrait {
    /**
     * Retail UnitClass::Update @0x7360C0 tests the cell on `CurrentFrame % 16 == 2`.
     * Both numbers are the retail ones: the phase matters only in that the test
     * is not run every frame, so a disc has up to 16 frames of grace.
     */
    static readonly CELL_CHECK_PERIOD = 16;
    static readonly CELL_CHECK_PHASE = 2;
    private gameObject: any;
    private target?: any;
    private weapon?: any;
    constructor(gameObject: any) {
        this.gameObject = gameObject;
    }
    getTarget(): any {
        return this.target;
    }
    isActive(): boolean {
        return !!this.target;
    }
    startDrain(target: any, weapon: any, game: any): void {
        if (this.target === target) {
            return;
        }
        if (!target?.drainableTrait || target.drainableTrait.isDrained()) {
            // Not drainable, or another disc already holds it (retail: one drainer per building).
            return;
        }
        if (!this.isOverTarget(this.gameObject, target, game)) {
            // Retail's link start (0x70FD70) opens with
            // `GetCell()->GetBuilding() == target` and returns without touching
            // either pointer otherwise: a drainer standing beside the building
            // gets no link at all, rather than one the cell test (SPEC-DRAIN-7)
            // tears down a few frames later.
            return;
        }
        this.release(game);
        this.target = target;
        this.weapon = weapon;
        target.drainableTrait.startDrain(this.gameObject, game);
        // 0x70FD70 then takes a Foot drainer out of its team quietly: LiberateMember(-1, a4 = 1),
        // c:645960-645965, so the drainer gets no idle order (SPEC-TEAM-62).
        this.gameObject.team?.liberateMember(this.gameObject, true);
    }
    release(game: any): void {
        if (!this.target) {
            return;
        }
        const target = this.target;
        this.target = undefined;
        this.weapon = undefined;
        if (!target.isDisposed) {
            target.drainableTrait?.stopDrain(this.gameObject, game);
        }
    }
    [NotifyTick.onTick](gameObject: any, game: any): void {
        const target = this.target;
        if (!target) {
            return;
        }
        if (target.isDestroyed || target.isDisposed || !target.isSpawned ||
            gameObject.isDestroyed || !gameObject.isSpawned ||
            game.areFriendly(gameObject, target)) {
            this.release(game);
            return;
        }
        // Retail knows no range here: UnitClass::Update asks every 16 frames
        // whether the building occupying the drainer's own cell is still the
        // drained one, and drops the link when it is not. So a disc holds a
        // large foundation from any of its tiles and loses a 1x1 the moment it
        // drifts off, whichever way the weapon's range would have fallen.
        if (game.currentTick % DrainTrait.CELL_CHECK_PERIOD === DrainTrait.CELL_CHECK_PHASE &&
            !this.isOverTarget(gameObject, target, game)) {
            this.release(game);
            return;
        }
        // Retail runs this from the victim's own Update on the global frame
        // counter, so every drained refinery on the map pays on the same tick
        // rather than on a countdown started by its own link.
        if (target.rules.resourceDestination &&
            game.currentTick % game.rules.combatDamage.drainMoneyFrameDelay === 0) {
            const amount = Math.min(game.rules.combatDamage.drainMoneyAmount, target.owner.credits);
            if (amount > 0) {
                target.owner.credits -= amount;
                gameObject.owner.credits += amount;
            }
        }
    }
    protected isOverTarget(gameObject: any, target: any, game: any): boolean {
        return game.map.tileOccupation.isTileOccupiedBy(gameObject.tile, target);
    }
    [NotifyDestroy.onDestroy](gameObject: any, game: any): void {
        this.release(game);
    }
    [NotifyUnspawn.onUnspawn](gameObject: any, game: any): void {
        this.release(game);
    }
    getHash(): number {
        return this.target ? this.target.id : 0;
    }
    debugGetState() {
        return { drainTarget: this.target?.id };
    }
    dispose(): void {
        this.gameObject = undefined;
        this.target = undefined;
        this.weapon = undefined;
    }
}
