import { describe, expect, test, spyOn, afterEach } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before the effect's graph loads.
import '@/game/gameobject/trait/HarvesterTrait';
import * as THREE from 'three';

// SuperWeaponFxHandler pulls in the lighting FX, whose dependencies expect the global THREE.
(globalThis as any).window ??= globalThis;
(globalThis as any).THREE ??= THREE;

const { Warhead } = await import('@/game/Warhead');
const { EventType } = await import('@/game/event/EventType');
const { LightningStormEffect } = await import('@/game/superweapon/LightningStormEffect');
const { SuperWeaponFxHandler } = await import('@/engine/renderable/fx/handler/SuperWeaponFxHandler');
const { getAnimDurationTicks } = await import('@/game/art/animDuration');

// Task yr-minor-render-remainder, SPEC-SW-40: the cloud the renderer draws is the
// cloud the simulation timed the strike by.

const CLOUDS = ['CLOUDA', 'CLOUDB', 'CLOUDC'];
// Rate 900 / 450 / 300 -> 1 / 2 / 3 ticks per frame -> 60 / 120 / 180 ticks.
const RATES: Record<string, number> = { CLOUDA: 900, CLOUDB: 450, CLOUDC: 300 };

const makeSimGame = (pick: number, dispatched: any[]) => ({
    rules: {
        audioVisual: { weatherConClouds: CLOUDS },
        general: { flightLevel: 0 },
    },
    art: {
        getAnimation: (name: string) => ({
            imageName: name,
            art: { getNumber: (key: string, def: number) => (key === 'Rate' ? RATES[name] : def) },
        }),
    },
    generateRandomInt: (_min: number, _max: number) => pick,
    map: { tileOccupation: { getBridgeOnTile: () => undefined } },
    events: { dispatch: (e: any) => dispatched.push(e) },
});

describe('Lightning Storm cloud pick (AC-1)', () => {
    test('the event names the cloud whose duration times the strike', () => {
        const dispatched: any[] = [];
        const game = makeSimGame(1, dispatched);
        const effect: any = new LightningStormEffect(undefined, undefined as any, { rx: 5, ry: 5, z: 0 });
        effect.spawnCloudAt({ rx: 5, ry: 5, z: 0 }, game);

        const duration = getAnimDurationTicks(game.art.getAnimation(CLOUDS[1]));
        expect(effect.clouds[0].durationTicks).toBe(duration);
        expect(Math.floor(effect.clouds[0].durationTicks / 2)).toBe(60);
        expect(dispatched).toHaveLength(1);
        expect(dispatched[0].animName).toBe(CLOUDS[1]);
    });
});

for (const [name, frame] of [['WCCLOUD1', 29], ['WCCLOUD2', 30]] as const) {
    test(name + ' strikes on frame ' + frame, () => {
        const game: any = makeSimGame(0, []);
        game.rules.audioVisual.weatherConClouds = [name];
        game.rules.general.lightningStorm = {};
        game.art.getAnimation = () => ({ imageName: name, art: { getNumber: () => 375 } });
        game.rules.getWarhead = () => ({});
        game.map.getTileZone = () => 0;
        game.createTarget = () => ({});
        const effect: any = new LightningStormEffect(undefined, undefined as any, { rx: 5, ry: 5, z: 0 });
        effect.state = 1; // Manifesting, with only the one cloud left.
        effect.spawnCloudAt(effect.tile, game);
        const strike = spyOn(Warhead.prototype, 'detonate').mockImplementation(() => undefined);
        try {
            for (let tick = 1; tick < frame * 2; tick++) effect.onTick(game);
            expect(strike).not.toHaveBeenCalled();
            effect.onTick(game);
            expect(strike).toHaveBeenCalledTimes(1);
        } finally {
            strike.mockRestore();
        }
    });
}

describe('Lightning Storm cloud handler (AC-2)', () => {
    const realRandom = Math.random;
    afterEach(() => {
        Math.random = realRandom;
    });

    for (const roll of [0, 0.99]) {
        test(`draws event.animName when Math.random returns ${roll}`, () => {
            Math.random = () => roll;
            let handler: ((e: any) => void) | undefined;
            const created: string[] = [];
            const game: any = {
                events: {
                    subscribe: (type: number, fn: (e: any) => void) => {
                        if (type === EventType.LightningStormCloud) handler = fn;
                        return { dispose() {} };
                    },
                },
                rules: { audioVisual: { weatherConClouds: CLOUDS } },
            };
            const manager: any = {
                createTransientAnim: (name: string, cb: (a: any) => void) => {
                    created.push(name);
                    const anim = { setPosition() {} };
                    cb(anim);
                    return anim;
                },
            };
            new SuperWeaponFxHandler(game, manager, { addEffect() {} }).init();
            handler!({ position: {}, animName: 'CLOUDB' });
            expect(created).toEqual(['CLOUDB']);
        });
    }
});
