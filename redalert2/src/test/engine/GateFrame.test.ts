import { expect, spyOn, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { GateTrait } from '@/game/gameobject/trait/GateTrait';

const { Building } = await import('@/engine/renderable/entity/Building');
const { ObjectArt } = await import('@/game/art/ObjectArt');
const { AnimationType } = await import('@/engine/renderable/entity/building/AnimationType');
const { BuildingAnimArtProps } = await import('@/engine/renderable/entity/building/BuildingAnimArtProps');

function gate(stages = '', frameCount = 20) {
    const art = new IniFile(`[GATE]\nBuildup=GATE\n${stages}\n`).getSection('GATE');
    const gateTrait = new GateTrait();
    let tick = 0, frame = -1;
    const building = Object.assign(Object.create(Building.prototype), {
        gameObject: { gateTrait }, objectRules: { name: 'GATE', gate: true },
        objectArt: Object.assign(Object.create(ObjectArt.prototype), { art }),
        rules: { audioVisual: { conditionYellow: .5, conditionRed: .25 }, general: { buildupTime: .06 } },
        mainShpFile: art, shpFrameInfos: new Map([[art, { frameCount }]]),
        mainObj: { setFrame(i: number) { frame = i; } },
        currentTick: () => tick, gameSpeed: { value: 1 }, animations: new Map(),
    });
    function draw(moving: boolean, open: boolean, elapsed: number, health = 100) {
        tick = elapsed;
        Object.assign(gateTrait, { doorMoving: moving, doorOpen: open, doorDuration: 20, doorTimeLeft: 20 });
        building.updateMainObjFrame(false, building.computeDamageType(health));
        return frame;
    }
    return { building, art, draw };
}

test('AC-1 opening rounds progress and clamps the last frame (default nine stages)', () => {
    const { draw } = gate();
    expect([0, 10, 19].map(t => draw(true, true, t))).toEqual([0, 5, 8]);
});

test('AC-2 closing subtracts the rounded stage before clamping', () => {
    const { draw } = gate();
    expect([0, 10, 19].map(t => draw(true, false, t))).toEqual([8, 4, 0]);
});

test('AC-3 and AC-4 a still gate switches between its open and closed frames', () => {
    const { draw } = gate('GateStages=6');
    expect([draw(false, true, 20), draw(false, false, 20)]).toEqual([5, 0]);
});

test('AC-5 the damaged strip starts at yellow and includes red', () => {
    const { draw } = gate('GateStages=6');
    expect([51, 50, 20].map(h => draw(true, true, 10, h))).toEqual([3, 10, 10]);
    expect(draw(false, false, 20, 50)).toBe(7);
});

test('a short main SHP warns and displays frame zero', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
        expect(gate('', 8).draw(false, true, 20)).toBe(0);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('GATE has damage frame 8'));
    } finally {
        warn.mockRestore();
    }
});

const { ShpRenderable } = await import('@/engine/renderable/ShpRenderable');
for (const [type, expected] of [
    [AnimationType.BUILDUP, [6, 5, 4, 3, 2, 1, 0]],
    [AnimationType.UNBUILD, [0, 1, 2, 3, 4, 5, 6]],
] as const) {
    test(`AC-6/7 ${AnimationType[type]} uses only the first seven frames of a six-stage gate`, () => {
        const { building, art } = gate('GateStages=6');
        const slots = new BuildingAnimArtProps();
        slots.read(art as any, { hasObject: () => false });
        const shp = { numImages: 28 };
        building.aggregatedImageData = { imageIndexes: new Map([[shp, 0]]) };
        building.applyAnimDepth = () => {};
        const sprite = { setSize() {}, setFrameOffset() {}, setBatched() {}, setFlat() {}, create3DObject() {} };
        const factory = spyOn(ShpRenderable, 'factory').mockReturnValue(sprite as any);
        try {
            building.createAnimObject(slots.getByType(type)[0], shp, { x: 0, y: 0 }, 1, false);
            const animation = building.animations.get(sprite);
            animation.start(0);
            expect(expected.map((_, i) => {
                animation.update(i * 8 * 1000 / 15);
                return animation.getCurrentFrame();
            })).toEqual(expected);
            expect(animation.props.frameCount).toBe(7);
            expect(animation.props.rate).toBe(15 / 8);
        } finally {
            factory.mockRestore();
        }
    });
}
