// map-houses 1.2b: a map house's `Allies=` allies the reading house to the
// named one, in one direction only (SPEC-HSCN-7; kflow/wiki/map-houses-research.md
// Q2). Retail HouseClass::MakeAlly 0x4F9B70 sets one bit in the calling house
// (c:211316), and every IsAlliedWith form 0x4F9A10..0x4F9AF0 reads the bitfield
// of the house it is called on (c:211205-211281). The targeting sites call it
// on the attacker's house (EvaluateObject c:628980, GreatestThreat c:629690);
// the sight reveal 0x6FB170 calls it on the unit owner with the player house
// as the argument (c:631127-631129, c:631149-631151).
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { huntFixture } from './huntFixture';
import { describe, expect, test } from 'bun:test';
import { Alliances, AllianceStatus } from '@/game/Alliances';
import { Country } from '@/game/Country';
import { Game } from '@/game/Game';
import { Player } from '@/game/Player';
import { PlayerList } from '@/game/PlayerList';
import { WeaponTargeting } from '@/game/WeaponTargeting';
import { WeaponType } from '@/game/WeaponType';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { VhpScan } from '@/game/type/VhpScan';
import { LandTargeting } from '@/game/type/LandTargeting';
import { Vector2 } from '@/game/math/Vector2';
import { loadHeadlessEngine, locateGameRes, type HeadlessEngine } from '@/test/support/headlessGame';
import { campaignGame, campaignMap } from '@/test/support/campaignMap';
import { revealedFor, shroudTraitFor } from '@/test/support/shroudSpy';

const TIMEOUT_MS = 120_000;
const SEED_GAME_ID = 'one-way-alliance';
const SEED_TIMESTAMP = 1_765_670_400_000;

const playable = new Country({
    id: 'Americans', side: 'GDI', name: 'Americans', multiplay: true, multiplayPassive: false,
    veteranAircraft: [], veteranInfantry: [], veteranUnits: [], getCountry: () => undefined as any,
});

/** `names.length` combatant houses on one player list, with their alliances. */
function houses(...names: string[]) {
    const playerList = new PlayerList();
    const list = names.map((name) => {
        const player = new Player(name, playable);
        playerList.addPlayer(player);
        return player;
    });
    return { playerList, alliances: new Alliances(playerList), list };
}

// ---------------------------------------------------------------------------
// B-AC-1..5: `Allies=` read through GameFactory.createCampaignHouses.

const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[OneWayAlliance] gameres-export not found; campaign tests skipped. Searched: ${gameRes.searched.join(', ')}`);
}
let engine: Promise<HeadlessEngine> | undefined;
const getEngine = () => (engine ??= loadHeadlessEngine(gameRes.dir!));

/** A campaign on `houseLines` ([Houses] and the house sections), played as `player`. */
async function campaignOf(houseLines: string[], player: string) {
    const loaded = await getEngine();
    return campaignGame(campaignMap(loaded, `Player=${player}`, houseLines.join('\n')), player, SEED_GAME_ID, SEED_TIMESTAMP);
}

/** all01umd's pair: Americans names Neutral, Neutral names only itself. */
const ALL01_HOUSES = [
    '[Houses]', '0=Americans', '1=Neutral', '2=Russians', '3=Germans',
    '[Americans]', 'Country=Americans', 'PlayerControl=yes', 'Allies=Americans,Neutral',
    '[Neutral]', 'Country=Neutral', 'Allies=Neutral',
    // Russians and Germans name each other.
    '[Russians]', 'Country=Russians', 'Allies=Russians,Germans',
    '[Germans]', 'Country=Germans', 'Allies=Germans,Russians',
];

describe.skipIf(!gameRes.dir)('Allies= at campaign load (real rules, xeb5.map with synthetic houses)', () => {
    test('Allies= sets the reader\'s edge', async () => {
        const game = await campaignOf(ALL01_HOUSES, 'Americans');
        const house = (name: string) => game.getPlayerByName(name);
        // B-AC-1: MakeAlly sets the bit in the calling house (c:211316).
        expect(game.alliances.isAlliedWith(house('Americans'), house('Neutral'))).toBe(true);
    }, TIMEOUT_MS);

    test('Allies= is one-way', async () => {
        const game = await campaignOf(ALL01_HOUSES, 'Americans');
        const house = (name: string) => game.getPlayerByName(name);
        // B-AC-2: no line of MakeAlly writes the other house's bitfield.
        expect(game.alliances.isAlliedWith(house('Neutral'), house('Americans'))).toBe(false);
        // The mutual query stays false for a one-way edge.
        expect(game.alliances.areAllied(house('Americans'), house('Neutral'))).toBe(false);
    }, TIMEOUT_MS);

    test('mutual Allies= is a formed pair', async () => {
        const game = await campaignOf(ALL01_HOUSES, 'Americans');
        const house = (name: string) => game.getPlayerByName(name);
        // B-AC-3: two sections that name each other set both bits.
        expect(game.alliances.areAllied(house('Russians'), house('Germans'))).toBe(true);
        expect(game.alliances.isAlliedWith(house('Russians'), house('Germans'))).toBe(true);
        expect(game.alliances.isAlliedWith(house('Germans'), house('Russians'))).toBe(true);
        expect(game.alliances.getAllies(house('Russians'))).toEqual([house('Germans')]);
    }, TIMEOUT_MS);

    test('self name is a no-op', async () => {
        const game = await campaignOf(ALL01_HOUSES, 'Americans');
        const house = (name: string) => game.getPlayerByName(name);
        // B-AC-4: CanAlly 0x501540 refuses the house itself (asm:457519-457535).
        expect(game.alliances.getAlliesOf(house('Neutral'))).toEqual([]);
        expect(game.alliances.getHousesAlliedTo(house('Neutral'))).toEqual([house('Americans')]);
        expect(game.alliances.getAlliesOf(house('Americans'))).toEqual([house('Neutral')]);
        expect(game.alliances.getAllies(house('Americans'))).toEqual([]);
    }, TIMEOUT_MS);

    test('unknown name targets house 31', async () => {
        // B-AC-5: the name lookup returns -1, used as a shift count with no
        // check; x86 `shl` masks it to 31 (asm:198613-198627).
        const many = Array.from({ length: 32 }, (_, i) => `House${i}`);
        const lines = ['[Houses]', ...many.map((name, i) => `${i}=${name}`),
            ...many.flatMap((name, i) => [`[${name}]`, 'Country=Americans', ...(i === 0 ? ['Allies=House0,NoSuchHouse'] : [])])];
        const big = await campaignOf(lines, 'House0');
        const first = big.getPlayerByName('House0');
        const last = big.getAllPlayers()[31];
        expect(last.name).toBe('House31');
        expect(big.alliances.isAlliedWith(first, last)).toBe(true);
        expect(big.alliances.getAlliesOf(first)).toEqual([last]);
        // With fewer than 32 houses the bit names no house.
        const small = await campaignOf(['[Houses]', '0=Americans', '1=Russians',
            '[Americans]', 'Country=Americans', 'Allies=NoSuchHouse', '[Russians]', 'Country=Russians'], 'Americans');
        for (const player of small.getAllPlayers()) {
            expect(small.alliances.getAlliesOf(player)).toEqual([]);
        }
    }, TIMEOUT_MS);
});

// ---------------------------------------------------------------------------
// B-AC-15, B-AC-16: the alliance hash.

describe('alliance hash', () => {
    test('MP hash unchanged', () => {
        // B-AC-15: captured on master 78768a27 before 1.2b touched Alliances.ts.
        const { alliances, list: [a, b, c, d, e] } = houses('A', 'B', 'C', 'D', 'E');
        alliances.setAlliance(a, b, AllianceStatus.Formed);
        alliances.setAlliance(c, d, AllianceStatus.Formed);
        alliances.setAlliance(e, a, AllianceStatus.Requested);
        expect(alliances.getHash()).toBe(868100467);
        expect(houses('A').alliances.getHash()).toBe(2166136261);
    });

    test('hash covers direction', () => {
        // B-AC-16: A->B and B->A are different states for the sync check.
        const forward = houses('A', 'B', 'C');
        forward.alliances.makeAlly(forward.list[0], forward.list[1]);
        const reverse = houses('A', 'B', 'C');
        reverse.alliances.makeAlly(reverse.list[1], reverse.list[0]);
        expect(forward.alliances.getHash()).not.toBe(reverse.alliances.getHash());
        expect(forward.alliances.getHash()).not.toBe(houses('A', 'B', 'C').alliances.getHash());
    });
});

// ---------------------------------------------------------------------------
// B-AC-6..9: the attacker's house decides (GreatestThreat 0x6F8DF0, EvaluateObject 0x6F7CA0).

const LEPTONS = 256;
const worldPos = (x: number, y: number) => ({
    x, y, z: 0,
    distanceTo(other: any) {
        return Math.hypot(this.x - other.x, this.y - other.y, this.z - other.z);
    },
});

/** A ground vehicle of `owner` on tile (rx, ry). */
function techno(owner: any, rx: number, ry: number): any {
    return {
        name: 'MTNK',
        owner,
        tile: { rx, ry, z: 0 },
        zone: ZoneType.Ground,
        position: { tileElevation: 0, worldPosition: worldPos(rx * LEPTONS, ry * LEPTONS) },
        rules: {
            civilian: false, insignificant: false, threatPosed: 10, specialThreatValue: 0,
            harvester: false, armor: undefined, vhpScan: VhpScan.None, distributedFire: false, deployFire: false,
            landTargeting: LandTargeting.LandOk, navalTargeting: 0,
            threatCoefficients: {
                targetEffectiveness: 0, targetSpecialThreat: 1, myEffectiveness: 0, targetStrength: 0, targetDistance: -1,
            },
        },
        healthTrait: { health: 100, maxHitPoints: 100, getHitPoints: () => 100, getProjectedHitPoints: () => 100 },
        primaryWeapon: undefined,
        secondaryWeapon: undefined,
        getFoundation: () => ({ width: 1, height: 1 }),
        isUnit: () => true, isBuilding: () => false, isInfantry: () => false, isVehicle: () => true,
        isAircraft: () => false, isTechno: () => true, isOverlay: () => false,
    };
}

/** A hunter whose weapon takes any target, so only the scan's own house filter can pass one over. */
function hunter(owner: any): any {
    const unit = techno(owner, 0, 0);
    unit.primaryWeapon = {
        range: 5,
        minRange: 0,
        rules: { neverUse: false, drainWeapon: false, cellRangefinding: false, range: 5 },
        warhead: { rules: { verses: new Map() } },
        targeting: { canTarget: () => true },
    };
    return unit;
}

/** A real Game (its alliance queries) over `alliances` and a map holding `objects`. */
function gameOver(alliances: Alliances, objects: any[]): any {
    const game: any = Object.create(Game.prototype);
    game.alliances = alliances;
    game.isValidTarget = () => true;
    game.map = {
        technosByTile: {
            queryRange: (box: any) => objects.filter((o) => box.containsPoint(new Vector2(o.tile.rx, o.tile.ry))),
        },
    };
    game.rules = { general: { paradrop: { paradropPlane: 'PDPLANE' } } };
    return game;
}

const tileOccupation: any = { calculateTilesForGameObject: (tile: any) => [tile], getBridgeOnTile: () => undefined };
const huntScan = (game: any, unit: any) => {
    const attack = new AttackTrait({} as any, tileOccupation);
    const objects = game.map.technosByTile.queryRange({ containsPoint: () => true });
    return attack.findGreatestThreat(unit, huntFixture(game, unit, objects, attack));
};

/** A -> B one way; C is nobody's ally. */
function oneWayAB() {
    const { alliances, list: [a, b, c] } = houses('A', 'B', 'C');
    alliances.makeAlly(a, b);
    return { alliances, a, b, c };
}

describe('threat scan with a one-way edge', () => {
    test('A\'s hunter skips B', () => {
        // B-AC-6: scanner->Owner->IsAlliedWith(object) (c:629690) is true for A -> B.
        const { alliances, a, b, c } = oneWayAB();
        const scanner = hunter(a);
        const bUnit = techno(b, 1, 0);
        const cUnit = techno(c, 12, 0);
        expect(huntScan(gameOver(alliances, [scanner, bUnit, cUnit]), scanner).target).toBe(cUnit);
        expect(huntScan(gameOver(alliances, [scanner, bUnit]), scanner).target).toBeUndefined();
    });

    test('B\'s hunter takes A', () => {
        // B-AC-7: B->IsAlliedWith(A) is false, so A is a target for B.
        const { alliances, a, b } = oneWayAB();
        const scanner = hunter(b);
        const aUnit = techno(a, 1, 0);
        expect(huntScan(gameOver(alliances, [scanner, aUnit]), scanner).target).toBe(aUnit);
    });
});

function weaponOf(firer: any): WeaponTargeting {
    return new WeaponTargeting(
        WeaponType.Primary,
        { isAntiGround: true, isAntiAir: false } as any,
        { damage: 50 } as any,
        {} as any,
        firer,
        { prism: { type: 'ATESLA' } },
    );
}

describe('weapon target check with a one-way edge', () => {
    test('A\'s weapon refuses B', () => {
        // B-AC-8: attacker->Owner->IsAlliedWith(targetObject) (EvaluateObject c:628980).
        const { alliances, a, b } = oneWayAB();
        const firer = techno(a, 0, 0);
        const target = techno(b, 1, 0);
        const game = gameOver(alliances, [firer, target]);
        expect(weaponOf(firer).canTarget(target, undefined, game, false, false)).toBe(false);
        // Force-fire still takes it.
        expect(weaponOf(firer).canTarget(target, undefined, game, true, false)).toBe(true);
    });

    test('B\'s weapon accepts A', () => {
        // B-AC-9: B->IsAlliedWith(A) is false.
        const { alliances, a, b } = oneWayAB();
        const firer = techno(b, 0, 0);
        const target = techno(a, 1, 0);
        expect(weaponOf(firer).canTarget(target, undefined, gameOver(alliances, [firer, target]), false, false)).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// B-AC-10, B-AC-11: sight reveal 0x6FB170 tests Owner->IsAlliedWith(Player)
// (c:631127-631129): an edge from the unit's owner to the player reveals.

describe('sight with a one-way edge', () => {
    test('owner-to-player edge reveals', () => {
        // B-AC-10: B -> player, a B unit spawns: the player's shroud is revealed.
        const { alliances, list: [player, b] } = houses('Player', 'B');
        alliances.makeAlly(b, player);
        const { trait, init, spawn } = shroudTraitFor(alliances, [player, b]);
        init();
        const unit = techno(b, 1, 1);
        expect(revealedFor(trait, [player, b], () => spawn(unit), unit)).toEqual([b, player]);
    });

    test('player-to-owner edge does not reveal', () => {
        // B-AC-11: only player -> B: a B unit reveals nothing for the player.
        const { alliances, list: [player, b] } = houses('Player', 'B');
        alliances.makeAlly(player, b);
        const { trait, init, spawn } = shroudTraitFor(alliances, [player, b]);
        init();
        const unit = techno(b, 1, 1);
        expect(revealedFor(trait, [player, b], () => spawn(unit), unit)).toEqual([b]);
    });
});
