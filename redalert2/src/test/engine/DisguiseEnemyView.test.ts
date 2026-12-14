import { describe, expect, test } from 'bun:test';
import { InfantryDisguisePlugin } from '@/engine/renderable/entity/plugin/InfantryDisguisePlugin';
import { VehicleDisguisePlugin } from '@/engine/renderable/entity/plugin/VehicleDisguisePlugin';

// Viewer shapes the render plugins get: WorldView passes a bare Player, other
// call sites a box, a replay passes undefined.
const makePlayer = (isObserver = false): any => ({ isObserver, sharedDetectDisguiseTrait: { has: () => false } });
const alliances: any = {
    haveSharedIntel: (a: any, b: any) => a.isObserver || b.isObserver || a === b,
};
const gameSpeed = { value: 1 };

function infantry(viewer: any) {
    const owner = makePlayer();
    const disguise = { rules: { name: 'E1', uiName: 'GI' }, owner: makePlayer() };
    const calls: any[] = [];
    const renderable = { setDisguise: (d: any) => calls.push(d) };
    const art = { getObject: () => ({}) };
    const gameObject: any = {
        isDestroyed: false,
        warpedOutTrait: { isActive: () => false },
        owner,
        disguiseTrait: { getDisguise: () => disguise },
    };
    const plugin = new InfantryDisguisePlugin(gameObject, gameObject.disguiseTrait, viewer, alliances, renderable, art, gameSpeed);
    return { plugin, calls, disguise };
}

// At t=5000 the see-through blink (3 s of 16 s) is off, so an enemy viewer is
// the only one still looking at the disguise.
function disguiseAfterBlink(viewer: any) {
    const t = infantry(viewer);
    t.plugin.update(0);
    t.plugin.update(5000);
    return { ...t, last: t.calls[t.calls.length - 1] };
}

describe('InfantryDisguisePlugin viewer shapes', () => {
    test('AC-1 enemy Spy keeps its disguise for a bare viewer', () => {
        const r = disguiseAfterBlink(makePlayer());
        expect(r.last).toBeDefined();
        expect(r.last.objectArt).toBeDefined();
    });
    test('AC-2 enemy Spy keeps its disguise for a boxed viewer', () => {
        const r = disguiseAfterBlink({ value: makePlayer() });
        expect(r.last).toBeDefined();
    });
    test('AC-3 hover name is the disguise uiName for bare and boxed viewers', () => {
        for (const v of [makePlayer(), { value: makePlayer() }]) {
            const r = infantry(v);
            r.plugin.update(0);
            expect(r.plugin.getUiNameOverride()).toBe('GI');
        }
    });
    test('AC-4 undefined viewer updates without throwing', () => {
        const r = infantry(undefined);
        expect(() => r.plugin.update(0)).not.toThrow();
    });
    test('AC-5 observer sees through the disguise', () => {
        for (const v of [makePlayer(true), { value: makePlayer(true) }]) {
            const r = disguiseAfterBlink(v);
            expect(r.last).toBeUndefined();
            expect(r.plugin.getUiNameOverride()).toBeUndefined();
        }
    });
});

function vehicle(viewer: any) {
    const gameObject: any = {
        isDestroyed: false,
        warpedOutTrait: { isActive: () => false },
        owner: makePlayer(),
        disguiseTrait: { hasTerrainDisguise: () => true },
    };
    // Still and not fake-blinking; the disguise started at tick 0 (yr-port 5.5n API).
    const disguiseTrait = {
        isDisguised: () => true, getDisguise: () => undefined, hasTerrainDisguise: () => true,
        isFakeBlinking: () => false, getDisguisedAtTick: () => 0,
    };
    const renderable = { posObj: { visible: true }, mainObj: { visible: true } };
    return new VehicleDisguisePlugin(gameObject, disguiseTrait, viewer, renderable, {}, {}, {}, {}, {}, false, () => 0);
}

describe('VehicleDisguisePlugin viewer shapes', () => {
    test('AC-6 enemy Mirage terrain disguise hides the name for bare and boxed viewers', () => {
        for (const v of [makePlayer(), { value: makePlayer() }]) {
            const p = vehicle(v);
            p.update(0);
            expect(p.getUiNameOverride()).toBe('');
        }
    });
    test('AC-6 control: own and observer viewers see through the terrain disguise, bare and boxed', () => {
        const wraps = [(x: any) => x, (x: any) => ({ value: x })];
        for (const wrap of wraps) {
            const own = makePlayer();
            const ownPlugin: any = vehicle(wrap(own));
            ownPlugin.gameObject.owner = own;
            ownPlugin.update(0);
            expect(ownPlugin.getUiNameOverride()).toBeUndefined();

            const observerPlugin = vehicle(wrap(makePlayer(true)));
            observerPlugin.update(0);
            expect(observerPlugin.getUiNameOverride()).toBeUndefined();
        }
    });
    test('AC-7 undefined viewer updates without throwing', () => {
        expect(() => vehicle(undefined).update(0)).not.toThrow();
    });
});
