import { MindControlLinkFx } from "@/engine/renderable/fx/MindControlLinkFx";
import { Vector2 } from "@/game/math/Vector2";
import * as geometry from "@/game/math/geometry";
import * as THREE from "three";

/**
 * Draws the Magnetron's beam ([MagneticBeam] IsMagBeam=yes) in [AudioVisual]
 * MagnaBeamColor, from the lifter's muzzle to the vehicle it holds, for as long
 * as the hold lasts. The plugin sits on the VICTIM rather than on the lifter:
 * the trait that knows about the link is the victim's, and a Magnetron inside an
 * open-topped transport is limboed and has no renderable of its own.
 *
 * The line itself is MindControlLinkFx with no arc height - a straight beam with
 * the same travelling highlight - rather than a second near-identical Fx class.
 */
export class MagnetBeamPlugin {
    private victim: any;
    private color: THREE.Color;
    private renderableManager?: any;
    private link?: MindControlLinkFx;
    private lifter?: any;

    constructor(victim: any, magnaBeamColor: number[]) {
        this.victim = victim;
        const [r, g, b] = magnaBeamColor.length === 3 ? magnaBeamColor : [255, 255, 255];
        this.color = new THREE.Color(r / 255, g / 255, b / 255);
    }

    onCreate(renderableManager: any): void {
        this.renderableManager = renderableManager;
    }

    update(): void {
        const lifter = this.victim.isDestroyed
            ? undefined
            : this.victim.magnetizedTrait?.getLifter();
        if (!lifter || lifter.isDestroyed) {
            this.disposeLink();
            return;
        }
        const sourcePos = this.getMuzzlePosition(lifter);
        const targetPos = this.victim.position.worldPosition.clone();
        if (this.lifter !== lifter) {
            this.disposeLink();
            this.lifter = lifter;
            this.link = new MindControlLinkFx(sourcePos, targetPos, this.color, 0);
            this.renderableManager?.addEffect(this.link);
        }
        this.link!.updateEndpoints(sourcePos, targetPos);
    }

    onRemove(): void {
        this.renderableManager = undefined;
        this.disposeLink();
    }

    dispose(): void {
        this.disposeLink();
    }

    /**
     * The firing offset the sim uses in Weapon.fire: the weapon's FLH rotated by
     * the muzzle facing, plus the turret offset rotated by the hull facing.
     */
    private getMuzzlePosition(lifter: any): THREE.Vector3 {
        const position = lifter.position.worldPosition.clone();
        const weapon = lifter.primaryWeapon;
        if (!weapon) {
            return position;
        }
        const flh = weapon.flh;
        const offset = geometry.rotateVec2(new Vector2(flh.lateral, flh.forward), weapon.getMuzzleFacing());
        offset.add(geometry.rotateVec2(new Vector2(0, lifter.art.turretOffset), lifter.direction));
        return position.add(new THREE.Vector3(offset.x, flh.vertical, -offset.y));
    }

    private disposeLink(): void {
        this.link?.removeAndDispose();
        this.link = undefined;
        this.lifter = undefined;
    }
}
