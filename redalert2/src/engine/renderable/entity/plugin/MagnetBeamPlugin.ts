import { LaserFx } from "@/engine/renderable/fx/LaserFx";
import { Vector2 } from "@/game/math/Vector2";
import * as geometry from "@/game/math/geometry";
import * as THREE from "three";

/**
 * Retail WaveClass::Draw_Magnetic @0x762070 draws a band with two sides
 * (WaveStartSide1/2, WaveEndSide1/2), not a hairline, so the magnetic beam is a
 * screen-space MeshLine three times a normal laser shot's width (Projectile.ts
 * fires a laser at 2, an elite one at 4). Shared with the per-shot wave in
 * Projectile.ts so the hold and the shot draw the same beam.
 */
export const MAGNET_BEAM_WIDTH = 6;

/**
 * Holds the beam of a Magnetron that is LIFTING something: retail's link has no
 * repeat fire to hang a per-shot wave off (the victim leaves the ground and the
 * Magnetron can no longer target it), so the beam is a persistent LaserFx that
 * lives exactly as long as the link. The per-shot wave every IsMagBeam weapon
 * draws - including the anti-building MagneShake, which lifts nothing - is in
 * Projectile.ts.
 *
 * The plugin sits on the VICTIM rather than on the lifter: the trait that knows
 * about the link is the victim's, and a Magnetron inside an open-topped
 * transport is limboed and has no renderable of its own.
 */
export class MagnetBeamPlugin {
    private victim: any;
    private camera: THREE.Camera;
    private color: THREE.Color;
    private renderableManager?: any;
    private link?: LaserFx;
    private lifter?: any;

    constructor(victim: any, magnaBeamColor: number[], camera: THREE.Camera) {
        this.victim = victim;
        this.camera = camera;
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
            this.link = new LaserFx(this.camera, sourcePos, targetPos, this.color, 0, MAGNET_BEAM_WIDTH);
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
