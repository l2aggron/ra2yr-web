import * as THREE from 'three';
import { Coords } from '@/game/Coords';
import { OverlayUtils } from '@/engine/gfx/OverlayUtils';
import type { Renderable } from '@/engine/gfx/RenderableContainer';

/**
 * The pulse of the armed-superweapon range rings, as retail keeps it in
 * TacticalClass::DrawPlacementCircles (0x6DBE20, gamemd.exe.c:608322-608336):
 * a counter in 0..100 stepping by 10 a frame, reversing direction when it
 * reaches 100 or 0 (a 20-frame triangle wave). Its value is the lerp weight
 * from the player's colour toward black.
 */
export interface RangePulse {
    counter: number;
    direction: 1 | -1;
}

/** One frame of the retail pulse; pure so tests can drive it without three.js. */
export function stepPulse(pulse: RangePulse): RangePulse {
    const counter = pulse.counter + 10 * pulse.direction;
    let direction = pulse.direction;
    if (counter >= 100) {
        direction = -1;
    }
    else if (counter <= 0) {
        direction = 1;
    }
    return { counter, direction };
}

/**
 * Ring radii in tiles (gamemd.exe.c:608337-608374): LineMultiplier <= 0 is
 * one circle of radius Range; otherwise rings i = 0..floor(LM*Range) of radius
 * i/LM cells.
 */
export function ringRadiiTiles(range: number, lineMultiplier: number): number[] {
    if (lineMultiplier <= 0) {
        return [range];
    }
    const radii: number[] = [];
    for (let i = 0; i <= lineMultiplier * range; i++) {
        radii.push(i / lineMultiplier);
    }
    return radii;
}

/**
 * Retail's Color_Lerp (0x6612C0, gamemd.exe.c:507407-507420) toward black on
 * 8-bit channels: `c += w * (0 - c) / 256` with `w` the 0..100 counter and C
 * integer division (truncation toward zero), so 255 at w=100 lands on 156, not
 * 0. Done on the hex rather than THREE.Color.lerp, which lerps in linear space
 * under colour management.
 */
export function lerpToBlackHex(hex: number, counter: number): number {
    const channel = (shift: number) => {
        const c = (hex >> shift) & 0xff;
        return c + Math.trunc((counter * (0 - c)) / 256);
    };
    return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/** The ground circles drawn under the pointer while a superweapon is armed. */
export class SuperWeaponRangeIndicator implements Renderable {
    private target?: THREE.Object3D;
    private rings: THREE.Line[] = [];
    private pulse: RangePulse = { counter: 0, direction: 1 };
    /** The hovered tile; kept as state because the scene creates the 3D object on its next update, after setTile. */
    private tile?: any;
    /** The lerp counter each ring was last painted with, outermost last. */
    public ringCounters: number[] = [];

    constructor(public readonly radiiTiles: number[], private readonly playerColor: number) { }

    get3DObject(): THREE.Object3D | undefined {
        return this.target;
    }

    create3DObject(): void {
        const object = new THREE.Object3D();
        object.name = 'sw_range_indicator';
        this.rings = this.radiiTiles.map((radius) => OverlayUtils.createGroundCircle(radius * Coords.getWorldTileSize(), this.playerColor));
        object.add(...this.rings);
        this.target = object;
        if (this.tile) {
            this.applyTile();
        }
    }

    /** Centres the rings on the tile, the way the Chronosphere placement anim is placed. */
    setTile(tile: any): void {
        this.tile = tile;
        if (this.target) {
            this.applyTile();
        }
    }

    private applyTile(): void {
        this.target!.position.copy(Coords.tile3dToWorld(this.tile.rx + 0.5, this.tile.ry + 0.5, this.tile.z));
    }

    update(_deltaTime: number): void {
        this.pulse = stepPulse(this.pulse);
        // A single circle (LineMultiplier <= 0) is painted with the shared counter;
        // rings each take one more step than the previous, so the pulse ripples outward.
        const single = this.radiiTiles.length === 1;
        let ringPulse = this.pulse;
        this.ringCounters = this.rings.map((ring) => {
            if (!single) {
                ringPulse = stepPulse(ringPulse);
            }
            (ring.material as THREE.LineBasicMaterial).color.setHex(lerpToBlackHex(this.playerColor, ringPulse.counter));
            return ringPulse.counter;
        });
    }

    dispose(): void {
        for (const ring of this.rings) {
            ring.geometry.dispose();
            (ring.material as THREE.Material).dispose();
        }
        this.rings = [];
        this.ringCounters = [];
        this.target = undefined;
    }
}
