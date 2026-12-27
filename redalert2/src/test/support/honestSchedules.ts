import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import type { Schedule } from './honestPlayer';

export const schedules: Record<string, Schedule> = {
    all03umd: {
        buildings: ['GAPOWR', 'GAPOWR'],
        vehicles: ['MTNK'],
        army: ['MTNK', 'MGTK', 'FV'],
        rally: [113, 108],
        waitForUnlock: true,
        capture: ['CAPOWRTD', 'CAPOWRAB', 'CAPOWRAD', 'CAPOWRAA'].map(type => ({ house: 'YuriCountry', type })),
        strike: { weapon: SuperWeaponType.LightningStorm, offset: [1, 1] },
        // Protect the fourth station until the second storm is nearly charged.
        departure: 5700,
        minimum: 12,
        route: [[48, 89]],
        targets: [{ house: 'YuriCountry', type: 'NAMISL' }],
    },
};
