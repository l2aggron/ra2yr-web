import { describe, expect, test } from 'bun:test';
import { PlaySoundFxAtExecutor } from '@/game/trigger/executor/PlaySoundFxAtExecutor';
import { StopSoundFxAtExecutor } from '@/game/trigger/executor/StopSoundFxAtExecutor';
import { EventType } from '@/game/event/EventType';
import { Coords } from '@/game/Coords';

// Task stop-sounds-at (yr-port 1.8d), AC-1..AC-5. Retail actions 99 (Play Sound At,
// inline at 0x6DE845) and 116 (Stop Sounds At, 0x6E1980) resolve the waypoint the same
// way: the cell centre plus the bridge height (0x68BD00), and the building on the cell,
// otherwise its terrain object (0x6E1830 -> 0x47C520 / 0x47C550). The executors carry
// that target to the render side in the event.

const WAYPOINT = 12;

function obj(kind: 'building' | 'terrain' | 'unit' | 'overlay', name = kind) {
    return {
        name,
        isBuilding: () => kind === 'building',
        isTerrain: () => kind === 'terrain',
        isOverlay: () => kind === 'overlay',
    };
}

function makeContext(opts: { objects?: any[]; bridge?: { tileElevation: number } } = {}) {
    const tile = { rx: 30, ry: 41, z: 4 };
    const dispatched: any[] = [];
    const context = {
        map: {
            getTileAtWaypoint: (waypoint: number) => (waypoint === WAYPOINT ? tile : undefined),
            getObjectsOnTile: (t: any) => (t === tile ? [...(opts.objects ?? [])] : []),
            tileOccupation: {
                getBridgeOnTile: (t: any) => (t === tile ? opts.bridge : undefined),
            },
        },
        events: { dispatch: (event: any) => dispatched.push(event) },
    };
    return { tile, dispatched, context };
}

/** An action as TriggerReader builds it: params[1] = P2, params[6] = P7 (the waypoint). */
function action(p2: string | number) {
    return { triggerId: 'T', index: 0, params: [0, p2, 0, 0, 0, 0, WAYPOINT] };
}
const trigger = { name: 'Kill_Sounds1' };

function play(context: any) {
    new PlaySoundFxAtExecutor(action('_Amb_WindCold'), trigger).execute(context);
}
function stop(context: any, p2: string | number = 686) {
    new StopSoundFxAtExecutor(action(p2), trigger).execute(context);
}

const centre = (tile: { rx: number; ry: number; z: number }, extra = 0) =>
    Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z + extra);

describe('action 99 resolves its target on the waypoint cell', () => {
    test('AC-1: a building on the cell becomes at.object (ahead of a terrain object and a unit)', () => {
        const building = obj('building');
        const { context, dispatched } = makeContext({ objects: [obj('unit'), obj('terrain'), building] });
        play(context);
        expect(dispatched).toHaveLength(1);
        expect(dispatched[0].type).toBe(EventType.TriggerSoundFx);
        expect(dispatched[0].soundId).toBe('_Amb_WindCold');
        expect(dispatched[0].at?.object).toBe(building);
    });

    test('AC-2: a terrain object and no building becomes at.object', () => {
        const tree = obj('terrain');
        const { context, dispatched } = makeContext({ objects: [obj('unit'), obj('overlay'), tree] });
        play(context);
        expect(dispatched[0].at?.object).toBe(tree);
    });

    test('AC-3: neither leaves at.object unset and puts at.worldPos on the tile centre', () => {
        const { context, dispatched, tile } = makeContext({ objects: [obj('unit'), obj('overlay')] });
        play(context);
        expect(dispatched[0].at).toBeDefined();
        expect(dispatched[0].at.object).toBeUndefined();
        expect(dispatched[0].at.worldPos).toEqual(centre(tile));
        // The event still names the tile, as before the change.
        expect(dispatched[0].tile).toBe(tile);
    });

    test('AC-4: a high bridge on the cell adds its tileElevation to at.worldPos', () => {
        const { context, dispatched, tile } = makeContext({ bridge: { tileElevation: 4 } });
        play(context);
        expect(dispatched[0].at.worldPos).toEqual(centre(tile, 4));
        expect(dispatched[0].at.worldPos).not.toEqual(centre(tile));
    });
});

describe('action 116 resolves the same target as action 99', () => {
    const setups: Array<[string, () => ReturnType<typeof makeContext>]> = [
        ['an empty cell', () => makeContext()],
        ['a building', () => makeContext({ objects: [obj('building')] })],
        ['a terrain object', () => makeContext({ objects: [obj('terrain')] })],
        ['a high bridge', () => makeContext({ bridge: { tileElevation: 4 } })],
    ];
    for (const [name, setup] of setups) {
        for (const p2 of [686, 0, 'ZK']) {
            test(`AC-5: ${name}, P2=${p2}: the stop event carries 99's worldPos and object`, () => {
                const { context, dispatched, tile } = setup();
                play(context);
                stop(context, p2);
                expect(dispatched).toHaveLength(2);
                const [played, stopped] = dispatched;
                expect(stopped.type).toBe(EventType.TriggerStopSoundFx);
                expect(stopped.tile).toBe(tile);
                expect(stopped.worldPos).toBeDefined();
                expect(stopped.worldPos).toEqual(played.at.worldPos);
                expect(stopped.object).toBe(played.at.object);
                if (name === 'a building' || name === 'a terrain object') {
                    // Without this, `toBe` above passes on two undefined objects.
                    expect(stopped.object).toBeDefined();
                }
            });
        }
    }

    test('a waypoint with no cell dispatches nothing and warns', () => {
        const { context, dispatched } = makeContext();
        const warn = console.warn;
        const warnings: any[] = [];
        console.warn = (...args: any[]) => warnings.push(args);
        try {
            new StopSoundFxAtExecutor({ triggerId: 'T', index: 0, params: [0, 0, 0, 0, 0, 0, 99] }, trigger).execute(context);
            new PlaySoundFxAtExecutor({ triggerId: 'T', index: 0, params: [0, 'X', 0, 0, 0, 0, 99] }, trigger).execute(context);
        }
        finally {
            console.warn = warn;
        }
        expect(dispatched).toHaveLength(0);
        expect(warnings).toHaveLength(2);
    });
});
