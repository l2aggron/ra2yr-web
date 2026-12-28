import { DeathType } from '../common/DeathType';
import { currentMission, type MissionCarrier } from '../unit/crush';
import { ZoneType } from '../unit/ZoneType';
import { Mission } from '../../type/Mission';
import { LandType } from '../../type/LandType';
import { retailRawFacing } from './ParasiteableTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifySpawn } from '@/game/gameobject/trait/interface/NotifySpawn';
import { Coords } from '@/game/Coords';
import { NotifyTileChange } from '@/game/gameobject/trait/interface/NotifyTileChange';
import { GameObject } from '@/game/gameobject/GameObject';
import { World } from '@/game/World';
import { X87Chop } from '@/game/math/X87Chop';
import { retailSin } from '@/game/math/RetailSin';
import { rampHeightAt } from '@/game/theater/rampHeights';
import { isHoverPowered } from '@/game/gameobject/locomotor/HoverLocomotor';

import { fnv32a, pushHashDouble } from '@/util/math';
/** dbl_7E3CC0. */
const TWO_PI = 6.283185307179586;
/** dbl_7E27F8: the rules keys count minutes, 900 frames each. */
const FRAMES_PER_MINUTE = 900;
/** dbl_7E9258 and dbl_7E1718: the bob period factor of an even and of an odd UniqueID. */
const EVEN_ID_PERIOD_FACTOR = 1.1;
const ODD_ID_PERIOD_FACTOR = 1;

export interface HoverSpringRules {
    /** [General] HoverHeight, an integer (Rules+0x5CC). */
    height: number;
    /** [General] HoverBob (Rules+0x5D0). */
    bob: number;
    /** [General] HoverDampen (Rules+0x5F0). */
    dampen: number;
    /** [AudioVisual] Gravity, an integer (Rules+0x16B8). */
    gravity: number;
}

export interface HoverSpringState {
    /** Leptons above the floor under the unit, an integer (retail ObjectClass GetHeight). */
    height: number;
    /** Retail HoverLocomotionClass +0x60. */
    vz: number;
}

export interface HoverSpringInput {
    /** CurrentFrame + 2 x UniqueID. */
    phase: number;
    /** UniqueID & 1. */
    oddId: boolean;
    /** LocomotionClass::Is_Powered 0x55A930, the base flag at locomotor +0x10. */
    powered: boolean;
    /** The ground one path step ahead is higher than the ground under the unit. */
    groundAheadHigher: boolean;
}

/**
 * The bob period in frames, trunc(f x HoverBob x 900) under chop (asm 491650-491661):
 * 35 for an odd UniqueID and 39 for an even one at the stock HoverBob=.04f, where the
 * exact products are 36 and 39.6.
 */
export function hoverBobPeriod(bob: number, oddId: boolean): number {
    return Math.trunc(hoverBobPeriodExact(bob, oddId));
}

function hoverBobPeriodExact(bob: number, oddId: boolean): number {
    return X87Chop.mul(X87Chop.mul(oddId ? ODD_ID_PERIOD_FACTOR : EVEN_ID_PERIOD_FACTOR, bob), FRAMES_PER_MINUTE);
}

/**
 * One frame of retail's hover height spring 0x513D20 (ReSource asm 491562-491745, named
 * `BuildingLightClass::UpdateOscillation` there), which Hover Process 0x514310 runs at its
 * end every frame, moving or not. In retail's order:
 *
 * 1. h is the height now. h' is h, or h - HoverHeight where the ground one path step
 *    ahead is higher (asm 491585-491627).
 * 2. newZ = trunc(h + vz).
 * 3. The bob: Z = trunc(2 x sin(2pi x (phase mod P) / p) + newZ). p is f x HoverBob x 900,
 *    P its truncation, f 1.0 for an odd UniqueID and 1.1 for an even one, and the sine is
 *    the table sine (retailSin). The bob goes into the height, so the next frame's h holds it.
 * 4. Z below 0: Z = 0 and vz = 0.
 * 5. h' below HoverHeight: a powered hover adds Gravity x (2 x HoverHeight - h') /
 *    HoverHeight to vz. h' below HoverHeight / 4: vz gains trunc(Gravity / 3), powered or not.
 * 6. vz = (vz - Gravity) x HoverDampen.
 *
 * Every x87 step runs under round toward zero (X87Chop), and the function reads no Random.
 */
export function hoverSpringStep(state: HoverSpringState, input: HoverSpringInput, rules: HoverSpringRules): HoverSpringState {
    const hoverHeight = rules.height;
    const gravity = rules.gravity;
    let vz = state.vz;
    const lifted = input.groundAheadHigher ? state.height - hoverHeight : state.height;
    const newZ = Math.trunc(X87Chop.add(state.height, vz));
    const period = hoverBobPeriodExact(rules.bob, input.oddId);
    const frames = Math.trunc(period);
    // ceiling: a period below one frame takes no bob. Retail divides by the truncated
    // period (idiv, asm 491665) and faults on 0; stock rules give 35 and 39.
    const sine = frames > 0
        ? retailSin(X87Chop.div(X87Chop.mul(input.phase % frames, TWO_PI), period))
        : 0;
    let height = Math.trunc(X87Chop.add(sine + sine, newZ));
    if (height < 0) {
        height = 0;
        vz = 0;
    }
    if (lifted < hoverHeight) {
        if (input.powered) {
            vz = X87Chop.add(X87Chop.mul(X87Chop.div(2 * hoverHeight - lifted, hoverHeight), gravity), vz);
        }
        if (lifted < Math.trunc(hoverHeight / 4)) {
            vz = X87Chop.add(Math.trunc(gravity / 3), vz);
        }
    }
    vz = X87Chop.mul(X87Chop.sub(vz, gravity), rules.dampen);
    return { height, vz };
}

/**
 * The height state of a hover unit: retail's spring instead of a fixed altitude.
 *
 * The height itself lives in the unit's position, as in retail (the spring reads
 * GetHeight and writes SetHeight); this trait keeps vz. Nothing sets the height to
 * HoverHeight: the spring is the only reader of Rules+0x5CC, and the locomotor
 * constructor zeroes vz (asm 491482), so a new unit starts on the floor and the spring
 * lifts it.
 *
 * ceiling: the phase and the 1.0 / 1.1 period factor come from `gameObject.id`. Retail
 * reads the UniqueID (Fetch_ID, asm 491636-491640), which this port's id does not
 * reproduce, so a given unit may bob on the other period or phase than in retail.
 * Upgrade path: a retail-order UniqueID on the object.
 */
export class HoverBobTrait {
    private vz: number = 0;
    private spinning = false;
    private spin = 0;

    isSpinning(): boolean {
        return this.spinning;
    }

    /** Hover Power_Off 0x516BF0, before Deactivate cancels the current order. */
    powerOff(unit: MissionCarrier, world: World): void {
        const mission = currentMission(unit);
        if (mission === Mission.Sleep || mission === Mission.Enter) return;
        this.spinning = true;
        this.spin = world.generateRandomInt(20, 30);
        if (world.generateRandomInt(0, 99) < 50) this.spin = -this.spin;
    }

    /** The floor under the unit at the last step, in whole leptons; undefined forces no terrain shift. */
    private lastFloor: number | undefined;
    [NotifySpawn.onSpawn](gameObject: GameObject, world: World): void {
        gameObject.position.tileElevation = this.bridgeElevation(gameObject, world);
        this.vz = 0;
        this.lastFloor = undefined;
    }
    [NotifyTileChange.onTileChange](gameObject: GameObject, world: World, oldTile: any, isTeleport: boolean): void {
        if (isTeleport) {
            // ceiling: a teleport keeps the height and vz and only drops the terrain shift
            // of this frame; what retail's chronoshift does to a hover unit's height is unread.
            this.lastFloor = undefined;
        }
    }
    [NotifyTick.onTick](gameObject: GameObject, world: World): void {
        // A Magnetron hold piggybacks the Jumpjet locomotor in retail, so the hover Process
        // and its spring do not run; MagnetizedTrait owns the height until the unit lands.
        if (gameObject.limboData || gameObject.magnetizedTrait?.isActive()) {
            this.lastFloor = undefined;
            return;
        }
        const position = gameObject.position;
        const bridgeElevation = this.bridgeElevation(gameObject, world);
        // Cell::GetGroundHeight returns whole leptons, so the floor is rounded to one here.
        // ceiling: retail's ramp height is its own plane arithmetic (the cell height routine
        // ReSource names Isometric__InitTables, asm 210390), unread; rounding the engine's
        // bilinear ramp may differ from it by a lepton mid-ramp. A whole level counts the engine-wide
        // scale (Coords.tileHeightToWorld, 104.51 per level: rounded steps of 105 and 104 in turn), where retail's LevelHeight is 104;
        // the spring pulls the height back within a few frames, so the lepton per level does not
        // accumulate. Moving the whole engine to 104 is the upgrade path, not this trait.
        const floor = Math.round(Coords.tileHeightToWorld(this.groundLevel(gameObject.tile, position) + bridgeElevation));
        // Retail keeps the absolute Z across the horizontal step (Process 0x514310 passes
        // the old Z to SetLocation, gamemd.exe.c:233806-233832), so rising ground takes
        // height away and falling ground gives it. Here the elevation rides on the floor,
        // so the change of the floor since the last step is taken off first. Both floors
        // are whole leptons, so the steps over a ramp sum to its full height.
        const shift = this.lastFloor === undefined ? 0 : floor - this.lastFloor;
        const height = Math.round(Coords.tileHeightToWorld(position.tileElevation - bridgeElevation)) - shift;
        const hover = world.rules.general.hover;
        const powered = isHoverPowered(gameObject);
        const next = hoverSpringStep({ height, vz: this.vz }, {
            phase: world.currentTick + 2 * gameObject.id,
            oddId: (gameObject.id & 1) === 1,
            powered,
            groundAheadHigher: this.isGroundAheadHigher(gameObject, world),
        }, {
            height: hover.height,
            bob: hover.bob,
            dampen: hover.dampen,
            gravity: world.rules.audioVisual.gravity,
        });
        this.vz = next.vz;
        this.lastFloor = floor;
        position.tileElevation = bridgeElevation + Coords.worldToTileHeight(next.height);
        if (this.spinning) {
            this.stepSpin(gameObject, world, powered, next.height, bridgeElevation);
        }
    }
    // Process 0x514310, asm 492800-492908. Power_On leaves the spin running.
    private stepSpin(unit: GameObject, world: World, powered: boolean, height: number, deck: number): void {
        if (powered || height > 0) {
            const facing = (retailRawFacing(unit.direction) + this.spin * 256) & 0xffff;
            unit.direction = (-facing & 0xffff) * 360 / 65536;
            this.spin -= Math.sign(this.spin);
            if (this.spin !== 0) return;
        }
        this.spinning = false;
        if (unit.tile.landType === LandType.Water && height + Math.round(Coords.tileHeightToWorld(deck)) < 104) {
            // ceiling: no DropAsBomb fall for the last leptons. Sink on this frame.
            unit.zone = ZoneType.Water;
            unit.deathType = DeathType.Sink;
            world.destroyObject(unit, undefined);
        }
    }
    private bridgeElevation(gameObject: GameObject, world: World): number {
        return gameObject.onBridge
            ? world.map.tileOccupation.getBridgeOnTile(gameObject.tile)?.tileElevation ?? 0
            : 0;
    }
    /** Cell::GetGroundHeight in levels: the cell's level plus its ramp at the unit's offset. */
    private groundLevel(tile: any, position: any): number {
        const offset = position.getTileOffset();
        return tile.z + rampHeightAt(offset.x / Coords.LEPTONS_PER_TILE, offset.y / Coords.LEPTONS_PER_TILE, tile.rampType);
    }
    /**
     * Retail compares Cell::GetGroundHeight at the unit and one cell on along
     * PathDirections[0], the path step after the cell the unit is heading to; with no such
     * step (-1) there is no look-ahead (asm 491585-491627).
     */
    private isGroundAheadHigher(gameObject: GameObject, world: World): boolean {
        const step = gameObject.moveTrait?.locomotor?.nextPathStep;
        if (!step) {
            return false;
        }
        const tile = gameObject.tile;
        const ahead = world.map.tiles.getByMapCoords(tile.rx + step.x, tile.ry + step.y);
        if (!ahead) {
            return false;
        }
        const position = gameObject.position;
        return this.groundLevel(ahead, position) > this.groundLevel(tile, position);
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. vz is a fraction; lastFloor goes in as a double so that undefined stays apart from every floor. */
    getHash(): number {
        const out: number[] = [];
        pushHashDouble(out, this.vz);
        pushHashDouble(out, this.lastFloor);
        out.push(this.spinning ? 1 : 0, this.spin);
        return fnv32a(out);
    }
    debugGetState(): { vz: number; lastFloor: number | null; spinning: boolean; spin: number } {
        return { vz: this.vz, lastFloor: this.lastFloor ?? null, spinning: this.spinning, spin: this.spin };
    }
}
