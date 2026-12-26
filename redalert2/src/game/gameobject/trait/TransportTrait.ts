import { fnv32a } from '@/util/math';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { ScatterTask } from '../task/ScatterTask';
import { LeaveTransportEvent } from '@/game/event/LeaveTransportEvent';
import { NotifyTick } from './interface/NotifyTick';
import { ZoneType } from '../unit/ZoneType';
import { GameObject } from '../GameObject';
import { World } from '@/game/World';
import { isCrushKill } from '../unit/crush';
export class TransportTrait {
    private obj: GameObject;
    public units: GameObject[] = [];
    private loadQueue: GameObject[] = [];
    constructor(obj: GameObject) {
        this.obj = obj;
    }
    unitFitsInside(unit: GameObject): boolean {
        return (unit.rules.size <= this.obj.rules.sizeLimit &&
            unit.rules.size <= this.getAvailableCapacity());
    }
    getOccupiedCapacity(): number {
        return this.units.reduce((sum, unit) => sum + unit.rules.size, 0);
    }
    getMaxCapacity(): number {
        return this.obj.rules.passengers;
    }
    getAvailableCapacity(): number {
        return this.getMaxCapacity() - this.getOccupiedCapacity();
    }
    addToLoadQueue(unit: GameObject): number {
        this.loadQueue.push(unit);
        return this.loadQueue.length - 1;
    }
    unitIsFirstInLoadQueue(unit: GameObject): boolean {
        return this.loadQueue[0] === unit;
    }
    /**
     * Takes out one passenger that died inside while the transport lives:
     * the defeat of his house (Game.removeAllPlayerAssets). Answers whether
     * he was inside.
     */
    drop(unit: GameObject): boolean {
        const index = this.units.indexOf(unit);
        if (index === -1) {
            return false;
        }
        this.units.splice(index, 1);
        return true;
    }
    removeFromLoadQueue(unit: GameObject): void {
        const index = this.loadQueue.indexOf(unit);
        if (index !== -1) {
            this.loadQueue.splice(index, 1);
        }
    }
    [NotifyTick.onTick](gameObject: GameObject, world: World): void {
        this.loadQueue = this.loadQueue.filter((unit) => !unit.isDestroyed && !unit.isCrashing);
    }
    [NotifyDestroy.onDestroy](gameObject: GameObject, world: World, context?: any, forceDestroy?: boolean): void {
        const hasDeathWeapon = !!gameObject.armedTrait?.deathWeapon;
        const isParasite = context?.weapon?.warhead.rules.parasite;
        if (isCrushKill(context)) {
            this.destroyPassengersUncredited(world);
        }
        // CrashableTrait sets the ground zone before a plane dies on impact.
        else if (forceDestroy || hasDeathWeapon || gameObject.zone === ZoneType.Air || isParasite ||
            (gameObject.isAircraft?.() && gameObject.name === world.rules.general.paradrop.paradropPlane)) {
            for (const unit of this.units) {
                if (hasDeathWeapon && unit.armedTrait) {
                    unit.armedTrait.deathWeapon = undefined;
                }
                unit.position.tileElevation = gameObject.position.tileElevation;
                unit.zone = gameObject.zone;
                unit.onBridge = gameObject.onBridge;
                unit.position.tile = gameObject.tile;
                world.destroyObject(unit, context, true);
            }
        }
        else {
            this.spawnSurvivors(world);
        }
        this.units = [];
    }
    /**
     * Retail: the crush calls UnInit on the transport and ObjectClass::UnInit
     * (0x707CB0, arg 0) destroys every passenger - and the passengers'
     * passengers - through RegisterDestruction(killer=0) + UnInit. Nobody
     * unloads, nobody is credited, no death weapon fires. The kill goes in
     * without a killer, so the crusher's owner is credited for the transport
     * only. `limboData.destroyedByUnInit` marks the passenger as taken out
     * this way, which keeps its DieSound silent
     * (SoundHandler.handleObjectDestroySound); any other passenger kill with
     * no killer (the defeat sweep, a trigger, the Hospital) keeps it.
     */
    private destroyPassengersUncredited(world: World): void {
        for (const unit of this.units) {
            if (unit.armedTrait) {
                unit.armedTrait.deathWeapon = undefined;
            }
            unit.limboData.destroyedByUnInit = true;
            unit.transportTrait?.destroyPassengersUncredited(world);
            world.destroyObject(unit, undefined, true);
        }
        this.units = [];
    }
    private spawnSurvivors(world: World): void {
        const transport = this.obj;
        if (this.units.length) {
            for (const unit of this.units) {
                if (world.map.terrain.getPassableSpeed(transport.tile, unit.rules.speedType, unit.isInfantry(), transport.onBridge) > 0) {
                    unit.owner.addOwnedObject(unit);
                    unit.position.tileElevation = transport.onBridge
                        ? world.map.tileOccupation.getBridgeOnTile(transport.tile).tileElevation
                        : 0;
                    unit.onBridge = transport.onBridge;
                    unit.zone = world.map.getTileZone(transport.tile, !transport.onBridge);
                    world.unlimboObject(unit, transport.tile);
                    unit.unitOrderTrait.addTask(new ScatterTask(world));
                }
                else {
                    unit.position.tileElevation = transport.position.tileElevation;
                    unit.zone = transport.zone;
                    unit.onBridge = transport.onBridge;
                    unit.position.tile = transport.tile;
                    world.destroyObject(unit, { player: unit.owner });
                }
            }
            world.events.dispatch(new LeaveTransportEvent(transport));
        }
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. A passenger is in limbo, out of the
     * world's object list, so the transport folds its whole getHash (the passengers-in-limbo
     * exception of SPEC-NET-HASHCOV-1). The load queue holds units in the world: ids only.
     * Skipped: obj (the owner of the trait).
     */
    getHash(): number {
        const out = [this.units.length];
        for (const unit of this.units) {
            out.push(unit.getHash());
        }
        out.push(this.loadQueue.length);
        for (const unit of this.loadQueue) {
            out.push(unit.id);
        }
        return fnv32a(out);
    }
    debugGetState(): { units: any[]; loadQueue: number[] } {
        return {
            units: this.units.map((unit) => unit.debugGetState()),
            loadQueue: this.loadQueue.map((unit) => unit.id),
        };
    }
    dispose(): void {
        this.obj = undefined;
    }
}
