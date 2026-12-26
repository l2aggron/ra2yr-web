import { describe, expect, test } from 'bun:test';
// Weapon sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { Game } from '@/game/Game';
import { World } from '@/game/World';
import { IniFile } from '@/data/IniFile';
import { Coords } from '@/game/Coords';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { EnterBunkerTask } from '@/game/gameobject/task/EnterBunkerTask';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { TankBunkerTrait } from '@/game/gameobject/trait/TankBunkerTrait';
import { Building } from '@/game/gameobject/Building';
import { BuildingAnimArtProps } from '@/engine/renderable/entity/building/BuildingAnimArtProps';
import { ObjectArt } from '@/game/art/ObjectArt';
import { ObjectType } from '@/engine/type/ObjectType';
import { EntityIntersectHelper } from '@/engine/util/EntityIntersectHelper';
import * as THREE from 'three';
import { AnimationType } from '@/engine/renderable/entity/building/AnimationType';
import {
    BunkerAnimPhase,
    bunkerPhaseTransition,
    bunkerSpecialVisibility,
    nextBunkerPhase,
} from '@/engine/renderable/entity/building/bunkerAnimState';
import { ANIM_DEPTH_STEP, animDepthOffset } from '@/engine/renderable/entity/building/BuildingAnimArtProps';

// Task yr-tank-bunker-visuals: the dug-in tank stays drawn and the bunker opens.

function fakeTile(rx: number, ry: number) {
    return { rx, ry, z: 0, rampType: 0 };
}

/** Enough of the map/selection wiring for Game's (un)spawn and limbo paths. */
function scenario() {
    const tiles = {
        getByMapCoords: (rx: number, ry: number) => fakeTile(rx, ry),
        getPlaceholderTile: (rx: number, ry: number) => fakeTile(rx, ry),
    };
    const calls: string[] = [];
    const map: any = {
        tiles,
        mapBounds: { isWithinBounds: () => true },
        isWithinBounds: () => true,
        terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
        tileOccupation: {
            getBridgeOnTile: () => undefined,
            occupyTileRange: () => calls.push('occupy'),
            unoccupyTileRange: () => calls.push('unoccupy'),
            // The 2x2 [NATBNK] of this scenario sits at (4,4).
            isTileOccupiedBy: (tile: any, obj: any) => obj === building &&
                tile.rx >= 4 && tile.rx <= 5 && tile.ry >= 4 && tile.ry <= 5,
        },
        tileOcclusion: { addOccluder: () => {}, removeOccluder: () => {} },
        technosByTile: {
            add: () => calls.push('technosByTile.add'),
            remove: () => calls.push('technosByTile.remove'),
        },
    };
    const unitSelection: any = {
        cleanupUnit: () => calls.push('cleanupUnit'),
        getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }),
        addToSelection: () => {},
        addUnitsToGroup: () => {},
    };
    let building: any;
    const world = new World();
    const game = new Game(
        world, map, { general: {} }, {}, undefined, 'test', 0,
        { gameSpeed: 3 }, undefined, [], unitSelection, undefined, 1, undefined, undefined,
    );

    const owner = {
        isNeutral: false,
        removeOwnedObject: () => calls.push('removeOwnedObject'),
        addUnitsLost: () => {},
    };
    const unit: any = {
        id: 1, name: 'REAPER', owner,
        isDestroyed: false, isSpawned: false,
        limboData: undefined,
        rules: { primary: undefined, secondary: undefined, speedType: 0 },
        art: { canHideThings: false },
        cachedTraits: { tick: [] },
        traits: { filter: () => [] },
        position: new ObjectPosition(tiles as any, map.tileOccupation),
        isTechno: () => true, isBuilding: () => false,
        isProjectile: () => false, isDebris: () => false,
        onSpawn(this: any) { this.isSpawned = true; },
        onUnspawn(this: any) { this.isSpawned = false; },
        onDestroy: () => {},
        dispose: () => {},
        moveTrait: {
            lastTargetOffset: undefined as any,
            isDisabled: () => false,
        },
        unitOrderTrait: {
            tasks: [] as any[],
            addTask(task: any) { this.tasks.push(task); calls.push('addTask'); },
            getTasks() { return this.tasks; },
        },
        get tile() { return this.position.tile; },
    };
    unit.position.tile = fakeTile(9, 9);
    game.spawnObject(unit, fakeTile(9, 9));

    building = {
        id: 2, name: 'NATBNK', owner,
        isDestroyed: false, isSpawned: true,
        rules: { bunker: true },
        art: { foundation: { width: 2, height: 2 }, canHideThings: false },
        tile: fakeTile(4, 4),
        traits: [] as any[],
        addTrait(trait: any) { this.traits.push(trait); },
        getFoundation() { return this.art.foundation; },
        // The real building's own coordinate maths, so the fake cannot drift
        // from BuildingClass::GetCoords @0x447AC0.
        getFoundationCenterOffset: Building.prototype.getFoundationCenterOffset,
        getFoundationCenterSpot: Building.prototype.getFoundationCenterSpot,
    };
    building.tankBunkerTrait = new TankBunkerTrait(building);

    return { game, world, unit, building, calls };
}

describe('AC-1: the dug-in tank keeps a live renderable', () => {
    test('entering a bunker limbos the tank without dropping it out of the world', () => {
        const { game, world, unit, building, calls } = scenario();
        const task: any = new EnterBunkerTask(game, building);

        task.onEnter(unit);

        expect(building.tankBunkerTrait.isOccupied()).toBe(true);
        // The renderable follows world membership (RenderableManager subscribes to
        // World.onObjectSpawned/onObjectRemoved), so staying in the world IS the
        // occupant keeping a renderable.
        expect(world.hasObjectId(unit.id)).toBe(true);
        expect(unit.limboData.keepRendered).toBe(true);
        // ...while every simulation registry has let it go.
        expect(unit.isSpawned).toBe(false);
        expect(calls).toContain('unoccupy');
        expect(calls).toContain('technosByTile.remove');
        expect(calls).toContain('cleanupUnit');
    });

    test('the occupant is parked on the bunker footprint centre', () => {
        const { game, unit, building } = scenario();
        const task: any = new EnterBunkerTask(game, building);

        task.onEnter(unit);

        const position = unit.position.getMapPosition();
        expect(position.x).toBe(4 * Coords.LEPTONS_PER_TILE + Coords.LEPTONS_PER_TILE);
        expect(position.y).toBe(4 * Coords.LEPTONS_PER_TILE + Coords.LEPTONS_PER_TILE);
    });

    test('release puts the tank back on the map exactly once', () => {
        const { game, world, unit, building, calls } = scenario();
        const task: any = new EnterBunkerTask(game, building);
        task.onEnter(unit);

        // World.spawnObject throws on a duplicate id, so this also proves the
        // occupant was never double-added.
        building.tankBunkerTrait.release(game);

        expect(building.tankBunkerTrait.isOccupied()).toBe(false);
        expect(world.hasObjectId(unit.id)).toBe(true);
        expect(unit.isSpawned).toBe(true);
        expect(unit.limboData).toBeUndefined();
        expect(calls).toContain('addTask');
    });

    test('a plain limbo (transport, garrison) still drops the object from the world', () => {
        const { game, world, unit } = scenario();

        game.limboObject(unit, { selected: false });

        expect(world.hasObjectId(unit.id)).toBe(false);
    });

    test('destroying the occupant inside the bunker removes it from the world', () => {
        const { game, world, unit, building } = scenario();
        const task: any = new EnterBunkerTask(game, building);
        task.onEnter(unit);

        game.destroyObject(unit, undefined, true);

        expect(world.hasObjectId(unit.id)).toBe(false);
    });
});

describe('AC-2: the bunker SPECIAL animation state machine', () => {
    test('occupancy opens slots 0/1, release plays slots 2/3, then back to idle', () => {
        let phase = BunkerAnimPhase.Closed;
        expect(bunkerSpecialVisibility(phase)).toEqual([false, false, false, false]);

        phase = nextBunkerPhase(phase, true, false);
        expect(phase).toBe(BunkerAnimPhase.Open);
        expect(bunkerSpecialVisibility(phase)).toEqual([true, true, false, false]);

        // Still occupied: the open pair holds its LoopCount=-1 tail, no restart.
        expect(nextBunkerPhase(phase, true, false)).toBe(BunkerAnimPhase.Open);

        phase = nextBunkerPhase(phase, false, false);
        expect(phase).toBe(BunkerAnimPhase.Closing);
        expect(bunkerSpecialVisibility(phase)).toEqual([false, false, true, true]);

        // The closing pair runs once; only when it stops does the bunker go idle.
        expect(nextBunkerPhase(phase, false, false)).toBe(BunkerAnimPhase.Closing);
        phase = nextBunkerPhase(phase, false, true);
        expect(phase).toBe(BunkerAnimPhase.Closed);
        expect(bunkerSpecialVisibility(phase)).toEqual([false, false, false, false]);
    });

    test('an empty bunker that was never manned never plays the closing pair', () => {
        expect(nextBunkerPhase(BunkerAnimPhase.Closed, false, false)).toBe(BunkerAnimPhase.Closed);
        expect(nextBunkerPhase(BunkerAnimPhase.Closed, false, true)).toBe(BunkerAnimPhase.Closed);
    });

    test('re-entering while the bunker is still closing re-opens it', () => {
        expect(nextBunkerPhase(BunkerAnimPhase.Closing, true, false)).toBe(BunkerAnimPhase.Open);
    });
});

describe('AC-3: per-prop ZAdjust / YSort', () => {
    // Retail artmd.ini [NATBNK], verbatim keys.
    const ini = new IniFile(
        '[NATBNK]\n' +
        'SpecialAnim=NATBNK_A\n' +
        'SpecialAnimZAdjust=10\n' +
        'SpecialAnimYSort=750\n' +
        'SpecialAnimTwo=NATBNK_B\n' +
        'SpecialAnimTwoZAdjust=-10\n' +
        'SpecialAnimThree=NATBNK_A2\n' +
        'SpecialAnimThreeZAdjust=-500\n' +
        'SpecialAnimThreeYSort=750\n' +
        'SpecialAnimFour=NATBNK_B2\n' +
        'SpecialAnimFourZAdjust=0\n' +
        '[IDLE]\nIdleAnim=NATBNK_IDLE\n',
    );
    const objectManager = {
        hasObject: () => true,
        getObject: (name: string) => ({ art: new IniFile(`[${name}]\n`).getSection(name) }),
    };

    test('the four SPECIAL slots carry their own depth data', () => {
        const props = new BuildingAnimArtProps();
        props.read(ini.getSection('NATBNK') as any, objectManager);
        const specials = props.getByType(AnimationType.SPECIAL);

        expect(specials.map((anim: any) => anim.name)).toEqual([
            'NATBNK_A', 'NATBNK_B', 'NATBNK_A2', 'NATBNK_B2',
        ]);
        expect(specials.map((anim: any) => anim.zAdjust)).toEqual([10, -10, -500, 0]);
        expect(specials.map((anim: any) => anim.ySort)).toEqual([750, 0, 750, 0]);
    });

    test('a prop without the keys defaults to no depth adjustment', () => {
        const props = new BuildingAnimArtProps();
        props.read(new IniFile('[GAWEAP]\nIdleAnim=GAWEAP_A\n').getSection('GAWEAP') as any, objectManager);
        const [idle]: any = props.getByType(AnimationType.IDLE);

        expect(idle.zAdjust).toBe(0);
        expect(idle.ySort).toBe(0);
    });
});

describe('AC-4: the bunker declares no muzzle flash of its own', () => {
    test('[NATBNK] art yields muzzleFlash undefined, so the JustFired branch is skipped', () => {
        // Building.update() guards the muzzle-flash branch on
        // `this.objectArt.muzzleFlash`, and createMuzzleFlashAnim on
        // `?.length` — an art section without MuzzleFlashN reaches neither.
        const art = new IniFile('[NATBNK]\nFoundation=2x2\nHeight=3\n').getSection('NATBNK');
        expect(new ObjectArt(ObjectType.Building, {} as any, art as any).muzzleFlash).toBeUndefined();
    });
});

describe('AC-1: the occupant is drawn but not pickable', () => {
    test('the intersect collector skips a renderable whose game object is limboed', () => {
        const onMap = new THREE.Group();
        onMap.userData.id = 'onMap';
        const onMapLeaf = new THREE.Group();
        onMapLeaf.name = 'on-map';
        onMap.add(onMapLeaf);
        const bunkered = new THREE.Group();
        bunkered.userData.id = 'bunkered';
        const bunkeredLeaf = new THREE.Group();
        bunkeredLeaf.name = 'bunkered';
        bunkered.add(bunkeredLeaf);
        const root = new THREE.Group();
        root.add(onMap, bunkered);
        const renderables = new Map<string, any>([
            ['onMap', {
                gameObject: { isSpawned: true, isDestroyed: false, isCrashing: false },
                getIntersectTarget: () => onMapLeaf,
            }],
            ['bunkered', {
                gameObject: { isSpawned: false, isDestroyed: false, isCrashing: false },
                getIntersectTarget: () => bunkeredLeaf,
            }],
        ]);
        const helper: any = new EntityIntersectHelper(
            { getObjectsOnTile: () => [] } as any,
            {
                getRenderableContainer: () => ({ get3DObject: () => root }),
                getRenderableById: (id: string) => renderables.get(id),
                getRenderableByGameObject: () => undefined,
            } as any,
            { getTileAtScreenPoint: () => undefined } as any,
            { intersect: () => [] } as any,
            { viewport: { x: 0, y: 0, width: 800, height: 600 } } as any,
            { intersectsScreenBox: () => true } as any,
        );

        expect(helper.collectIntersectTargetsLegacy(root).map((o: any) => o.name)).toEqual(['on-map']);
        expect(helper.collectIntersectTargetsOptimized(root).map((o: any) => o.name)).toEqual(['on-map']);
    });
});

// Round 2 (user: "и при выходе нет анимации", "у бункера юрия теперь дефолтное
// положение - он поднят", "Танка при этом всё ещё не видно").

describe('AC-2: the resting bunker is closed', () => {
    test('the first pass applies the closed visibility even though the phase is already Closed', () => {
        // A ShpRenderable is born visible and setAnimation deliberately leaves a
        // bunker's SPECIAL slots alone, so the phase machine owns the initial
        // hide. Comparing phases alone reports "no change" on the first pass and
        // the bunker rests wide open.
        const first = bunkerPhaseTransition(undefined, false, false);
        expect(first.phase).toBe(BunkerAnimPhase.Closed);
        expect(first.changed).toBe(true);
        expect(bunkerSpecialVisibility(first.phase)).toEqual([false, false, false, false]);
    });

    test('a settled phase reports no change, so a held animation is never restarted', () => {
        expect(bunkerPhaseTransition(BunkerAnimPhase.Closed, false, false).changed).toBe(false);
        expect(bunkerPhaseTransition(BunkerAnimPhase.Open, true, false).changed).toBe(false);
        expect(bunkerPhaseTransition(BunkerAnimPhase.Closing, false, false).changed).toBe(false);
    });

    test('release transitions to Closing even though the closing pair is already STOPPED', () => {
        // Every anim object is auto-started once by Building.update's
        // NOT_STARTED branch, so NATBNK_A2 has run to STOPPED long before the
        // first release; the transition must not read that as "close finished".
        const change = bunkerPhaseTransition(BunkerAnimPhase.Open, false, true);
        expect(change.phase).toBe(BunkerAnimPhase.Closing);
        expect(change.changed).toBe(true);
    });
});

describe('AC-3: the per-prop depth is measured from the occupant plane', () => {
    // A 2x2 foundation: the building's sprite anchor sits half a foundation
    // nearer the camera than the tile the occupant is drawn on.
    const foundationCenter = { x: 256, y: 256 };
    // Where the occupant sits in the units animDepthOffset returns. Zero is the
    // building's SPRITE ANCHOR, half a foundation nearer the camera - comparing
    // these offsets against 0 asks whether a slot is in front of the anchor,
    // which is a different question and the one this block used to ask.
    const OCCUPANT = -(foundationCenter.x + foundationCenter.y) * Coords.COS_ISO_CAMERA_ALPHA;

    test('the front half draws in front of the occupant and the back half behind it', () => {
        const front = animDepthOffset({ zAdjust: 10, ySort: 750 }, foundationCenter);
        const back = animDepthOffset({ zAdjust: -10, ySort: 0 }, foundationCenter);
        expect(front).toBeGreaterThan(OCCUPANT);
        expect(back).toBeLessThan(OCCUPANT);
        // ...and the front half is in front of the back half.
        expect(front).toBeGreaterThan(back);
    });

    test('the closing halves keep the same front/back order', () => {
        const front = animDepthOffset({ zAdjust: -500, ySort: 750 }, foundationCenter);
        const back = animDepthOffset({ zAdjust: 0, ySort: 0 }, foundationCenter);
        expect(front).toBeGreaterThan(back);
    });

    test('a prop with no depth keys of its own lands exactly on the occupant plane', () => {
        // The keys are offsets FROM the occupant, so no keys means no offset.
        // Not "behind": that reading came from comparing against 0, which is the
        // sprite anchor and 443 units nearer the camera than the occupant.
        expect(animDepthOffset({}, foundationCenter)).toBe(OCCUPANT);
    });

    test('without an occupant the raw keys are not world depths', () => {
        // The occupant plane belongs to the bunker alone. Handing it to every
        // building buried 170 of the 175 anim slots in artmd.ini behind their
        // own body; off that path a slot is placed by its rank among the
        // building's layers instead (see BuildingAnimDepth.test.ts).
        expect(animDepthOffset({ zAdjust: 0, ySort: 0 }, undefined)).toBe(0);
        expect(animDepthOffset({}, undefined)).toBe(0);
        expect(animDepthOffset({ zAdjust: 10, ySort: 750 }, undefined)).toBe(0);
        expect(animDepthOffset({ depthRank: 2 }, undefined)).toBe(2 * ANIM_DEPTH_STEP);
    });
});

// Round 3 (user: "нет анимации выхода танка из бункера. анимация заезда тоже как
// будто странная"). Measured live before the fix: the tank covered the last
// 229x128 leptons into the bunker in a single frame, and on release it appeared
// 1.5 cells away on a neighbouring tile and then never moved at all.

describe('AC-5: the tank drives into and out of the bunker instead of teleporting', () => {
    test('the bunker coordinate resolves to a tile plus an in-tile offset', () => {
        const { game, building } = scenario();

        // A 2x2 at (4,4): the foundation centre is the corner the four cells
        // share, which is the origin of (5,5).
        const spot = building.tankBunkerTrait.getParkingSpot(game);
        expect(spot.tile.rx).toBe(5);
        expect(spot.tile.ry).toBe(5);
        expect(spot.offset.x).toBe(0);
        expect(spot.offset.y).toBe(0);
    });

    test('a tank standing on the foundation is driven onto the bunker coordinate first', () => {
        const { game, unit, building } = scenario();
        const task: any = new EnterBunkerTask(game, building);
        // Where the live run stopped it: the first foundation cell it touched.
        unit.position.tile = fakeTile(4, 4);

        const parking = task.createParkingTask(unit);

        expect(parking).toBeInstanceOf(MoveTask);
        expect(parking.targetTile.rx).toBe(5);
        expect(parking.targetTile.ry).toBe(5);
        // The move has to end ON the bunker coordinate, not on the cell centre,
        // or the last half cell is still a jump.
        expect(parking.options.targetOffset.x).toBe(0);
        expect(parking.options.targetOffset.y).toBe(0);
        expect(parking.options.ignoredBlockers).toEqual([building]);
        // Only ever attempted once: a second one would loop the entry forever
        // when the drive cannot finish.
        expect(task.createParkingTask(unit)).toBeUndefined();
    });

    test('the enter task holds off storing the tank until the drive-in ends, then finishes', () => {
        const { game, unit, building } = scenario();
        const task: any = new EnterBunkerTask(game, building);
        task.status = 1;
        // canEnterBunker needs a real armed turret unit; this test is about the
        // order of the drive-in and the store, so the gate is stubbed and the
        // scenario unit stays weaponless (Weapon.factory wants full rules).
        task.isAllowed = () => true;
        unit.position.tile = fakeTile(4, 4);

        expect(task.onTick(unit)).toBe(false);
        expect(task.children.length).toBe(1);
        expect(building.tankBunkerTrait.isOccupied()).toBe(false);

        // The drive finishes; the runner only ticks the parent again once its
        // blocking child is done. That tick stores the tank AND reports done:
        // a bunkered occupant keeps its task list, so a task that never
        // finishes outlives the stay and the exit move queued by release()
        // never starts.
        task.children.length = 0;
        expect(task.onTick(unit)).toBe(true);
        expect(building.tankBunkerTrait.isOccupied()).toBe(true);
    });

    test('release starts the tank exactly where it was drawn and drives it out', () => {
        const { game, unit, building } = scenario();
        const task: any = new EnterBunkerTask(game, building);
        task.onEnter(unit);
        const dugIn = unit.position.getMapPosition();

        building.tankBunkerTrait.release(game);

        // No jump: retail force-tracks the tank out of the bunker's own
        // coordinate, it does not reappear on a neighbouring cell.
        const out = unit.position.getMapPosition();
        expect(out.x).toBe(dugIn.x);
        expect(out.y).toBe(dugIn.y);
        expect(unit.tile.rx).toBe(5);
        expect(unit.tile.ry).toBe(5);

        // Retail EmptyBunker aims one cell off the foundation's south-west
        // corner and queues a Move there.
        const [exitTask] = unit.unitOrderTrait.getTasks();
        expect(exitTask).toBeInstanceOf(ScatterTask);
        expect(exitTask.target.tile.rx).toBe(3);
        expect(exitTask.target.tile.ry).toBe(5);
        expect(exitTask.options.ignoredBlockers).toEqual([building]);
    });

    test('the parking offset is not carried into the move the tank makes after release', () => {
        const { game, unit, building } = scenario();
        // What MoveTask.onEnd leaves behind after the drive-in parked the tank
        // on a cell corner instead of a cell centre.
        unit.moveTrait.lastTargetOffset = { x: 0, y: 0 };
        const task: any = new EnterBunkerTask(game, building);

        task.onEnter(unit);

        expect(unit.moveTrait.lastTargetOffset).toBeUndefined();
    });
});
