import { describe, expect, test } from 'bun:test';
// Game sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { Game } from '@/game/Game';
import { Alliances, AllianceStatus } from '@/game/Alliances';
import { Country } from '@/game/Country';
import { Player } from '@/game/Player';
import { PlayerList } from '@/game/PlayerList';
import { IniFile } from '@/data/IniFile';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { Warhead } from '@/game/Warhead';
import { HouseAngerTrait } from '@/game/trait/HouseAngerTrait';
import { NotifyTick } from '@/game/trait/interface/NotifyTick';
import { NotifyAllianceChange } from '@/game/trait/interface/NotifyAllianceChange';

// Task yr-house-anger-nodes (yr-port 5.4x). Retail keeps, per house, one anger
// node for every other house (HouseClass+0x5604) and an enemy house
// (+0x5600) that HouseClass::UpdateAngerNodes @0x504790 picks from them:
// the first node with the highest positive anger, skipping defeated and
// allied houses. Writers: TechnoClass::ReceiveDamage @0x701900 (Cost x
// damage / Strength), the Expert AI step of HouseClass::AI @0x4FD500,
// MakeAlly @0x4F9B70 and MakeEnemy @0x4F9F90. SPEC-TGT-36..44.

const country = (name: string, multiplayPassive: boolean) => new Country({
    id: name, side: 'GDI', name, multiplay: true, multiplayPassive,
    veteranAircraft: [], veteranInfantry: [], veteranUnits: [], getCountry: () => undefined as any,
});
const PLAYABLE = country('Americans', false);
const NEUTRAL = country('Neutral', true);

interface Seat { name: string; ai?: boolean; neutral?: boolean; observer?: boolean; start?: number }

/**
 * A Game with the real addPlayer, onAllianceChange, PlayerList, Alliances and
 * HouseAngerTrait. The PRNG is a stub that records its calls and answers `roll`.
 */
function makeGame(seats: Seat[], roll = 4) {
    const playerList = new PlayerList();
    const alliances = new Alliances(playerList);
    const trait = new HouseAngerTrait();
    const rolls: Array<[number, number]> = [];
    const game: any = Object.create(Game.prototype);
    game.playerList = playerList;
    game.alliances = alliances;
    game.constructionWorkers = new Map();
    game.createConstructionWorker = () => undefined;
    game.traits = { filter: (iface: any) => (iface === NotifyAllianceChange || iface === NotifyTick ? [trait] : []) };
    game.events = { dispatch: () => undefined };
    game.currentTick = 0;
    game.map = { tiles: {} };
    game.generateRandomInt = (min: number, max: number) => {
        rolls.push([min, max]);
        return roll;
    };
    for (const seat of seats) {
        const player = new Player(seat.name, seat.observer ? undefined : seat.neutral ? NEUTRAL : PLAYABLE,
            seat.observer || seat.neutral ? undefined : seat.start ?? 0);
        player.isAi = !!seat.ai;
        game.addPlayer(player);
    }
    const tick = () => {
        trait[NotifyTick.onTick](game);
        game.currentTick++;
    };
    const ally = (a: Player, b: Player) => {
        const alliance = alliances.setAlliance(a, b, AllianceStatus.Formed);
        game.onAllianceChange(alliance, a, true);
        return alliance;
    };
    const breakAlliance = (initiator: Player, other: Player) => {
        const alliance = alliances.findByPlayers(initiator, other);
        alliances.breakAlliance(initiator, other);
        game.onAllianceChange(alliance, initiator, false);
    };
    const p = (name: string) => playerList.getPlayerByName(name);
    return { game, trait, rolls, tick, ally, breakAlliance, p, alliances };
}

const notAllied = () => false;

// --- the damage writer, TechnoClass::ReceiveDamage @0x701900 ---------------

const ini = new IniFile(`
[GunWH]
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
InfDeath=1
`);
const gun = () => new Warhead(new WarheadRules(ini.getSection('GunWH')) as any);

/** A building (no scatter step) of `owner` with the type's Cost and Strength and `hitPoints` left. */
function building(owner: Player, cost: number, strength: number, hitPoints = strength): any {
    const obj: any = {
        name: 'GAPOWR',
        owner,
        rules: { cost, strength, fraidycat: false, insignificant: false },
        invulnerableTrait: { isActive: () => false },
        isTechno: () => true,
        isUnit: () => false,
        isInfantry: () => false,
        isVehicle: () => false,
        isAircraft: () => false,
        isBuilding: () => true,
        onAttack: () => undefined,
    };
    obj.healthTrait = {
        hitPoints,
        get health() { return (this.hitPoints / strength) * 100; },
        getHitPoints() { return this.hitPoints; },
        inflictDamage(amount: number) { this.hitPoints = Math.max(0, this.hitPoints - amount); },
    };
    return obj;
}

const shooter = (owner: Player) => ({ name: 'MTNK', owner, isDestroyed: false, isTechno: () => true });

function world(alliances: Alliances) {
    return {
        alliances,
        rules: { combatDamage: { playerScatter: false } },
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        destroyObject: () => undefined,
    } as any;
}

describe('the hit adds anger (TechnoClass::ReceiveDamage @0x701900, SPEC-TGT-36)', () => {
    test('AC-1 a hit adds Cost x damage / Strength, chopped', () => {
        const { p, alliances } = makeGame([{ name: 'Victim' }, { name: 'Shooter' }]);
        const victim = building(p('Victim'), 700, 300);
        gun().inflictDamage(90, victim, { obj: shooter(p('Shooter')) } as any, world(alliances));
        // 90 / 300 chops to 0.29999999999999998889..., and 700 x that chops to
        // 209.99999999999997..., which RoundToInt truncates to 209. Round to
        // nearest would give exactly 210.
        expect(700 * (90 / 300)).toBe(210);
        expect(p('Victim').angerToward(p('Shooter'))).toBe(209);
        expect(p('Victim').enemyHouse).toBe(p('Shooter'));
        // The attacker's house is not touched.
        expect(p('Shooter').angerToward(p('Victim'))).toBe(0);
    });

    test('AC-2 a lethal hit counts the remaining hit points', () => {
        const { p, alliances } = makeGame([{ name: 'Victim' }, { name: 'Shooter' }]);
        const victim = building(p('Victim'), 1000, 200, 50);
        gun().inflictDamage(90, victim, { obj: shooter(p('Shooter')) } as any, world(alliances));
        expect(victim.healthTrait.getHitPoints()).toBe(0);
        // 1000 x 50 / 200, not 1000 x 90 / 200 = 450.
        expect(p('Victim').angerToward(p('Shooter'))).toBe(250);
    });

    test('AC-3 damage without an attacker adds no anger', () => {
        const { p, alliances } = makeGame([{ name: 'Victim' }, { name: 'Shooter' }]);
        const victim = building(p('Victim'), 1000, 200);
        gun().inflictDamage(90, victim, { player: p('Shooter') } as any, world(alliances));
        gun().inflictDamage(10, victim, undefined, world(alliances));
        expect(victim.healthTrait.getHitPoints()).toBe(100);
        expect(p('Victim').angerToward(p('Shooter'))).toBe(0);
        expect(p('Victim').enemyHouse).toBeUndefined();
    });
});

// --- the pick, HouseClass::UpdateAngerNodes @0x504790 ----------------------

describe('the enemy pick (HouseClass::UpdateAngerNodes @0x504790, SPEC-TGT-38)', () => {
    test('AC-4 ties keep the first node', () => {
        const { p } = makeGame([{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
        const a = p('A');
        a.updateAnger(5, p('C'), notAllied);
        a.updateAnger(5, p('B'), notAllied);
        // B comes before C in A's nodes, so B keeps the tie.
        expect(a.enemyHouse).toBe(p('B'));
        a.updateAnger(1, p('C'), notAllied);
        expect(a.enemyHouse).toBe(p('C'));
    });

    test('AC-5 allied and defeated houses are never the enemy', () => {
        const { p } = makeGame([{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }]);
        const a = p('A');
        a.updateAnger(9, p('B'), notAllied);
        a.updateAnger(7, p('C'), notAllied);
        a.updateAnger(1, p('D'), notAllied);
        expect(a.enemyHouse).toBe(p('B'));
        p('B').defeated = true;
        const alliedToC = (other: Player) => other === p('C');
        a.updateAnger(0, p('B'), alliedToC);
        expect(a.enemyHouse).toBe(p('D'));
        // The anger itself stays.
        expect(a.angerToward(p('B'))).toBe(9);
        expect(a.angerToward(p('C'))).toBe(7);
    });

    test('AC-6 no positive anger means no enemy', () => {
        const { p } = makeGame([{ name: 'A' }, { name: 'B' }]);
        const a = p('A');
        a.updateAnger(3, p('B'), notAllied);
        expect(a.enemyHouse).toBe(p('B'));
        a.updateAnger(-3, p('B'), notAllied);
        expect(a.angerToward(p('B'))).toBe(0);
        expect(a.enemyHouse).toBeUndefined();
        a.updateAnger(-2, p('B'), notAllied);
        expect(a.enemyHouse).toBeUndefined();
    });

    test('AC-7 nodes follow creation order', () => {
        const { p } = makeGame([
            { name: 'H' }, { name: 'Obs', observer: true }, { name: 'A1', ai: true }, { name: 'A2', ai: true },
            { name: 'N', neutral: true },
        ]);
        const names = (player: Player) => player.angerNodes.map(node => node.house.name);
        expect(names(p('H'))).toEqual(['A1', 'A2', 'N']);
        expect(names(p('A1'))).toEqual(['H', 'A2', 'N']);
        expect(names(p('A2'))).toEqual(['H', 'A1', 'N']);
        expect(names(p('N'))).toEqual(['H', 'A1', 'A2']);
        expect(names(p('Obs'))).toEqual([]);
        expect(p('A2').angerNodes.every(node => node.anger === 0)).toBe(true);
    });

    test('AC-16 anger is part of the house hash', () => {
        const { p } = makeGame([{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
        const a = p('A');
        const before = a.getHash();
        a.updateAnger(2, p('C'), notAllied);
        expect(a.getHash()).not.toBe(before);
        // Same enemy, more anger: the anger itself is hashed.
        const twoAtC = a.getHash();
        a.updateAnger(1, p('C'), notAllied);
        expect(a.enemyHouse).toBe(p('C'));
        expect(a.getHash()).not.toBe(twoAtC);
        a.updateAnger(-1, p('C'), notAllied);
        // Same anger, other enemy: the enemy is hashed too.
        a.updateAnger(2, p('B'), notAllied);
        // B and C tie at 2; B is first in node order.
        expect(a.enemyHouse).toBe(p('B'));
        const enemyB = a.getHash();
        a.enemyHouse = p('C');
        expect(a.getHash()).not.toBe(enemyB);
    });
});

// --- the Expert AI step, HouseClass::AI @0x4FD500 --------------------------

describe('the AI step (HouseClass::AI @0x4FD500, SPEC-TGT-39..42)', () => {
    test('AC-8 the AI seeds anger toward the nearest house: every retail distance is 0, so the first eligible one', () => {
        // Start cells far apart: the human sits farthest from the bot and still
        // gets the 1, because 0x4FD500 measures this house's centre against itself.
        const { p, tick, ally } = makeGame([
            { name: 'N', neutral: true }, { name: 'H', start: 7 }, { name: 'A1', ai: true, start: 0 },
            { name: 'A2', ai: true, start: 1 },
        ]);
        ally(p('A2'), p('H'));
        tick();
        // A1: N is passive (neutral), so H is the first eligible house.
        expect(p('A1').angerToward(p('H'))).toBe(1);
        expect(p('A1').angerToward(p('A2'))).toBe(0);
        expect(p('A1').enemyHouse).toBe(p('H'));
        // A2: H is first and allied; it gets the 1 but never becomes the enemy.
        expect(p('A2').angerToward(p('H'))).toBe(1);
        expect(p('A2').enemyHouse).toBeUndefined();
        expect(p('N').angerNodes.every(node => node.anger === 0)).toBe(true);
    });

    test('AC-8 a defeated house is passed over', () => {
        const { p, tick } = makeGame([{ name: 'H' }, { name: 'A1', ai: true }, { name: 'A2', ai: true }]);
        p('H').defeated = true;
        tick();
        expect(p('A1').angerToward(p('H'))).toBe(0);
        expect(p('A1').angerToward(p('A2'))).toBe(1);
        expect(p('A1').enemyHouse).toBe(p('A2'));
    });

    test('AC-9 cadence draws one synced roll', () => {
        const { p, tick, rolls, game } = makeGame([{ name: 'H' }, { name: 'A1', ai: true }], 4);
        tick();
        expect(rolls).toEqual([[1, 7]]);
        // While A1 has an enemy the seed step does nothing; clear it to count steps.
        const steps: number[] = [];
        for (let i = 1; i <= 220; i++) {
            const before = p('A1').angerToward(p('H'));
            p('A1').enemyHouse = undefined;
            const now = game.currentTick;
            tick();
            if (p('A1').angerToward(p('H')) !== before) steps.push(now);
        }
        // First step at tick 0, then 105 + 4 frames apart.
        expect(steps).toEqual([109, 218]);
        expect(rolls).toEqual([[1, 7], [1, 7], [1, 7]]);
    });

    test('AC-10 a human house has no AI tick', () => {
        const { p, tick, rolls } = makeGame([{ name: 'H' }, { name: 'H2' }, { name: 'N', neutral: true }]);
        for (let i = 0; i < 300; i++) tick();
        expect(rolls).toEqual([]);
        expect(p('H').angerToward(p('H2'))).toBe(0);
        expect(p('H').enemyHouse).toBeUndefined();
    });

    test('AC-11 a defeated enemy is dropped', () => {
        const { p, tick } = makeGame([{ name: 'H' }, { name: 'H2' }, { name: 'A1', ai: true }]);
        const a1 = p('A1');
        a1.updateAnger(5, p('H'), notAllied);
        a1.updateAnger(3, p('H2'), notAllied);
        expect(a1.enemyHouse).toBe(p('H'));
        p('H').defeated = true;
        tick();
        expect(a1.angerToward(p('H'))).toBe(0);
        expect(a1.enemyHouse).toBeUndefined();
        // The other anger stays, and the next step re-picks from it.
        expect(a1.angerToward(p('H2'))).toBe(3);
    });
});

// --- MakeAlly @0x4F9B70 and MakeEnemy @0x4F9F90 ----------------------------

describe('alliances (MakeAlly @0x4F9B70, MakeEnemy @0x4F9F90, SPEC-TGT-43/44)', () => {
    test('AC-12 allying clears anger', () => {
        const { p, ally } = makeGame([{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
        p('A').updateAnger(8, p('B'), notAllied);
        p('A').updateAnger(2, p('C'), notAllied);
        p('B').updateAnger(4, p('A'), notAllied);
        ally(p('A'), p('B'));
        expect(p('A').angerToward(p('B'))).toBe(0);
        expect(p('B').angerToward(p('A'))).toBe(0);
        // A re-picks among the rest; B has no one left.
        expect(p('A').enemyHouse).toBe(p('C'));
        expect(p('B').enemyHouse).toBeUndefined();
    });

    test('AC-13 breaking an alliance adds 1', () => {
        const { p, ally, breakAlliance } = makeGame([{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
        ally(p('A'), p('B'));
        p('A').updateAnger(1, p('C'), (o: Player) => o === p('B'));
        p('B').updateAnger(1, p('C'), (o: Player) => o === p('A'));
        breakAlliance(p('A'), p('B'));
        // The initiator adds 1 while its bit is still set, so its pick skips B.
        expect(p('A').angerToward(p('B'))).toBe(1);
        expect(p('A').enemyHouse).toBe(p('C'));
        // The other side adds nothing and re-picks.
        expect(p('B').angerToward(p('A'))).toBe(0);
        expect(p('B').enemyHouse).toBe(p('C'));
    });

    test('AC-13 the initiator does not take the former ally as enemy in that pick, even with the most anger', () => {
        const { p, ally, breakAlliance } = makeGame([{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
        ally(p('A'), p('B'));
        breakAlliance(p('A'), p('B'));
        expect(p('A').angerToward(p('B'))).toBe(1);
        expect(p('A').enemyHouse).toBeUndefined();
        // The next pick no longer counts B as an ally.
        p('A').updateAnger(0, p('B'), notAllied);
        expect(p('A').enemyHouse).toBe(p('B'));
    });
});

describe('the AI step for a house without a start location (scenario-load AC-8)', () => {
    test('a campaign AI house (startLocation undefined) skips the seed step and does not throw', () => {
        const { p, tick, game } = makeGame([{ name: 'H' }, { name: 'A1', ai: true }, { name: 'A2', ai: true }]);
        // A campaign house is made with no start location (GameFactory.createCampaignHouses).
        (p('A1') as any).startLocation = undefined;
        expect(() => tick()).not.toThrow();
        expect(p('A1').angerNodes.every(node => node.anger === 0)).toBe(true);
        expect(p('A1').enemyHouse).toBeUndefined();
        // The skirmish bot beside it still seeds (the step runs for a house with a start).
        expect(p('A2').angerToward(p('H'))).toBe(1);
        expect(game.currentTick).toBe(1);
    });
});
