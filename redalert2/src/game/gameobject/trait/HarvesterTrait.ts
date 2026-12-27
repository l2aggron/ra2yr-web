import { isFreedSlave, hasMobileMiner } from '../unit/isEnslaved';
import { ReturnToMinerTask } from '../task/harvester/ReturnToMinerTask';
import { fnv32a } from '@/util/math';
import { NotifyTick } from './interface/NotifyTick';
import { ReturnOreTask } from '../task/harvester/ReturnOreTask';
import { GatherOreTask } from '../task/harvester/GatherOreTask';
import { NotifySpawn } from './interface/NotifySpawn';
import { NotifyOwnerChange } from './interface/NotifyOwnerChange';
import { GameSpeed } from '@/game/GameSpeed';
import { NotifyTeleport } from './interface/NotifyTeleport';
import { NotifyOrder } from './interface/NotifyOrder';
import { OrderType } from '@/game/order/OrderType';
import { LandType } from '@/game/type/LandType';
export enum HarvesterStatus {
    Idle = 0,
    LookingForOreSite = 1,
    MovingToOreSite = 2,
    Harvesting = 3,
    LookingForRefinery = 4,
    MovingToRefinery = 5,
    Docking = 6,
    PreparingToUnload = 7,
    Unloading = 8
}
// Retail UnitClass::Mission_Harvest case 0: a failed long scan sets status 4 and
// returns a 105-frame mission delay (gamemd.exe.c:683366-683371).
const LOOKING_FOR_ORE_SITE_TICKS = 105;
export class HarvesterTrait {
    private storage: number;
    private ore: number;
    private gems: number;
    private status: HarvesterStatus;
    private lastGatherExplicit: boolean;
    private autoGatherOnNextIdle: boolean;
    private ticksSinceLastRefineryCheck: number;
    private ticksSinceLastOreCheck: number;
    /** The tick a vehicle entered LookingForOreSite; see enterLookingForOreSite. */
    private lookingForOreSiteSince?: number;
    private lastOreSite?: any;
    constructor(storage: number) {
        this.storage = storage;
        this.ore = 0;
        this.gems = 0;
        this.status = HarvesterStatus.Idle;
        this.lastGatherExplicit = false;
        this.autoGatherOnNextIdle = false;
        this.ticksSinceLastRefineryCheck = 0;
        this.ticksSinceLastOreCheck = 0;
    }
    release(): void {
        this.status = HarvesterStatus.Idle;
        this.ore = this.gems = 0;
        this.lastOreSite = undefined;
        this.autoGatherOnNextIdle = false;
    }
    [NotifySpawn.onSpawn](unit: any, world: any): void {
        if (unit.owner.isCombatant()) {
            world.afterTick(new StartHarvesterTask(world, unit), 'harvester-gather-on-spawn', unit);
            unit.attackTrait?.increasePassiveScanCooldown(1);
        }
    }
    [NotifyOwnerChange.onChange](unit: any, oldOwner: any, world: any): void {
        if (unit.rules?.slaved) return;
        if ((!oldOwner.isCombatant() && unit.owner.isCombatant()) ||
            world.alliances.areAllied(unit.owner, oldOwner)) {
            world.afterTick(new StartHarvesterTask(world, unit), 'harvester-gather-on-owner-change', unit);
        }
    }
    /** Called by the long scan that found no ore, on the tick it failed. */
    enterLookingForOreSite(tick: number): void {
        this.status = HarvesterStatus.LookingForOreSite;
        this.lookingForOreSiteSince = tick;
    }
    [NotifyTick.onTick](unit: any, world: any): void {
        if (isFreedSlave(unit)) return;
        if (this.status !== HarvesterStatus.LookingForOreSite) {
            this.lookingForOreSiteSince = undefined;
        }
        if (this.status === HarvesterStatus.LookingForRefinery) {
            if (this.ticksSinceLastRefineryCheck++ > 5 * GameSpeed.BASE_TICKS_PER_SECOND) {
                this.ticksSinceLastRefineryCheck = 0;
                if (unit.unitOrderTrait.hasTasks()) {
                    this.ticksSinceLastRefineryCheck = -25 * GameSpeed.BASE_TICKS_PER_SECOND;
                }
                else if (hasMobileMiner(unit)) {
                    unit.unitOrderTrait.addTask(new ReturnToMinerTask(world));
                }
                else if ([...unit.owner.buildings].some(b => b.rules.refinery) || this.lastGatherExplicit) {
                    unit.unitOrderTrait.addTask(new ReturnOreTask(world, undefined));
                }
                else {
                    this.status = HarvesterStatus.Idle;
                }
            }
        }
        else if (this.status === HarvesterStatus.LookingForOreSite && !unit.isInfantry()) {
            // A vehicle waits out retail's 105-frame delay and then goes Idle,
            // with no scan of its own: the Idle re-arm below (SPEC-HARV-7)
            // starts its 20 s count from here. Retail case 4 hands the unit
            // to Guard (gamemd.exe.c:683545-683578), where a human War Miner
            // never resumes Harvest; the re-arm keeps yr-harvester-idle-rearm.
            // The tick stamp makes the 105 independent of the trait order and
            // of a count left over from Idle.
            this.lookingForOreSiteSince ??= world.currentTick;
            if (world.currentTick - this.lookingForOreSiteSince! >= LOOKING_FOR_ORE_SITE_TICKS) {
                this.status = HarvesterStatus.Idle;
                this.lookingForOreSiteSince = undefined;
                this.ticksSinceLastOreCheck = 0;
            }
        }
        else if (this.status === HarvesterStatus.LookingForOreSite) {
            // An infantry harvester (a Yuri slave) keeps the 20 s re-poll.
            if (this.ticksSinceLastOreCheck++ > 20 * GameSpeed.BASE_TICKS_PER_SECOND) {
                this.ticksSinceLastOreCheck = 0;
                if (!unit.unitOrderTrait.hasTasks()) {
                    unit.unitOrderTrait.addTask(new GatherOreTask(world, undefined));
                }
            }
        }
        else if (this.status === HarvesterStatus.Idle && unit.unitOrderTrait.isIdle()) {
            if (this.autoGatherOnNextIdle && unit.tile.landType === LandType.Tiberium) {
                this.autoGatherOnNextIdle = false;
                this.ticksSinceLastOreCheck = 0;
                unit.unitOrderTrait.addTask(new GatherOreTask(world, unit.tile, true));
            }
            // Both harvester tasks fall back to Idle when they end, and a bot
            // harvester never receives the order that sets autoGatherOnNextIdle,
            // so Idle with an empty queue would otherwise be terminal. Re-arm on
            // the LookingForOreSite period (20 s) — the same "nothing to do,
            // look again later" case — and only while there is somewhere to
            // unload: without a refinery GatherOreTask gives up after a single
            // bail (see its hasRefinery check), which would turn the re-arm into
            // a mine-one-bail-per-scan churn. A harvester that cannot move
            // (magnetron hold, terror drone, offline robot tank) is skipped
            // and picked up by the next scan after its release.
            else if (unit.owner.isCombatant() &&
                !unit.moveTrait?.isDisabled() &&
                this.ticksSinceLastOreCheck++ > 20 * GameSpeed.BASE_TICKS_PER_SECOND) {
                this.ticksSinceLastOreCheck = 0;
                if (hasMobileMiner(unit) || [...unit.owner.buildings].some((b: any) => b.rules.refinery)) {
                    // A Move order that ended off ore is served by this branch,
                    // so it consumes the flag the same way the fast path does.
                    this.autoGatherOnNextIdle = false;
                    unit.unitOrderTrait.addTask(new GatherOreTask(world, undefined));
                }
            }
        }
    }
    [NotifyTeleport.onBeforeTeleport](unit: any, world: any, tile: any, keepDock: boolean): void {
        if (!keepDock && unit.owner.isCombatant()) {
            this.status = HarvesterStatus.Idle;
            this.lastOreSite = undefined;
            if (tile && unit.rules.teleporter) {
                world.afterTick(new StartHarvesterTask(world, unit, this), 'harvester-resume-after-teleport', unit);
            }
        }
    }
    [NotifyOrder.onPush](unit: any, orderType: OrderType): void {
        this.autoGatherOnNextIdle = [
            OrderType.AttackMove,
            OrderType.Move,
            OrderType.ForceMove,
            OrderType.Scatter
        ].includes(orderType);
        if ([HarvesterStatus.LookingForRefinery, HarvesterStatus.LookingForOreSite].includes(this.status)) {
            this.status = HarvesterStatus.Idle;
        }
    }
    isHarvesting(): boolean {
        return this.status === HarvesterStatus.Harvesting;
    }
    isFull(): boolean {
        return this.ore + this.gems >= this.storage;
    }
    isEmpty(): boolean {
        return !this.ore && !this.gems;
    }
    /**
     * SPEC-NET-HASHCOV-2, one term per field: the old `100 * ore + gems` made 1 ore
     * and 100 gems the same hash. Skipped: storage (rules).
     */
    getHash(): number {
        return fnv32a([
            this.ore,
            this.gems,
            this.status,
            this.lastGatherExplicit ? 1 : 0,
            this.autoGatherOnNextIdle ? 1 : 0,
            this.ticksSinceLastRefineryCheck,
            this.ticksSinceLastOreCheck,
            this.lookingForOreSiteSince ?? -1,
            this.lastOreSite?.rx ?? -1,
            this.lastOreSite?.ry ?? -1,
        ]);
    }
    debugGetState(): {
        ore: number;
        gems: number;
        status: HarvesterStatus;
        lastGatherExplicit: boolean;
        autoGatherOnNextIdle: boolean;
        ticksSinceLastRefineryCheck: number;
        ticksSinceLastOreCheck: number;
        lookingForOreSiteSince: number;
        lastOreSiteRx: number;
        lastOreSiteRy: number;
    } {
        return {
            ore: this.ore,
            gems: this.gems,
            status: this.status,
            lastGatherExplicit: this.lastGatherExplicit,
            autoGatherOnNextIdle: this.autoGatherOnNextIdle,
            ticksSinceLastRefineryCheck: this.ticksSinceLastRefineryCheck,
            ticksSinceLastOreCheck: this.ticksSinceLastOreCheck,
            lookingForOreSiteSince: this.lookingForOreSiteSince ?? -1,
            lastOreSiteRx: this.lastOreSite?.rx ?? -1,
            lastOreSiteRy: this.lastOreSite?.ry ?? -1,
        };
    }
}

export class StartHarvesterTask {
    constructor(private readonly world: any, private readonly unit: any, private readonly resume?: HarvesterTrait) {}
    run(): void {
        if (this.unit.rules?.slaved &&
            (!this.unit.isSpawned || isFreedSlave(this.unit) || this.unit.unitOrderTrait.hasTasks())) return;
        const Task = this.resume?.isFull() ? ReturnOreTask : GatherOreTask;
        this.unit.unitOrderTrait.addTask(new Task(this.world, undefined));
    }
}
