import { MagneticWaveFx, magneticWaveFits } from "@/engine/renderable/fx/MagneticWaveFx";
import { Vector2 } from "@/game/math/Vector2";
import * as geometry from "@/game/math/geometry";
import * as THREE from "three";

/**
 * Holds the beam of a Magnetron that is LIFTING something: retail's link has no
 * repeat fire to hang a per-shot wave off (the victim leaves the ground and the
 * Magnetron can no longer target it), so the beam is a persistent MagneticWaveFx
 * that lives exactly as long as the link. That is also what retail does - its
 * WaveClass of WaveType::Magnetron is the one wave type whose WaveEC never
 * expires (UpdateWave @0x762AF0 resets it to 64 instead), and which ends only
 * when the firer's target changes. The per-shot wave every IsMagBeam weapon
 * draws - including the anti-building MagneShake, which lifts nothing - is in
 * Projectile.ts.
 *
 * The plugin sits on the VICTIM rather than on the lifter: the trait that knows
 * about the link is the victim's, and a Magnetron inside an open-topped
 * transport is limboed and has no renderable of its own.
 */
export class MagnetBeamPlugin {
    private victim: any;
    private color: THREE.Color;
    private gameSpeed: { value: number };
    private renderableManager?: any;
    private link?: MagneticWaveFx;
    private lifter?: any;

    constructor(victim: any, magnaBeamColor: number[], gameSpeed: {
        value: number;
    }) {
        this.victim = victim;
        this.gameSpeed = gameSpeed;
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
            this.endLink();
            return;
        }
        const sourcePos = this.getMuzzlePosition(lifter);
        const targetPos = this.victim.position.worldPosition.clone();
        if (this.lifter !== lifter) {
            // WaveClass::ctor @0x75E950 drops a wave whose ends are under 240
            // leptons apart, so a point-blank lift draws nothing at all. Only
            // creation is gated - a wave already drawn keeps its band as the
            // drag pulls the victim in, exactly as retail's does.
            if (!magneticWaveFits(sourcePos, targetPos)) {
                return;
            }
            this.endLink();
            this.lifter = lifter;
            this.link = new MagneticWaveFx(sourcePos, targetPos, this.color, this.gameSpeed, 0);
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

    /**
     * The link broke: retail sets ShouldEnd and the band's near end catches its
     * far end up over the next 20 frames before the wave removes itself, so the
     * beam retracts toward the victim instead of blinking out.
     */
    private endLink(): void {
        this.link?.requestEnd();
        this.link = undefined;
        this.lifter = undefined;
    }

    private disposeLink(): void {
        this.link?.removeAndDispose();
        this.link = undefined;
        this.lifter = undefined;
    }
}
