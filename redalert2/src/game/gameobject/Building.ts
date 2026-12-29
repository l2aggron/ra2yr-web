import { buildupFrames, buildupTicks, buildupTicksPerFrame } from '@/game/art/buildupTicks';
import { DisableReason } from '@/game/gameobject/trait/DisableReason';
import { CrateBonuses, addCrateBonuses, crateBonusState } from "@/game/gameobject/unit/CrateBonuses";
import { ObjectType } from "@/engine/type/ObjectType";
import { GarrisonTrait } from "@/game/gameobject/trait/GarrisonTrait";
import { TurretTrait } from "@/game/gameobject/trait/TurretTrait";
import { TechnoRules, FactoryType } from "@/game/rules/TechnoRules";
import { PoweredTrait } from "@/game/gameobject/trait/PoweredTrait";
import { FactoryTrait } from "@/game/gameobject/trait/FactoryTrait";
import { DockTrait } from "@/game/gameobject/trait/DockTrait";
import { FreeUnitTrait } from "@/game/gameobject/trait/FreeUnitTrait";
import { SlaveMinerTrait } from "@/game/gameobject/trait/SlaveMinerTrait";
import { TankBunkerTrait } from "@/game/gameobject/trait/TankBunkerTrait";
import { GrinderTrait } from "@/game/gameobject/trait/GrinderTrait";
import { AbsorbTrait } from "@/game/gameobject/trait/AbsorbTrait";
import { Techno } from "@/game/gameobject/Techno";
import { SharedDetectCloakTrait } from '@/game/trait/SharedDetectCloakTrait';
import { BuildStatus } from "@/game/gameobject/BuildStatus";
export { BuildStatus };
import { CrewedTrait } from "@/game/gameobject/trait/CrewedTrait";
import { CabHutTrait } from "@/game/gameobject/trait/CabHutTrait";
import { OilDerrickTrait } from "@/game/gameobject/trait/OilDerrickTrait";
import { WallTrait } from "@/game/gameobject/trait/WallTrait";
import { Coords } from "@/game/Coords";
import { OverpoweredTrait } from "@/game/gameobject/trait/OverpoweredTrait";
import { PrismTrait } from "@/game/gameobject/trait/PrismTrait";
import { UnitRepairTrait } from "@/game/gameobject/trait/UnitRepairTrait";
import { RallyTrait } from "@/game/gameobject/trait/RallyTrait";
import { C4ChargeTrait } from "@/game/gameobject/trait/C4ChargeTrait";
import { HelipadTrait } from "@/game/gameobject/trait/HelipadTrait";
import { UnitReloadTrait } from "@/game/gameobject/trait/UnitReloadTrait";
import { WaitForBuildUpTask } from "@/game/gameobject/task/WaitForBuildUpTask";
import { WaitTicksTask } from "@/game/gameobject/task/system/WaitTicksTask";
import { SuperWeaponTrait } from "@/game/gameobject/trait/SuperWeaponTrait";
import { GapGeneratorTrait } from "@/game/gameobject/trait/GapGeneratorTrait";
import { PsychicDetectorTrait } from "@/game/gameobject/trait/PsychicDetectorTrait";
import { HospitalTrait } from "@/game/gameobject/trait/HospitalTrait";
import { GateTrait } from "@/game/gameobject/trait/GateTrait";
import { Vector2 } from "@/game/math/Vector2";
import { DelayedKillTrait } from "@/game/gameobject/trait/DelayedKillTrait";
import { BuildStatusChangeEvent } from "@/game/event/BuildStatusChangeEvent";
import { NotifyBuildStatus } from "@/game/gameobject/trait/interface/NotifyBuildStatus";
import { pushHashDouble, pushHashString } from "@/util/math";
export class Building extends Techno {
    readonly crateBonuses = new CrateBonuses();
    public showWeaponRange: boolean = false;
    public direction: number = 0;
    // Retail BuildingClass+0x6F4: the type a SecretLab=yes building grants its
    // owner, dealt once at scenario start and carried through every capture.
    public secretProduction?: TechnoRules;
    private _buildStatus: BuildStatus;
    public lastBuildStatus: BuildStatus;
    public garrisonTrait?: GarrisonTrait;
    public c4ChargeTrait?: C4ChargeTrait;
    public delayedKillTrait?: DelayedKillTrait;
    public cabHutTrait?: CabHutTrait;
    public slaveMinerTrait?: SlaveMinerTrait;
    public hasChangedOwner = false;
    public crewedTrait?: CrewedTrait;
    public turretTrait?: TurretTrait;
    public overpoweredTrait?: OverpoweredTrait;
    public prismTrait?: PrismTrait;
    public poweredTrait?: PoweredTrait;
    public factoryTrait?: FactoryTrait;
    public superWeaponTrait?: SuperWeaponTrait;
    public dockTrait?: DockTrait;
    public helipadTrait?: HelipadTrait;
    public unitRepairTrait?: UnitRepairTrait;
    public unitReloadTrait?: UnitReloadTrait;
    public hospitalTrait?: HospitalTrait;
    public rallyTrait?: RallyTrait;
    public wallTrait?: WallTrait;
    public gapGeneratorTrait?: GapGeneratorTrait;
    public psychicDetectorTrait?: PsychicDetectorTrait;
    public tankBunkerTrait?: TankBunkerTrait;
    public grinderTrait?: GrinderTrait;
    public absorbTrait?: AbsorbTrait;
    public gateTrait?: GateTrait;
    static factory(owner: any, rules: TechnoRules, gameRules: any, art: any, world: any, coords: any): Building {
        const building = new this(owner, rules, art);
        if (rules.canBeOccupied) {
            building.garrisonTrait = new GarrisonTrait(building, gameRules.audioVisual.conditionRed, rules.maxNumberOccupants, gameRules.combatDamage);
            building.traits.add(building.garrisonTrait);
        }
        if (rules.canC4 && !rules.wall) {
            building.c4ChargeTrait = new C4ChargeTrait();
            building.traits.add(building.c4ChargeTrait);
        }
        if (rules.eligibleForDelayKill) {
            building.delayedKillTrait = new DelayedKillTrait();
            building.traits.add(building.delayedKillTrait);
        }
        if (rules.bridgeRepairHut) {
            building.cabHutTrait = new CabHutTrait(building, coords);
            building.traits.add(building.cabHutTrait);
        }
        if (rules.crewed) {
            building.crewedTrait = new CrewedTrait();
            building.traits.add(building.crewedTrait);
        }
        if (rules.turret) {
            building.turretTrait = new TurretTrait();
            building.traits.add(building.turretTrait);
        }
        if (rules.overpowerable) {
            building.overpoweredTrait = new OverpoweredTrait(building);
            building.traits.add(building.overpoweredTrait);
        }
        // Retail BuildingClass::Update 0x43FB20 steps UpdatePrism 0x4503F0 for
        // every building, but only two kinds ever leave PrismStage Idle, so
        // only they carry the state: the [General] PrismType tower, which also
        // recruits supporters, and a building whose art declares
        // IsAnimDelayedFire=yes (the Tesla Coil), which Mission_Attack 0x44ACF0
        // arms alone (gamemd.exe.c:64384-64395).
        const isPrismType = !!gameRules.general?.prism?.type && rules.name === gameRules.general.prism.type;
        if (isPrismType || art?.isAnimDelayedFire) {
            building.prismTrait = new PrismTrait(isPrismType);
            building.traits.add(building.prismTrait);
        }
        if ((rules.powered && rules.power !== 0) || rules.needsEngineer) {
            building.poweredTrait = new PoweredTrait(building);
            building.traits.add(building.poweredTrait);
        }
        if (rules.factory || rules.cloning) {
            building.factoryTrait = new FactoryTrait(rules.cloning ? FactoryType.InfantryType : rules.factory, rules.cloning);
            building.traits.add(building.factoryTrait);
        }
        if (rules.superWeapon) {
            building.superWeaponTrait = new SuperWeaponTrait(rules.superWeapon);
            building.traits.add(building.superWeaponTrait);
        }
        if (rules.numberOfDocks) {
            building.dockTrait = new DockTrait(building as any, world, rules.numberOfDocks, art.dockingOffsets);
            building.traits.add(building.dockTrait);
            if (rules.helipad) {
                building.helipadTrait = new HelipadTrait();
                building.traits.add(building.helipadTrait);
            }
            if (rules.unitRepair || rules.unitReload) {
                building.unitRepairTrait = new UnitRepairTrait();
                building.traits.add(building.unitRepairTrait);
            }
            if (rules.unitReload) {
                building.unitReloadTrait = new UnitReloadTrait();
                building.traits.add(building.unitReloadTrait);
            }
        }
        if (rules.hospital) {
            building.hospitalTrait = new HospitalTrait();
            building.traits.add(building.hospitalTrait);
        }
        if (rules.factory || rules.cloning || rules.numberOfDocks) {
            building.rallyTrait = new RallyTrait();
            building.traits.add(building.rallyTrait);
        }
        if (rules.freeUnit) {
            building.traits.add(new FreeUnitTrait());
        }
        if (rules.enslaves) {
            building.slaveMinerTrait = new SlaveMinerTrait(rules.slavesNumber);
            building.traits.add(building.slaveMinerTrait);
        }
        if (rules.bunker) {
            building.tankBunkerTrait = new TankBunkerTrait(building);
            building.traits.add(building.tankBunkerTrait);
        }
        if (rules.grinding) {
            building.grinderTrait = new GrinderTrait();
            building.traits.add(building.grinderTrait);
        }
        // Retail TechnoClass::IsAbsorbAllowed @0x4598A0 - either flag makes the
        // building an absorber, and neither has anything to do with CanBeOccupied.
        if (rules.infantryAbsorb || rules.unitAbsorb) {
            building.absorbTrait = new AbsorbTrait(building);
            building.traits.add(building.absorbTrait);
        }
        if (rules.produceCashStartup) {
            building.traits.add(new OilDerrickTrait());
        }
        if (rules.wall) {
            building.wallTrait = new WallTrait();
            building.traits.add(building.wallTrait);
        }
        // Retail BuildingTypeClass+0x16B7 (Gate=yes) switches on Mission_Open
        // 0x44E440 and MakeTraversable 0x452540; any other building is never
        // asked to open. SPEC-GATE-1.
        if (rules.gate) {
            building.gateTrait = new GateTrait();
            building.traits.add(building.gateTrait);
        }
        if (rules.gapGenerator) {
            building.gapGeneratorTrait = new GapGeneratorTrait(rules.gapRadiusInCells);
            building.traits.add(building.gapGeneratorTrait);
        }
        if (rules.psychicDetectionRadius) {
            building.psychicDetectorTrait = new PsychicDetectorTrait(rules.psychicDetectionRadius);
            building.traits.add(building.psychicDetectorTrait);
        }
        return building;
    }
    constructor(owner: any, rules: TechnoRules, art: any) {
        super(ObjectType.Building as any, owner, rules, art);
        this._buildStatus = BuildStatus.BuildUp;
        this.lastBuildStatus = this.buildStatus;
    }
    isBuilding(): boolean {
        return true;
    }
    /**
     * A building the map's [Structures] section places stands finished. Retail's
     * scenario reader (gamemd.exe.asm 138754 BuildingClass::Construct, then
     * 138818 the Unlimbo call through vtable +0xD8) never enters the
     * construction state, so no buildup plays and no `BuildUp -> Ready`
     * transition fires (FreeUnit and slave-miner hooks key on it). Only the
     * placement paths - a purchase, an MCV deploy - go through `BuildUp`.
     */
    placeFinished(): void {
        this._buildStatus = BuildStatus.Ready;
        this.lastBuildStatus = BuildStatus.Ready;
    }
    get buildStatus(): BuildStatus {
        return this._buildStatus;
    }
    getFoundation(): any {
        return this.art.foundation;
    }
    getFoundationCenterOffset(): Vector2 {
        const foundation = this.getFoundation();
        return new Vector2((foundation.width / 2) * Coords.LEPTONS_PER_TILE, (foundation.height / 2) * Coords.LEPTONS_PER_TILE);
    }
    /**
     * Retail's building coordinate, split into the tile that holds it and the
     * in-tile offset in leptons - the pair a MoveTask needs (`targetTile` plus
     * `options.targetOffset`).
     *
     * BuildingClass::GetCoords @0x447AC0 returns
     * `Location.X + FoundationWidth * 128 - 128` by
     * `Location.Y + FoundationHeight * 128 - 128`, and `Location` (ObjectClass
     * +0x9C) is the centre of the top-left foundation cell, i.e. that cell's
     * origin + 128. So the point sits `foundation * 128` leptons from the
     * origin of `this.tile` - exactly `getFoundationCenterOffset()`, which is
     * why the tank bunker's own coordinate and this one are the same function.
     * An odd dimension lands on the centre of the middle cell; an even one
     * lands on the boundary between cells `n / 2 - 1` and `n / 2` and floors
     * into the latter, half a cell down-right of `centerTile`
     * (`ObjectArt.foundationCenter`, which floors the other way).
     */
    getFoundationCenterSpot(tiles: any): { tile: any; offset: Vector2 } | undefined {
        const center = this.getFoundationCenterOffset();
        const x = this.tile.rx * Coords.LEPTONS_PER_TILE + center.x;
        const y = this.tile.ry * Coords.LEPTONS_PER_TILE + center.y;
        const rx = Math.floor(x / Coords.LEPTONS_PER_TILE);
        const ry = Math.floor(y / Coords.LEPTONS_PER_TILE);
        const tile = tiles.getByMapCoords(rx, ry);
        if (!tile) {
            return undefined;
        }
        return {
            tile,
            offset: new Vector2(x - rx * Coords.LEPTONS_PER_TILE, y - ry * Coords.LEPTONS_PER_TILE),
        };
    }
    override addTrait(trait: any): void {
        super.addTrait(trait);
        // A garrison or bunker can acquire its first gun after the drain started.
        if (trait === this.attackTrait) {
            this.updateAttackState();
            trait.setDisabled(!!this.drainableTrait?.isDrained(), DisableReason.Drain);
        }
    }
    private updateAttackState(): void {
        this.attackTrait?.setDisabled(this.buildStatus !== BuildStatus.Ready ||
            (!!this.poweredTrait && !this.poweredTrait.isPoweredOn()), DisableReason.BuildingState);
    }
    startBuildup(context: any, extraTicks = 0): void {
        const ticks = Math.max(0, this.getBuildupTicks(context.rules.general.buildupTime) - 1);
        this.unitOrderTrait.addTask(new WaitForBuildUpTask(ticks + extraTicks, context));
    }
    getBuildupTicks(buildupTimeMinutes: number): number {
        return buildupTicks(buildupFrames(this.art, !!this.gateTrait), buildupTimeMinutes);
    }
    /** Ticks of the build-up already run; the strip on the screen follows it. */
    getBuildupElapsed(buildupTimeMinutes: number): number {
        const task = this.unitOrderTrait.getCurrentTask();
        const wait = task instanceof WaitForBuildUpTask ? task.children[0] : undefined;
        return wait instanceof WaitTicksTask ? Math.max(0, this.getBuildupTicks(buildupTimeMinutes) - 1 - wait.ticksLeft) : 0;
    }
    /** A sold yard leaves at stage 23 of its strip (UndeploysInto and no archive target, gamemd.exe.c:68858). */
    getSaleTicks(buildupTimeMinutes: number): number {
        const frames = buildupFrames(this.art, !!this.gateTrait);
        const full = buildupTicks(frames, buildupTimeMinutes);
        return this.rules.undeploysInto
            ? Math.min(full, 23 * buildupTicksPerFrame(frames, buildupTimeMinutes))
            : full;
    }
    update(context: any): void {
        if (this.buildStatus === BuildStatus.BuildUp &&
            !this.unitOrderTrait.hasTasks()) {
            this.startBuildup(context);
        }
        this.updateAttackState();
        super.update(context);
    }
    override onOwnerChange(oldOwner: any, game: any): void {
        this.hasChangedOwner = true;
        super.onOwnerChange(oldOwner, game);
    }
    /**
     * SPEC-NET-HASHCOV-7, after the Techno fields: the raw `_buildStatus`, hasChangedOwner, the direction as a
     * double, the secret lab's type by name (-1 for none).
     * Skipped: showWeaponRange (the placement UI writes it); lastBuildStatus (equal to
     * `_buildStatus` outside one setBuildStatus call).
     */
    getHashFields(out: number[]): void {
        super.getHashFields(out);
        out.push(this._buildStatus, this.hasChangedOwner ? 1 : 0);
        pushHashDouble(out, this.direction);
        pushHashString(out, this.secretProduction?.name);
        addCrateBonuses(out, this.crateBonuses);
    }
    debugGetFields(): Record<string, unknown> {
        return {
            ...super.debugGetFields(),
            buildStatus: this._buildStatus,
            hasChangedOwner: this.hasChangedOwner,
            direction: this.direction,
            secretProduction: this.secretProduction?.name ?? null,
            ...crateBonusState(this.crateBonuses),
        };
    }
    setBuildStatus(status: BuildStatus, context: any): void {
        this._buildStatus = status;
        const oldStatus = this.lastBuildStatus;
        if (this.buildStatus !== oldStatus) {
            this.lastBuildStatus = this.buildStatus;
            this.traits.filter(NotifyBuildStatus).forEach((trait: any) => {
                trait[NotifyBuildStatus.onStatusChange](oldStatus, this, context);
            });
            if (oldStatus === BuildStatus.BuildUp && status === BuildStatus.Ready && this.rules.sensorArray) {
                context.traits.get(SharedDetectCloakTrait).putIntoService(this, context);
            }
            context.events.dispatch(new BuildStatusChangeEvent(this, this.buildStatus));
        }
    }
}
