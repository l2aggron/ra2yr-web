import { DeathType } from '../common/DeathType';
import { fnv32a } from '@/util/math';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { ScatterTask } from '../task/ScatterTask';
import { LeaveTransportEvent } from '@/game/event/LeaveTransportEvent';
import { NotifyTick } from './interface/NotifyTick';
import { ZoneType } from '../unit/ZoneType';
import { GameObject } from '../GameObject';
import { World } from '@/game/World';
import { isCrushKill } from '../unit/crush';
import { controlsHouse } from '@/game/playerControl';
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
        const crushed = isCrushKill(context);
        // CrashableTrait sets the ground zone before a plane dies on impact.
        // DropAsBomb 0x5F3E70 kills even passengers that could swim.
        const robotSink = gameObject.robotControlTrait && gameObject.deathType === DeathType.Sink;
        if (robotSink || crushed || forceDestroy || hasDeathWeapon || gameObject.zone === ZoneType.Air || isParasite ||
            (gameObject.isAircraft?.() && gameObject.name === world.rules.general.paradrop.paradropPlane)) {
            for (const unit of this.units) {
                this.removePassenger(world, unit, crushed ? undefined : context);
            }
        }
        else {
            this.spawnSurvivors(world);
        }
        this.units = [];
    }
    /**
     * Retail KillPassengers (0x707CB0) registers destruction and calls UnInit,
     * nested passengers first. A crush and a failed escape (0x737C90) give
     * no credit. Skip the death weapon and mark only these removals silent
     * for SoundHandler, since an unrelated kill in limbo can play DieSound.
     */
    private removePassenger(world: World, unit: GameObject, killer: any): void {
        const transport = this.obj;
        unit.position.tileElevation = transport.position.tileElevation;
        unit.zone = transport.zone;
        unit.onBridge = transport.onBridge;
        unit.position.tile = transport.tile;
        if (unit.armedTrait) {
            unit.armedTrait.deathWeapon = undefined;
        }
        // UnInit drops an attached Ivan bomb without a blast (0x5F65F0 -> 0x4389B0).
        unit.tntChargeTrait?.removeCharge();
        unit.limboData.destroyedByUnInit = true;
        if (unit.transportTrait) {
            for (const nested of unit.transportTrait.units) {
                this.removePassenger(world, nested, killer);
            }
            unit.transportTrait.units = [];
        }
        world.destroyObject(unit, killer, true);
    }
    private spawnSurvivors(world: World): void {
        const transport = this.obj;
        if (this.units.length) {
            // isSelected still sees the dying transport until unspawn. Only the local UI reads this flag.
            const select = world.localPlayer && world.unitSelection.isSelected(transport) &&
                controlsHouse(world.localPlayer, transport.owner, world.isCampaign);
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
                    if (select && unit.rules.selectable && controlsHouse(world.localPlayer, unit.owner, world.isCampaign)) {
                        world.unitSelection.addToSelection(unit);
                    }
                }
                else {
                    this.removePassenger(world, unit, undefined);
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
