import { describe, expect, test } from 'bun:test';
// Game sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { ForceShieldEffect } from '@/game/superweapon/ForceShieldEffect';
import { Coords } from '@/game/Coords';
import { Vector3 } from '@/game/math/Vector3';

// Task yr-force-shield-retail, SPEC-SW-25: SuperClass::Launch 0x6CC390 case 10.

const L = Coords.LEPTONS_PER_TILE;
const RADIUS = 4;
const DURATION = 500;
const BLACKOUT = 1000;
const TICK = 77;

const caster: any = { name: 'caster' };
const ally: any = { name: 'ally' };
const enemy: any = { name: 'enemy' };
const neutral: any = { name: 'neutral' };

type Spec = { id: string; owner: any; pos: Vector3; size?: number; destroyed?: boolean; unspawned?: boolean };

// The cells a stub building covers: a size x size foundation centred on its coordinates.
// The map stub lets the pre-fix tile-disc walk run too, so a red run fails on behaviour.
const coveredCells = (pos: Vector3, size = 1) => {
    const cells: string[] = [];
    const half = (size * L) / 2;
    for (let x = Math.floor((pos.x - half) / L); x <= Math.floor((pos.x + half - 1) / L); x++)
        for (let y = Math.floor((pos.z - half) / L); y <= Math.floor((pos.z + half - 1) / L); y++)
            cells.push(x + ',' + y);
    return cells;
};

function setup(buildings: Spec[], opts: { radius?: number } = {}) {
    const log: string[] = [];
    const shielded: string[] = [];
    const shieldArgs: any[] = [];
    const objs = buildings.map((b) => ({
        isBuilding: () => true,
        isDestroyed: !!b.destroyed,
        isSpawned: !b.unspawned,
        owner: b.owner,
        position: { worldPosition: b.pos },
        cells: coveredCells(b.pos, b.size),
        invulnerableTrait: {
            setActiveFor: (...args: any[]) => { log.push('shield:' + b.id); shielded.push(b.id); shieldArgs.push(args); },
        },
    }));
    const game: any = {
        currentTick: TICK,
        rules: {
            ini: {
                getSection: () => ({
                    getNumber: (key: string, def: number) => ({
                        ForceShieldRadius: opts.radius ?? RADIUS,
                        ForceShieldDuration: DURATION,
                        ForceShieldBlackoutDuration: BLACKOUT,
                    } as any)[key] ?? def,
                }),
            },
        },
        alliances: { areAllied: (a: any, b: any) => (a === caster && b === ally) || (a === ally && b === caster) },
        getWorld: () => ({ getAllObjects: () => objs }),
        map: {
            tiles: { getByMapCoords: (rx: number, ry: number) => (rx < 0 || ry < 0 ? undefined : { rx, ry, z: 0 }) },
            mapBounds: { isWithinBounds: () => true },
            getGroundObjectsOnTile: (t: any) => objs.filter((o) => o.cells.includes(t.rx + ',' + t.ry)),
        },
    };
    const ownerObj: any = {
        ...caster,
        powerTrait: { setBlackoutFor: (d: number) => { log.push('blackout:' + d); } },
    };
    return { game, log, shielded, shieldArgs, owner: ownerObj, objs };
}

// Re-point the stub owners so `owner === this.owner` identity holds for the caster.
function run(buildings: Spec[], tile = { rx: 20, ry: 30, z: 0 }, opts: { radius?: number } = {}) {
    const s = setup(buildings.map((b) => ({ ...b, owner: b.owner === caster ? null : b.owner })), opts);
    // caster-owned buildings use the effect's own owner object
    s.objs.forEach((o, i) => { if (buildings[i].owner === caster) o.owner = s.owner; });
    s.game.alliances.areAllied = (a: any, b: any) => (a === s.owner && b === ally) || (a === ally && b === s.owner);
    new ForceShieldEffect(1, s.owner, tile as any).onStart(s.game);
    return s;
}

const centre = (tile = { rx: 20, ry: 30, z: 0 }) => Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z);
const at = (dx: number, dz: number, dy = 0) => { const c = centre(); return new Vector3(c.x + dx, c.y + dy, c.z + dz); };

describe('Force Shield (SPEC-SW-25)', () => {
    test('AC-1 shields allied and own buildings inside the circle, with duration and current tick', () => {
        const s = run([
            { id: 'own', owner: caster, pos: at(100, 0) },
            { id: 'ally', owner: ally, pos: at(0, -200) },
        ]);
        expect(s.shielded.sort()).toEqual(['ally', 'own']);
        expect(s.shieldArgs[0]).toEqual([DURATION, TICK, true]);
    });

    test('AC-2 enemy and neutral buildings inside the circle stay unshielded', () => {
        const s = run([
            { id: 'enemy', owner: enemy, pos: at(10, 10) },
            { id: 'neutral', owner: neutral, pos: at(-10, 10) },
            { id: 'own', owner: caster, pos: at(10, -10) },
        ]);
        expect(s.shielded).toEqual(['own']);
    });

    test('AC-3 a building outside the circle is not shielded though its foundation reaches into the old tile disc; exactly at the radius is out, one lepton inside is in', () => {
        const s = run([
            // centre 4.5 cells away along x: a large building whose edge cells are within 4 cells
            { id: 'bigFar', owner: caster, pos: at(4.5 * L, 0), size: 4 },
            // 3 cells in x and 3 cells in z: inside the old tile disc (ceil(4) cells), 4.24 cells away
            { id: 'diagonal', owner: caster, pos: at(3 * L, 3 * L) },
            { id: 'exact', owner: caster, pos: at(RADIUS * L, 0) },
            { id: 'justInside', owner: caster, pos: at(RADIUS * L - 1, 0) },
        ]);
        expect(s.shielded).toEqual(['justInside']);
    });

    test('AC-3 the radius is an int: a fractional ForceShieldRadius truncates', () => {
        const s = run([
            { id: 'inside', owner: caster, pos: at(3 * L - 50, 0) },
            { id: 'between', owner: caster, pos: at(3 * L + 100, 0) },
        ], undefined, { radius: 3.9 });
        expect(s.shielded).toEqual(['inside']);
    });

    test('AC-4 the distance is three-dimensional: a building on higher ground is outside though inside in 2D', () => {
        const flat = at(3 * L, 0);
        const high = at(3 * L, 0, 3 * L);
        const s = run([
            { id: 'flat', owner: caster, pos: flat },
            { id: 'high', owner: caster, pos: high },
        ]);
        expect(Math.hypot(high.x - centre().x, high.z - centre().z)).toBeLessThan(RADIUS * L);
        expect(s.shielded).toEqual(['flat']);
    });

    test('AC-1 a destroyed or unspawned (limbo) building inside the circle is not shielded', () => {
        const s = run([
            { id: 'live', owner: caster, pos: at(10, 0) },
            { id: 'dead', owner: caster, pos: at(20, 0), destroyed: true },
            { id: 'limbo', owner: ally, pos: at(30, 0), unspawned: true },
        ]);
        expect(s.shielded).toEqual(['live']);
    });

    test('AC-4 on a sloped target cell the centre sits on the slope (CellClass::GetCoords 0x480A30)', () => {
        // rampType 1 rises half a level at the centre; a building level with that floor,
        // one lepton inside the radius, is in. Measured from the cell's flat level it
        // would be about 52 leptons lower and fall outside.
        const tile = { rx: 20, ry: 30, z: 0, rampType: 1 };
        const floor = Coords.tile3dToWorld(20.5, 30.5, 0.5);
        const pos = new Vector3(floor.x + RADIUS * L - 1, floor.y, floor.z);
        const s = run([{ id: 'level', owner: caster, pos }], tile as any);
        expect(s.shielded).toEqual(['level']);
    });

    test('AC-5 target cell (0, 0) at height 0 shields no building', () => {
        const s = run([
            { id: 'own', owner: caster, pos: Coords.tile3dToWorld(0.5, 0.5, 0) },
            { id: 'ally', owner: ally, pos: Coords.tile3dToWorld(1, 1, 0) },
        ], { rx: 0, ry: 0, z: 0 });
        expect(s.shielded).toEqual([]);
        // a non-zero height at (0,0) is a real target
        const s2 = run([{ id: 'own', owner: caster, pos: Coords.tile3dToWorld(0.5, 0.5, 1) }], { rx: 0, ry: 0, z: 1 });
        expect(s2.shielded).toEqual(['own']);
    });

    test('AC-5b target cell (0, 0) at height 0 still blacks the caster out', () => {
        const s = run([{ id: 'own', owner: caster, pos: Coords.tile3dToWorld(0.5, 0.5, 0) }], { rx: 0, ry: 0, z: 0 });
        expect(s.log).toEqual(['blackout:' + BLACKOUT]);
    });

    test('AC-6 the caster blacks out for ForceShieldBlackoutDuration before any building is shielded', () => {
        const s = run([
            { id: 'a', owner: caster, pos: at(0, 0) },
            { id: 'b', owner: ally, pos: at(50, 0) },
        ]);
        expect(s.log[0]).toBe('blackout:' + BLACKOUT);
        expect(s.log.slice(1).sort()).toEqual(['shield:a', 'shield:b']);
    });
});
