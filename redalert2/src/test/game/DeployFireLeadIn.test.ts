import '@/game/GameFactory';
import { ObjectType } from '@/engine/type/ObjectType';
import { DeployOrder } from '@/game/order/DeployOrder';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

import { expect, spyOn, test } from 'bun:test';
import { SequenceType } from '@/game/art/SequenceType';
import { DeployerTrait } from '@/game/gameobject/trait/DeployerTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { encode, restore } from '@/game/snapshot';
import { Mission } from '@/game/type/Mission';

function fixture(type = 'DESO', roll = 10) {
    const immuneToRadiation = type === 'DESO';
    const shots: number[] = [], draws: number[] = [];
    const state = { level: undefined as number | undefined, primary: 0, secondary: 0, resets: 0, rate: 0.03 };
    const primaryWeapon = {
        getCooldownTicks: () => state.primary,
        resetCooldown: () => { state.resets++; state.primary = 0; },
    };
    const secondaryWeapon = {
        name: immuneToRadiation ? 'RadEruptionWeapon' : 'PsiWave',
        rules: { areaFire: true, radLevel: immuneToRadiation ? 500 : 0, fireOnce: !immuneToRadiation },
        getCooldownTicks: () => state.secondary,
        fire(target: unknown) {
            expect(target).toBe(unit.tile);
            shots.push(game.currentTick);
        },
    };
    const unit: any = {
        isInfantry: () => true, isVehicle: () => false, ammo: -1, tile: {}, isFiring: false,
        rules: { immuneToRadiation, undeployDelay: immuneToRadiation ? -1 : type === 'YURIPR' ? 75 : 150 },
        art: { fireUp: 6, sequences: new Map([
            [SequenceType.Deploy, { frameCount: immuneToRadiation ? 15 : 7 }],
            [SequenceType.DeployedFire, { frameCount: 7 }],
        ]) },
        primaryWeapon, secondaryWeapon, armedTrait: { getDeployFireWeapon: () => secondaryWeapon },
    };
    unit.trait = new DeployerTrait(unit);
    // Bind the stub methods to the fresh world and static weapons on restore.
    const game: any = {
        world: unit, rules: { primaryWeapon, secondaryWeapon, armedTrait: unit.armedTrait },
        gameOpts: {}, currentTick: -1, getHash: () => unit.trait.getHash(),
    };
    const context = {
        createTarget: (_bridge: unknown, tile: unknown) => tile,
        mapRadiationTrait: { getRadSiteLevel(tile: unknown) {
            expect(tile).toBe(unit.tile);
            return state.level;
        } },
        rules: {
            missionControl(mission: Mission) {
                expect(mission).toBe(Mission.Guard);
                return { rate: state.rate };
            },
        },
        generateRandomInt(min: number, max: number) {
            expect([min, max]).toEqual([10, 20]);
            draws.push(game.currentTick);
            return roll;
        },
    };
    function through(tick: number) {
        while (game.currentTick < tick) {
            if (++game.currentTick === 0) unit.trait.toggleDeployed();
            unit.trait[NotifyTick.onTick](unit, context);
        }
    }
    return { through, unit, game, shots, draws, state };
}

test('SPEC-DEP-7 AC-1 Yuri starts FireUp on the order tick and fires on T+6', () => {
    const f = fixture('YURI');
    f.through(6);
    expect(f.shots).toEqual([6]);
    expect(f.state.resets).toBe(1);
});

test('AC-2 Yuri Prime fires once before folding at T+75', () => {
    const f = fixture('YURIPR');
    f.through(74);
    expect(f.shots).toEqual([6]);
    expect(f.unit.trait.isDeployed()).toBe(true);
    f.through(75);
    expect(f.unit.trait.isDeployed()).toBe(false);
    expect(f.shots).toEqual([6]);
});

test('AC-2 a reload that starts during FireUp drops the shot and does not hold the fold-up', () => {
    const f = fixture('YURIPR');
    f.through(3);
    f.state.primary = 200;
    f.through(6);
    expect(f.unit.isFiring).toBe(false);
    f.through(75);
    expect(f.shots).toEqual([]);
    expect(f.unit.trait.isDeployed()).toBe(false);
});

test('AC-3 clean tile fires at Deploy+1 and DeployedFire lasts seven ticks', () => {
    const f = fixture();
    f.through(16);
    expect(f.shots).toEqual([16]);
    f.state.level = 500;
    f.through(22);
    expect(f.unit.isFiring).toBe(true);
    f.through(23);
    expect(f.unit.isFiring).toBe(false);
    expect(f.draws).toEqual([23]);
});

for (const roll of [10, 20]) test('AC-4/5 level 166 waits for Guard + ' + roll + ', level 165 fires', () => {
    const f = fixture('DESO', roll);
    f.state.level = 166;
    f.through(16);
    expect(f.draws).toEqual([16]);
    f.state.level = 165;
    const next = 16 + 27 + roll;
    f.through(next);
    expect(f.shots).toEqual([next]);
    expect(f.draws).toEqual([16]);
});

for (const reason of ['primary', 'secondary', 'ammo'] as const) test('AC-6 failed check waits for Guard: ' + reason, () => {
    const f = fixture();
    if (reason === 'ammo') f.unit.ammo = 0;
    else f.state[reason] = 1;
    f.through(16);
    f.unit.ammo = -1;
    f.state.primary = f.state.secondary = 0;
    f.through(53);
    expect(f.shots).toEqual([53]);
    expect(f.draws).toEqual([16]);
});

test('AC-7 snapshot between Guard checks restores the exact firing tick', () => {
    const a = fixture(), b = fixture();
    a.state.level = 166;
    a.through(32);
    restore(b.game, JSON.parse(JSON.stringify(encode(a.game))));
    a.state.level = undefined;
    a.through(59);
    b.through(59);
    expect(b.shots).toEqual([53]);
    expect(a.shots).toEqual(b.shots);
    expect(b.draws).toEqual([]);
});

test('missing sequences count as zero frames', () => {
    const f = fixture();
    delete f.unit.art.sequences;
    f.through(2);
    expect(f.shots).toEqual([1, 2]);
    expect(f.unit.isFiring).toBe(false);
});

test('folding interrupts the DeployedFire pose', () => {
    const f = fixture();
    f.through(21);
    expect(f.unit.isFiring).toBe(true);
    f.unit.trait.setDeployed(false);
    expect(f.unit.isFiring).toBe(false);
});

for (const name of ['E1', 'GGI']) test('AC-8 ' + name + ' keeps its ordinary deployed attack', () => {
    const f = fixture(name);
    f.unit.rules.undeployDelay = -1;
    f.unit.secondaryWeapon.rules.areaFire = false;
    f.through(0);
    f.unit.isFiring = true;
    f.through(40);
    expect(f.shots).toEqual([]);
    expect(f.unit.trait.isDeployed()).toBe(true);
    f.unit.trait.setDeployed(false);
    expect(f.unit.isFiring).toBe(true);
});

test('Guard reads the mission rate and truncates fractional ticks', () => {
    const f = fixture();
    f.state.rate = 0.015;
    f.state.level = 500;
    f.through(39);
    expect(f.draws).toEqual([16, 39]);
});

test('an immune FireOnce weapon finishes its firing pose without another check', () => {
    const f = fixture();
    f.unit.secondaryWeapon.rules.fireOnce = true;
    f.through(22);
    expect(f.unit.isFiring).toBe(true);
    f.through(40);
    expect(f.unit.isFiring).toBe(false);
    expect(f.shots).toEqual([16]);
});

const gameRes = locateGameRes();
test.skipIf(!gameRes.dir)('createHeadlessGame AC-2 stock Yuri Prime fires once at T+6 on xeb5.map', async () => {
    const { Engine } = await import('@/engine/Engine');
    const { Rules } = await import('@/game/rules/Rules');
    const { NO_TEAM_ID } = await import('@/game/gameopts/constants');
    const { AiDifficulty } = await import('@/game/gameopts/GameOpts');
    const engine = await loadHeadlessEngine(gameRes.dir!);
    const mapFile = loadMapFile(engine, 'xeb5.map');
    const countries = new Rules(Engine.rules!).getMultiplayerCountries().map((country: any) => country.name);
    const game = await createHeadlessGame({
        mapFile,
        gameOpts: {
            gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
            buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
            multiEngineer: false, noDogEngiKills: false, mapName: 'xeb5.map', mapTitle: 'xeb5.map', mapDigest: '',
            mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
            humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
            aiPlayers: [{ difficulty: AiDifficulty.Brutal, countryId: countries.indexOf('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }, undefined, undefined],
        } as any,
        gameId: 'deploy-fire-lead-in', timestamp: 1_765_670_400_000, localPlayerName: 'Human',
    });
    game.start();
    const owner = game.getCombatants().find((p: any) => !p.isAi);
    const unit = game.createUnitForPlayer(game.rules.getObject('YURIPR', ObjectType.Infantry), owner);
    const start = game.map.startingLocations[owner.startLocation];
    game.spawnObject(unit, game.map.tiles.getByMapCoords(start.x + 3, start.y + 3));
    const weapon = unit.armedTrait.getDeployFireWeapon();
    const fire = spyOn(weapon, 'fire');
    try {
        unit.unitOrderTrait.addOrder(new DeployOrder(game, false).set(unit, undefined), false);
        game.update();
        expect(unit.deployerTrait.isDeployed()).toBe(true);
        for (let t = 0; t <= 75; t++) {
            if (t) game.update();
            expect(fire).toHaveBeenCalledTimes(t < 6 ? 0 : 1);
            expect(unit.deployerTrait.isDeployed()).toBe(t < 75);
        }
    } finally {
        fire.mockRestore();
    }
}, 30000);
