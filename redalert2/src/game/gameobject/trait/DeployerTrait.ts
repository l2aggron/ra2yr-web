import { StanceType } from "../infantry/StanceType";
import { NotifyTick } from "./interface/NotifyTick";
import { ZoneType } from "../unit/ZoneType";
import { UnitDeployUndeployEvent } from "@/game/event/UnitDeployUndeployEvent";
import { getDeployTransitionTicks, DeployAnimArt } from "@/game/art/animDuration";
import { fnv32a, pushHashString } from "@/util/math";
import { SequenceType } from "@/game/art/SequenceType";
import { Mission } from '@/game/type/Mission';
enum DeployFireState {
    None = 0,
    PreparingToFire = 1,
    FiringUp = 2,
    Firing = 3
}
interface GameObject {
    isInfantry(): boolean;
    isVehicle(): boolean;
    stance: StanceType;
    ammo: number;
    zone: ZoneType;
    art: {
        fireUp: number;
        deployingAnim?: DeployAnimArt;
        sequences?: Map<SequenceType, { frameCount: number }>;
    };
    isFiring: boolean;
    onBridge: boolean;
    tile: any;
    primaryWeapon?: Weapon;
    secondaryWeapon?: Weapon;
    armedTrait?: {
        getDeployFireWeapon(): Weapon | undefined;
    };
    rules: {
        undeployDelay?: number;
        isSimpleDeployer?: boolean;
        deployToLand?: boolean;
        immuneToRadiation?: boolean;
        deployedCrushable?: boolean;
    };
}
interface Weapon {
    readonly name: string;
    rules: {
        areaFire?: boolean;
        fireOnce?: boolean;
        radLevel?: number;
    };
    fire(target: any, context: any): void;
    getCooldownTicks(): number;
    resetCooldown(): void;
}
interface GameContext {
    map: {
        tileOccupation: {
            getBridgeOnTile(tile: any): any;
        };
    };
    mapRadiationTrait: {
        getRadSiteLevel(tile: any): number | undefined;
    };
    rules: {
        missionControl(mission: Mission): { rate: number };
    };
    generateRandomInt(min: number, max: number): number;
    createTarget(bridge: any, tile: any): any;
    events: {
        dispatch(event: any): void;
    };
}
/**
 * The target a deploy-fire shot aims at: the firer's own tile, on the bridge
 * when the firer stands on one. Shared by the infantry deploy fire
 * (DeployerTrait) and the vehicle Mission_Unload pass (UnloadFireTask).
 */
export function createOwnTileTarget(gameObject: { onBridge: boolean; tile: any }, context: Pick<GameContext, "map" | "createTarget">): any {
    const bridge = gameObject.onBridge
        ? context.map.tileOccupation.getBridgeOnTile(gameObject.tile)
        : undefined;
    return context.createTarget(bridge, gameObject.tile);
}
export class DeployerTrait implements NotifyTick {
    private gameObject: GameObject;
    private deployed: boolean = false;
    private deployFireDelay: number = 0;
    private deployFireState: DeployFireState = DeployFireState.None;
    private fireUpDelay: number = 0;
    private deployWeapon?: Weapon;
    private undeployDelay?: number;
    // The deploy runs inside UnitOrderTrait's tick, before this trait's tick in
    // the same game tick; that tick must not count, or the man stands one tick
    // short (retail starts the timer once Mission_Unload 0x51F6E0 returns).
    private undeployDelayArmed: boolean = false;
    // Retail UnitClass::InAir: a deploy was requested while above the ground on
    // a DeployToLand vehicle - land first, the anim starts only once grounded.
    private pendingLanding: boolean = false;
    private deploying: boolean = false;
    private undeploying: boolean = false;
    private transitionTicksRemaining: number = 0;
    private transitionDispatched: boolean = false;
    // Retail TechnoClass+0x2A4: raised when the Deploy sequence ends, dropped
    // when the Undeploy sequence ends (see isDeployedUncrushable).
    private deployedUncrushable: boolean = false;
    private uncrushableTicksRemaining: number = 0;
    constructor(gameObject: GameObject) {
        this.gameObject = gameObject;
    }
    isDeployed(): boolean {
        return this.deployed;
    }
    /**
     * Retail TechnoClass+0x2A4, read by ObjectClass::IsCrushable 0x5F6CD0.
     * InfantryClass::SequenceAI (0x520AE0) writes it as a sequence ends, and
     * only for `DeployedCrushable=no`: Deploy (0x1B) ending sets it, Undeploy
     * (0x1F) ending clears it (InfantryClass_SequenceAI_0x520AE0.c:126-137). So
     * the infantryman is crushable for the whole deploy animation and still
     * uncrushable for the whole undeploy animation.
     * ceiling: no sim-side sequence player, the frame count stands in for it at
     * one frame per tick. That rate is a guess, not a retail citation: it is the
     * renderer's default (engine/renderable/entity/Infantry.ts:474,
     * AnimProps.defaultRate); retail's infantry sequence rate was not found in
     * the decompile (SequenceAI 0x520AE0 does not show it). An interrupted
     * sequence (killed mid-deploy) is not modelled.
     */
    isDeployedUncrushable(): boolean {
        return this.deployedUncrushable;
    }
    private startUncrushableTransition(deployed: boolean): void {
        const gameObject = this.gameObject;
        if (!gameObject.isInfantry() || gameObject.rules.deployedCrushable !== false) {
            return;
        }
        const sequence = gameObject.art.sequences?.get(deployed ? SequenceType.Deploy : SequenceType.Undeploy);
        this.uncrushableTicksRemaining = sequence?.frameCount ?? 0;
        if (this.uncrushableTicksRemaining <= 0) {
            this.deployedUncrushable = deployed;
        }
    }
    private tickUncrushableTransition(): void {
        if (this.uncrushableTicksRemaining > 0 && --this.uncrushableTicksRemaining === 0) {
            this.deployedUncrushable = this.deployed;
        }
    }
    /** Mid-transition (deploying or undeploying), timed by DeployingAnim. */
    isTransitioning(): boolean {
        return this.deploying || this.undeploying;
    }
    getDeployTransition(): { reverse: boolean; elapsedTicks: number } | undefined {
        if (!this.isTransitioning()) return;
        const anim = this.gameObject.art.deployingAnim;
        if (!anim || this.transitionTicksRemaining <= 0) return;
        const total = getDeployTransitionTicks(anim, this.undeploying ? 2 : 1);
        return { reverse: this.undeploying, elapsedTicks: Math.max(0, total - this.transitionTicksRemaining) };
    }
    /** Latched "land first" - a deploy is pending and waiting to reach the ground. */
    isDescending(): boolean {
        return this.pendingLanding;
    }
    /** Retail JumpjetLocomotionClass::MoveTo: a move order during the landing cancels the deploy. */
    cancelPendingDeploy(): void {
        this.pendingLanding = false;
    }
    setDeployed(deployed: boolean): void {
        const wasDeployed = this.deployed;
        if ((this.deployed = deployed) !== wasDeployed) {
            const gameObject = this.gameObject;
            if (gameObject.isInfantry()) {
                gameObject.stance = deployed ? StanceType.Deployed : StanceType.None;
                this.startUncrushableTransition(deployed);
            }
            if (deployed) {
                this.deployFireState = DeployFireState.PreparingToFire;
                const deployWeapon = gameObject.armedTrait?.getDeployFireWeapon();
                this.deployWeapon = gameObject.isInfantry() && deployWeapon?.rules.areaFire ? deployWeapon : undefined;
                // The order tick consumes the first decrement. A delay of N
                // leaves the first check for T+N (Mission_Unload 0x51F6E0).
                this.deployFireDelay = this.deployWeapon && gameObject.rules.immuneToRadiation
                    ? (gameObject.art.sequences?.get(SequenceType.Deploy)?.frameCount ?? 0) + 1
                    : 0;
                // Retail reads UndeployDelay as `> -1` (asm:1357263-1357271); the
                // timer is infantry only (UnitClass reads it too, no stock vehicle sets it).
                this.undeployDelay = this.hasUndeployDelay() ? gameObject.rules.undeployDelay : undefined;
                this.undeployDelayArmed = this.undeployDelay !== undefined;
            }
            else {
                if (this.deployFireState === DeployFireState.FiringUp || this.deployFireState === DeployFireState.Firing) {
                    gameObject.isFiring = false;
                }
                this.deployFireState = DeployFireState.None;
                this.deployWeapon = undefined;
            }
        }
    }
    /** UndeployDelay >= 0 on an infantry type: it folds up by itself and locks its deploy command. */
    hasUndeployDelay(): boolean {
        return this.gameObject.isInfantry() && (this.gameObject.rules.undeployDelay ?? -1) >= 0;
    }
    /**
     * Retail CanDeploySlashUnload (asm:1326233-1326259): a unit with an
     * UndeployDelay refuses the command while deployed and while its reload
     * timer (RearmTimer +0x2EC) runs.
     * ceiling: weapon cooldowns stand in for RearmTimer, and the lock while the
     * undeploy animation plays is not modelled (infantry fold up in one tick here).
     */
    canToggle(): boolean {
        if (!this.hasUndeployDelay()) {
            return true;
        }
        return !this.deployed && !this.isReloading();
    }
    private isReloading(): boolean {
        const { primaryWeapon, secondaryWeapon } = this.gameObject;
        return (primaryWeapon?.getCooldownTicks() ?? 0) > 0 || (secondaryWeapon?.getCooldownTicks() ?? 0) > 0;
    }
    toggleDeployed(): void {
        if (!this.canToggle()) {
            return;
        }
        // ceiling: a second deploy press while pendingLanding is latched is a
        // no-op rather than a cancel. If the target tile stops being landable
        // mid-descent, the latch only clears once the tile is landable again
        // or a move order arrives (JumpjetLocomotor.onNewWaypoint) - a stuck
        // deploy press otherwise has no way to back out on its own.
        if (this.isTransitioning() || this.pendingLanding) {
            return;
        }
        const gameObject = this.gameObject;
        if (gameObject.isVehicle() && gameObject.rules.isSimpleDeployer) {
            const deploying = !this.deployed;
            if (deploying && gameObject.rules.deployToLand && gameObject.zone !== ZoneType.Ground) {
                this.pendingLanding = true;
                return;
            }
            this.beginTransition(deploying);
            return;
        }
        // A vehicle with DeployFire and without IsSimpleDeployer (the Chaos Drone)
        // never comes here: DeployOrder gives it UnloadFireTask (retail
        // Mission_Unload 0x73D630), and retail never sets its Deployed flag.
        this.setDeployed(!this.isDeployed());
    }
    /** Retail UnitClass::Deploy/Undeploy: DeployingAnim (if any) times the transition. */
    private beginTransition(deploying: boolean): void {
        this.deploying = deploying;
        this.undeploying = !deploying;
        this.transitionDispatched = false;
        const anim = this.gameObject.art.deployingAnim;
        this.transitionTicksRemaining = anim ? getDeployTransitionTicks(anim, deploying ? 1 : 2) : 0;
    }
    [NotifyTick.onTick](gameObject: GameObject, context: GameContext): void {
        this.tickUncrushableTransition();
        if (this.pendingLanding) {
            if (gameObject.zone === ZoneType.Ground) {
                this.pendingLanding = false;
                this.beginTransition(true);
            }
            return;
        }
        if (this.isTransitioning()) {
            if (!this.transitionDispatched) {
                this.transitionDispatched = true;
                context.events.dispatch(new UnitDeployUndeployEvent(gameObject, this.deploying ? "deploy" : "undeploy"));
            }
            if (this.transitionTicksRemaining > 0) {
                this.transitionTicksRemaining--;
            }
            if (this.transitionTicksRemaining <= 0) {
                const wasDeploying = this.deploying;
                this.deploying = false;
                this.undeploying = false;
                this.setDeployed(wasDeploying);
            }
            return;
        }
        if (this.undeployDelayArmed) {
            this.undeployDelayArmed = false;
        }
        else if (this.undeployDelay !== undefined) {
            if (this.undeployDelay > 0) {
                this.undeployDelay--;
            }
            if (this.undeployDelay <= 0 &&
                [DeployFireState.None, DeployFireState.PreparingToFire].includes(this.deployFireState)) {
                this.undeployDelay = undefined;
                this.setDeployed(false);
                return;
            }
        }
        if (this.deployFireDelay > 0) {
            this.deployFireDelay--;
            return;
        }
        const weapon = this.deployWeapon;
        if (this.deployFireState === DeployFireState.Firing) {
            gameObject.isFiring = false;
            this.deployFireState = weapon ? DeployFireState.PreparingToFire : DeployFireState.None;
        }
        if (!weapon) return;
        if (gameObject.rules.immuneToRadiation) {
            // Guard 0x521320 fires on the check itself, then plays DeployedFire.
            const level = context.mapRadiationTrait.getRadSiteLevel(gameObject.tile);
            if (gameObject.ammo === 0 || this.isReloading() ||
                (level !== undefined && level >= Math.trunc((weapon.rules.radLevel ?? 0) / 3))) {
                const interval = Math.trunc(context.rules.missionControl(Mission.Guard).rate * 900)
                    + context.generateRandomInt(10, 20);
                // This tick already ran the countdown above.
                this.deployFireDelay = interval - 1;
                return;
            }
        }
        else {
            const blocked = gameObject.ammo === 0 || this.isReloading();
            if (this.deployFireState === DeployFireState.PreparingToFire) {
                if (blocked) return;
                this.fireUpDelay = gameObject.art.fireUp;
                this.deployFireState = DeployFireState.FiringUp;
                gameObject.isFiring = true;
            }
            if (this.fireUpDelay > 0) {
                this.fireUpDelay--;
                return;
            }
            gameObject.isFiring = false;
            if (blocked) {
                // GetFireError on the fire frame drops the shot (0x5206B0), and the man can fold up.
                this.deployFireState = DeployFireState.PreparingToFire;
                return;
            }
        }
        weapon.fire(createOwnTileTarget(gameObject, context), context);
        const otherWeapon = weapon === gameObject.primaryWeapon ? gameObject.secondaryWeapon : gameObject.primaryWeapon;
        otherWeapon?.resetCooldown();
        this.deployFireState = DeployFireState.PreparingToFire;
        if (weapon.rules.fireOnce) {
            this.deployFireState = DeployFireState.None;
            this.deployWeapon = undefined;
        }
        if (gameObject.rules.immuneToRadiation) {
            const frames = gameObject.art.sequences?.get(SequenceType.DeployedFire)?.frameCount ?? 0;
            if (frames > 0) {
                // The shot tick shows the first frame.
                this.deployFireDelay = frames - 1;
                this.deployFireState = DeployFireState.Firing;
                gameObject.isFiring = true;
            }
        }
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. The deploy-fire weapon goes in as its
     * name. Skipped: gameObject (the owner of the trait).
     */
    getHash(): number {
        // The state flags and the transition counter are separate terms: added
        // together they collide (deployed with 0 ticks left summed to the same
        // number as undeployed with 1 tick left), and a collision is a desync
        // the check cannot see.
        const out = [
            this.deployed ? 1 : 0,
            this.pendingLanding ? 1 : 0,
            this.deploying ? 1 : 0,
            this.undeploying ? 1 : 0,
            this.transitionTicksRemaining,
            this.deployedUncrushable ? 1 : 0,
            this.uncrushableTicksRemaining,
            this.undeployDelay ?? -1,
            this.undeployDelayArmed ? 1 : 0,
            this.transitionDispatched ? 1 : 0,
            this.deployFireState,
            this.deployFireDelay,
            this.fireUpDelay,
        ];
        pushHashString(out, this.deployWeapon?.name);
        return fnv32a(out);
    }
    debugGetState(): {
        deployed: boolean;
        pendingLanding: boolean;
        deploying: boolean;
        undeploying: boolean;
        transitionTicksRemaining: number;
        deployedUncrushable: boolean;
        uncrushableTicksRemaining: number;
        undeployDelay: number;
        undeployDelayArmed: boolean;
        transitionDispatched: boolean;
        deployFireState: number;
        deployFireDelay: number;
        fireUpDelay: number;
        deployWeapon: string | null;
    } {
        return {
            deployed: this.deployed,
            pendingLanding: this.pendingLanding,
            deploying: this.deploying,
            undeploying: this.undeploying,
            transitionTicksRemaining: this.transitionTicksRemaining,
            deployedUncrushable: this.deployedUncrushable,
            uncrushableTicksRemaining: this.uncrushableTicksRemaining,
            undeployDelay: this.undeployDelay ?? -1,
            undeployDelayArmed: this.undeployDelayArmed,
            transitionDispatched: this.transitionDispatched,
            deployFireState: this.deployFireState,
            deployFireDelay: this.deployFireDelay,
            fireUpDelay: this.fireUpDelay,
            deployWeapon: this.deployWeapon?.name ?? null,
        };
    }
    dispose(): void {
        this.gameObject = undefined as any;
    }
}
