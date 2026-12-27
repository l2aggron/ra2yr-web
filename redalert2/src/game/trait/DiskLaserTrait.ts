import { weaponShooter } from "@/game/WeaponTargeting";
import { NotifyTick } from "@/game/trait/interface/NotifyTick";
import { Coords } from "@/game/Coords";
import { Vector3 } from "@/game/math/Vector3";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { CollisionType } from "@/game/gameobject/unit/CollisionType";
import { CollisionHelper } from "@/game/gameobject/unit/CollisionHelper";
import { DiskLaserSegment, DiskLaserStepEvent } from "@/game/event/DiskLaserStepEvent";
import { RING_SEGMENT_END_INTENSITY, diskLaserStartSector, diskLaserStep } from "@/game/diskLaserRing";
import { fnv32a } from "@/util/math";

/** Leptons a building target counts as closer per cell of foundation width and height (`-64 * (w + h)`, .c:140639). */
const BUILDING_RANGE_ALLOWANCE_PER_CELL = 64;

interface DiskLaserLink {
    firer: any;
    target: any;
    weapon: any;
    /** The shot's damage, taken at fire time (retail +0x3C). */
    damage: number;
    /** Start sector of the sweep (+0x34). */
    start: number;
    /** Frames to wait before the next step (+0x30); the link ends instead of going negative. */
    delay: number;
    /** Sweep step, 0..8 (+0x38). */
    step: number;
}

/**
 * The live DiskLaser links of the game: retail's DiskLaserClass objects, one
 * per DiskLaser shot (TechnoClass::FireWeapon 0x6FDD50, gamemd.exe.c:633277,
 * builds one and returns without a bullet). Each link runs
 * DiskLaserClass::Update 0x4A7340 (.c:140534) once per frame: it waits one
 * frame between steps, re-checks the range and the firer, draws two ring
 * segments round the firer's current FLH, and at step 8 - 16 frames after
 * its first step - draws the beam to where the target is now and applies the
 * shot through MapClass::DamageArea 0x489280 (.c:140756, labelled
 * PlaySoundEffectAt by IDA; its arguments are DamageArea's: target coords,
 * damage, firer, Warhead +0xAC, AffectsTiberium 1, no house). A link that is
 * cancelled first never hits.
 *
 * A game-level trait because retail's links are global objects, not part of
 * the firer; it ticks after every object has updated, so a link fired this
 * frame takes its first step this frame.
 */
export class DiskLaserTrait {
    private links: DiskLaserLink[] = [];

    /** DiskLaserClass::Fire 0x4A71A0: arm a link from the firer and target positions of this moment. */
    fire(firer: any, target: any, weapon: any, damage: number): void {
        const from = firer.position.worldPosition;
        const to = target.getWorldCoords();
        this.links.push({
            firer, target, weapon, damage,
            start: diskLaserStartSector(to.x - from.x, to.z - from.z),
            delay: 0,
            step: 0,
        });
    }

    getLinks(): ReadonlyArray<Readonly<DiskLaserLink>> {
        return this.links;
    }

    [NotifyTick.onTick](game: any): void {
        // A hit can make something else fire a DiskLaser (a death weapon), which
        // pushes onto this.links while we iterate; keep those for next frame.
        const current = this.links;
        this.links = [];
        const kept = current.filter((link) => this.update(link, game));
        this.links = kept.concat(this.links);
    }

    /** One call of DiskLaserClass::Update; false when the link ends. */
    private update(link: DiskLaserLink, game: any): boolean {
        if (link.delay > 0) {
            link.delay--;
            return true;
        }
        // DiskLaserClass::PointerGotInvalid 0x4A7900 ends the link the moment
        // the firer or the target is announced gone; checking here is the same,
        // as nothing of the link happens in between.
        if (!this.isPresent(link.firer) || (link.target.obj && !this.isPresent(link.target.obj))) {
            return false;
        }
        const firerPos: Vector3 = link.firer.position.worldPosition;
        const targetPos: Vector3 = link.target.getWorldCoords();
        if (this.rangeTo(link.firer, firerPos, link.target, targetPos) > link.weapon.rules.range * Coords.LEPTONS_PER_TILE) {
            return false;
        }
        // Firer byte +0x425 (YRpp TechnoClass::IsCrashing, set when a falling
        // aircraft or a dropped Magnetron victim starts its crash, 0x70FEE0).
        if (link.firer.isCrashing) {
            return false;
        }
        const origin = firerPos.clone().add(link.weapon.getFlhOffset());
        const ringPoint = (point: { x: number; y: number }) => new Vector3(origin.x + point.x, origin.y, origin.z + point.y);
        const step = diskLaserStep(link.start, link.step);
        if (step.kind === 'beam') {
            const beam: DiskLaserSegment = {
                from: ringPoint(step.from),
                to: targetPos.clone(),
                durationTicks: link.weapon.rules.laserDuration,
                endIntensity: 0,
            };
            game.events.dispatch(new DiskLaserStepEvent(link.firer, link.weapon, link.step, true, [beam]));
            this.applyHit(link, game);
            return false;
        }
        const segments = step.halves.map(({ from, to }): DiskLaserSegment => ({
            from: ringPoint(from),
            to: ringPoint(to),
            durationTicks: step.durationTicks,
            endIntensity: RING_SEGMENT_END_INTENSITY,
        }));
        game.events.dispatch(new DiskLaserStepEvent(link.firer, link.weapon, link.step, false, segments));
        link.delay = 1;
        link.step++;
        return true;
    }

    private isPresent(obj: any): boolean {
        return !obj.isDestroyed && !obj.isDisposed && obj.isSpawned;
    }

    /**
     * The distance Update compares with the weapon's raw Range (+0xB4, .c:140644; no range
     * bonus): firer to target, with the target's height when the firer is in
     * the air (so flat for the disc), less 64 leptons per foundation cell of
     * width and height for a building target, never below 0.
     */
    private rangeTo(firer: any, firerPos: Vector3, target: any, targetPos: Vector3): number {
        let distance = firer.zone === ZoneType.Air
            ? Math.sqrt((targetPos.x - firerPos.x) * (targetPos.x - firerPos.x) + (targetPos.z - firerPos.z) * (targetPos.z - firerPos.z))
            : firerPos.distanceTo(targetPos);
        if (target.obj?.isBuilding()) {
            const foundation = target.obj.getFoundation();
            distance = Math.max(0, distance - BUILDING_RANGE_ALLOWANCE_PER_CELL * (foundation.width + foundation.height));
        }
        return distance;
    }

    /** MapClass::DamageArea at the target's coordinates: the area path with no bullet, so no AnimList explosion. */
    private applyHit(link: DiskLaserLink, game: any): void {
        const target = link.target;
        // The cell under the target NOW: Target.tile is fixed when the order is
        // given, and with no CellSpread DamageArea only searches the cell of
        // the coordinates it is given.
        const tile = target.obj ? (target.obj.isBuilding() ? target.obj.centerTile : target.obj.tile) : target.tile;
        const elevation = target.obj ? target.obj.tileElevation : (target.getBridge()?.tileElevation ?? 0);
        const zone = new CollisionHelper(game.map.tileOccupation).computeDetonationZone(tile, elevation, CollisionType.None);
        link.weapon.warhead.detonate(game, link.damage, tile, elevation, target.getWorldCoords().clone(), zone, CollisionType.None, target, {
            player: weaponShooter(link.firer, link.weapon).owner,
            weapon: link.weapon,
            obj: link.firer,
        }, false, undefined, undefined, false, false);
    }

    getHash(): number {
        return fnv32a(this.links.flatMap((link) => [link.firer.id, link.target.obj?.id ?? 0, link.start, link.step, link.delay]));
    }

    debugGetState() {
        return this.links.map((link) => ({ firer: link.firer.id, target: link.target.obj?.id, start: link.start, step: link.step, delay: link.delay }));
    }

    dispose(): void {
        this.links = [];
    }
}
