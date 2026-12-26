import { describe, expect, test } from 'bun:test';
// HarvesterTrait first gives the app's own entry point load order, same trick
// as the other trait suites that sit in the task-module import cycle.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniSection } from '@/data/IniSection';
import { DeployerTrait } from '@/game/gameobject/trait/DeployerTrait';
import { JumpjetLocomotor } from '@/game/gameobject/locomotor/JumpjetLocomotor';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { UnitDeployUndeployEvent } from '@/game/event/UnitDeployUndeployEvent';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';
import { resolveDeployingAnimArt, getDeployTransitionTicks } from '@/game/art/animDuration';
import { DeployOrder } from '@/game/order/DeployOrder';

// Task yr-simple-deployer-retail (deploy-state part). Retail's IsSimpleDeployer
// (the Siege Chopper) hovers on arrival, only lands to answer a pending
// deploy, and its deploy/undeploy are timed by DeployingAnim, not instant -
// see kflow/tasks/BACKLOG/yr-simple-deployer-retail and kflow/specs/deploy.md.

/** A [SCHPDEPL]-shaped fixture: Rate=100 gives 900/100 = 9 ticks per frame. */
function deployingAnimArt(end: number, rate: number = 100): IniSection {
    const section = new IniSection('SCHPDEPL');
    section.set('Rate', String(rate));
    section.set('End', String(end));
    return section;
}

const HOVER_HEIGHT = 500;
const CLIMB_RATE = 5;

/** A minimal but functional jumpjet vehicle sitting idle over a landable tile. */
function buildAirborneScenario(opts: { isSimpleDeployer: boolean; deployToLand: boolean }) {
    const rules: any = {
        isSimpleDeployer: opts.isSimpleDeployer,
        deployToLand: opts.deployToLand,
        balloonHover: false,
        hoverAttack: false,
        jumpjetHeight: HOVER_HEIGHT,
        jumpjetClimb: CLIMB_RATE,
        jumpjetSpeed: 10,
        jumpjetTurnRate: 4,
        jumpjetCrash: 1,
        jumpjetAccel: 2,
        jumpjetWobbles: 0.01,
        jumpjetDeviation: 1,
        // No wobble, so the hover height assertions below stay exact.
        jumpjetNoWobbles: true,
    };
    const gameObject: any = {
        isInfantry: () => false,
        isVehicle: () => true,
        isBuilding: () => false,
        isOverlay: () => false,
        isDestroyed: false,
        stance: StanceType.None,
        ammo: -1,
        art: { fireUp: 0, height: 0 },
        isFiring: false,
        onBridge: false,
        tile: { onBridgeLandType: false, z: 0, rx: 5, ry: 5 },
        zone: ZoneType.Air,
        direction: 0,
        tileElevation: 0,
        position: {
            worldPosition: new Vector3(5 * 256, HOVER_HEIGHT, 5 * 256),
            getMapPosition: () => new Vector2(5 * 256, 5 * 256),
            moveByLeptons3: (v: Vector3) => {
                gameObject.position.worldPosition.y += v.y;
            },
        },
        unitOrderTrait: { getCurrentTask: () => undefined },
        moveTrait: { handleElevationChange: () => undefined, velocity: new Vector3() },
        rules,
    };
    const trait = new DeployerTrait(gameObject);
    gameObject.deployerTrait = trait;
    const dispatched: any[] = [];
    // A tile that is perfectly landable (passable, no obstacles, not water):
    // proves AC-4's hover is an override, not an accident of impassable ground.
    const game: any = {
        map: {
            tileOccupation: { getBridgeOnTile: () => undefined, getGroundObjectsOnTile: () => [] },
            getGroundObjectsOnTile: () => [],
            getTileZone: () => ZoneType.Ground,
            terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
            tiles: { getByMapCoords: (x: number, y: number) => ({ rx: Math.floor(x / 256), ry: Math.floor(y / 256), z: 0, onBridgeLandType: false }) },
            isWithinBounds: () => true,
            clampWithinBounds: (t: any) => t,
        },
        rules: { audioVisual: { deployDir: 2 } },
        crateGeneratorTrait: { pickupCrate: () => undefined },
        events: { dispatch: (e: any) => dispatched.push(e) },
    };
    const context: any = {
        map: game.map,
        mapRadiationTrait: { getRadSiteLevel: () => 0 },
        rules: { radiation: { radDurationMultiple: 0, radLevelDelay: 0 } },
        createTarget: () => undefined,
        events: game.events,
    };
    return { gameObject, trait, game, context, dispatched };
}

/** One simulation tick: the locomotor moves/lands first, then traits tick - the order the real per-object update loop uses. */
function idleTick(scenario: ReturnType<typeof buildAirborneScenario>) {
    JumpjetLocomotor.tickStationary(scenario.gameObject, scenario.game);
    scenario.trait[NotifyTick.onTick](scenario.gameObject, scenario.context);
}

// Regression (previous review round, "major"): DeployerTrait reads
// gameObject.art.deployingAnim, but nothing in production ever put anything
// there - ObjectArt has no such field on its own, and TechnoRules.deployingAnim
// is only the anim's *name*. ObjectFactory now resolves it through the art
// registry (Art.getAnimation), the same way GasCloudTrait/PsychicDominatorEffect
// resolve any other named animation.
describe('resolveDeployingAnimArt: the production glue between TechnoRules.deployingAnim and DeployerTrait', () => {
    test('a declared DeployingAnim name resolves through the art registry', () => {
        const schpdepl = deployingAnimArt(6);
        const art = { getAnimation: (name: string) => ({ art: name === 'SCHPDEPL' ? schpdepl : undefined }) };
        const resolved = resolveDeployingAnimArt('SCHPDEPL', art as any);
        expect(getDeployTransitionTicks(resolved!, 1)).toBe(45);
    });

    test('SCHPDEPL without End uses its 11 colour frames: 90 ticks to deploy, 81 to undeploy', () => {
        const section = new IniSection('SCHPDEPL');
        section.set('Rate', '100');
        const resolved = resolveDeployingAnimArt('SCHPDEPL', { getAnimation: () => ({ art: section }) } as any);
        expect(getDeployTransitionTicks(resolved!, 1)).toBe(90);
        expect(getDeployTransitionTicks(resolved!, 2)).toBe(81);
    });

    test('no DeployingAnim key never touches the art registry', () => {
        let called = false;
        const art = { getAnimation: () => { called = true; return { art: undefined }; } };
        expect(resolveDeployingAnimArt(undefined, art as any)).toBeUndefined();
        expect(called).toBe(false);
    });
});

describe('getDeployTransitionTicks: End/Rate defaults mirror AnimFrameClock', () => {
    test('a non-positive Rate falls back to the default instead of an infinite transition', () => {
        const art = deployingAnimArt(6, 0);
        // The default rate is 900 (one anim frame per tick, retail's own default).
        expect(getDeployTransitionTicks(art, 1)).toBe(getDeployTransitionTicks(deployingAnimArt(6, 900), 1));
    });

    test('a missing End falls back to ASSUMED_ANIM_FRAMES, not to 0 ticks', () => {
        const section = new IniSection('NOEND');
        section.set('Rate', '100');
        expect(getDeployTransitionTicks(section, 1)).toBeGreaterThan(0);
    });
});

// Regression (previous review round, "minor"): DeployOrder's legacy path
// (infantry, or any vehicle whose deployerTrait completes instantly - no
// isSimpleDeployer transition pending) read isDeployed() *after*
// toggleDeployed() already flipped it, so it dispatched the type for the
// state it just LEFT, not the one it entered - a chopper that just deployed
// sent "undeploy" and got its UndeploySound.
describe('DeployOrder dispatches the deploy type it just entered, not the one it left', () => {
    function fakeDeployerTrait() {
        let deployed = false;
        return {
            toggleDeployed: () => { deployed = !deployed; },
            isDeployed: () => deployed,
            isTransitioning: () => false,
            isDescending: () => false,
        };
    }

    test('deploying an infantry unit dispatches "deploy", not "undeploy"', () => {
        const dispatched: any[] = [];
        const game: any = { events: { dispatch: (e: any) => dispatched.push(e) } };
        const sourceObject: any = {
            isInfantry: () => true,
            isVehicle: () => false,
            isBuilding: () => false,
            deployerTrait: fakeDeployerTrait(),
        };
        const order = new DeployOrder(game, false);
        order.set(sourceObject, undefined);
        const [task] = order.process()!;
        task.onTick(sourceObject);

        expect(dispatched).toHaveLength(1);
        expect(dispatched[0].deployType).toBe('deploy');
    });

    test('undeploying that same unit next dispatches "undeploy"', () => {
        const dispatched: any[] = [];
        const game: any = { events: { dispatch: (e: any) => dispatched.push(e) } };
        const deployerTrait = fakeDeployerTrait();
        deployerTrait.toggleDeployed();
        const sourceObject: any = {
            isInfantry: () => true,
            isVehicle: () => false,
            isBuilding: () => false,
            deployerTrait,
        };
        const order = new DeployOrder(game, false);
        order.set(sourceObject, undefined);
        const [task] = order.process()!;
        task.onTick(sourceObject);

        expect(dispatched).toHaveLength(1);
        expect(dispatched[0].deployType).toBe('undeploy');
    });
});

describe('AC-4: a DeployToLand vehicle with no deploy pending hovers instead of landing', () => {
    test('height and zone stay exactly where they started over dozens of idle ticks', () => {
        const scenario = buildAirborneScenario({ isSimpleDeployer: true, deployToLand: true });
        for (let i = 0; i < 30; i++) {
            idleTick(scenario);
        }
        expect(scenario.gameObject.zone).toBe(ZoneType.Air);
        expect(scenario.gameObject.position.worldPosition.y).toBe(HOVER_HEIGHT);
    });
});

describe('AC-5: a jumpjet without IsSimpleDeployer lands on the very same tile', () => {
    test('repeated idle ticks bring it all the way down into the ground zone', () => {
        const scenario = buildAirborneScenario({ isSimpleDeployer: false, deployToLand: false });
        scenario.gameObject.deployerTrait = undefined;
        for (let i = 0; i < HOVER_HEIGHT / CLIMB_RATE + 1; i++) {
            idleTick(scenario);
        }
        expect(scenario.gameObject.zone).toBe(ZoneType.Ground);
        expect(scenario.gameObject.position.worldPosition.y).toBe(0);
    });
});

describe('AC-6: a deploy ordered above the ground leaves the vehicle undeployed with no transition', () => {
    test('the deployer trait never enters deploying while the vehicle stays airborne', () => {
        const scenario = buildAirborneScenario({ isSimpleDeployer: true, deployToLand: true });
        scenario.trait.toggleDeployed();
        // Only the trait ticks here - no locomotor movement, so the height
        // never reaches the ground on its own; this isolates the trait's own
        // refusal to start deploying while GetHeight() > 0.
        for (let i = 0; i < 50; i++) {
            scenario.trait[NotifyTick.onTick](scenario.gameObject, scenario.context);
        }
        expect(scenario.trait.isDeployed()).toBe(false);
        expect(scenario.trait.isTransitioning()).toBe(false);
    });
});

describe('AC-7, AC-8: a pending deploy drives the descent and starts deploying at the ground', () => {
    test('height strictly decreases every idle tick until the ground, where deploying begins on that same tick', () => {
        const scenario = buildAirborneScenario({ isSimpleDeployer: true, deployToLand: true });
        scenario.trait.toggleDeployed();

        let previousHeight = scenario.gameObject.position.worldPosition.y;
        const ticksToGround = HOVER_HEIGHT / CLIMB_RATE;
        for (let i = 0; i < ticksToGround - 1; i++) {
            idleTick(scenario);
            const height = scenario.gameObject.position.worldPosition.y;
            // AC-7: every idle tick brings it closer to the ground, never hovers or climbs.
            expect(height).toBeLessThan(previousHeight);
            expect(height).toBeGreaterThan(0);
            previousHeight = height;
            // Not grounded yet: deploying must not have started.
            expect(scenario.trait.isTransitioning()).toBe(false);
            expect(scenario.trait.isDeployed()).toBe(false);
        }

        // The final tick reaches height 0 and, on that very tick, enters deploying (AC-8).
        idleTick(scenario);
        expect(scenario.gameObject.position.worldPosition.y).toBe(0);
        expect(scenario.gameObject.zone).toBe(ZoneType.Ground);
        expect(scenario.trait.isTransitioning()).toBe(true);
        expect(scenario.trait.isDeployed()).toBe(false);
    });
});

/** An already-grounded deployer, isolating the timed transition from the jumpjet descent. */
function buildGroundedScenario(deployEnd: number) {
    const rules: any = {
        isSimpleDeployer: true,
        deployToLand: true,
        deploySound: 'SiegeDeploySound',
        undeploySound: 'SiegeUndeploySound',
    };
    const gameObject: any = {
        isInfantry: () => false,
        isVehicle: () => true,
        stance: StanceType.None,
        ammo: -1,
        art: { fireUp: 0, deployingAnim: deployingAnimArt(deployEnd) },
        isFiring: false,
        onBridge: false,
        tile: { x: 5, y: 5 },
        zone: ZoneType.Ground,
        rules,
    };
    const trait = new DeployerTrait(gameObject);
    gameObject.deployerTrait = trait;
    const dispatched: any[] = [];
    const context: any = {
        map: { tileOccupation: { getBridgeOnTile: () => undefined } },
        mapRadiationTrait: { getRadSiteLevel: () => 0 },
        rules: { radiation: { radDurationMultiple: 0, radLevelDelay: 0 } },
        createTarget: () => undefined,
        events: { dispatch: (e: any) => dispatched.push(e) },
    };
    return { gameObject, trait, context, dispatched };
}

function tick(scenario: ReturnType<typeof buildGroundedScenario>, times: number = 1) {
    for (let i = 0; i < times; i++) {
        scenario.trait[NotifyTick.onTick](scenario.gameObject, scenario.context);
    }
}

describe('AC-9: the deploying transition takes (End-1) * (900/Rate) ticks, never the starting tick', () => {
    test('End=6 at Rate=100 -> 9 ticks per frame, deployed exactly 45 ticks after the deploy is requested', () => {
        const END = 6;
        const RATE = 100;
        const scenario = buildGroundedScenario(END);
        scenario.trait.toggleDeployed();
        const ticksNeeded = (END - 1) * (900 / RATE);

        // Never deployed before the full duration has elapsed, including the
        // very first tick after the request (never on the tick it started).
        for (let i = 0; i < ticksNeeded - 1; i++) {
            tick(scenario);
            expect(scenario.trait.isDeployed()).toBe(false);
        }
        tick(scenario);
        expect(scenario.trait.isDeployed()).toBe(true);
    });

    test('a shorter fixture (End=3) completes in proportionally fewer ticks', () => {
        const END = 3;
        const RATE = 100;
        const scenario = buildGroundedScenario(END);
        scenario.trait.toggleDeployed();
        const ticksNeeded = (END - 1) * (900 / RATE);

        for (let i = 0; i < ticksNeeded - 1; i++) {
            tick(scenario);
            expect(scenario.trait.isDeployed()).toBe(false);
        }
        tick(scenario);
        expect(scenario.trait.isDeployed()).toBe(true);
    });
});

describe('AC-10: the undeploying transition takes (End-2) * (900/Rate) ticks', () => {
    test('End=6 at Rate=100 -> undeployed exactly 36 ticks after the undeploy is requested', () => {
        const END = 6;
        const RATE = 100;
        const scenario = buildGroundedScenario(END);
        scenario.trait.toggleDeployed();
        const deployTicks = (END - 1) * (900 / RATE);
        tick(scenario, deployTicks);
        expect(scenario.trait.isDeployed()).toBe(true);

        scenario.trait.toggleDeployed();
        const undeployTicks = (END - 2) * (900 / RATE);
        for (let i = 0; i < undeployTicks - 1; i++) {
            tick(scenario);
            expect(scenario.trait.isDeployed()).toBe(true);
        }
        tick(scenario);
        expect(scenario.trait.isDeployed()).toBe(false);
    });
});

describe('AC-11: starting a deploy transition dispatches UnitDeployUndeployEvent("deploy"), played as DeploySound', () => {
    test('the dispatched event carries the unit and deploy type, and the sound handler plays DeploySound for it', () => {
        const scenario = buildGroundedScenario(6);
        scenario.trait.toggleDeployed();
        tick(scenario);

        const deployEvents = scenario.dispatched.filter((e) => e instanceof UnitDeployUndeployEvent);
        expect(deployEvents).toHaveLength(1);
        expect(deployEvents[0].unit).toBe(scenario.gameObject);
        expect(deployEvents[0].deployType).toBe('deploy');

        const played: any[] = [];
        const worldSound = { playEffect: (name: string, obj: any, owner: any) => played.push({ name, obj, owner }) };
        const handler = new SoundHandler({}, worldSound, undefined, undefined, undefined, undefined, undefined, undefined);
        (handler as any).handleGameEvent(deployEvents[0]);
        expect(played).toHaveLength(1);
        expect(played[0].name).toBe('SiegeDeploySound');
    });
});

describe('AC-12: starting an undeploy transition dispatches UnitDeployUndeployEvent("undeploy"), played as UndeploySound', () => {
    test('the dispatched event carries the unit and undeploy type, and the sound handler plays UndeploySound for it', () => {
        const END = 6;
        const RATE = 100;
        const scenario = buildGroundedScenario(END);
        scenario.trait.toggleDeployed();
        tick(scenario, (END - 1) * (900 / RATE));
        expect(scenario.trait.isDeployed()).toBe(true);
        scenario.dispatched.length = 0;

        scenario.trait.toggleDeployed();
        tick(scenario);

        const undeployEvents = scenario.dispatched.filter((e) => e instanceof UnitDeployUndeployEvent);
        expect(undeployEvents).toHaveLength(1);
        expect(undeployEvents[0].unit).toBe(scenario.gameObject);
        expect(undeployEvents[0].deployType).toBe('undeploy');

        const played: any[] = [];
        const worldSound = { playEffect: (name: string, obj: any, owner: any) => played.push({ name, obj, owner }) };
        const handler = new SoundHandler({}, worldSound, undefined, undefined, undefined, undefined, undefined, undefined);
        (handler as any).handleGameEvent(undeployEvents[0]);
        expect(played).toHaveLength(1);
        expect(played[0].name).toBe('SiegeUndeploySound');
    });
});

describe('SPEC-DEP-12: the descent turns the vehicle to DeployDir', () => {
    for (const facing of [0, 90, 180, 271]) {
        test('from facing ' + facing + ' it lands facing east (270 here) and no earlier tick turns a hovering one', () => {
            const scenario = buildAirborneScenario({ isSimpleDeployer: true, deployToLand: true, jumpjetTurnRate: 45 });
            scenario.gameObject.direction = facing;
            idleTick(scenario);
            expect(scenario.gameObject.direction).toBe(facing);
            scenario.trait.toggleDeployed();
            while (scenario.gameObject.zone === ZoneType.Air) idleTick(scenario);
            expect(scenario.gameObject.direction).toBe(270);
        });
    }
});

describe('AC-18, AC-19: a move order mid-descent cancels the pending deploy', () => {
    test('AC-18: the vehicle stays undeployed and the descent latch clears', () => {
        const scenario = buildAirborneScenario({ isSimpleDeployer: true, deployToLand: true });
        scenario.trait.toggleDeployed();
        for (let i = 0; i < 10; i++) {
            idleTick(scenario);
        }
        expect(scenario.gameObject.position.worldPosition.y).toBeLessThan(HOVER_HEIGHT);

        const locomotor = new JumpjetLocomotor(scenario.game);
        locomotor.onNewWaypoint(scenario.gameObject, undefined, undefined);

        expect(scenario.trait.isDeployed()).toBe(false);
        expect(scenario.trait.isTransitioning()).toBe(false);
        expect(scenario.trait.isDescending()).toBe(false);
    });

    test('AC-19: idle ticks after the cancel climb back to hover height instead of continuing down', () => {
        const scenario = buildAirborneScenario({ isSimpleDeployer: true, deployToLand: true });
        scenario.trait.toggleDeployed();
        for (let i = 0; i < 10; i++) {
            idleTick(scenario);
        }
        const heightAtCancel = scenario.gameObject.position.worldPosition.y;

        const locomotor = new JumpjetLocomotor(scenario.game);
        locomotor.onNewWaypoint(scenario.gameObject, undefined, undefined);

        for (let i = 0; i < (HOVER_HEIGHT - heightAtCancel) / CLIMB_RATE + 1; i++) {
            JumpjetLocomotor.tickStationary(scenario.gameObject, scenario.game);
            // It must never touch the ground on its way back up.
            expect(scenario.gameObject.position.worldPosition.y).toBeGreaterThan(0);
        }
        expect(scenario.gameObject.zone).toBe(ZoneType.Air);
        expect(scenario.gameObject.position.worldPosition.y).toBe(HOVER_HEIGHT);
    });
});

// Review round 4 [minor]: getHash() summed the raw transition counter into the
// state bits, so states that differ in the simulation shared a hash and a
// desync between them went undetected. The state and the counter are separate
// terms now, the way every other trait's fnv32a hash is built.
describe('DeployerTrait.getHash: distinct simulation states hash distinctly', () => {
    function traitInState(state: Record<string, unknown>): DeployerTrait {
        const trait: any = new DeployerTrait({
            isInfantry: () => false,
            isVehicle: () => true,
            rules: {},
        } as any);
        Object.assign(trait, state);
        return trait as DeployerTrait;
    }

    test('deployed with no ticks left does not collide with undeployed with one tick left', () => {
        const deployed = traitInState({ deployed: true, transitionTicksRemaining: 0 });
        const counting = traitInState({ deployed: false, transitionTicksRemaining: 1 });
        expect(deployed.getHash()).not.toBe(counting.getHash());
    });

    test('a mid-deploy tick 0 does not collide with a pending landing carrying two ticks', () => {
        const deploying = traitInState({ deploying: true, transitionTicksRemaining: 0 });
        const landing = traitInState({ pendingLanding: true, transitionTicksRemaining: 2 });
        expect(deploying.getHash()).not.toBe(landing.getHash());
    });

    test('the same state on two traits hashes identically', () => {
        const a = traitInState({ deploying: true, transitionTicksRemaining: 27 });
        const b = traitInState({ deploying: true, transitionTicksRemaining: 27 });
        expect(a.getHash()).toBe(b.getHash());
    });

    test('one tick of transition progress changes the hash', () => {
        const a = traitInState({ deploying: true, transitionTicksRemaining: 27 });
        const b = traitInState({ deploying: true, transitionTicksRemaining: 26 });
        expect(a.getHash()).not.toBe(b.getHash());
    });
});
