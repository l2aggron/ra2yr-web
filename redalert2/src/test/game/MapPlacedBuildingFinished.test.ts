import { describe, expect, spyOn, test } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before the Game graph loads.
import '@/game/gameobject/trait/HarvesterTrait';

const { Game } = await import('@/game/Game');
const { Building, BuildStatus } = await import('@/game/gameobject/Building');
const { Techno } = await import('@/game/gameobject/Techno');
const { ConstructionWorker } = await import('@/game/ConstructionWorker');
const { AnimationType, initialBuildingAnimType } = await import('@/engine/renderable/entity/building/AnimationType');

// Task yr-minor-render-every-match AC-2/AC-3. Every building began in
// BuildStatus.BuildUp and the renderer was always handed BUILDUP, so the map's
// own [Structures] (tech buildings, civilians) played a buildup at match start.
// Retail's scenario reader (gamemd.exe.asm 138754 Construct, 138818 Unlimbo) never
// enters the construction state.

/** A building in the state its constructor leaves it in: held in BuildUp. */
const freshBuilding = () => {
    const b: any = Object.create(Building.prototype);
    b._buildStatus = BuildStatus.BuildUp;
    b.lastBuildStatus = BuildStatus.BuildUp;
    b.healthTrait = { health: 100, getMaxHitPoints: () => 100, setInitialHitPoints: () => {} };
    b.rules = {};
    b.isBuilding = () => true;
    b.isInfantry = b.isVehicle = b.isAircraft = () => false;
    b.dispose = () => {};
    b.poweredTrait = undefined;
    return b;
};

/** Runs the real Game.createInitialMapTechnos over one map-listed building. */
const placeFromMap = () => {
    const building = freshBuilding();
    const neutral = { country: { name: 'Neutral' }, isNeutral: true, isObserver: false, isAi: false };
    const game: any = {
        isCampaign: false,
        startingBuildings: new Map(),
        playerList: { getAll: () => [neutral] },
        map: { getTags: () => [], tiles: { getByMapCoords: () => ({}) } },
        validateMapObjectRulesAndArt: () => true,
        createObject: () => building,
        changeObjectOwner: () => {},
        spawnObject: () => {},
        destroyObject: () => {},
    };
    const techno: any = { name: 'CAOILD', type: 1, rx: 1, ry: 1, owner: 'Neutral', health: 256, poweredOn: true, isInfantry: () => false, isVehicle: () => false, isAircraft: () => false };
    Game.prototype.createInitialMapTechnos.call(game, [techno]);
    return building;
};

describe('buildings the map places stand finished', () => {
    test('AC-2: a map-listed building is Ready, not BuildUp, once placed', () => {
        expect(placeFromMap().buildStatus).toBe(BuildStatus.Ready);
    });

    test('AC-2: the sim queues no buildup wait for it, and no BuildUp->Ready change is left to fire', () => {
        const b = placeFromMap();
        expect(b.lastBuildStatus).toBe(BuildStatus.Ready);
        let queued = 0;
        b.unitOrderTrait = { hasTasks: () => false, addTask: () => { queued++; } };
        b.attackTrait = undefined;
        // Building.update queues the wait only while held in BuildUp. The base
        // update needs a full object, so it is stubbed rather than caught.
        const baseUpdate = spyOn(Techno.prototype, 'update').mockImplementation(() => { });
        try {
            Building.prototype.update.call(b, { rules: { general: { buildupTime: 0.05 } } });
        }
        finally {
            baseUpdate.mockRestore();
        }
        expect(queued).toBe(0);
    });

    test('AC-2: the renderer starts a Ready building on IDLE', () => {
        expect(initialBuildingAnimType(BuildStatus.Ready)).toBe(AnimationType.IDLE);
    });

    test('AC-3: a building placed by a player is still held in BuildUp and starts on BUILDUP', () => {
        const spawned: any[] = [];
        const placed = freshBuilding();
        const game: any = {
            createObject: () => placed,
            changeObjectOwner: () => {},
            spawnObject: (o: any) => spawned.push(o),
            sellTrait: { computePurchaseValue: () => 0 },
        };
        const worker: any = Object.create(ConstructionWorker.prototype);
        worker.game = game;
        worker.player = {};
        const result = worker.executePlacement({}, { name: 'GAPOWR' }, 0);
        expect(result).toBe(placed);
        expect(spawned).toEqual([placed]);
        expect(placed.buildStatus).toBe(BuildStatus.BuildUp);
        expect(initialBuildingAnimType(placed.buildStatus)).toBe(AnimationType.BUILDUP);
    });
});
