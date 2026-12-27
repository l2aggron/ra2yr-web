import { expect, test } from 'bun:test';
import { IniSection } from '@/data/IniSection';
import { ParticleRules } from '@/game/rules/ParticleRules';
import { ParticleSystemRules } from '@/game/rules/ParticleSystemRules';
import * as THREE from 'three';

const system = () => new ParticleSystemRules().readIni(new IniSection('SparkSys').fromJson({
    HoldsWhat: 'Spark', ParticleCap: '6', SparkSpawnFrames: '1', LightSize: '15', SpawnSparkPercentage: '100%',
}));
const particle = () => new ParticleRules().readIni(new IniSection('Spark').fromJson({
    XVelocity: '10', YVelocity: '10', MinZVelocity: '18', ZVelocityRange: '4',
    ColorList: '(255,255,255),(155,155,55), (55,55,55)', ColorSpeed: '50%',
}));
test('AC-7/10 spark keys and constructor defaults', () => {
    expect(system()).toMatchObject({ particleCap: 6, sparkSpawnFrames: 1, lightSize: 15, spawnSparkPercentage: 1 });
    expect(particle()).toMatchObject({ colorList: [[255,255,255],[155,155,55],[55,55,55]], colorSpeed: 0.5 });
    expect(new ParticleRules().readIni(new IniSection('empty'))).toMatchObject({
        xVelocity: 1, yVelocity: 1, minZVelocity: 0, zVelocityRange: 1,
    });
});

async function model(over = {}, random = () => 0, ground = 0, building = false, bridge = false) {
    const { SparkSystem } = await import('@/engine/renderable/fx/sparkSystem');
    return new SparkSystem(Object.assign(system(), over), particle(), { x: 0, y: 0, z: 0 },
        6, random, () => ground, () => building, () => bridge);
}

test('AC-8 signed remainders and count range', async () => {
    for (const n of [0, 1, 2]) {
        const draws = [n, -9, 9, 3];
        const m = await model({}, () => ((draws.shift() ?? 0) >>> 0) / 2**32);
        m.step();
        expect(m.particles).toHaveLength(3 + n);
        expect(m.particles[0]).toMatchObject({ x: -9, y: 9, z: 9 });
    }
});
test('AC-9/10 birth, colour transitions and death before draw', async () => {
    const m = await model({ lightSize: 0 });
    for (const [z, red] of [[6,205],[6,155],[0,155]]) {
        m.step();
        expect(m.particles[0].z).toBe(z);
        expect(m.particles[0].color[0]).toBe(red);
    }
    m.step();
    expect(m.particles).toHaveLength(0);
    expect(m.done).toBe(true);
    for (const blocked of [await model({}, () => 0, -137, true)]) {
        blocked.step();
        expect(blocked.particles).toHaveLength(0);
    }
});
test('AC-9 a spark that crosses the plane of a bridge deck is gone, from below and from above', async () => {
    // The deck lies 416 leptons above the ground: the first step ends at 6.
    for (const [bridge, ground, left] of [[true, -411, 0], [false, -411, 3], [true, -300, 3], [true, -416, 3]] as const) {
        const m = await model({}, () => 0, ground, false, bridge);
        m.step();
        expect(m.particles).toHaveLength(left);
    }
    const falling = await model({ sparkSpawnFrames: 1 }, () => 0, -416, false, true);
    for (let i = 0; i < 3; i++) falling.step();
    expect(falling.particles).toHaveLength(3);
    falling.step();
    expect(falling.particles).toHaveLength(0);
});
test('AC-14 the one-frame light reads the raw curve', async () => {
    for (const [index, level] of [[17, 24], [20, 23], [29, 19]]) {
        const m = await model({ oneFrameLight: true, lightSize: 25, particleCap: 2, sparkSpawnFrames: 1 });
        m.step();
        m.particles.push({ ...m.particles[0], z: 1000 });
        m.flicker = index;
        m.step();
        expect(m.light).toBe(level);
    }
});
test('AC-12 light survives particles through tick ten', async () => {
    const m = await model();
    expect(Array.from({length: 11}, () => { m.step(); return m.light; })).toEqual([1,10,14,12,11,9,7,5,3,1,0]);
    expect(m.done).toBe(true);
});
test('AC-14 WeldingSys flickers and spawns through tick 20, then drains', async () => {
    const m = await model({ oneFrameLight: true, sparkSpawnFrames: 20 });
    const levels = new Set<number>();
    for (let i = 1; i <= 20; i++) {
        m.step();
        levels.add(m.light);
        expect(m.particles.some(p => p.z === 6)).toBe(true);
    }
    expect(levels.size).toBeGreaterThan(1);
    expect(m.flicker).toBe(17);
    for (let i = 0; i < 5; i++) m.step();
    expect(m.light).toBe(0);
    expect(m.done).toBe(true);
});
test('AC-11 points follow display scale and catch up only on game ticks', async () => {
    const { SparkSystemFx } = await import('@/engine/renderable/fx/SparkSystemFx');
    let tick = 1;
    const fx = new SparkSystemFx(await model(), new THREE.Vector3(), () => tick);
    fx.create3DObject();
    const points = fx.get3DObject();
    (points.onBeforeRender as any)({ getPixelRatio: () => 2, getCurrentViewport: (v: THREE.Vector4) => v.set(0, 0, 800, 600) }, null, { zoom: 3 });
    expect(points.material.uniforms.pixel.value).toBe(6);
    expect(points.material.uniforms.screen.value.z).toBe(800);
    // Opaque list, so that the deck, which tests no depth, can cover them (createSpark sets the slot).
    expect(points.material).toMatchObject({ transparent: false, depthTest: true, depthWrite: true });
    tick += 2;
    fx.update();
    fx.update();
    expect(points.geometry.drawRange.count).toBe(3);
    expect(points.geometry.getAttribute('color').getX(0)).toBeCloseTo(155/255);
    expect(points.getObjectByName('fx_spark_light')?.visible).toBe(true);
    fx.dispose();
});

test('AC-7/14 system names and spawn direction come from ini', async () => {
    const { CombatDamageRules } = await import('@/game/rules/CombatDamageRules');
    const { WeaponRules } = await import('@/game/rules/WeaponRules');
    const section = new IniSection('test').fromJson({ DefaultSparkSystem: 'Custom', AttachedParticleSystem: 'WeldingSys',
        SpawnDirection: '1,-2,3', OneFrameLight: 'yes' });
    expect(new CombatDamageRules().readIni(section).defaultSparkSystem).toBe('Custom');
    expect(new WeaponRules(section).attachedParticleSystem).toBe('WeldingSys');
    expect(new ParticleSystemRules().readIni(section)).toMatchObject({ spawnDirection: [1,-2,3], oneFrameLight: true, particleCap: 50 });
});

test('AC-8/14 a skipped frame leaves a forced last spawn with restored speed', async () => {
    const m = await model({ spawnDirection: [24,0,0], sparkSpawnFrames: 2, spawnSparkPercentage: 0 }, () => .5);
    m.step();
    expect(m.particles).toHaveLength(0);
    expect(m.done).toBe(false);
    m.step();
    const { vx, vy, vz } = m.particles[0];
    expect(vx).toBeGreaterThan(0);
    expect(Math.hypot(vx, vy, vz + 6)).toBeCloseTo(Math.hypot(-8, -8, 18));
});

test('AC-7 unknown system logs once and produces no drawable', async () => {
    const { createSpark } = await import('@/engine/renderable/fx/SparkSystemFx');
    const game: any = { rules: { getParticleSystem() { throw new Error('unknown'); } } };
    const warn = console.warn;
    const messages: string[] = [];
    try {
        console.warn = message => messages.push(String(message));
        for (let i = 0; i < 2; i++) expect(createSpark(game, 'Missing', new THREE.Vector3())).toBeUndefined();
        expect(messages).toEqual(['[spark] Cannot draw Missing']);
    } finally {
        console.warn = warn;
    }
});

test('0x6440A0 defaults for omitted system fields', () => {
    expect(new ParticleSystemRules().readIni(new IniSection('empty'))).toMatchObject({
        particleCap: 50, sparkSpawnFrames: 0, spawnSparkPercentage: 0, lightSize: 0,
        oneFrameLight: false, spawnDirection: [0,0,0],
    });
});

test('AC-14 WeldingSys changes radius even on a skipped spawn frame', async () => {
    // rulesmd.ini:25927 and :26067
    const { SparkSystem } = await import('@/engine/renderable/fx/sparkSystem');
    const welding = new ParticleSystemRules().readIni(new IniSection('WeldingSys').fromJson({
        HoldsWhat: 'WeldingSpark', ParticleCap: '15', SparkSpawnFrames: '20', LightSize: '25',
        OneFrameLight: 'true', SpawnSparkPercentage: '.4',
    }));
    const spark = new ParticleRules().readIni(new IniSection('WeldingSpark').fromJson({
        XVelocity: '16', YVelocity: '16', MinZVelocity: '40', ZVelocityRange: '15',
        ColorList: '(0,128,255),(255,255,255),(200,200,150),(80,80,80),(0,0,0)', ColorSpeed: '.13',
    }));
    const m = new SparkSystem(welding, spark, { x: 0, y: 0, z: 0 }, 6, () => .5, () => 0, () => false);
    m.step();
    expect(m.flicker).toBe(32);
    for (let i = 1; i < 19; i++) m.step();
    expect(m.particles).toHaveLength(0);
    expect(m.flicker).toBe(41);
    m.step();
    expect(m.particles.length).toBeGreaterThanOrEqual(7);
    expect(m.light).toBeGreaterThan(0);
});

test('AC-8 count and upward speed use magnitudes of signed random draws', async () => {
    const m = await model({}, () => 1 - 1 / 2**32);
    m.step();
    expect(m.particles).toHaveLength(4);
    expect(m.particles[0].z).toBe(7);
});

test('AC-14 light uses the same level table at index 24 for full intensity', async () => {
    // Two batches reach cap. Hold the index at the fourth table sample.
    const m = await model({ oneFrameLight: true, sparkSpawnFrames: 2 }, () => .75);
    m.step();
    expect(m.flicker).toBe(29);
    m.flicker = 24;
    m.step();
    expect(m.light).toBe(12);
});

test('AC-9 createSpark reads ramps, walls and decks of the map, and draws in the slot of its source', async () => {
    const { createSpark } = await import('@/engine/renderable/fx/SparkSystemFx');
    let objects: any[] = [], bridge: any, rampType = 0;
    const cell = () => ({ rx: 0, ry: 0, z: 0, rampType });
    const game: any = { currentTick: 1, map: { tiles: { getByMapCoords: cell },
        tileOccupation: { getObjectsOnTile: () => objects, getBridgeOnTile: () => bridge } },
        rules: { audioVisual: { gravity: 6 }, combatDamage: {}, getParticleSystem: system, getParticle: particle } };
    const drawn = (source?: any) => {
        const fx = createSpark(game, 'SparkSys', new THREE.Vector3(128, 0, 128), source)!;
        game.currentTick++;
        fx.update();
        const { geometry, renderOrder } = fx.get3DObject();
        return { count: geometry.drawRange.count, renderOrder, height: geometry.getAttribute('position').getY(0) };
    };
    expect(drawn().count).toBeGreaterThanOrEqual(3);
    expect(drawn().renderOrder).toBeCloseTo(.8);
    const flat = drawn().height;
    rampType = 1;
    expect(drawn().height).toBeGreaterThan(flat * 4);
    rampType = 0;
    for (const [name, count] of [['GAWALL', 0], ['GAFWLL', 0], ['GASAND', 3]] as const) {
        objects = [{ name, isBuilding: () => name === 'GAFWLL', isOverlay: () => name !== 'GAFWLL', rules: { wall: true } }];
        expect(Math.min(3, drawn().count)).toBe(count);
    }
    objects = [{ isBuilding: () => true, isOverlay: () => false }];
    expect(drawn().count).toBe(0);
    objects = [];
    bridge = { tileElevation: 4 };
    const tank = { tile: cell(), onBridge: false, tileElevation: 0 };
    expect(drawn(tank).renderOrder).toBeLessThan(1);
    expect(drawn({ ...tank, onBridge: true, tileElevation: 4 }).renderOrder).toBeGreaterThan(1);
});

test('AC-14 a welding spark starts between its two start colours, then follows the ramp', async () => {
    const { SparkSystem } = await import('@/engine/renderable/fx/sparkSystem');
    const type = new ParticleRules().readIni(new IniSection('WeldingSpark').fromJson({
        ColorList: '(0,128,255),(255,255,255)', StartColor1: '80,255,255', StartColor2: '255,255,100', ZVelocityRange: '1', MinZVelocity: '40',
    }));
    const m = new SparkSystem(Object.assign(system(), { particleCap: 2 }), type, { x: 0, y: 0, z: 0 }, 6, () => 0, () => 0, () => false);
    m.step();
    expect(m.particles[0].color).toEqual([80, 255, 255]);
});

test('AC-14 the light size is truncated', async () => {
    // 25 * 7 / 15 = 11.67 gives 11, and 11 * 50 / 64 gives 8.
    const m = await model({ oneFrameLight: true, lightSize: 25, particleCap: 15, sparkSpawnFrames: 1 });
    m.step();
    expect(m.particles).toHaveLength(7);
    m.flicker = 29;
    m.age = 1;
    m.step();
    expect(m.light).toBe(8);
});

test('AC-8 a spark born inside a cliff starts at its top', async () => {
    const m = await model({}, () => 0, 416);
    m.step();
    expect(m.particles[0].z).toBe(422);
});
