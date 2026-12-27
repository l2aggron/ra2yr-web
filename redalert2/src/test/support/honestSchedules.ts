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

const london = {
    buildings: ['GAPOWR', 'GAPILE', 'GAREFN', 'GAWEAP', 'GAPOWR', 'AMRADR', 'GAPOWR', 'GATECH', 'GAPOWR'],
    miners: 6,
    vehicles: ['FV', 'SREF', 'SREF', 'SREF'],
};
const response = { types: ['MTNK', 'SREF'], station: [90, 110] as [number, number], radius: 8, count: 3 };
const parliamentGuard = ['MTNK', 'SREF', 'FV', 'E1', 'GGI'];

export const schedules: Record<string, Schedule> = {
    // Guard Parliament through all five waves. Keep the IFVs in reserve for the discs.
    all06umd: {
        ...london,
        limit: 60000,
        waitForUnlock: true,
        deploy: 'AMCV',
        response,
        defend: { radius: 0, units: ['FV'], antiAir: ['FV'] },
        patrol: { types: parliamentGuard, station: [90, 110], priority: { types: ['MIND'], radius: 12 } },
        army: [],
        rally: [90, 110],
        minimum: 1,
        departure: 0,
        route: [[90, 110]],
        targets: [],
        next: {
            // The treaty transfers the fleet when input resumes. Intercept the Boomers on the river.
            own: ['DRED', 'HYD', 'SUB', 'SAPC'], count: 1,
            phase: {
                ...london,
                response,
                patrol: { types: ['SUB', 'HYD', 'DRED'], station: [50, 34],
                    intercept: { types: ['BSUB'], station: [100, 106], radius: 18, duration: 2850 },
                    priority: { types: ['YAYARD'], radius: 12 } },
                army: ['SREF'],
                rally: [85, 111],
                minimum: 12,
                reinforcements: ['MTNK', 'FV'],
                departure: 0,
                route: [[74, 32], [68, 47]],
                targets: [
                    { house: 'YuriCountry', type: 'YAREFN' },
                    { house: 'YuriCountry', type: 'SMIN' },
                    // Clear the central approach from Prism range before entering the base.
                    { house: 'YuriCountry', type: 'YAGGUN', cell: [85, 48] },
                    { house: 'YuriCountry', type: 'YAPSYT', cell: [81, 49] },
                    { house: 'YuriCountry', type: 'YAGGUN', cell: [90, 45] },
                    { house: 'YuriCountry', type: 'YAPSYT', cell: [90, 42] },
                    { house: 'YuriCountry', type: 'INIT', cell: [81, 46] },
                    { house: 'YuriCountry', type: 'INIT', cell: [80, 45] },
                    { house: 'YuriCountry', type: 'YAGGUN', cell: [79, 53] },
                    { house: 'YuriCountry', type: 'YAGGUN', cell: [83, 37] },
                    { house: 'YuriCountry', type: 'YAGGUN', cell: [78, 39] },
                    { house: 'YuriCountry', type: 'YABRCK' },
                    { house: 'YuriCountry', type: 'YAWEAP' },
                    { house: 'YuriCountry', type: 'YACNST' },
                    { house: 'YuriCountry', type: 'MIND' },
                    { house: 'YuriCountry', type: 'YTNK' },
                    { house: 'YuriCountry', type: 'INIT' },
                    { house: 'YuriCountry', type: 'YAPSYT', cell: [68, 47] },
                    { house: 'YuriCountry', type: 'SREF' },
                    { house: 'YuriCountry', type: 'FV' },
                    { house: 'YuriCountry', type: 'MTNK' },
                ],
            },
        },
    },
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
