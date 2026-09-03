import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { affectsAvailableObjects } from '@/gui/screen/game/CombatantUi';

// Task yr-sidebar-refresh-proc-alternate. Retail rulesmd.ini [General]
// PrerequisiteProcAlternate=SMIN: the packed Slave Miner satisfies a PROC
// prerequisite by itself, so a Yuri player who undeploys his only YAREFN keeps
// the War Factory ([YAWEAP] Prerequisite=PROC,YABRCK,YACNST) in the sidebar.
// MorphIntoTask unspawns the building and then spawns the vehicle, so the
// sidebar only stays correct if the vehicle half of that pair also triggers an
// availability re-read.

const player = { name: 'yuri' };
const otherPlayer = { name: 'enemy' };
const generalRules = {
    padAircraft: ['ORCA', 'BEAG'],
    prerequisiteProcAlternate: ['SMIN'],
};

interface StubOptions {
    name: string;
    owner?: object;
    isBuilding?: boolean;
    isVehicle?: boolean;
    buildLimit?: number;
    transportTrait?: object;
    isTechno?: boolean;
}

function stubObject({ name, owner = player, isBuilding = false, isVehicle = false, buildLimit, transportTrait, isTechno = true }: StubOptions) {
    return {
        name,
        owner,
        rules: { buildLimit },
        transportTrait,
        isTechno: () => isTechno,
        isBuilding: () => isBuilding,
        isVehicle: () => isVehicle,
    };
}

describe('CombatantUi availability filter', () => {
    test('a packed Slave Miner spawning refreshes the sidebar', () => {
        const smin = stubObject({ name: 'SMIN', isVehicle: true });
        expect(affectsAvailableObjects(smin, player, generalRules)).toBe(true);
    });

    test('a packed Slave Miner is the only PROC-alternate vehicle that refreshes', () => {
        const harvester = stubObject({ name: 'HARV', isVehicle: true });
        expect(affectsAvailableObjects(harvester, player, generalRules)).toBe(false);
    });

    test('the deployed refinery still refreshes the sidebar', () => {
        const yarefn = stubObject({ name: 'YAREFN', isBuilding: true });
        expect(affectsAvailableObjects(yarefn, player, generalRules)).toBe(true);
    });

    test('an enemy Slave Miner does not refresh the local sidebar', () => {
        const smin = stubObject({ name: 'SMIN', owner: otherPlayer, isVehicle: true });
        expect(affectsAvailableObjects(smin, player, generalRules)).toBe(false);
    });

    test('a non-techno object never refreshes the sidebar', () => {
        const debris = stubObject({ name: 'SMIN', isTechno: false });
        expect(affectsAvailableObjects(debris, player, generalRules)).toBe(false);
    });

    test('the pre-existing exceptions still refresh the sidebar', () => {
        const limited = stubObject({ name: 'SPY', buildLimit: 1 });
        const transport = stubObject({ name: 'LCRF', isVehicle: true, transportTrait: {} });
        const padAircraft = stubObject({ name: 'ORCA' });
        expect(affectsAvailableObjects(limited, player, generalRules)).toBe(true);
        expect(affectsAvailableObjects(transport, player, generalRules)).toBe(true);
        expect(affectsAvailableObjects(padAircraft, player, generalRules)).toBe(true);
    });

    test('an empty PrerequisiteProcAlternate list leaves the old behaviour intact', () => {
        const rulesWithoutAlternates = { padAircraft: ['ORCA'], prerequisiteProcAlternate: [] };
        const smin = stubObject({ name: 'SMIN', isVehicle: true });
        expect(affectsAvailableObjects(smin, player, rulesWithoutAlternates)).toBe(false);
    });
});
