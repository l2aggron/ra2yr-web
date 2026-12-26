import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { SidebarItemTargetType } from '@/gui/screen/game/component/hud/viewmodel/SidebarModel';
import { SuperWeapon } from '@/game/SuperWeapon';
import { GameEventBus } from '@/game/GameEventBus';
import { EventType } from '@/game/event/EventType';
import { CombatantUi, affectsAvailableObjects, createCoalescedAvailabilityAnnouncer, ownerChangeAffectsAvailableObjects } from '@/gui/screen/game/CombatantUi';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';

test('action 129 allows a sidebar launch while a ready weapon remains held', () => {
    const rules = { rechargeTime: 1, type: 0 };
    const weapon = new SuperWeapon('special', rules, {});
    weapon.chargeTicks = 1;
    weapon.update({ events: new GameEventBus() });
    weapon.pauseTimer();
    const launches: unknown[] = [];
    const ui = Object.assign(Object.create(CombatantUi.prototype), {
        worldInteraction: { isEnabled: () => true },
        sound: { play() {} },
        player: { superWeaponsTrait: { getAll: () => [weapon] } },
        activateSpecialMode: (target: unknown) => launches.push(target),
    });
    const click = () => ui.handleSidebarSlotClick({ button: 0, target: { rules, type: SidebarItemTargetType.Special } });
    click();
    expect(launches).toHaveLength(0);
    weapon.setCharge(70);
    click();
    expect(launches).toEqual([rules]);
});

test('action 106 refreshes the sidebar and schedules EVA with the new availability', async () => {
    const events = new GameEventBus();
    const signal = { subscribe() {}, unsubscribe() {} };
    const available: string[] = [];
    const sidebar: string[][] = [];
    const eva: string[][] = [];
    const ui = Object.assign(Object.create(CombatantUi.prototype), {
        game: { events, getWorld: () => ({ onObjectSpawned: signal, onObjectRemoved: signal }) },
        renderer: { onFrame: signal },
        disposables: { add() {} },
        player: { production: { onQueueUpdate: signal, getAvailableObjects: () => [...available] } },
        sidebarModel: { updateAvailableObjects: () => sidebar.push([...available]) },
        soundHandler: { handleAvailableObjectsUpdate: (types: string[]) => eva.push(types) },
    });
    ui.initGameEventListeners();
    available.push('ORCA');
    events.dispatch({ type: EventType.TechLevelChanged });
    expect(sidebar).toEqual([[], ['ORCA']]);
    await Promise.resolve();
    expect(eva).toEqual([[], ['ORCA']]);
});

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

describe('owner change refreshes availability (AC-5)', () => {
    test('a Slave Miner captured by the local player refreshes', () => {
        const smin = stubObject({ name: 'SMIN', owner: player, isVehicle: true });
        expect(ownerChangeAffectsAvailableObjects(smin, otherPlayer, player, generalRules)).toBe(true);
    });

    test('a Slave Miner taken from the local player refreshes', () => {
        const smin = stubObject({ name: 'SMIN', owner: otherPlayer, isVehicle: true });
        expect(ownerChangeAffectsAvailableObjects(smin, player, player, generalRules)).toBe(true);
    });

    test('a third party Slave Miner changing hands does not refresh', () => {
        const third = { name: 'third' };
        const smin = stubObject({ name: 'SMIN', owner: third, isVehicle: true });
        expect(ownerChangeAffectsAvailableObjects(smin, otherPlayer, player, generalRules)).toBe(false);
    });

    test('a plain harvester changing to the local player does not refresh', () => {
        const harvester = stubObject({ name: 'HARV', owner: player, isVehicle: true });
        expect(ownerChangeAffectsAvailableObjects(harvester, otherPlayer, player, generalRules)).toBe(false);
    });

    test('a captured building still refreshes', () => {
        const building = stubObject({ name: 'YAREFN', owner: player, isBuilding: true });
        expect(ownerChangeAffectsAvailableObjects(building, otherPlayer, player, generalRules)).toBe(true);
    });
});

describe('EVA availability announcement is coalesced (AC-4)', () => {
    function setup(initial: string[]) {
        let available = initial.map((name) => ({ name }));
        const played: string[] = [];
        const handler = new SoundHandler({}, {}, { play: (key: string) => played.push(key) }, {}, {}, {}, {}, player);
        handler.handleAvailableObjectsUpdate(available);
        const announcer = createCoalescedAvailabilityAnnouncer(() => available, (a) => handler.handleAvailableObjectsUpdate(a));
        return { played, announcer, setAvailable: (names: string[]) => { available = names.map((name) => ({ name })); } };
    }
    const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve));

    test('a morph that removes and re-adds the PROC-gated set stays silent', async () => {
        const { played, announcer, setAvailable } = setup(['YAWEAP', 'YAREFN']);
        setAvailable(['YAREFN']); // building removed
        announcer.schedule();
        setAvailable(['YAWEAP', 'YAREFN']); // vehicle spawned, PROC alternate holds
        announcer.schedule();
        await tick();
        expect(played).toEqual([]);
    });

    test('a genuinely new type announces exactly once', async () => {
        const { played, announcer, setAvailable } = setup(['YAREFN']);
        setAvailable(['YAREFN', 'YAWEAP']);
        announcer.schedule();
        announcer.schedule();
        await tick();
        expect(played).toEqual(['EVA_NewConstructionOptions']);
    });

    test('nothing runs after dispose', async () => {
        const { played, announcer, setAvailable } = setup([]);
        setAvailable(['YAWEAP']);
        announcer.schedule();
        announcer.dispose();
        await tick();
        expect(played).toEqual([]);
    });
});
