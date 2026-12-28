import { Coords } from "@/game/Coords";
import { ObjectType } from "@/engine/type/ObjectType";
import { Warhead } from "@/game/Warhead";
import { CollisionType } from "@/game/gameobject/unit/CollisionType";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { CallbackTask } from "@/game/gameobject/task/system/CallbackTask";
import { TaskGroup } from "@/game/gameobject/task/system/TaskGroup";
import { FacingUtil } from "@/game/gameobject/unit/FacingUtil";
import { NotifyDestroy } from "@/game/gameobject/trait/interface/NotifyDestroy";
import { NotifyOwnerChange } from "@/game/gameobject/trait/interface/NotifyOwnerChange";
import { NotifySpawn } from "@/game/gameobject/trait/interface/NotifySpawn";
import { NotifyTeleport } from "@/game/gameobject/trait/interface/NotifyTeleport";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { NotifyUnspawn } from "@/game/gameobject/trait/interface/NotifyUnspawn";
import { NotifyWarpChange } from "@/game/gameobject/trait/interface/NotifyWarpChange";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { missileBlastScorer } from "@/game/gameobject/trait/MissileSpawnTrait";
import { TriggerAnimEvent } from "@/game/event/TriggerAnimEvent";
import { TriggerSoundFxEvent } from "@/game/event/TriggerSoundFxEvent";
import { fnv32a, pushHashDouble, pushHashString } from '@/util/math';
// RocketLocomotionClass::Process @0x6622C0 starts the anim named by the string
// at off_8399AC ('V3TAKOFF', no ini key) at the missile's own coordinate and
// re-arms its TrailerTimer (+0x3C) with 24 (`mov ecx, 18h`). The cruise missile
// runs that block at the top of every pause and lift frame (states 1 and 6);
// V3 and DMisl run it once, when the tilt timer ends (state 2).
// ceiling: the constructor's LoopDelay=2, ForceZAdjust=-10 and flags 0x600 are not modelled.
const TAKEOFF_ANIM = "V3TAKOFF";
const TAKEOFF_PUFF_INTERVAL = 24;
interface MissileLaunch {
    missile: any;
    targetTile: any;
    targetBridge: any;
    targetWorldPos: any;
    target: any;
    warhead: Warhead;
    damage: number;
    pauseFrames?: number;
    takeoffPuffTicks?: number;
    lifts?: boolean;
    /** Frames elapsed in the tilt (state 2) or lift (state 6); undefined while paused. */
    phaseElapsed?: number;
}
export class AirSpawnTrait implements NotifyDestroy, NotifyOwnerChange, NotifySpawn, NotifyTeleport, NotifyTick, NotifyUnspawn, NotifyWarpChange {
    private spawns: any[] = [];
    private storage: any[] = [];
    private missileLaunches: MissileLaunch[] = [];
    private nextRegenTicks: number[] = [];
    private nextReloadTicks?: number;
    get availableSpawns(): number {
        return this.storage.length;
    }
    debugSetStorage(unit: any, count: number): void {
        this.storage.length = count;
        this.storage.fill(unit, 0, count);
    }
    isLaunchingMissiles(): boolean {
        return this.missileLaunches.length > 0;
    }
    [NotifySpawn.onSpawn](gameObject: any, world: any): void {
        const aircraftType = world.rules.getObject(gameObject.rules.spawns, ObjectType.Aircraft);
        for (let i = 0; i < gameObject.rules.spawnsNumber; i++) {
            this.pushNewSpawn(aircraftType, world, gameObject);
        }
    }
    [NotifyUnspawn.onUnspawn](gameObject: any, world: any): void {
        this.destroySpawns(gameObject, world, undefined, undefined);
    }
    [NotifyDestroy.onDestroy](gameObject: any, world: any, damageSource: any, warhead: any): void {
        this.destroySpawns(gameObject, world, damageSource, warhead);
    }
    private pushNewSpawn(aircraftType: any, world: any, parent: any): void {
        const spawn = world.createUnitForPlayer(aircraftType, parent.owner);
        spawn.limboData = { selected: false, controlGroup: undefined };
        if (aircraftType.missileSpawn) {
            spawn.pitch = 90 * world.rules.general.getMissileRules(aircraftType.name).pitchInitial;
        }
        this.spawns.push(spawn);
        this.storage.push(spawn);
    }
    /** SpawnManager 0x6B7100 (c:576742-576772). Docked aircraft get UnInit
     * directly. Flying aircraft still crash via +988 (c:279835, 184613). */
    releaseDocked(): any[] {
        const docked = this.storage;
        this.storage = [];
        this.spawns = this.spawns.filter(spawn => !docked.includes(spawn));
        return docked.filter(spawn => !spawn.isDestroyed);
    }
    /**
     * SpawnManager 0x6B7100, the release of each Legionnaire shot. Only the slots it empties
     * get a timer of 0. A slot that already waits for a new aircraft (state 7) is skipped
     * (c:576745) and keeps its timer. An aircraft on its way (state 2 and up) crashes, before
     * lift-off too: the silent state 1 belongs to missiles (c:577283).
     */
    releaseForErase(gameObject: any, world: any): void {
        // An aircraft that is shot down but still falling has already left its slot.
        this.spawns = this.spawns.filter(spawn => !spawn.isDestroyed && !spawn.isCrashing);
        const living = this.spawns.length;
        this.removeMissileLaunches(world);
        for (const spawn of this.releaseDocked()) {
            spawn.owner.removeOwnedObject(spawn);
            spawn.dispose();
        }
        this.destroySpawns(gameObject, world);
        const slots = gameObject.rules.spawnsNumber;
        const waiting = Math.max(0, slots - living);
        this.nextRegenTicks.length = waiting;
        for (let i = waiting; i < slots; i++) {
            this.nextRegenTicks[i] = 0;
        }
        this.nextReloadTicks = undefined;
    }
    private destroySpawns(gameObject: any, world: any, damageSource?: any, warhead?: any): void {
        for (const spawn of this.spawns) {
            if (!spawn.isDestroyed) {
                if (spawn.isSpawned && !spawn.rules.missileSpawn && spawn.crashableTrait) {
                    spawn.crashableTrait.crash(damageSource);
                }
                else {
                    if (!spawn.isSpawned) {
                        if (spawn.armedTrait) {
                            spawn.armedTrait.deathWeapon = undefined;
                        }
                        spawn.position.tileElevation = gameObject.position.tileElevation;
                        spawn.zone = gameObject.isUnit() ? gameObject.zone : ZoneType.Ground;
                        spawn.onBridge = !!gameObject.isUnit() && gameObject.onBridge;
                        spawn.position.tile = gameObject.tile;
                    }
                    world.destroyObject(spawn, damageSource, warhead);
                }
            }
        }
        this.spawns.length = 0;
        this.storage.length = 0;
        this.missileLaunches.length = 0;
    }
    private emitTakeoffPuff(missile: any, world: any, worldPos: any): void {
        world.events.dispatch(new TriggerAnimEvent(TAKEOFF_ANIM, missile.tile, worldPos));
    }
    [NotifyTick.onTick](gameObject: any, world: any): void {
        this.spawns = this.spawns.filter(spawn => !spawn.isDestroyed);
        this.missileLaunches = this.missileLaunches.filter(launch => !launch.missile.isDestroyed);
        if (this.spawns.length < gameObject.rules.spawnsNumber) {
            const missingCount = gameObject.rules.spawnsNumber - this.spawns.length;
            const aircraftType = world.rules.getObject(gameObject.rules.spawns, ObjectType.Aircraft);
            for (let i = 0; i < missingCount; i++) {
                if (aircraftType.missileSpawn && i > 0 && this.nextRegenTicks[i] === undefined) {
                    this.nextRegenTicks[i] = this.nextRegenTicks[0];
                }
                else {
                    this.nextRegenTicks[i] ??= gameObject.rules.spawnRegenRate;
                    if (this.nextRegenTicks[i] > 0) {
                        this.nextRegenTicks[i]--;
                    }
                }
                if (this.nextRegenTicks[i] <= 0) {
                    this.pushNewSpawn(aircraftType, world, gameObject);
                }
            }
            this.nextRegenTicks = this.nextRegenTicks.filter(ticks => ticks > 0);
        }
        if (this.storage.length > 0) {
            this.nextReloadTicks ??= gameObject.rules.spawnReloadRate;
            if (this.nextReloadTicks > 0) {
                this.nextReloadTicks--;
            }
            if (this.nextReloadTicks <= 0) {
                for (const spawn of this.storage) {
                    if (spawn.ammoTrait && spawn.ammoTrait.ammo < spawn.ammoTrait.maxAmmo) {
                        spawn.ammoTrait.ammo++;
                    }
                }
                this.nextReloadTicks = gameObject.rules.spawnReloadRate;
            }
        }
        else {
            this.nextReloadTicks = undefined;
        }
        for (const launch of this.missileLaunches.slice()) {
            const missileRules = world.rules.general.getMissileRules(launch.missile.name);
            const isCruiseMissile = missileRules === world.rules.general.cMisl;
            launch.pauseFrames ??= missileRules.pauseFrames;
            // Retail Move_To @0x6632E0 sends the cruise missile to the lift (state 6) only
            // while CMislPauseFrames is non-zero; with 0 it goes straight to the tilt (state 2).
            launch.lifts ??= isCruiseMissile && missileRules.pauseFrames !== 0;
            // ceiling: a negative pause (a malformed mod value) enters retail's state 1, which
            // switches state on tick 1 and steps from tick 2; here `> 0` below steps on tick 1,
            // one tick early. Stock values are 0 or positive.
            if (launch.lifts && (launch.takeoffPuffTicks === undefined || --launch.takeoffPuffTicks <= 0)) {
                this.emitTakeoffPuff(launch.missile, world, launch.missile.position.worldPosition.clone());
                launch.takeoffPuffTicks = TAKEOFF_PUFF_INTERVAL;
            }
            // Tick 1 is the first Process after Move_To @0x6632E0 (frame F0), which
            // starts the pause timer, or with a pause of 0 the tilt/lift timer at F0.
            if (launch.phaseElapsed === undefined) {
                const paused = launch.pauseFrames > 0;
                if (paused && --launch.pauseFrames > 0) {
                    continue;
                }
                launch.phaseElapsed = 0;
                // The pause-expiry frame only changes the state and restarts the
                // timer; no tilt or lift step on it (state 1, c:508469-508482).
                if (paused) {
                    continue;
                }
            }
            const missile = launch.missile;
            const tiltFrames = missileRules.tiltFrames;
            // States 2 and 6 step on elapsed 1..T-1 and hand over at elapsed T
            // (c:508544/508572, c:508884/508895): the hand-over is at
            // F0 + PauseFrames + TiltFrames, and the lift raises T-1 times. The
            // end is by frame count, as retail's timer is, not by a float sum.
            const elapsed = ++launch.phaseElapsed;
            if (elapsed < tiltFrames) {
                // Retail RocketLocomotionClass::Process @0x6622C0 sends a cruise
                // missile to state 6 instead of the tilt state 2: it rises RaiseRate
                // leptons straight up, pitch held at PitchInitial
                // (CMislPitchInitial=1 is already vertical). The test is on the
                // rocket struct's identity, exactly as retail's is.
                if (launch.lifts) {
                    missile.pitch = 90 * missileRules.pitchInitial;
                    missile.position.setAbsoluteElevationWorld(missile.position.worldPosition.y + missileRules.raiseRate);
                }
                else {
                    // State 2 interpolates the pitch by the timer's elapsed share (c:508545-508568).
                    missile.pitch = 90 * (missileRules.pitchInitial + (missileRules.pitchFinal - missileRules.pitchInitial) * elapsed / tiltFrames);
                }
                continue;
            }
            missile.pitch = 90 * missileRules.pitchFinal;
            if (!launch.lifts) {
                this.emitTakeoffPuff(missile, world, missile.position.worldPosition.clone());
            }
            // AuxSound1 of the missile type plays at the end of the lift / tilt
            // (c:508895-508914, c:508572-508604). ceiling: played at the tile
            // centre, retail plays it at the missile's own coordinate.
            const auxSound = missile.rules.auxSound1;
            if (auxSound) {
                world.events.dispatch(new TriggerSoundFxEvent(auxSound, missile.tile));
            }
            // RocketLocomotionClass::IsInFlight @0x661F90 (state 3..5) opens the V3TRAIL block.
            missile.missileSpawnTrait.markInFlight();
            missile.unitOrderTrait.addTask(new TaskGroup(new MoveTask(world, launch.targetTile, !!launch.targetBridge), CallbackTask.from(new DetonateMissile(missile, world, launch, gameObject))).setCancellable(false));
            const missileIndex = this.spawns.indexOf(missile);
            if (missileIndex === -1) {
                throw new Error("Missile not found in spawns list");
            }
            this.spawns.splice(missileIndex, 1);
            this.missileLaunches.splice(this.missileLaunches.indexOf(launch), 1);
        }
    }
    [NotifyOwnerChange.onChange](gameObject: any, oldOwner: any, world: any): void {
        for (const spawn of this.spawns) {
            if (!spawn.isDestroyed) {
                world.changeObjectOwner(spawn, gameObject.owner);
            }
        }
    }
    [NotifyWarpChange.onChange](gameObject: any, world: any, isWarping: boolean): void {
        if (isWarping) {
            this.removeMissileLaunches(world);
        }
    }
    [NotifyTeleport.onBeforeTeleport](gameObject: any, world: any, targetTile: any, keepSpawns: boolean): void {
        if (!keepSpawns) {
            this.removeMissileLaunches(world);
        }
    }
    private removeMissileLaunches(world: any): void {
        if (this.missileLaunches.length > 0) {
            for (const launch of this.missileLaunches) {
                world.unspawnObject(launch.missile);
                launch.missile.dispose();
                const missileIndex = this.spawns.indexOf(launch.missile);
                if (missileIndex === -1) {
                    throw new Error("Missile not found in spawns list");
                }
                this.spawns.splice(missileIndex, 1);
            }
            this.missileLaunches.length = 0;
        }
    }
    prepareLaunch(launcher: any, target: any, world: any): any {
        if (launcher.magnetizedTrait?.isActive()) {
            return;
        }
        if (this.storage.length > 0) {
            const spawn = this.storage[0];
            if (!spawn.ammo)
                return;
            this.storage.shift();
            if (spawn.missileSpawnTrait) {
                let warheadType: string;
                let damage: number;
                const isElite = launcher.veteranTrait?.isElite();
                const rules = world.rules;
                // Retail RocketLocomotionClass::Explode @0x663030:24-45 picks the
                // warhead pair and the damage off the same three-way chain as the
                // rocket struct, DMisl last as the fallback. Elite is the
                // LAUNCHER's veterancy (SpawnerIsElite), not the missile's.
                if (launcher.rules.spawns === rules.general.v3Rocket.type) {
                    warheadType = isElite ? rules.combatDamage.v3EliteWarhead : rules.combatDamage.v3Warhead;
                    damage = isElite ? rules.general.v3Rocket.eliteDamage : rules.general.v3Rocket.damage;
                }
                else if (launcher.rules.spawns === rules.general.cMisl.type) {
                    warheadType = isElite ? rules.combatDamage.cMislEliteWarhead : rules.combatDamage.cMislWarhead;
                    damage = isElite ? rules.general.cMisl.eliteDamage : rules.general.cMisl.damage;
                }
                else {
                    warheadType = isElite ? rules.combatDamage.dMislEliteWarhead : rules.combatDamage.dMislWarhead;
                    damage = isElite ? rules.general.dMisl.eliteDamage : rules.general.dMisl.damage;
                }
                const warhead = new Warhead(world.rules.getWarhead(warheadType));
                spawn.missileSpawnTrait.setDamage(damage).setWarhead(warhead).setLauncher(launcher);
                this.missileLaunches.push({
                    missile: spawn,
                    targetTile: (target.obj?.isUnit() ? target.obj : target).tile,
                    targetBridge: target.getBridge(),
                    targetWorldPos: target.getWorldCoords().clone(),
                    target: target,
                    warhead: warhead,
                    damage: damage,
                    pauseFrames: undefined
                });
            }
            else {
                if (!spawn.spawnLinkTrait) {
                    throw new Error(`Aircraft "${spawn.name}" must have Spawned=yes to be launchable`);
                }
                spawn.spawnLinkTrait.setParent(launcher);
            }
            return spawn;
        }
    }
    storeAircraft(aircraft: any, world: any): void {
        if (!this.spawns.includes(aircraft)) {
            throw new Error(`Object "${aircraft.name}#${aircraft.id}" not found in list of linked spawns`);
        }
        if (aircraft.limboData) {
            throw new Error(`Object "${aircraft.name}#${aircraft.id}" is already in limbo`);
        }
        world.limboObject(aircraft, { selected: false, controlGroup: undefined });
        this.storage.push(aircraft);
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. A launch's warhead goes in as its name,
     * its world target as three doubles. nextRegenTicks can hold holes: a hole is -1.
     */
    getHash(): number {
        const out = [this.spawns.length];
        for (const spawn of this.spawns) {
            out.push(spawn?.id ?? -1);
        }
        out.push(this.storage.length);
        for (const stored of this.storage) {
            out.push(stored?.id ?? -1);
        }
        out.push(this.missileLaunches.length);
        for (const launch of this.missileLaunches) {
            out.push(launch.missile?.id ?? -1, launch.targetTile?.rx ?? -1, launch.targetTile?.ry ?? -1, launch.targetBridge?.id ?? -1);
            pushHashDouble(out, launch.targetWorldPos?.x);
            pushHashDouble(out, launch.targetWorldPos?.y);
            pushHashDouble(out, launch.targetWorldPos?.z);
            out.push(launch.target?.obj?.id ?? -1);
            pushHashString(out, launch.warhead?.rules?.name);
            out.push(launch.damage, launch.pauseFrames ?? -1, launch.takeoffPuffTicks ?? -1, launch.lifts ? 1 : 0, launch.phaseElapsed ?? -1);
        }
        out.push(this.nextRegenTicks.length);
        for (let i = 0; i < this.nextRegenTicks.length; i++) {
            out.push(this.nextRegenTicks[i] ?? -1);
        }
        out.push(this.nextReloadTicks ?? -1);
        return fnv32a(out);
    }
    debugGetState(): Record<string, unknown> {
        return {
            spawns: this.spawns.map((spawn) => spawn?.id ?? -1),
            storage: this.storage.map((stored) => stored?.id ?? -1),
            missileLaunches: this.missileLaunches.map((launch) => ({
                missile: launch.missile?.id ?? -1,
                targetRx: launch.targetTile?.rx ?? -1,
                targetRy: launch.targetTile?.ry ?? -1,
                targetBridge: launch.targetBridge?.id ?? -1,
                targetX: launch.targetWorldPos?.x ?? null,
                targetY: launch.targetWorldPos?.y ?? null,
                targetZ: launch.targetWorldPos?.z ?? null,
                targetObj: launch.target?.obj?.id ?? -1,
                warhead: launch.warhead?.rules?.name ?? null,
                damage: launch.damage,
                pauseFrames: launch.pauseFrames ?? -1,
                takeoffPuffTicks: launch.takeoffPuffTicks ?? -1,
                lifts: !!launch.lifts,
                phaseElapsed: launch.phaseElapsed ?? -1,
            })),
            nextRegenTicks: Array.from(this.nextRegenTicks, (ticks) => ticks ?? -1),
            nextReloadTicks: this.nextReloadTicks ?? -1,
        };
    }
}

export class DetonateMissile {
    constructor(
        private readonly missile: any,
        private readonly world: any,
        private readonly launch: any,
        private readonly gameObject: any,
    ) {}
    run(): void {
        const { missile, world, launch, gameObject } = this;
        if (!missile.isDestroyed) {
            world.unspawnObject(missile);
            missile.dispose();
            const offset = Coords.vecGroundToWorld(FacingUtil.toMapCoords(missile.direction).multiplyScalar(1));
            const detonationPos = launch.targetWorldPos.clone().add(offset);
            const targetZone = world.map.getTileZone(launch.targetTile);
            // The scorer is the launcher (missileBlastScorer); the destroyer is the missile
            // itself (retail 0x663030 c:509047), read by the loss counters.
            launch.warhead.detonate(world, launch.damage, launch.targetTile, launch.targetBridge?.tileElevation ?? 0, detonationPos, targetZone, launch.targetBridge ? CollisionType.OnBridge : CollisionType.None, launch.target, { player: missile.owner, obj: missileBlastScorer(gameObject), destroyer: missile, weapon: undefined } as any, false, undefined, undefined);
        }
    }
}
