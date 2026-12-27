import { MindControlReleaseEvent } from '@/game/event/MindControlReleaseEvent';
import { fnv32a, pushHashString } from '@/util/math';
import { NotifyTick } from './interface/NotifyTick';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyUnspawn } from './interface/NotifyUnspawn';
import { GameObject } from '@/game/gameobject/GameObject';
import { World } from '@/game/World';
import { decideCaptureFate } from './captureFate';
export class MindControllableTrait {
    private gameObject: GameObject;
    private controller?: GameObject;
    private prevOwner?: any;
    // Retail keeps the permanent capture apart from a normal link: the victim
    // wears PermaControlledAnimationType instead of ControlledAnimationType.
    private permanent: boolean = false;
    // [CombatDamage] MindControlAttackLineFrames: retail hangs a LinkDrawTimer
    // off every capture node and CaptureManagerClass::DrawLinks @0x472160 reads
    // it beside the two IsSelected flags, so the link line is forced on for the
    // frames of the capture itself "regardless of selection state". The timer
    // sits on the VICTIM because the victim is what a node stands for, and
    // because a controller limboed inside an open-topped transport is not in
    // Game.updatableObjects and would never tick one down. It stays out of the
    // object hash: it decides nothing but what is drawn, and it is already
    // identical on every peer, being seeded by the capture itself.
    private linkDrawFrames: number = 0;
    constructor(gameObject: GameObject) {
        this.gameObject = gameObject;
    }
    getOriginalOwner(): any {
        return this.prevOwner;
    }
    /**
     * Retail 0x472330 (asm:192367-192441): when the house of a held unit is
     * defeated, the capture record names the civilian house as the owner to
     * restore. The unit stays with the controller. A later release gives it
     * to that house (SPEC-END-21).
     */
    repointOriginalOwner(owner: any): void {
        if (!this.controller) {
            throw new Error(`Object "${this.gameObject?.name}" has no capture record to re-point`);
        }
        this.prevOwner = owner;
    }
    isActive(): boolean {
        return !!this.controller;
    }
    getController(): GameObject | undefined {
        return this.controller;
    }
    isPermanent(): boolean {
        return this.permanent;
    }
    /** While this runs the link line is drawn with neither end selected. */
    isLinkForced(): boolean {
        return this.linkDrawFrames > 0;
    }
    [NotifyTick.onTick](): void {
        if (this.linkDrawFrames > 0) {
            this.linkDrawFrames--;
        }
    }
    controlBy(controller: GameObject, world: World): void {
        if (this.controller) {
            throw new Error(`Object "${this.gameObject?.name}" is already mind controlled by "${controller.name}"`);
        }
        this.controller = controller;
        this.prevOwner = this.gameObject.owner;
        // RA2's rules carry no MindControlAttackLineFrames and unit fixtures
        // carry no rules at all; both mean the same thing - no forced line.
        this.linkDrawFrames = world.rules?.combatDamage?.mindControlAttackLineFrames ?? 0;
        world.changeObjectOwner(this.gameObject, controller.owner);
        // Retail CaptureManagerClass::CaptureUnit 0x471D40 calls DecideUnitFate
        // after the owner change: a unit an AI house takes gets its fate.
        decideCaptureFate(this.gameObject, controller, world);
    }
    restore(world: World): void {
        if (this.prevOwner) {
            // FreeUnit 0x471FF0 plays the cue before restoring ownership.
            world.events.dispatch(new MindControlReleaseEvent(this.gameObject));
            world.changeObjectOwner(this.gameObject, this.prevOwner);
            // Retail CaptureManagerClass::FreeUnit calls DecideUnitFate after
            // the owner is restored, with the controller's house still the
            // one whose money and power choose the table. `controller` is set
            // whenever `prevOwner` is: controlBy sets both, and restore and
            // makePermanent clear both.
            decideCaptureFate(this.gameObject, this.controller, world);
            this.prevOwner = undefined;
            this.controller = undefined;
            this.linkDrawFrames = 0;
        }
    }
    /**
     * Permanent psychic capture (Psychic Dominator): the unit keeps its new
     * owner forever, so any prior control link is severed without restoring
     * the previous owner.
     */
    makePermanent(): void {
        this.controller = undefined;
        this.prevOwner = undefined;
        this.linkDrawFrames = 0;
        this.permanent = true;
    }
    [NotifyDestroy.onDestroy](gameObject: GameObject): void {
        // A parked tank dies without another Unspawn.
        if (gameObject.limboData?.inTankBunker) this.controller?.mindControllerTrait.cleanTarget(gameObject);
    }
    [NotifyUnspawn.onUnspawn](gameObject: GameObject, world: World): void {
        // Retail keeps the dug-in tank on the map. Parking preserves the capture node.
        if (gameObject.limboData?.inTankBunker) return;
        if (this.controller) {
            this.controller.mindControllerTrait.cleanTarget(gameObject);
            if (!gameObject.isDestroyed && gameObject.limboData) {
                this.restore(world);
            }
        }
    }
    /**
     * SPEC-NET-HASHCOV-2: the controller as an id, the permanent flag, and the previous
     * owner's house by name (-1 for none; SPEC-NET-HASHCOV-7). The object's own
     * owner is folded by `GameObject.getHash`. Skipped: linkDrawFrames (render, see its comment).
     */
    getHash(): number {
        const out: number[] = [this.controller?.id ?? -1, this.permanent ? 1 : 0];
        pushHashString(out, this.prevOwner?.name);
        return fnv32a(out);
    }
    debugGetState(): { controller: number; permanent: boolean; prevOwner: string | null } {
        return { controller: this.controller?.id ?? -1, permanent: this.permanent, prevOwner: this.prevOwner?.name ?? null };
    }
    dispose(): void {
        this.gameObject = undefined as any;
    }
}
