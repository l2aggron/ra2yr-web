import { describe, expect, test } from 'bun:test';
// Game sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { RadarRules } from '@/game/rules/general/RadarRules';
import { RadarTrait } from '@/game/trait/RadarTrait';
import { PingLocationAction } from '@/game/action/PingLocationAction';
import { PingLocationEvent } from '@/game/event/PingLocationEvent';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';

// Task beacon-placed-eva (yr-port 1.8n-3): retail PlacePlayerBeacon plays EVA_BeaconPlaced to the placer
// in network games (c:43239, c:43241, c:43249); SoundHandler plays it on the PingLocationEvent.

const at = (rx: number, ry: number): any => ({ rx, ry, z: 0 });
const me: any = { name: 'me', radarTrait: { activeEvents: [] as any[] } };
const ally: any = { name: 'ally', radarTrait: { activeEvents: [] as any[] } };
const enemy: any = { name: 'enemy', radarTrait: { activeEvents: [] as any[] } };

function rig(opts: { network?: boolean; player?: any } = {}) {
    const plays: string[] = [];
    const eva: any = { play: (n: string) => plays.push(n), silence: () => undefined };
    const listeners: Array<(e: any) => void> = [];
    const arrays: Record<string, number[]> = {
        RadarEventSuppressionDistances: [8, 8, 8, 8, 8, 6],
        RadarEventVisibilityDurations: [200, 200, 200, 200, 200, 200],
        RadarEventDurations: [400, 400, 400, 600, 400, 400],
    };
    const radarRules = new RadarRules();
    radarRules.readIni({ getNumberArray: (k: string) => arrays[k], getNumber: () => 1, getDouble: () => 1 });
    const radar = new RadarTrait();
    const game: any = {
        currentTick: 100,
        isNetworkGame: opts.network ?? true,
        rules: { colors: new Map(), general: { radar: radarRules } },
        map: { tiles: { getByMapCoords: (rx: number, ry: number) => at(rx, ry) } },
        alliances: { getAllies: () => [ally] },
        traits: { get: (c: any) => (c === RadarTrait ? radar : undefined), filter: () => [] },
        events: { dispatch: (e: any) => listeners.forEach((l) => l(e)) },
    };
    const player = 'player' in opts ? opts.player : me;
    const handler: any = new SoundHandler(game, { playEffect: () => undefined }, eva, { play: () => undefined } as any, undefined, { addSystemMessage: () => undefined } as any, { get: (k: string) => k } as any, player);
    listeners.push((e) => handler.handleGameEvent(e));
    return { handler, game, plays };
}
function pingAction(game: any, who: any): any {
    const action: any = new PingLocationAction(game);
    action.player = who;
    action.unserialize(new Uint8Array([40, 0, 41, 0]));
    return action;
}

describe('EVA_BeaconPlaced for the placer', () => {
    test('1.8n-3 AC-1 a network-game ping of the local player plays EVA_BeaconPlaced once', () => {
        const { handler, game, plays } = rig();
        handler.handleGameEvent(new PingLocationEvent(at(1, 1), me));
        expect(plays).toEqual(['EVA_BeaconPlaced']);
        plays.length = 0;
        pingAction(game, me).process();
        expect(plays).toEqual(['EVA_BeaconPlaced']);
    });
    test.each([['ally', ally], ['enemy', enemy]])('1.8n-3 AC-2 a ping of %s plays no EVA_BeaconPlaced', (_n, who) => {
        const { handler, plays } = rig();
        handler.handleGameEvent(new PingLocationEvent(at(1, 1), who));
        expect(plays).not.toContain('EVA_BeaconPlaced');
    });
    test('1.8n-3 AC-3 a non-network ping of the local player plays nothing', () => {
        const { handler, game, plays } = rig({ network: false });
        handler.handleGameEvent(new PingLocationEvent(at(1, 1), me));
        pingAction(game, me).process();
        expect(plays).toEqual([]);
    });
    test('1.8n-3 AC-4 a handler without a local player plays nothing', () => {
        const { handler, plays } = rig({ player: undefined });
        handler.handleGameEvent(new PingLocationEvent(at(1, 1), me));
        expect(plays).toEqual([]);
    });
    test('1.8n-3 AC-5 two processed pings of the local player at one tile play the line twice', () => {
        const { game, plays } = rig();
        pingAction(game, me).process();
        pingAction(game, me).process();
        expect(plays.filter((p) => p === 'EVA_BeaconPlaced').length).toBe(2);
    });
    test('1.8n-3 AC-6 a processed ping of the local player plays no EVA_BeaconDetected', () => {
        const { game, plays } = rig();
        pingAction(game, me).process();
        expect(plays).not.toContain('EVA_BeaconDetected');
    });
});
