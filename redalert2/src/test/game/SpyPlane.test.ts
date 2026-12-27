import { describe, expect, test } from 'bun:test';
// Game sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { TerrainType } from '@/engine/type/TerrainType';
import { ObjectType } from '@/engine/type/ObjectType';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { ParadropRules } from '@/game/rules/general/ParadropRules';
import { MapShroud, ShroudType } from '@/game/map/MapShroud';
import { SpyPlaneEffect } from '@/game/superweapon/SpyPlaneEffect';
import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import { TriggerSoundFxEvent } from '@/game/event/TriggerSoundFxEvent';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';

// Task yr-spy-plane-flyover. Retail SuperClass::Launch case 8 (0x6CD66F) spawns
// one hardcoded SPYP per [General] AllyParaDropInf entry on Mission::SpyplaneApproach
// (AircraftClass_Mission_SpyPlaneApproach_0x4155F0.c): a periodic disc reveal every
// [AudioVisual] SpyPlaneCameraFrames ticks while closing, a hand-off to the overfly
// leg within 768 leptons (3 cells) of the target, and a 3-tick reveal cadence on
// overfly - all of it an ordinary, destructible SPYP, not the instant radius-7 disc
// the engine used to draw.

const SPYP_WEAPON_RANGE = 10;

function weaponIni(range: number = SPYP_WEAPON_RANGE) {
    return `[SpyPlaneGun]
Damage=0
ROF=100
Range=${range}
Projectile=Invisible
Speed=100
Warhead=Nuke
`;
}

const SPYP_INI = `[SPYP]
UIName=Name:SPYP
Name=Spy Plane
Strength=400
Category=AirLift
Armor=none
TechLevel=-1
Primary=SpyPlaneGun
Speed=15
Owner=Americans,Alliance
Sight=0
Landable=no
MoveToShroud=yes
Locomotor={4A582746-9839-11d1-B709-00A024DDAFD1}
MovementZone=Fly
Crewed=no
ImmuneToPsionics=yes
`;

function audioVisualIni(extra: string = 'SpyPlaneCameraFrames=16\nSpyPlaneCamera=SpyPlaneSnapshot\n') {
    return `[AudioVisual]\n${extra}`;
}

function generalIni(infEntries: string[], numEntries: number[]) {
    return `[General]
AllyParaDropInf=${infEntries.join(',')}
AllyParaDropNum=${numEntries.join(',')}
ParadropPlane=C17
`;
}

/** Parses the [SPYP]/[SpyPlaneGun] pair the way Rules.ts would. */
function buildAircraft(range: number = SPYP_WEAPON_RANGE) {
    const ini = new IniFile(SPYP_INI + '\n' + weaponIni(range));
    const spypRules = new TechnoRules(ObjectType.Aircraft, ini.getSection('SPYP')!, 0, {});
    const weaponRules = new WeaponRules(ini.getSection('SpyPlaneGun')!);
    return { spypRules, weaponRules };
}

function buildParadrop(infEntries: string[], numEntries: number[]) {
    const ini = new IniFile(generalIni(infEntries, numEntries));
    return new ParadropRules().readIni(ini.getSection('General')!);
}

function buildAudioVisual(extra?: string) {
    const ini = new IniFile(audioVisualIni(extra));
    return new AudioVisualRules().readIni(ini.getSection('AudioVisual')!);
}

const MAP_SIZE = 90;
const TARGET_TILE = { x: 45, y: 45 };
const START_LOCATIONS = [
    { x: 2, y: 2 },
    { x: 87, y: 87 },
];
const START_NW = 0;
const START_SE = 1;

/** A flat square map, so shroud coords equal tile coords (maxTileHeight 0 -> padding 0). */
function flatMap() {
    const tiles: any[] = [];
    for (let rx = 0; rx < MAP_SIZE; rx++) {
        for (let ry = 0; ry < MAP_SIZE; ry++) {
            tiles.push({ rx, ry, z: 0, terrainType: TerrainType.Clear });
        }
    }
    return {
        getMapSize: () => ({ width: MAP_SIZE, height: MAP_SIZE }),
        getMaxTileHeight: () => 0,
        getAll: () => tiles,
        getByMapCoords: (rx: number, ry: number) =>
            rx >= 0 && ry >= 0 && rx < MAP_SIZE && ry < MAP_SIZE ? tiles[rx * MAP_SIZE + ry] : undefined,
    };
}

function isRevealed(shroud: MapShroud, rx: number, ry: number) {
    return shroud.getShroudTypeByTileCoords(rx, ry, 0) === ShroudType.Explored;
}

function makePlane(rules: any, weaponRules: any, owner: any, id: number) {
    const tasks: any[] = [];
    const invulnerableCalls: any[] = [];
    const plane: any = {
        id,
        rules,
        owner,
        isDestroyed: false,
        isCrashing: false,
        isSpawned: false,
        position: { tile: undefined as any, tileElevation: 0 },
        get tile() {
            return this.position.tile;
        },
        primaryWeapon: { rules: weaponRules, range: weaponRules.range },
        invulnerableCalls,
        invulnerableTrait: {
            setActiveFor: (...args: any[]) => invulnerableCalls.push(args),
            isActive: () => false,
        },
        // Mirrors the real UnitOrderTrait: getCurrentTask is the HEAD of the
        // list (UnitOrderTrait.ts:170), and simulatePlayerOrder reproduces
        // addOrder(order, queued=false) (UnitOrderTrait.ts:135-139) - the
        // NotStarted filter plus cancel of what survives.
        unitOrderTrait: {
            tasks,
            addTask: (task: any) => tasks.push(task),
            getCurrentTask: () => tasks[0],
            getTasks: () => [...tasks],
            hasTasks: () => tasks.length > 0,
            simulatePlayerOrder: () => {
                const kept = tasks.filter((task: any) => task.status !== TaskStatus.NotStarted);
                tasks.length = 0;
                tasks.push(...kept);
                tasks.forEach((task: any) => task.cancel());
            },
        },
    };
    return plane;
}

function makeOwner(startLocation: number | undefined) {
    return { startLocation, edge: startLocation === START_SE ? 2 : -1, baseEdge: 0 };
}

/** Builds the fake `Game` the effect is driven with, plus its real MapShroud. */
function makeFakeGame(owner: any, { spypRules, weaponRules, paradrop, audioVisual, spypDeclared = true }: any) {
    const tiles = new Map<string, any>();
    const tileAt = (x: number, y: number) => {
        const key = x + ':' + y;
        let tile = tiles.get(key);
        if (!tile) {
            tile = { rx: x, ry: y, dx: x - y + 90, dy: x + y, z: 0, terrainType: TerrainType.Clear };
            tiles.set(key, tile);
        }
        return tile;
    };
    const shroud = new MapShroud().fromTiles(flatMap() as any);
    const dispatched: any[] = [];
    const spawned: any[] = [];
    let nextId = 1;
    // Tiles half a cell inside [0, MAP_SIZE) are within the map's hard bounds -
    // the same `world coords / LEPTONS_PER_TILE` check BorisAirstrike.test.ts's
    // fake uses for the identical `Map.isWithinHardBounds` call.
    const inHardBounds = (x: number, y: number) => x >= 0 && y >= 0 && x < MAP_SIZE && y < MAP_SIZE;
    return {
        currentTick: 0,
        tileAt,
        dispatched,
        spawned,
        shroud,
        events: { dispatch: (event: any) => dispatched.push(event) },
        mapShroudTrait: { getPlayerShroud: (player: any) => (player === owner ? shroud : undefined) },
        generateRandomInt: (min: number) => min,
        unspawnObject: (obj: any) => { obj.isSpawned = false; },
        rules: {
            audioVisual,
            general: { paradrop, flightLevel: 800 },
            hasObject: (name: string, type: ObjectType) => spypDeclared && name === 'SPYP' && type === ObjectType.Aircraft,
            getObject: (name: string, type: ObjectType) => {
                if (name !== 'SPYP' || type !== ObjectType.Aircraft) {
                    throw new Error('unexpected object ' + name);
                }
                return spypRules;
            },
            getWeapon: (name: string) => {
                if (name !== 'SpyPlaneGun') {
                    throw new Error('unexpected weapon ' + name);
                }
                return weaponRules;
            },
        },
        map: {
            startingLocations: START_LOCATIONS,
            mapBounds: { getLocalSize: () => ({ x: 50, y: 50, width: 80, height: 80 }) },
            isWithinHardBounds: (vec: any) => inHardBounds(vec.x / 256, vec.y / 256),
            tiles: {
                getMapSize: () => ({ width: MAP_SIZE, height: MAP_SIZE }),
                getByMapCoords: (x: number, y: number) =>
                    x >= 0 && y >= 0 && x < MAP_SIZE && y < MAP_SIZE ? tileAt(x, y) : undefined,
                getPlaceholderTile: (x: number, y: number) => tileAt(x, y),
            },
        },
        createUnitForPlayer: (rules: any, forOwner: any) => makePlane(rules, weaponRules, forOwner, nextId++),
        spawnObject: (obj: any, tile: any) => {
            obj.position.tile = tile;
            obj.isSpawned = true;
            spawned.push(obj);
        },
    } as any;
}

/** Advances the effect one game tick, mirroring what SuperWeaponsTrait/MapShroudTrait do each frame. */
function tick(effect: SpyPlaneEffect, game: any, count = 1): boolean {
    let finished = false;
    for (let i = 0; i < count; i++) {
        finished = effect.onTick(game);
        game.shroud.update();
        game.currentTick++;
    }
    return finished;
}

function launch(infEntries: string[], numEntries: number[], options: { startLocation?: number; range?: number; spypDeclared?: boolean; audioVisualExtra?: string } = {}) {
    const owner = makeOwner(options.startLocation ?? START_NW);
    const { spypRules, weaponRules } = buildAircraft(options.range ?? SPYP_WEAPON_RANGE);
    const paradrop = buildParadrop(infEntries, numEntries);
    const audioVisual = buildAudioVisual(options.audioVisualExtra);
    const game = makeFakeGame(owner, { spypRules, weaponRules, paradrop, audioVisual, spypDeclared: options.spypDeclared ?? true });
    const targetTile = game.tileAt(TARGET_TILE.x, TARGET_TILE.y);
    const effect = new SpyPlaneEffect(SuperWeaponType.SpyPlane, owner, targetTile);
    effect.onStart(game);
    // Materialize whatever the launch staged, exactly as MapShroudTrait's own
    // onTick does every frame - without this an AC-6 check would pass by
    // accident (the invalidation sits unapplied) rather than by the launch
    // truly avoiding an instant reveal.
    game.shroud.update();
    return { game, effect, owner, targetTile, spypRules, weaponRules, audioVisual };
}

/** The plane's next waypoint - the task itself for a plain MoveTask, or its
 *  first child's for the TaskGroup(MoveTask, CallbackTask) the overfly leg queues. */
function lastTargetTile(plane: any) {
    const tasks = plane.unitOrderTrait.tasks;
    const last = tasks[tasks.length - 1];
    const move = last?.children?.length ? last.children[0] : last;
    return move?.['targetTile'];
}

const beyondHardBounds = (tile: any) => tile.rx < 0 || tile.ry < 0 || tile.rx > MAP_SIZE - 1 || tile.ry > MAP_SIZE - 1;

describe('AudioVisualRules - SpyPlaneCameraFrames/SpyPlaneCamera (AC-1, AC-2)', () => {
    test('AC-1 SpyPlaneCameraFrames parses from [AudioVisual]', () => {
        expect(buildAudioVisual('SpyPlaneCameraFrames=20\n').spyPlaneCameraFrames).toBe(20);
    });

    test('AC-1 a section without the key falls back to the retail 16', () => {
        expect(buildAudioVisual('Behind=BEHIND\n').spyPlaneCameraFrames).toBe(16);
    });

    test('AC-2 SpyPlaneCamera parses from [AudioVisual]', () => {
        expect(buildAudioVisual('SpyPlaneCamera=SpyPlaneSnapshot\n').spyPlaneCamera).toBe('SpyPlaneSnapshot');
    });
});

describe('Spy Plane launch - one SPYP per AllyParaDropInf entry (AC-3)', () => {
    test('AC-3 one entry launches one plane', () => {
        const { game, spypRules } = launch(['GIParadrop'], [5]);
        expect(game.spawned.length).toBe(1);
        expect(game.spawned[0].rules).toBe(spypRules);
    });

    test('AC-3 two entries launch two planes', () => {
        const { game } = launch(['GIParadrop', 'Engineer'], [5, 3]);
        expect(game.spawned.length).toBe(2);
    });
});

describe('Spy Plane launch - spawn edge and flight order (AC-4, AC-5, AC-6)', () => {
    test('AC-4 the default house enters from the top', () => {
        const { game } = launch(['GIParadrop'], [5], { startLocation: START_NW });
        const tile = game.spawned[0].tile;
        expect([48, 49].includes(tile.dy)).toBe(true);
    });

    test('AC-4 Edge=2 enters from the bottom', () => {
        const { game } = launch(['GIParadrop'], [5], { startLocation: START_SE });
        const tile = game.spawned[0].tile;
        expect([130, 131].includes(tile.dy)).toBe(true);
    });

    test('AC-4 two planes of one launch draw their own cell along the edge (PickCellOnEdge per plane)', () => {
        // HouseClass_SendSpyPlanes_0x65EAB0.c:28-32 calls PickCellOnEdge once per
        // plane inside the spawn loop: the edge is fixed by StartingEdge, but the
        // cell along it is drawn fresh every time, so a two-plane launch does not
        // stack both planes on one cell.
        const owner = makeOwner(START_NW);
        const { spypRules, weaponRules } = buildAircraft();
        const paradrop = buildParadrop(['GIParadrop', 'Engineer'], [5, 3]);
        const audioVisual = buildAudioVisual();
        const game = makeFakeGame(owner, { spypRules, weaponRules, paradrop, audioVisual });
        const targetTile = game.tileAt(TARGET_TILE.x, TARGET_TILE.y);
        let calls = 0;
        game.generateRandomInt = () => (calls++ === 0 ? 5 : 40);
        const effect = new SpyPlaneEffect(SuperWeaponType.SpyPlane, owner, targetTile);
        effect.onStart(game);
        expect(game.spawned.length).toBe(2);
        const [first, second] = game.spawned;
        expect([first.tile.dx, second.tile.dx]).toEqual([55, 90]);
        expect(first.tile.rx).not.toBe(second.tile.rx);
    });

    test('AC-5 every plane is ordered to fly to the target tile', () => {
        const { game, targetTile } = launch(['GIParadrop', 'Engineer'], [5, 3]);
        expect(game.spawned.length).toBe(2);
        for (const plane of game.spawned) {
            expect(lastTargetTile(plane)).toBe(targetTile);
        }
    });

    test('AC-6 the target tile stays unrevealed at launch', () => {
        const { game, targetTile } = launch(['GIParadrop'], [5]);
        expect(isRevealed(game.shroud, targetTile.rx, targetTile.ry)).toBe(false);
    });
});

describe('Spy Plane approach - periodic corridor reveal gated by weapon range (AC-7, AC-8, AC-9)', () => {
    test('AC-7 48 ticks at SpyPlaneCameraFrames=16 reveal three discs, at three successive positions', () => {
        const { game, effect, targetTile } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        const cameraFrames = game.rules.audioVisual.spyPlaneCameraFrames;
        expect(cameraFrames).toBe(16);

        // Three points 9 tiles from target, 90 degrees apart around it: inside
        // the Range=10 weapon reach and outside the 3-tile overfly hand-off at
        // every checkpoint, and each pair far enough apart (radius 3's disc
        // reaches out to sqrt(10) =~ 3.16 tiles) that one checkpoint's reveal
        // cannot bleed into the next one's "not yet revealed" check.
        const p1 = game.tileAt(targetTile.rx - 9, targetTile.ry);
        const p2 = game.tileAt(targetTile.rx, targetTile.ry - 9);
        const p3 = game.tileAt(targetTile.rx + 9, targetTile.ry);

        plane.position.tile = p1;
        tick(effect, game, cameraFrames - 1);
        expect(isRevealed(game.shroud, p1.rx, p1.ry)).toBe(false);
        tick(effect, game, 1);
        expect(isRevealed(game.shroud, p1.rx, p1.ry)).toBe(true);

        plane.position.tile = p2;
        tick(effect, game, cameraFrames - 1);
        expect(isRevealed(game.shroud, p2.rx, p2.ry)).toBe(false);
        tick(effect, game, 1);
        expect(isRevealed(game.shroud, p2.rx, p2.ry)).toBe(true);

        plane.position.tile = p3;
        tick(effect, game, cameraFrames - 1);
        expect(isRevealed(game.shroud, p3.rx, p3.ry)).toBe(false);
        tick(effect, game, 1);
        expect(isRevealed(game.shroud, p3.rx, p3.ry)).toBe(true);

        // A disc of radius 3, not the engine's old radius-7 circle and not the
        // radius-1 regression a prior round shipped: exactly 3 tiles out is
        // revealed, 4 tiles out is not.
        expect(isRevealed(game.shroud, p3.rx - 3, p3.ry)).toBe(true);
        expect(isRevealed(game.shroud, p3.rx - 4, p3.ry)).toBe(false);
    });

    test('AC-7 a reveal due on the exact tick the plane crosses into the overfly hand-off is not lost', () => {
        // Retail's approach mission tests its weapon Range (and reveals) before
        // it ever tests the 768-lepton hand-off distance, so a checkpoint due
        // on the very tick the plane crosses under 3 tiles still fires.
        const { game, effect, targetTile } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        const cameraFrames = game.rules.audioVisual.spyPlaneCameraFrames;
        const approaching = game.tileAt(targetTile.rx - 9, targetTile.ry);
        plane.position.tile = approaching;
        tick(effect, game, cameraFrames - 1);
        const crossing = game.tileAt(targetTile.rx - 2, targetTile.ry);
        plane.position.tile = crossing;
        tick(effect, game, 1);
        expect(isRevealed(game.shroud, crossing.rx, crossing.ry)).toBe(true);
    });

    test('AC-8 a plane farther than the weapon Range reveals nothing', () => {
        const { game, effect, targetTile } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        const far = game.tileAt(targetTile.rx - 40, targetTile.ry);
        plane.position.tile = far;
        tick(effect, game, 48);
        expect(isRevealed(game.shroud, far.rx, far.ry)).toBe(false);
    });

    test('AC-9 the approach reveal plays spyPlaneCamera at the plane\'s tile', () => {
        const { game, effect, targetTile, audioVisual } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        const p1 = game.tileAt(targetTile.rx - 9, targetTile.ry);
        plane.position.tile = p1;
        tick(effect, game, 16);
        const sounds = game.dispatched.filter((event: any) => event instanceof TriggerSoundFxEvent);
        expect(sounds.length).toBe(1);
        expect(sounds[0].soundId).toBe(audioVisual.spyPlaneCamera);
        expect(sounds[0].tile).toBe(p1);
    });

    test('AC-9 an absent spyPlaneCamera reveals but plays no sound', () => {
        const { game, effect, targetTile } = launch(['GIParadrop'], [5], { audioVisualExtra: 'SpyPlaneCameraFrames=16\n' });
        expect(game.rules.audioVisual.spyPlaneCamera).toBe('');
        const plane = game.spawned[0];
        const p1 = game.tileAt(targetTile.rx - 9, targetTile.ry);
        plane.position.tile = p1;
        tick(effect, game, 16);
        expect(isRevealed(game.shroud, p1.rx, p1.ry)).toBe(true);
        const sounds = game.dispatched.filter((event: any) => event instanceof TriggerSoundFxEvent);
        expect(sounds.length).toBe(0);
    });
});

describe('Spy Plane overfly - the 3-cell hand-off and its own reveal cadence (AC-10, AC-11)', () => {
    test('AC-10 within 3 tiles of the target the plane is retasked off the map', () => {
        const { game, effect, targetTile } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        const near = game.tileAt(targetTile.rx - 2, targetTile.ry);
        plane.position.tile = near;
        tick(effect, game, 16);
        const destination = lastTargetTile(plane);
        expect(destination).not.toBe(targetTile);
        expect(beyondHardBounds(destination)).toBe(true);
    });

    test('house edge AC-11 a top base exits along the bottom', () => {
        const { game, effect, targetTile } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        const near = game.tileAt(targetTile.rx - 2, targetTile.ry);

        plane.position.tile = near;
        game.generateRandomInt = (min: number) => min; // first bottom cell
        tick(effect, game, 16);
        expect(lastTargetTile(plane).ry).toBeGreaterThanOrEqual(MAP_SIZE);

        const { game: game2, effect: effect2, targetTile: targetTile2 } = launch(['GIParadrop'], [5]);
        const plane2 = game2.spawned[0];
        const near2 = game2.tileAt(targetTile2.rx - 2, targetTile2.ry);
        plane2.position.tile = near2;
        game2.generateRandomInt = (_min: number, max: number) => max; // last cell along the bottom
        tick(effect2, game2, 16);
        expect(lastTargetTile(plane2).rx).toBeGreaterThanOrEqual(MAP_SIZE);
    });

    test('house edge AC-11 Edge=2 overrides entry only for a right base', () => {
        const { game, effect, targetTile, owner } = launch(['GIParadrop'], [5], { startLocation: START_SE });
        const plane = game.spawned[0];
        expect([130, 131]).toContain(plane.tile.dy);
        plane.position.tile = game.tileAt(targetTile.rx - 2, targetTile.ry);
        owner.baseEdge = 1;
        game.generateRandomInt = (min: number) => min;
        tick(effect, game, 16);
        expect(lastTargetTile(plane).rx).toBeLessThan(0);
    });

    test('AC-10 the hand-off re-points the approach MoveTask instead of queueing a second leg behind it', () => {
        // Retail's approach mission calls SetDestination on the plane itself at
        // the 768-lepton mark (AircraftClass_Mission_SpyPlaneApproach_0x4155F0.c);
        // a task queued behind the still-running approach move (Task.blocking
        // defaults to true) would only start after the plane had flown the rest
        // of the way to the target and stopped there.
        const { game, effect, targetTile } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        const approach = plane.unitOrderTrait.tasks[0];
        expect(plane.unitOrderTrait.tasks.length).toBe(1);
        expect(approach.targetTile).toBe(targetTile);

        const near = game.tileAt(targetTile.rx - 2, targetTile.ry);
        plane.position.tile = near;
        tick(effect, game, 16);

        expect(plane.unitOrderTrait.tasks.length).toBe(1);
        expect(plane.unitOrderTrait.tasks[0]).toBe(approach);
        expect(approach.targetTile).not.toBe(targetTile);
        expect(beyondHardBounds(approach.targetTile)).toBe(true);
    });

    test('AC-10/AC-14 an overflying plane that crosses the map\'s hard bounds is unspawned, finishing the effect', () => {
        const { game, effect, targetTile } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        const near = game.tileAt(targetTile.rx - 2, targetTile.ry);
        plane.position.tile = near;
        tick(effect, game, 16);
        expect(plane.isSpawned).toBe(true);

        plane.position.tile = game.tileAt(-1, targetTile.ry);
        expect(tick(effect, game, 1)).toBe(true);
        expect(plane.isSpawned).toBe(false);
    });

    test('AC-11 once overflying, 9 ticks reveal three discs, one every 3 ticks', () => {
        const { game, effect, targetTile } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        const near = game.tileAt(targetTile.rx - 2, targetTile.ry);
        plane.position.tile = near;
        tick(effect, game, 16);

        // AircraftClass_Mission_SpyPlaneOverfly_0x4157C0.c:16-18 gates the
        // overfly reveal by the same weapon Range test as the approach, so
        // these checkpoints stay inside Range=10 (but still more than 3 tiles
        // out, past the hand-off) - unlike the far corridor a wider draw would
        // leave dark under the fix for the missing-gate finding.
        const q1 = game.tileAt(targetTile.rx - 9, targetTile.ry);
        const q2 = game.tileAt(targetTile.rx, targetTile.ry - 9);
        const q3 = game.tileAt(targetTile.rx + 9, targetTile.ry);

        plane.position.tile = q1;
        tick(effect, game, 2);
        expect(isRevealed(game.shroud, q1.rx, q1.ry)).toBe(false);
        tick(effect, game, 1);
        expect(isRevealed(game.shroud, q1.rx, q1.ry)).toBe(true);

        plane.position.tile = q2;
        tick(effect, game, 2);
        expect(isRevealed(game.shroud, q2.rx, q2.ry)).toBe(false);
        tick(effect, game, 1);
        expect(isRevealed(game.shroud, q2.rx, q2.ry)).toBe(true);

        plane.position.tile = q3;
        tick(effect, game, 2);
        expect(isRevealed(game.shroud, q3.rx, q3.ry)).toBe(false);
        tick(effect, game, 1);
        expect(isRevealed(game.shroud, q3.rx, q3.ry)).toBe(true);
    });

    test('AC-11 once overflying, a plane farther than the weapon Range reveals nothing', () => {
        // Same weapon-Range gate as the approach (AC-8): without it, the plane
        // would uncover the whole corridor out to the exit edge instead of just
        // the stretch within Range of the target.
        const { game, effect, targetTile } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        const near = game.tileAt(targetTile.rx - 2, targetTile.ry);
        plane.position.tile = near;
        tick(effect, game, 1); // crosses the 3-tile hand-off, retasked to overfly

        const far = game.tileAt(targetTile.rx - 40, targetTile.ry);
        plane.position.tile = far;
        tick(effect, game, 9);
        expect(isRevealed(game.shroud, far.rx, far.ry)).toBe(false);
    });
});

describe('Spy Plane - a destroyed plane stops revealing and the launch is unaffected for its team-mates (AC-12)', () => {
    test('AC-12 a plane destroyed before its checkpoint issues no further reveal, but its team-mate still does', () => {
        const { game, effect, targetTile } = launch(['GIParadrop', 'Engineer'], [5, 3]);
        expect(game.spawned.length).toBe(2);
        const [dead, alive] = game.spawned;
        const deadTile = game.tileAt(targetTile.rx - 9, targetTile.ry);
        const aliveTile = game.tileAt(targetTile.rx - 4, targetTile.ry);
        dead.position.tile = deadTile;
        alive.position.tile = aliveTile;
        dead.isDestroyed = true;
        tick(effect, game, 16);
        expect(isRevealed(game.shroud, deadTile.rx, deadTile.ry)).toBe(false);
        expect(isRevealed(game.shroud, aliveTile.rx, aliveTile.ry)).toBe(true);
        const sounds = game.dispatched.filter((event: any) => event instanceof TriggerSoundFxEvent);
        expect(sounds.length).toBe(1);
    });

    test('AC-12 a plane crashing before its checkpoint issues no further reveal', () => {
        const { game, effect, targetTile } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        const tile = game.tileAt(targetTile.rx - 9, targetTile.ry);
        plane.position.tile = tile;
        plane.isCrashing = true;
        tick(effect, game, 16);
        expect(isRevealed(game.shroud, tile.rx, tile.ry)).toBe(false);
    });
});

describe('Spy Plane - no invulnerability, unmodified rules (AC-13)', () => {
    test('AC-13 every spawned plane keeps the unmodified SPYP rules and is never made invulnerable', () => {
        const { game, spypRules } = launch(['GIParadrop', 'Engineer'], [5, 3]);
        expect(game.spawned.length).toBe(2);
        for (const plane of game.spawned) {
            expect(plane.rules).toBe(spypRules);
            expect(plane.invulnerableCalls.length).toBe(0);
        }
    });
});

describe('Spy Plane - the launch finishes once every plane is gone (AC-14)', () => {
    test('AC-14 destroying every plane finishes the effect', () => {
        const { game, effect } = launch(['GIParadrop'], [5]);
        expect(tick(effect, game, 1)).toBe(false);
        game.spawned[0].isDestroyed = true;
        expect(tick(effect, game, 1)).toBe(true);
    });

    test('AC-14 a plane that has left the map (unspawned) also counts as gone', () => {
        const { game, effect } = launch(['GIParadrop'], [5]);
        game.spawned[0].isSpawned = false;
        expect(tick(effect, game, 1)).toBe(true);
    });

    test('AC-14 a player order on the not-yet-started flight finishes the effect instead of stranding it', () => {
        // UnitOrderTrait.addOrder drops NotStarted tasks and cancels the rest,
        // so a spy plane the player retasks is no longer under the effect's
        // command; the effect must let it go rather than wait forever on a
        // flight it does not own.
        const { game, effect } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        expect(tick(effect, game, 1)).toBe(false);
        plane.unitOrderTrait.simulatePlayerOrder();
        expect(plane.unitOrderTrait.tasks.length).toBe(0);
        expect(tick(effect, game, 1)).toBe(true);
        expect(plane.isSpawned).toBe(true);
    });

    test('AC-14 a player order on a running flight (cancelled, not dropped) finishes the effect too', () => {
        const { game, effect } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        const flight = plane.unitOrderTrait.tasks[0];
        flight.status = TaskStatus.Running;
        plane.unitOrderTrait.simulatePlayerOrder();
        expect(flight.status).toBe(TaskStatus.Cancelling);
        expect(tick(effect, game, 1)).toBe(true);
    });

    test('AC-14 a retasked plane stops revealing', () => {
        const { game, effect, targetTile } = launch(['GIParadrop'], [5]);
        const plane = game.spawned[0];
        const spot = game.tileAt(targetTile.rx - 9, targetTile.ry);
        plane.position.tile = spot;
        tick(effect, game, 15);
        plane.unitOrderTrait.simulatePlayerOrder();
        tick(effect, game, 1);
        expect(isRevealed(game.shroud, spot.rx, spot.ry)).toBe(false);
    });

    test('AC-14 the launch keeps running while at least one plane of the team survives', () => {
        const { game, effect } = launch(['GIParadrop', 'Engineer'], [5, 3]);
        game.spawned[0].isDestroyed = true;
        expect(tick(effect, game, 1)).toBe(false);
        game.spawned[1].isDestroyed = true;
        expect(tick(effect, game, 1)).toBe(true);
    });
});

describe('Spy Plane - no declared SPYP aircraft launches nothing (AC-15)', () => {
    test('AC-15 rules without a SPYP aircraft type spawn no plane and finish at once', () => {
        const { game, effect } = launch(['GIParadrop'], [5], { spypDeclared: false });
        expect(game.spawned.length).toBe(0);
        expect(tick(effect, game, 1)).toBe(true);
    });
});

describe('AllyParaDropInf/Num size mismatch is refused by the rules parser (AC-16)', () => {
    test('AC-16 more Inf entries than Num entries throws a RangeError', () => {
        expect(() => buildParadrop(['GIParadrop', 'Engineer'], [5])).toThrow(RangeError);
    });

    test('AC-16 more Num entries than Inf entries throws a RangeError', () => {
        const ini = new IniFile('[General]\nAllyParaDropInf=GIParadrop\nAllyParaDropNum=5,3\n');
        expect(() => new ParadropRules().readIni(ini.getSection('General')!)).toThrow(RangeError);
    });
});

describe('Spy Plane launch - an owner without a start location (scenario-load AC-8)', () => {
    test('a campaign house without a yard defaults to the top', () => {
        const owner = makeOwner(undefined);
        const { spypRules, weaponRules } = buildAircraft();
        const paradrop = buildParadrop(['GIParadrop'], [5]);
        const audioVisual = buildAudioVisual();
        const game = makeFakeGame(owner, { spypRules, weaponRules, paradrop, audioVisual });
        const targetTile = game.tileAt(TARGET_TILE.x, TARGET_TILE.y);
        const effect = new SpyPlaneEffect(SuperWeaponType.SpyPlane, owner, targetTile);
        expect(() => effect.onStart(game)).not.toThrow();
        expect(game.spawned.length).toBe(1);
        const tile = game.spawned[0].tile;
        expect([48, 49]).toContain(tile.dy);
    });
});
