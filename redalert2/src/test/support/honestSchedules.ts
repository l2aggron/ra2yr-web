import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import type { Schedule } from './honestPlayer';

export const schedules: Record<string, Schedule> = {
    // ceiling: lost at tick 22000. It needs a player that defends, escorts its miners and clears two bases;
    // eight tuned runs of a longer schedule (branch feat/honest-missions) did not win either.
    all05umd: {
        limit: 22000,
        buildings: ['GAREFN', 'GAREFN', 'GAWEAP', 'GAAIRC', 'GAPOWR', 'GAPOWR', 'GAPOWR', 'GAPOWR', 'GATECH'],
        vehicles: ['SREF', 'MTNK'],
        infantry: ['E1'],
        patrol: { types: ['DEST', 'DLPH'], station: [116, 87] },
        army: ['MTNK', 'SREF', 'E1'],
        rally: [56, 100],
        waitForUnlock: false,
        departure: 8400,
        minimum: 14,
        attackMove: true,
        route: [[90, 99], [120, 104], [130, 100], [141, 132]],
        targets: ['BadGuy2 House', 'BadGuy1 House'].flatMap(house =>
            ['YAPSYT', 'YAWEAP', 'YABRCK', 'YACNST', 'YAYARD'].map(type => ({ house, type }))),
    },
    all03umd: {
        limit: 20000,
        buildings: ['GAPOWR', 'GAPOWR'],
        vehicles: ['MTNK'],
        infantry: ['SNIPE'],
        army: ['MTNK', 'MGTK', 'FV', 'SNIPE'],
        rally: [113, 108],
        waitForUnlock: true,
        capture: ['CAPOWRTD', 'CAPOWRAB', 'CAPOWRAD', 'CAPOWRAA'].map(type => ({ house: 'YuriCountry', type })),
        strike: { weapon: SuperWeaponType.LightningStorm, offset: [1, 1] },
        // Allow three storms while guarding the fourth station.
        departure: 11500,
        minimum: 12,
        route: [[48, 89]],
        targets: [{ house: 'YuriCountry', type: 'NAMISL' }],
    },
};
