import { expect, spyOn, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { GateTrait } from '@/game/gameobject/trait/GateTrait';

const { BuildStatus } = await import('@/game/gameobject/BuildStatus');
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
        mainObj: { setOpacity() {}, setFrame(i: number) { frame = i; }, get3DObject: () => ({ visible: true }) },
        currentTick: () => tick, gameSpeed: { value: 1 }, animations: new Map(),
    });
    function draw(moving: boolean, open: boolean, elapsed: number, health = 100) {
        tick = elapsed;
        Object.assign(gateTrait, { doorMoving: moving, doorOpen: open, doorDuration: 39, doorTimeLeft: 39 });
        building.updateMainObjFrame(false, building.computeDamageType(health));
        return frame;
    }
    return { building, art, draw, setTick(t: number) { tick = t; }, frame: () => frame };
}

test('AC-1 opening truncates x87 progress and clamps the last frame (default nine stages)', () => {
    const { draw } = gate();
    // Tick 39 exercises the clamp directly. The simulation normally stops the door then.
    expect([0, 13, 19, 38, 39].map(t => draw(true, true, t))).toEqual([0, 2, 4, 8, 8]);
});

test('AC-2 closing subtracts the truncated stage before clamping', () => {
    const { draw } = gate();
    expect([0, 13, 19, 38, 39].map(t => draw(true, false, t))).toEqual([8, 7, 5, 1, 0]);
});

test('AC-3 and AC-4 a still gate switches between its open and closed frames', () => {
    const { draw } = gate('GateStages=6');
    expect([draw(false, true, 20), draw(false, false, 20)]).toEqual([5, 0]);
});

test('AC-5 the damaged strip starts at yellow and includes red', () => {
    const { draw } = gate('GateStages=6');
    expect([51, 50, 20].map(h => draw(true, true, 20, h))).toEqual([3, 10, 10]);
    expect(draw(false, false, 20, 50)).toBe(7);
});

test('a short main SHP warns and displays frame zero', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
        expect(gate('', 8).draw(false, true, 20)).toBe(0);
        expect(gate('', 8).draw(false, true, 21)).toBe(0);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('GATE has damage frame 8'));
    } finally {
        warn.mockRestore();
    }
});

const { ShpRenderable } = await import('@/engine/renderable/ShpRenderable');
function gateAnimation(type: typeof AnimationType.BUILDUP | typeof AnimationType.UNBUILD, stages = 6) {
    const fixture = gate('GateStages=' + stages);
    const { building, art } = fixture;
    const slots = new BuildingAnimArtProps();
    slots.read(art as any, { hasObject: () => false });
    const shp = { numImages: 28 };
    building.aggregatedImageData = { imageIndexes: new Map([[shp, 0]]) };
    building.applyAnimDepth = () => {};
    const sprite = { drawn: -1, setOpacity() {}, setSize() {}, setFrameOffset() {}, setBatched() {}, setFlat() {}, create3DObject() {}, setFrame(i: number) { this.drawn = i; } };
    const factory = spyOn(ShpRenderable, 'factory').mockReturnValue(sprite as any);
    try {
        building.createAnimObject(slots.getByType(type)[0], shp, { x: 0, y: 0 }, 1, false);
        const animation = building.animations.get(sprite);
        return { ...fixture, sprite, slots, animation };
    } finally {
        factory.mockRestore();
    }
}

for (const [type, expected] of [
    [AnimationType.BUILDUP, [6, 5, 4, 3, 2, 1, 0]],
    [AnimationType.UNBUILD, [0, 1, 2, 3, 4, 5, 6]],
] as const) {
    test(`AC-6/7 ${AnimationType[type]} uses only the first seven frames of a six-stage gate`, () => {
        const { animation } = gateAnimation(type);
        animation.start(0);
        expect(expected.map((_, i) => {
            animation.update(Math.ceil(i * 7 * 1000 / 15));
            return animation.getCurrentFrame();
        })).toEqual(expected);
        expect(animation.props.frameCount).toBe(7);
        expect(animation.props.rate).toBe(15 / 7);
    });
}

test('the GAGATE strip follows the build-up ticks, gives way to IDLE at Ready, then follows currentTick', () => {
    const { building, animation, slots, sprite, setTick, frame } = gateAnimation(AnimationType.BUILDUP, 9);
    let elapsed = 0, warped = false;
    Object.assign(building.gameObject, {
        buildStatus: BuildStatus.BuildUp, getBuildupElapsed: () => elapsed,
        owner: {}, healthTrait: { health: 100 }, warpedOutTrait: { isActive: () => warped },
    });
    Object.assign(building, {
        plugins: [], lastHealth: 100, lastOccupiedState: false, lastWarpedOut: false,
        highlightAnimRunner: { shouldUpdate: () => false }, updateObjectTint() {},
        selectionModel: { isSelected: () => false }, toggleRangeCircleVisibility() {},
        setAnimationVisibility() {}, setActiveAnimationVisible() {},
        currentAnimType: AnimationType.BUILDUP, animArtProps: slots,
        animObjects: new Map<number, unknown[]>([[AnimationType.BUILDUP, [sprite]], [AnimationType.IDLE, []]]),
    });
    expect(animation.props.rate).toBe(15 / 5);
    // Ten frames of 5 ticks. The wall clock runs ahead of the game and has no say.
    expect([0, 4, 5, 22, 44, 45, 60].map((ticks) => {
        elapsed = ticks;
        building.update(3000 + ticks);
        return sprite.drawn;
    })).toEqual([9, 9, 8, 5, 1, 0, 0]);
    // A first picture during a warp shows the right frame too.
    elapsed = 22;
    warped = true;
    building.update(3100);
    expect(sprite.drawn).toBe(5);
    warped = false;
    expect(building.currentAnimType).toBe(AnimationType.BUILDUP);
    building.gameObject.buildStatus = BuildStatus.Ready;
    building.update(3400);
    expect(building.currentAnimType).toBe(AnimationType.IDLE);
    Object.assign(building.gameObject.gateTrait, { doorMoving: true, doorOpen: true, doorDuration: 39, doorTimeLeft: 39 });
    setTick(13);
    building.update(3500);
    expect(frame()).toBe(2);
    setTick(19);
    building.update(3501);
    expect(frame()).toBe(4);
});
