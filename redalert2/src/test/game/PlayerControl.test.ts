// map-houses 1.2b: a campaign house with `PlayerControl=yes` (house+0x1ED,
// 0x500B40 c:217007-217008) is the player to retail's two ownership
// predicates, ControlledByPlayer 0x50B6F0 and ControlledByHuman 0x50B730
// (c:225001-225020): the human selects its units (0x5F4520 c:418088-418095),
// orders them (0x700600 c:634591, 0x6FFEC0 c:634247) and sees what they see
// (0x6FB170 c:631127-631151). Outside a campaign both predicates are
// `this == HouseClass_Player`. kflow/wiki/map-houses-research.md Q3.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { Alliances } from '@/game/Alliances';
import { Country } from '@/game/Country';
import { Player } from '@/game/Player';
import { PlayerList } from '@/game/PlayerList';
import { OrderActionContext } from '@/game/action/OrderActionContext';
import { OrderUnitsAction } from '@/game/action/OrderUnitsAction';
import { SelectUnitsAction } from '@/game/action/SelectUnitsAction';
import { OrderType } from '@/game/order/OrderType';
import { loadHeadlessEngine, locateGameRes, type HeadlessEngine } from '@/test/support/headlessGame';
import { campaignGame, campaignMap } from '@/test/support/campaignMap';
import { revealedFor, shroudTraitFor } from '@/test/support/shroudSpy';

const TIMEOUT_MS = 120_000;

const playable = new Country({
    id: 'Americans', side: 'GDI', name: 'Americans', multiplay: true, multiplayPassive: false,
    veteranAircraft: [], veteranInfantry: [], veteranUnits: [], getCountry: () => undefined as any,
});

/**
 * The human house `Human`, a `PlayerControl=yes` computer house `Ally`, and a
 * computer house `Other` without the flag.
 */
function campaignHouses() {
    const playerList = new PlayerList();
    const human = new Player('Human', playable);
    const ally = new Player('Ally', playable);
    ally.isAi = true;
    ally.isInPlayerControl = true;
    const other = new Player('Other', playable);
    other.isAi = true;
    [human, ally, other].forEach((p) => playerList.addPlayer(p));
    return { playerList, human, ally, other, all: [human, ally, other] };
}

let nextId = 1;
/** A selectable vehicle owned by `owner`, which records the orders it takes. */
function unitOf(owner: Player): any {
    const unit: any = {
        id: nextId++,
        name: 'MTNK',
        type: ObjectType.Vehicle,
        rules: { selectable: true, spawned: false },
        isDestroyed: false,
        isCrashing: false,
        isDisposed: false,
        warpedOutTrait: { isActive: () => false },
        orders: [] as any[],
        unitOrderTrait: { addOrder: (order: any) => unit.orders.push(order) },
    };
    owner.addOwnedObject(unit);
    return unit;
}

/** A game with the parts SelectUnitsAction and OrderUnitsAction read. */
function gameOf(isCampaign: boolean, players: Player[]): any {
    return {
        isCampaign,
        getAllPlayers: () => players,
        mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: () => false }) },
        events: { dispatch: () => {} },
    };
}

/** An order factory whose orders are always valid: only the ownership gate can drop a unit. */
const orderFactory = {
    create: (orderType: number) => {
        const order: any = {
            orderType,
            targetOptional: true,
            singleSelectionRequired: false,
            set(sourceObject: any, target: any) {
                order.sourceObject = sourceObject;
                order.target = target;
                return order;
            },
            isValid: () => true,
            isAllowed: () => true,
        };
        return order;
    },
};

/** `issuer` selects `units` and orders them to stop, through the two lockstep actions. */
function selectAndOrder(game: any, issuer: Player, units: any[]) {
    const context = new OrderActionContext(game.isCampaign);
    const select = new SelectUnitsAction(game, context);
    select.player = issuer;
    select.unitIds = units.map((u) => u.id);
    select.process();
    const order = new OrderUnitsAction(game, {}, context, orderFactory);
    order.player = issuer;
    order.orderType = OrderType.Stop;
    order.process();
    return context.getOrCreateSelection(issuer as any).getSelectedUnits();
}

describe('selection and orders of PlayerControl houses', () => {
    test('select a PlayerControl unit', () => {
        // B-AC-12: 0x5F4520 keeps both objects when both pass ControlledByPlayer.
        const { human, ally, all } = campaignHouses();
        const own = unitOf(human);
        const allied = unitOf(ally);
        expect(selectAndOrder(gameOf(true, all), human, [own, allied])).toEqual([own, allied]);
    });

    test('order a PlayerControl unit', () => {
        // B-AC-13: the cursor action 0x700600 offers orders for a ControlledByPlayer owner.
        const { human, ally, all } = campaignHouses();
        const own = unitOf(human);
        const allied = unitOf(ally);
        selectAndOrder(gameOf(true, all), human, [own, allied]);
        expect(own.orders.length).toBe(1);
        expect(allied.orders.length).toBe(1);
        expect(allied.orders[0].sourceObject).toBe(allied);
    });

    test('foreign unit is not ordered', () => {
        // B-AC-14, campaign: a house without the flag stays foreign.
        const campaign = campaignHouses();
        const own = unitOf(campaign.human);
        const foreign = unitOf(campaign.other);
        const selected = selectAndOrder(gameOf(true, campaign.all), campaign.human, [own, foreign]);
        expect(selected).toEqual([own]);
        expect(own.orders.length).toBe(1);
        expect(foreign.orders.length).toBe(0);
        // The order gate alone, with the foreign unit already in the selection.
        const context = { getOrCreateSelection: () => ({ getSelectedUnits: () => [own, foreign] }) };
        const action = new OrderUnitsAction(gameOf(true, campaign.all), {}, context, orderFactory);
        expect((action as any).validateOrders(campaign.human).map((o: any) => o.sourceObject)).toEqual([own]);

        // B-AC-14, skirmish: the flag means nothing outside a campaign.
        const skirmish = campaignHouses();
        const mine = unitOf(skirmish.human);
        const flagged = unitOf(skirmish.ally);
        expect(selectAndOrder(gameOf(false, skirmish.all), skirmish.human, [mine, flagged])).toEqual([mine]);
        expect(flagged.orders.length).toBe(0);
        const skirmishContext = { getOrCreateSelection: () => ({ getSelectedUnits: () => [mine, flagged] }) };
        const skirmishAction = new OrderUnitsAction(gameOf(false, skirmish.all), {}, skirmishContext, orderFactory);
        expect((skirmishAction as any).validateOrders(skirmish.human).map((o: any) => o.sourceObject)).toEqual([mine]);
    });
});

/** A unit for the shroud spy: one sight cell on tile (1, 1). */
function sightUnit(owner: Player): any {
    return { id: nextId++, type: ObjectType.Vehicle, owner, sight: 1, tile: { rx: 1, ry: 1, z: 0 }, tileElevation: 0,
        isBuilding: () => false, isTechno: () => true };
}

describe('vision of PlayerControl houses', () => {
    test('PlayerControl vision', () => {
        // B-AC-17: 0x6FB170 reveals for the player when the owner passes ControlledByPlayer.
        const { playerList, human, ally, other, all } = campaignHouses();
        const alliances = new Alliances(playerList);
        const spawned = sightUnit(ally);
        const { trait, spawn, init } = shroudTraitFor(alliances, all, true);
        init();
        expect(revealedFor(trait, all, () => spawn(spawned), spawned)).toEqual([ally, human]);
        // A house without the flag reveals for itself only.
        const foreign = sightUnit(other);
        expect(revealedFor(trait, all, () => spawn(foreign), foreign)).toEqual([other]);

        // The reveal pass over existing objects (0x4ADFF0 / 0x4ADCD0, c:146150) at init.
        const placed = sightUnit(ally);
        ally.addOwnedObject(placed);
        const fresh = shroudTraitFor(new Alliances(playerList), all, true);
        expect(revealedFor(fresh.trait, all, () => fresh.init(), placed)).toEqual([human, ally]);

        // Not a campaign: the flag reveals nothing for the human.
        const skirmish = shroudTraitFor(new Alliances(playerList), all, false);
        skirmish.init();
        const unit = sightUnit(ally);
        expect(revealedFor(skirmish.trait, all, () => skirmish.spawn(unit), unit)).toEqual([ally]);
    });
});

const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[PlayerControl] gameres-export not found; campaign test skipped. Searched: ${gameRes.searched.join(', ')}`);
}
let engine: Promise<HeadlessEngine> | undefined;
const getEngine = () => (engine ??= loadHeadlessEngine(gameRes.dir!));

describe.skipIf(!gameRes.dir)('player house flags (real rules, xeb5.map with synthetic houses)', () => {
    test('player house is player-controlled', async () => {
        // B-AC-18: ScenarioClass::ReadMapINI sets +0x1ED on the player house (c:539893-539894).
        const houses = ['[Houses]', '0=Americans', '1=Russians',
            '[Americans]', 'Country=Americans', '[Russians]', 'Country=Russians', 'PlayerControl=no'].join('\n');
        const loaded = await getEngine();
        const game = await campaignGame(campaignMap(loaded, 'Player=Russians', houses), 'Russians', 'player-control', 1_765_670_400_000);
        expect(game.getPlayerByName('Russians').isInPlayerControl).toBe(true);
        expect(game.getPlayerByName('Americans').isInPlayerControl).toBe(false);
    }, TIMEOUT_MS);
});
