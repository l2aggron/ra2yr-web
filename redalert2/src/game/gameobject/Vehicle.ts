import { ObjectType } from "@/engine/type/ObjectType";
import { HarvesterTrait } from "@/game/gameobject/trait/HarvesterTrait";
import { SlaveMinerTrait } from "@/game/gameobject/trait/SlaveMinerTrait";
import { TransportTrait } from "@/game/gameobject/trait/TransportTrait";
import { MoveTrait } from "@/game/gameobject/trait/MoveTrait";
import { TurretTrait } from "@/game/gameobject/trait/TurretTrait";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { DockableTrait } from "@/game/gameobject/trait/DockableTrait";
import { Techno } from "@/game/gameobject/Techno";
import { CrewedTrait } from "@/game/gameobject/trait/CrewedTrait";
import { GunnerTrait } from "@/game/gameobject/trait/GunnerTrait";
import { OpenToppedTrait } from "@/game/gameobject/trait/OpenToppedTrait";
import { ParasiteableTrait } from "@/game/gameobject/trait/ParasiteableTrait";
import { CrashableTrait } from "@/game/gameobject/trait/CrashableTrait";
import { SubmergibleTrait } from "@/game/gameobject/trait/SubmergibleTrait";
import { LocomotorType } from "@/game/type/LocomotorType";
import { HoverBobTrait } from "@/game/gameobject/trait/HoverBobTrait";
import { CrateBonuses } from "@/game/gameobject/unit/CrateBonuses";
import { TilterTrait } from "@/game/gameobject/trait/TilterTrait";
export const ROCKING_TICKS = 34;
// Retail's rocker. TechnoClass::Rock (gamemd.exe 0x70B280) turns a rock source
// coordinate and a magnitude into a per-frame tilt speed, and the third branch
// of TechnoClass::UpdateBodyTilt (0x70B570) integrates that speed every logical
// frame until the body swings back through level.
export const ROCK_MAX_ANGLE = Math.PI / 4;
const ROCK_BASE_SPEED = 0.04;
const ROCK_DISTANCE_FALLOFF = 0.000025; // per lepton between the unit and the rock source
const ROCK_MIN_SPEED = 0.01; // below this retail does not rock the unit at all
const ROCK_MAX_SPEED = 0.05;
const ROCK_RESTORING_ACCEL = 0.005; // applied while the body is heading back to level
const ROCK_RESISTING_ACCEL = 0.002; // applied while it is still tilting away
const ROCK_LEVEL_EPSILON = 0.00002;
interface RockingState {
    facing: number;
    angle: number;
    speed: number;
    seq: number;
}
interface VehicleRules {
    underwater: boolean;
    weight: number;
    naval: boolean;
    crashable: boolean;
    crewed: boolean;
    harvester: boolean;
    enslaves?: string;
    deploysInto?: string;
    storage?: any;
    passengers: boolean;
    gunner: boolean;
    openTopped: boolean;
    turret: boolean;
    consideredAircraft: boolean;
    landable: boolean;
    parasiteable: boolean;
    locomotor: LocomotorType;
}
interface GameRules {
    general: {
        shipSinkingWeight: number;
    };
}
interface TerrainInfo {
    isVoxel: boolean;
}
export class Vehicle extends Techno {
    public direction: number = 0;
    public spinVelocity: number = 0;
    public crateBonuses: CrateBonuses = new CrateBonuses();
    public turretNo: number = 0;
    public onBridge: boolean = false;
    public isSinker: boolean = false;
    public isFiring: boolean = false;
    public zone: ZoneType;
    public rocking?: RockingState;
    private rockingSeq: number = 0;
    public moveTrait!: MoveTrait;
    public crashableTrait?: CrashableTrait;
    public crewedTrait?: CrewedTrait;
    public harvesterTrait?: HarvesterTrait;
    public transportTrait?: TransportTrait;
    public gunnerTrait?: GunnerTrait;
    public openToppedTrait?: OpenToppedTrait;
    public turretTrait?: TurretTrait;
    public parasiteableTrait?: ParasiteableTrait;
    public submergibleTrait?: SubmergibleTrait;
    public tilterTrait?: TilterTrait;
    get isMoving(): boolean {
        return this.moveTrait.isMoving();
    }
    static factory(owner: any, rules: VehicleRules, terrain: TerrainInfo, gameRules: GameRules, moveRules: any): Vehicle {
        const vehicle = new this(owner, rules, terrain);
        vehicle.isSinker = !rules.underwater &&
            (rules.weight >= gameRules.general.shipSinkingWeight || !rules.naval);
        vehicle.moveTrait = new MoveTrait(vehicle as any, moveRules);
        vehicle.traits.add(vehicle.moveTrait);
        if (rules.crashable) {
            vehicle.crashableTrait = new CrashableTrait(vehicle);
            vehicle.traits.add(vehicle.crashableTrait);
        }
        if (rules.crewed) {
            vehicle.crewedTrait = new CrewedTrait();
            vehicle.traits.add(vehicle.crewedTrait);
        }
        if (rules.harvester) {
            vehicle.harvesterTrait = new HarvesterTrait(rules.storage);
            vehicle.traits.add(vehicle.harvesterTrait);
        }
        // The mobile half of the slave miner. Retail carries one
        // SlaveManagerClass across the deploy, so the vehicle owns the same
        // machine the building does (Building.factory adds it on Enslaves);
        // DeploysInto is what makes the wake-up actionable.
        if (rules.enslaves && rules.deploysInto) {
            vehicle.traits.add(new SlaveMinerTrait());
        }
        if (rules.passengers) {
            vehicle.transportTrait = new TransportTrait(vehicle);
            vehicle.traits.add(vehicle.transportTrait);
            if (rules.gunner) {
                vehicle.gunnerTrait = new GunnerTrait();
                vehicle.traits.add(vehicle.gunnerTrait);
            }
            if (rules.openTopped) {
                vehicle.openToppedTrait = new OpenToppedTrait();
                vehicle.traits.add(vehicle.openToppedTrait);
            }
        }
        if (rules.turret) {
            vehicle.turretTrait = new TurretTrait();
            vehicle.traits.add(vehicle.turretTrait);
        }
        if (!(rules.consideredAircraft && !rules.landable)) {
            vehicle.traits.add(new DockableTrait());
        }
        if (rules.parasiteable) {
            vehicle.parasiteableTrait = new ParasiteableTrait(vehicle);
            vehicle.traits.add(vehicle.parasiteableTrait);
        }
        if (rules.naval && rules.underwater) {
            vehicle.submergibleTrait = new SubmergibleTrait();
            vehicle.traits.add(vehicle.submergibleTrait);
        }
        if (rules.locomotor === LocomotorType.Hover) {
            vehicle.traits.add(new HoverBobTrait());
        }
        if ([LocomotorType.Vehicle, LocomotorType.Chrono].includes(rules.locomotor) &&
            terrain.isVoxel) {
            vehicle.tilterTrait = new TilterTrait();
            vehicle.traits.add(vehicle.tilterTrait);
        }
        return vehicle;
    }
    constructor(owner: any, rules: VehicleRules, terrain: TerrainInfo) {
        super(ObjectType.Vehicle as any, owner, rules, terrain);
        this.zone = rules.naval ? ZoneType.Water : ZoneType.Ground;
    }
    isUnit(): boolean {
        return true;
    }
    isVehicle(): boolean {
        return true;
    }
    getUiName(): string {
        if (this.gunnerTrait) {
            const specialWeaponIndex = this.armedTrait.getSpecialWeaponIndex();
            const ifvModeName = this.gunnerTrait.getUiNameForIfvMode(specialWeaponIndex, this.transportTrait?.units[0]?.name);
            const baseName = "name:" + this.name;
            return ifvModeName ? `{${ifvModeName}} {${baseName}}` : baseName;
        }
        return super.getUiName();
    }
    update(deltaTime: number): void {
        if (this.rocking) {
            this.tickRocking();
        }
        super.update(deltaTime);
    }
    /**
     * Starts a rock, as retail's TechnoClass::Rock (0x70B280) does: the tilt
     * speed falls off with the distance to the rock source and with the unit's
     * Weight, and a unit too heavy for the blow (under 0.01 rad/frame) does not
     * rock at all. `facing` is the direction of the rock relative to the hull,
     * which is what picks the pivot edge on the render side.
     */
    applyRocking(facing: number, magnitude: number, sourceDistance: number): void {
        if (this.rules.consideredAircraft) {
            return;
        }
        const speed = ((ROCK_BASE_SPEED - ROCK_DISTANCE_FALLOFF * sourceDistance) * magnitude) /
            this.rules.weight;
        if (!(speed >= ROCK_MIN_SPEED)) {
            return;
        }
        this.rocking = {
            facing: facing,
            angle: 0,
            speed: Math.min(speed, ROCK_MAX_SPEED),
            seq: ++this.rockingSeq
        };
    }
    /**
     * Starts a rock at an exact tilt speed, bypassing TechnoClass::Rock: retail
     * CaptureManagerClass::HandleOverload (0x471A50) writes
     * RockingSidewaysPerFrame (+0x330) directly with +-0.015 (tier 1) or +-0.03,
     * so there is no distance falloff, no Weight division and no 0.01 floor.
     * UpdateBodyTilt then integrates it like any other rock.
     */
    applyRockingSpeed(facing: number, speed: number): void {
        this.rocking = {
            facing: facing,
            angle: 0,
            speed: speed,
            seq: ++this.rockingSeq
        };
    }
    /**
     * One logical frame of retail's TechnoClass::UpdateBodyTilt (0x70B570): the
     * tilt integrates the speed, the speed is pulled towards level hard (0.005)
     * once the body is on its way back and resisted gently (0.002) while it is
     * still rising, the tilt saturates at +-PI/4, and the rock ends on the frame
     * the body swings back through level.
     */
    private tickRocking(): void {
        const rocking = this.rocking!;
        const previousAngle = rocking.angle;
        rocking.angle += rocking.speed;
        if (rocking.angle > ROCK_MAX_ANGLE && previousAngle < ROCK_MAX_ANGLE) {
            rocking.angle = ROCK_MAX_ANGLE;
            rocking.speed = 0;
        }
        else if (rocking.angle < -ROCK_MAX_ANGLE && previousAngle > -ROCK_MAX_ANGLE) {
            rocking.angle = -ROCK_MAX_ANGLE;
            rocking.speed = 0;
        }
        if (previousAngle > ROCK_LEVEL_EPSILON) {
            rocking.speed -= rocking.speed > 0 ? ROCK_RESISTING_ACCEL : ROCK_RESTORING_ACCEL;
        }
        else {
            rocking.speed += rocking.speed < 0 ? ROCK_RESISTING_ACCEL : ROCK_RESTORING_ACCEL;
        }
        if ((previousAngle > ROCK_LEVEL_EPSILON && rocking.angle < ROCK_LEVEL_EPSILON) ||
            (previousAngle < -ROCK_LEVEL_EPSILON && rocking.angle > -ROCK_LEVEL_EPSILON)) {
            this.rocking = undefined;
        }
    }
}
