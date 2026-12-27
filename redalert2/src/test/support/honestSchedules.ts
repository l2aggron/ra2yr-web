import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import type { Schedule } from './honestPlayer';

const plants = ['CAPOWR01', 'CAPOWR02', 'CAPOWR03', 'CAPOWR04'];
const escort = {
    buildings: [],
    miners: 4,
    reserve: 1200,
    vehicles: ['FV', 'MTNK', 'MTNK'],
    infantry: ['ENGINEER'],
    army: ['MTNK', 'MGTK', 'FV', 'GGI', 'E1', 'ADOG'],
    minimum: 6,
    departure: 0,
    attackMove: true,
    targets: [],
    capture: plants.map(type => ({ house: 'PowerHouse', type })),
};

export const schedules: Record<string, Schedule> = {
    all01umd: {
        ...escort,
        limit: 18000,
        waitForUnlock: false,
        rally: [100, 108],
        route: [[129, 128]],
        next: {
            own: plants, count: 2,
            phase: {
                ...escort,
                rally: [129, 128],
                route: [[120, 145]],
                next: {
                    own: plants, count: 4,
                    phase: {
                        buildings: [],
                        miners: 4,
                        reserve: 1200,
                        vehicles: ['FV', 'MTNK', 'MTNK'],
                        defend: { radius: 23, units: escort.army, antiAir: ['FV'], scout: [107, 80] },
                        infantry: ['GGI'],
                        patrol: { types: ['MTNK', 'MGTK', 'GGI', 'E1'], station: [87, 104] },
                        army: ['TANY', 'CARRIER'],
                        rally: [97, 105],
                        minimum: 1,
                        departure: 0,
                        route: [[47, 78], [47, 73]],
                        targets: [
                            { house: 'Confederation', type: 'YAPPPT', attacker: 'CARRIER' },
                            { house: 'Neutral', type: 'CASANF05' },
                            { house: 'Confederation', type: 'YAPPPT' },
                        ],
                    },
                },
            },
        },
    },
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
