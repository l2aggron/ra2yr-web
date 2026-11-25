import { describe, expect, test } from 'bun:test';
// Warhead -> GameObject sits in an import cycle with the trait registry;
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { Warhead } from '@/game/Warhead';
import { Infantry } from '@/game/gameobject/Infantry';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { SequenceType } from '@/game/art/SequenceType';
import { HealthLevel } from '@/game/gameobject/unit/HealthLevel';
import { readMissionControls } from '@/game/rules/MissionControlRules';

// Task 5.5cc yr-prone-from-panic-counter. Retail InfantryClass::ProcessIdleDeploy
// 0x5200B0 (gamemd.exe.asm:511019-511106), called every frame from
// InfantryClass::Update: WHEN the panic counter (+0x6D4) is above 0 on entry,
// it drops by one (not for a Fearless type), then a prone (+0x6DB) infantryman
// below 50 gets sequence 7 (Up), and a standing one at 50 or more gets
// sequence 5 (Down) - a human house only while its NavCom is empty and its
// locomotor stands, a Fraidycat never. The sequence setter 0x51D6F0 refuses
// Down without Crawls (+0xEBD) or without Down frames in the art
// (asm:506712-506752). A move order stands a human-house infantryman up
// (asm:502384-502407); here that is a tick rule on MoveTrait.isIdle (F2).

const missionControls = readMissionControls(new IniFile(`
[Attack]
Rate=.016
Scatter=no

[Move]
Rate=.016
`));

const RULES_INI = `
[GunWH]
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
InfDeath=1
ProneDamage=50%
`;
const gun = () => new Warhead(new WarheadRules(new IniFile(RULES_INI).getSection('GunWH')) as any);

const centre = (rx: number, ry: number) => ({ x: rx * 256 + 128, y: ry * 256 + 128 });

function grid(size = 20) {
    const rows: any[][] = [];
    for (let ry = 0; ry < size; ry++) {
        rows.push([]);
        for (let rx = 0; rx < size; rx++) {
            rows[ry].push({ rx, ry, z: 0, rampType: 0 });
        }
    }
    return { getByMapCoords: (rx: number, ry: number) => rows[ry]?.[rx] };
}

function fakeGame() {
    const tiles = grid();
    const game: any = {
        rules: { combatDamage: { playerScatter: false }, missionControl: (mission: number) => (missionControls as any)[mission] },
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        destroyObject: () => undefined,
        generateRandomInt: () => 2,
        map: {
            tiles,
            mapBounds: { isWithinBounds: () => true },
            tileOccupation: { getBridgeOnTile: () => undefined },
            terrain: { findObstacles: () => [] },
        },
    };
    return game;
}

interface SoldierOpts {
    house?: 'ai' | 'human';
    fraidycat?: boolean;
    fearless?: boolean;
    crawls?: boolean;
    downFrames?: number;
    moving?: boolean;
}

/**
 * A real Infantry from Infantry.factory (its stance getter and every trait the
 * factory adds), with the surroundings Warhead.inflictDamage reads stubbed the
 * way FraidycatReceiveDamage.test.ts stubs them. `motion.moving` drives
 * MoveTrait.isIdle / isMoving.
 */
function soldier(game: any, o: SoldierOpts = {}) {
    const rules = {
        name: 'E1',
        fraidycat: !!o.fraidycat,
        fearless: !!o.fearless,
        insignificant: false,
        armor: 'none',
        speed: 4,
    };
    const owner = { isAi: (o.house ?? 'ai') === 'ai', isNeutral: false, isCombatant: () => true };
    const unit: any = Infantry.factory('E1', rules as any, owner as any, {} as any);
    unit.owner = owner;
    const downFrames = o.downFrames ?? 2;
    unit.art = {
        crawls: o.crawls ?? true,
        sequences: new Map(downFrames > 0
            ? [[SequenceType.Down, { type: SequenceType.Down, startFrame: 0, frameCount: downFrames, facingMult: 2 }]]
            : []),
    };
    const at = centre(10, 10);
    unit.position = { worldPosition: { x: at.x, y: 0, z: at.y }, tile: game.map.tiles.getByMapCoords(10, 10), tileElevation: 0 };
    unit.invulnerableTrait = { isActive: () => false };
    unit.attackTrait = { isAnsweringHit: () => false, setDisabled: () => undefined };
    unit.veteranTrait = { hasVeteranAbility: () => false, getVeteranArmorMultiplier: () => 1 };
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    unit.healthTrait = {
        hitPoints: 100,
        health: 100,
        getHitPoints() { return this.hitPoints; },
        getMaxHitPoints: () => 100,
        get level() {
            return this.health > 50 ? HealthLevel.Green : this.health > 25 ? HealthLevel.Yellow : HealthLevel.Red;
        },
        inflictDamage(amount: number) {
            this.hitPoints = Math.max(0, this.hitPoints - amount);
            this.health = this.hitPoints;
        },
    };
    unit.motion = { moving: !!o.moving };
    unit.moveTrait.isIdle = () => !unit.motion.moving;
    unit.moveTrait.isMoving = () => unit.motion.moving;
    return unit;
}

/** An attacker object 4 tiles due east, the way a landed shot credits it. */
function eastAttacker() {
    const at = centre(14, 10);
    return {
        obj: { name: 'MTNK', isTechno: () => true, isDestroyed: false, owner: { name: 'p' }, position: { worldPosition: { x: at.x, y: 0, z: at.y } } },
        player: { name: 'p' },
    };
}

function hit(game: any, unit: any, weaponInfo: any = eastAttacker(), damage = 10) {
    gun().inflictDamage(damage, unit, weaponInfo, game);
}

/** One sim tick of every trait the factory gave the unit, except movement and the idle action. */
function tick(game: any, unit: any) {
    for (const trait of unit.traits.getAll()) {
        if (trait !== unit.moveTrait && trait !== unit.idleActionTrait) {
            trait[NotifyTick.onTick]?.(unit, game);
        }
    }
}

const isProne = (unit: any) => unit.stance === StanceType.Prone;

describe('prone from the panic counter, 0x5200B0', () => {
    test('AC-1: one attacker hit (0 -> 100) puts an idle AI E1 prone on each of the next 50 ticks', () => {
        const game = fakeGame();
        const unit = soldier(game);
        hit(game, unit);
        expect(unit.panicTrait.frames).toBe(100);
        const prone: boolean[] = [];
        for (let i = 0; i < 50; i++) {
            tick(game, unit);
            prone.push(isProne(unit));
        }
        expect(prone).toEqual(new Array(50).fill(true));
        expect(unit.panicTrait.frames).toBe(50);
    });

    test('AC-2: the tick that lowers the counter below 50 stands it up', () => {
        const game = fakeGame();
        const unit = soldier(game);
        hit(game, unit);
        for (let i = 0; i < 50; i++) {
            tick(game, unit);
        }
        expect([unit.panicTrait.frames, isProne(unit)]).toEqual([50, true]);
        tick(game, unit);
        expect([unit.panicTrait.frames, isProne(unit)]).toEqual([49, false]);
        for (let i = 0; i < 60; i++) {
            tick(game, unit);
            expect(isProne(unit)).toBe(false);
        }
    });

    test('AC-3: a hit that leaves the counter below 50 keeps it standing', () => {
        const game = fakeGame();
        const unit = soldier(game);
        // No attacker, green health: +12.
        hit(game, unit, null, 1);
        expect(unit.panicTrait.frames).toBe(12);
        expect(isProne(unit)).toBe(false);
        for (let i = 0; i < 15; i++) {
            tick(game, unit);
            expect([i, isProne(unit)]).toEqual([i, false]);
        }
    });

    test('AC-4: a moving AI-house E1 at 50 or more goes prone', () => {
        const game = fakeGame();
        const unit = soldier(game, { moving: true });
        hit(game, unit);
        expect(unit.panicTrait.frames).toBe(100);
        tick(game, unit);
        expect(isProne(unit)).toBe(true);
    });

    test('AC-5: a human-house E1 at 50 or more stays standing while it is not move-idle', () => {
        const game = fakeGame();
        const unit = soldier(game, { house: 'human', moving: true });
        hit(game, unit);
        expect(unit.panicTrait.frames).toBe(100);
        for (let i = 0; i < 10; i++) {
            tick(game, unit);
            expect([i, isProne(unit)]).toEqual([i, false]);
        }
        // Control: the same E1 goes prone on the first tick it stands.
        unit.motion.moving = false;
        tick(game, unit);
        expect(isProne(unit)).toBe(true);
    });

    test('AC-6: a prone human-house E1 that leaves move-idle stands up within one tick', () => {
        const game = fakeGame();
        const unit = soldier(game, { house: 'human' });
        hit(game, unit);
        tick(game, unit);
        expect(isProne(unit)).toBe(true);
        unit.motion.moving = true;
        tick(game, unit);
        expect([unit.panicTrait.frames, isProne(unit)]).toEqual([98, false]);
        // An AI-house E1 under the same order stays down.
        const ai = soldier(game);
        hit(game, ai);
        tick(game, ai);
        ai.motion.moving = true;
        tick(game, ai);
        expect(isProne(ai)).toBe(true);
    });

    test('AC-7: a Fraidycat=yes type stays standing at any counter', () => {
        const game = fakeGame();
        for (const frames of [50, 100, 300]) {
            const unit = soldier(game, { fraidycat: true });
            unit.panicTrait.frames = frames;
            tick(game, unit);
            expect([frames, isProne(unit)]).toEqual([frames, false]);
        }
        const hitOne = soldier(game, { fraidycat: true });
        hit(game, hitOne);
        expect(hitOne.panicTrait.frames).toBe(300);
        expect(isProne(hitOne)).toBe(false);
        tick(game, hitOne);
        expect(isProne(hitOne)).toBe(false);
    });

    test('AC-8: Crawls=no keeps it standing at any counter', () => {
        const game = fakeGame();
        const unit = soldier(game, { crawls: false });
        hit(game, unit);
        expect(isProne(unit)).toBe(false);
        for (const frames of [50, 100, 300]) {
            unit.panicTrait.frames = frames;
            tick(game, unit);
            expect([frames, isProne(unit)]).toEqual([frames, false]);
        }
    });

    test('AC-9: an art with no Down frames keeps it standing at any counter', () => {
        const game = fakeGame();
        for (const downFrames of [0, -1]) {
            const unit = soldier(game, { downFrames });
            if (downFrames < 0) {
                // A Down entry with zero frames: retail reads CountFrames (+4) and refuses on 0.
                unit.art.sequences.set(SequenceType.Down, { type: SequenceType.Down, startFrame: 0, frameCount: 0, facingMult: 0 });
            }
            hit(game, unit);
            expect(isProne(unit)).toBe(false);
            for (const frames of [50, 100, 300]) {
                unit.panicTrait.frames = frames;
                tick(game, unit);
                expect([downFrames, frames, isProne(unit)]).toEqual([downFrames, frames, false]);
            }
        }
    });

    test('AC-10: a Deployed E1 does not go prone, and deploying clears prone', () => {
        const game = fakeGame();
        const deployed = soldier(game);
        deployed.stance = StanceType.Deployed;
        deployed.panicTrait.frames = 100;
        tick(game, deployed);
        expect(deployed.stance).toBe(StanceType.Deployed);
        expect(deployed.panicTrait.prone).toBe(false);

        const unit = soldier(game);
        unit.panicTrait.frames = 100;
        tick(game, unit);
        expect(isProne(unit)).toBe(true);
        unit.stance = StanceType.Deployed;
        expect(unit.panicTrait.prone).toBe(false);
        tick(game, unit);
        expect(unit.stance).toBe(StanceType.Deployed);
        expect(unit.panicTrait.prone).toBe(false);
        // Undeployed again with the counter still at 50 or more: down again.
        unit.stance = StanceType.None;
        tick(game, unit);
        expect(isProne(unit)).toBe(true);
    });

    test('AC-11: the warhead applies ProneDamage to an infantryman the counter put prone', () => {
        const game = fakeGame();
        const unit = soldier(game);
        expect(gun().computeDamage(100, unit, game)).toBe(100);
        unit.panicTrait.frames = 100;
        tick(game, unit);
        expect(isProne(unit)).toBe(true);
        expect(gun().computeDamage(100, unit, game)).toBe(50);
        // Standing again below 50: full damage.
        unit.panicTrait.frames = 50;
        tick(game, unit);
        expect(isProne(unit)).toBe(false);
        expect(gun().computeDamage(100, unit, game)).toBe(100);
    });

    test('the tick keeps the 0x5200B0 decrement: Fearless holds the counter and still goes prone', () => {
        const game = fakeGame();
        const unit = soldier(game, { fearless: true });
        unit.panicTrait.frames = 60;
        tick(game, unit);
        expect([unit.panicTrait.frames, isProne(unit)]).toEqual([60, true]);
        const plain = soldier(game);
        plain.panicTrait.frames = 60;
        tick(game, plain);
        expect([plain.panicTrait.frames, isProne(plain)]).toEqual([59, true]);
    });

    test('a paradropping E1 does not go prone', () => {
        const game = fakeGame();
        const unit = soldier(game);
        unit.stance = StanceType.Paradrop;
        unit.panicTrait.frames = 100;
        tick(game, unit);
        expect(unit.panicTrait.prone).toBe(false);
        expect(unit.stance).toBe(StanceType.Paradrop);
    });
});
