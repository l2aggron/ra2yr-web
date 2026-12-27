import { expect, test } from 'bun:test';
import { setCastLabels, clearCastLabels } from './castLabels.mjs';

test('cast labels stack downwards and disappear on death or removal', async () => {
    const plates = new Set();
    const document = {
        createElement: () => ({
            style: {}, offsetWidth: 60, offsetHeight: 16,
            remove() { plates.delete(this); },
        }),
        body: { appendChild: plate => plates.add(plate) },
        querySelector: () => ({
            clientWidth: 800, clientHeight: 600,
            getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
        }),
    };
    let frame;
    const objects = [0, 1, 2].map(() => ({
        isSpawned: true, position: { worldPosition: { clone: () => ({ project: () => ({ x: 0, y: 0 }) }) } },
    }));
    const window = { __ra2debug: {
        game: { getWorld: () => ({ hasObjectId: id => !!objects[id] }), getObjectById: id => objects[id] },
        worldScene: { viewport: { x: 0, y: 0, width: 800, height: 600 }, cameraZoom: { getZoom: () => 1 } },
    } };
    // Like page.evaluate, run the callback without imports or the caller's closure.
    const page = { evaluate: (fn, arg) => Function('window', 'document', 'requestAnimationFrame', 'cancelAnimationFrame',
        `return (${fn})`)(window, document, next => { frame = next; }, () => { frame = null; })(arg) };
    await setCastLabels(page, objects.map((_, objectId) => ({ objectId, text: String(objectId) })));
    frame();
    const top = plate => parseFloat(plate.style.top);
    const [a, b, c] = [...plates];
    expect(top(a)).toBeGreaterThan(315);
    expect(top(b)).toBeGreaterThanOrEqual(top(a) + 16);
    expect(top(c)).toBeGreaterThanOrEqual(top(b) + 16);
    objects[0].isDestroyed = true;
    objects[1] = null;
    frame();
    expect([...plates]).toEqual([c]);
    expect(top(c)).toBe(top(a));
    await clearCastLabels(page);
    expect(plates.size).toBe(0);
    expect(frame).toBeNull();
});
