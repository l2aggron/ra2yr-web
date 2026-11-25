/**
 * Draws the ring a mind-controlled unit wears. Retail
 * CaptureManagerClass::CaptureUnit @0x471D40 builds an AnimClass from
 * [CombatDamage] ControlledAnimationType (MINDANIM) at the victim's coords,
 * stores it in TechnoClass::MindControlRingAnim (+0x2C8) and binds it to the
 * victim, so it travels with the unit; the Psychic Dominator blast @0x53B080
 * does the same with PermaControlledAnimationType (MINDANIMR). Both are
 * LoopCount=-1 in artmd.ini and live exactly as long as the capture does.
 *
 * The link LINE is a different thing and lives on the controller
 * (MindControlLinkPlugin): retail draws it only while the controller or one of
 * its victims is selected (CaptureManagerClass::DrawLinks @0x472160), which is
 * why [CombatDamage] MindControlAttackLineFrames exists to force it for 20
 * frames during the capture itself. The ring is what makes a Mastermind's
 * victims readable at a glance, and it is never selection-gated.
 */
import { Coords } from '@/game/Coords';

export class MindControlRingPlugin {
    private victim: any;
    private controlledAnimName: string;
    private permaControlledAnimName: string;
    private renderableManager?: any;
    private anim?: any;
    private animName?: string;
    constructor(victim: any, controlledAnimName: string, permaControlledAnimName: string) {
        this.victim = victim;
        this.controlledAnimName = controlledAnimName;
        this.permaControlledAnimName = permaControlledAnimName;
    }
    onCreate(renderableManager: any): void {
        this.renderableManager = renderableManager;
    }
    update(): void {
        const wanted = this.wantedAnimName();
        if (this.animName !== wanted) {
            this.endAnim();
            // Only commit to the name once the anim exists, so a plugin whose
            // onCreate has not run yet retries on the next frame.
            if (wanted && this.renderableManager) {
                this.animName = wanted;
                this.anim = this.renderableManager.createTransientAnim(wanted, (anim: any) => {
                    anim.setPosition(this.ringPosition());
                    anim.create3DObject();
                    anim.getAnimProps().loopCount = -1;
                });
            }
        }
        // The victim keeps moving under the ring, so follow it every frame.
        this.anim?.setPosition(this.ringPosition());
    }
    /**
     * Retail CaptureManagerClass::CaptureUnit (asm 191780-191815) lifts the ring
     * anim above the victim: a non-building by its type's MindControlRingOffset
     * (default 140 leptons), a building by its BuildingType Height times the
     * height of one level in leptons (dword_89E178).
     */
    private ringPosition(): any {
        const position = this.victim.position.worldPosition.clone();
        position.y += this.victim.isBuilding()
            ? this.victim.art.height * Coords.tileHeightToWorld(1)
            : this.victim.rules.mindControlRingOffset;
        return position;
    }
    onRemove(): void {
        this.renderableManager = undefined;
        this.endAnim();
    }
    dispose(): void {
        this.endAnim();
    }
    private wantedAnimName(): string | undefined {
        if (this.victim.isDestroyed || this.victim.isCrashing) {
            return undefined;
        }
        const trait = this.victim.mindControllableTrait;
        if (trait?.isPermanent()) {
            return this.permaControlledAnimName || undefined;
        }
        if (trait?.isActive()) {
            return this.controlledAnimName || undefined;
        }
        return undefined;
    }
    private endAnim(): void {
        this.anim?.endAnimationLoop();
        this.anim = undefined;
        this.animName = undefined;
    }
}
