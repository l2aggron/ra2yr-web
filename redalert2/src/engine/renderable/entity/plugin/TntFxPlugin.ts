import { unbox } from "@/util/BoxedVar";
import { ObjectType } from "@/engine/type/ObjectType";
import { SoundKey } from "@/engine/sound/SoundKey";
import { Coords } from "@/game/Coords";
import type { Player } from "@/game/Player";
import type { Vector3 } from "@/game/math/Vector3";
import { controlsHouse } from "@/game/playerControl";

interface Positioned {
    position: { worldPosition: Vector3 };
}
interface Detector extends Positioned {
    owner: Player;
    rules: { bombSight: number };
}

export function isBombVisible(charged: Positioned, chargeOwner: Player, viewer: Player | undefined,
    isCampaign: boolean, detectors: Iterable<Detector>): boolean {
    if (!viewer || viewer.isObserver || controlsHouse(viewer, chargeOwner, isCampaign)) return true;
    for (const detector of detectors) {
        const radius = detector.rules.bombSight * Coords.LEPTONS_PER_TILE;
        if (radius > 0 && controlsHouse(viewer, detector.owner, isCampaign) &&
            Math.trunc(charged.position.worldPosition.distanceTo(detector.position.worldPosition)) < radius) {
            return true;
        }
    }
    return false;
}

// Keep the last due tick so planting another bomb cannot cancel a check
// for plugins that update later in the same tick.
export class BombClock {
    private next = Infinity;
    private last = -1;

    constructor(readonly currentTick: (() => number) | undefined,
        readonly campaignHouses?: readonly Player[]) {}

    recheck(planted: boolean): number {
        if (!this.currentTick) return 0;
        const tick = this.currentTick();
        if (tick >= this.next) {
            this.last = tick - (tick - this.next) % 46;
            this.next = this.last + 46;
        }
        // A loaded save has charges and no planting that started the clock.
        if (planted || this.next === Infinity) this.next = tick + 1;
        return this.last;
    }

    *detectors(viewer: Player): Iterable<Detector> {
        for (const house of this.campaignHouses ?? [viewer]) {
            if (controlsHouse(viewer, house, !!this.campaignHouses)) {
                yield* house.getOwnedObjects() as unknown as Detector[];
            }
        }
    }
}

/** The charges whose mark the local player sees now (retail's bomb flag at object+0x68). */
const shownMarks = new WeakSet<object>();
export function isBombMarkShown(target: { tntChargeTrait?: object } | undefined): boolean {
    return !!target?.tntChargeTrait && shownMarks.has(target.tntChargeTrait);
}

export class TntFxPlugin {
    private gameObject: any;
    private tntChargeTrait: any;
    private frameDurationTicks: number;
    private renderable: any;
    private imageFinder: any;
    private art: any;
    private lastCheck = -1;
    private visible = false;
    private viewer: any;
    private worldSound: any;
    private animFactory: any;
    private lastHasCharge: boolean = false;
    private animStepCount?: number;
    private bombAnim?: any;
    private lastStartFrame?: number;
    private soundHandle?: any;
    constructor(gameObject: any, tntChargeTrait: any, frameDurationTicks: number, renderable: any, imageFinder: any, art: any, private readonly clock: BombClock, viewer: any, worldSound: any, animFactory: any) {
        this.gameObject = gameObject;
        this.tntChargeTrait = tntChargeTrait;
        this.frameDurationTicks = frameDurationTicks;
        this.renderable = renderable;
        this.imageFinder = imageFinder;
        this.art = art;
        this.viewer = viewer;
        this.worldSound = worldSound;
        this.animFactory = animFactory;
    }
    onCreate(): void {
        this.animStepCount = Math.floor(this.imageFinder.findByObjectArt(this.art.getObject("BOMBCURS", ObjectType.Animation)).numImages / 2);
    }
    update(time: number): void {
        if (this.gameObject.isDestroyed || this.gameObject.isCrashing) {
            if (this.gameObject.rules.leaveRubble) {
                this.disposeBombAnim();
                this.soundHandle?.stop();
            }
            return;
        }
        const hasCharge = this.tntChargeTrait.hasCharge();
        const chargeChanged = hasCharge !== this.lastHasCharge;
        let startFrame: number;
        if (hasCharge) {
            const progress = 1 - this.tntChargeTrait.getTicksLeft() / this.tntChargeTrait.getInitialTicks();
            startFrame = Math.floor(2 * progress * (this.animStepCount! - 1));
        }
        else {
            startFrame = 0;
        }
        const frameChanged = startFrame !== this.lastStartFrame;
        this.bombAnim?.update(time);
        if (hasCharge) {
            // A charge on the first update was planted before this view was built: its carrier
            // left a transport, or a save was loaded. Only a planting restarts the clock.
            const planted = chargeChanged && this.lastStartFrame !== undefined;
            const check = this.clock.recheck(planted);
            const viewer = unbox<Player>(this.viewer);
            if (!viewer || viewer.isObserver) {
                this.visible = true;
            } else if (planted && this.clock.currentTick) {
                this.visible = false;
            } else if (check !== this.lastCheck || chargeChanged) {
                this.visible = isBombVisible(this.gameObject, this.tntChargeTrait.getChargeOwner(),
                    viewer, !!this.clock.campaignHouses, this.clock.detectors(viewer));
            }
            this.lastCheck = check;
        } else if (chargeChanged) {
            this.visible = false;
        }
        if (this.visible) shownMarks.add(this.tntChargeTrait);
        else shownMarks.delete(this.tntChargeTrait);
        if (chargeChanged || frameChanged || this.visible !== !!this.bombAnim) {
            this.lastHasCharge = hasCharge;
            this.lastStartFrame = startFrame;
            if (hasCharge) {
                if (chargeChanged) {
                    this.soundHandle?.stop();
                    this.soundHandle = this.worldSound?.playEffect(SoundKey.BombTickingSound, this.gameObject);
                }
                this.disposeBombAnim();
                if (this.visible) {
                    const anim = this.bombAnim = this.animFactory("BOMBCURS");
                    anim.setRenderOrder(999995);
                    anim.create3DObject();
                    const props = anim.getAnimProps();
                    props.loopCount = -1;
                    props.start = props.loopStart = startFrame;
                    props.end = startFrame + 2 - 1;
                    props.loopEnd = props.end;
                    props.rate /= this.frameDurationTicks;
                    this.renderable.get3DObject()?.add(anim.get3DObject());
                }
            }
            else {
                this.disposeBombAnim();
                this.soundHandle?.stop();
            }
        }
    }
    private disposeBombAnim(): void {
        if (this.bombAnim?.get3DObject()) {
            this.renderable.get3DObject()?.remove(this.bombAnim.get3DObject());
        }
        this.bombAnim?.dispose();
        this.bombAnim = undefined;
    }
    onRemove(): void {
        this.disposeBombAnim();
        this.soundHandle?.stop();
    }
    dispose(): void {
        this.disposeBombAnim();
        this.soundHandle?.stop();
    }
}
