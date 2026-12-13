// map-houses 1.2b, GUI side: in a campaign the local player selects units of
// a `PlayerControl=yes` house next to its own (0x5F4520 c:418088-418095) and
// gets the order cursor for them (0x700600 c:634591, 0x6FFEC0 c:634247): the
// predicate is ControlledByPlayer 0x50B6F0 (c:225001-225008), ported as
// controlsHouse. kflow/wiki/map-houses-research.md Q3.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { controlsHouse } from '@/game/playerControl';
import { UnitSelectionHandler } from '@/gui/screen/game/worldInteraction/UnitSelectionHandler';
import { ActionFilter, DefaultActionHandler } from '@/gui/screen/game/worldInteraction/DefaultActionHandler';

const human: any = { name: 'Human', isAi: false, isObserver: false, isInPlayerControl: true };
const ally: any = { name: 'Ally', isAi: true, isObserver: false, isInPlayerControl: true };
const other: any = { name: 'Other', isAi: true, isObserver: false, isInPlayerControl: false };

function unitOf(owner: any): any {
    return {
        name: 'MTNK', owner, rules: { selectable: true }, isTechno: () => true, isBuilding: () => false,
        isUnit: () => true, isInfantry: () => false, isVehicle: () => true,
    };
}

/** The game's selection: a list, as UnitSelection keeps it. */
function selectionStore() {
    let selected: any[] = [];
    return {
        getSelectedUnits: () => [...selected],
        addToSelection: (unit: any) => { if (!selected.includes(unit)) selected.push(unit); },
        removeFromSelection: (units: any[]) => { selected = selected.filter((u) => !units.includes(u)); },
        deselectAll: () => { selected = []; },
        isSelected: (unit: any) => selected.includes(unit),
        createGroup: () => {},
    };
}

/** A selection handler for `human`, the predicate as WorldInteractionFactory builds it; the box sees `boxed`. */
function handlerFor(isCampaign: boolean, boxed: any[] = []) {
    const store = selectionStore();
    const worldScene = { viewport: { x: 0, y: 0, width: 100, height: 100 } };
    const uiScene = { get3DObject: () => ({ add: () => {}, remove: () => {} }) };
    const entityIntersectHelper = { getEntitiesAtScreenBox: () => boxed.map((gameObject) => ({ gameObject })) };
    const handler = new UnitSelectionHandler(worldScene, uiScene, human, store, entityIntersectHelper, 3,
        (house: any) => controlsHouse(human, house, isCampaign));
    return { handler, store };
}

describe('selection handler with a PlayerControl house', () => {
    test('mixed selection', () => {
        // B-AC-19: adding a PlayerControl unit keeps the own unit (0x5F4520).
        const own = unitOf(human);
        const allied = unitOf(ally);
        const campaign = handlerFor(true);
        campaign.handler.selectSingleUnit(own);
        campaign.handler.toggleSelection(allied);
        expect(campaign.store.getSelectedUnits()).toEqual([own, allied]);
        // A house without the flag replaces the selection.
        const foreign = unitOf(other);
        campaign.handler.toggleSelection(foreign);
        expect(campaign.store.getSelectedUnits()).toEqual([foreign]);

        // The box takes both houses' units in a campaign.
        const boxed = handlerFor(true, [own, allied, unitOf(other)]);
        boxed.handler.startBoxSelect({ x: 0, y: 0 });
        expect(boxed.handler.finishBoxSelect({ x: 50, y: 50 }, true)).toBe(true);
        expect(boxed.store.getSelectedUnits()).toEqual([own, allied]);

        // Not a campaign: the flag is ignored.
        const skirmish = handlerFor(false);
        skirmish.handler.selectSingleUnit(own);
        skirmish.handler.toggleSelection(allied);
        expect(skirmish.store.getSelectedUnits()).toEqual([allied]);
    });
});

/** The cursor action DefaultActionHandler offers for `unit` selected, on an empty tile. */
function cursorFor(isCampaign: boolean, unit: any): any {
    const game: any = { isCampaign, map: { tileOccupation: {} }, alliances: {}, rules: {} };
    const map = { tileOccupation: { getBridgeOnTile: () => undefined } };
    const handler: any = DefaultActionHandler.factory({}, selectionStore(), {}, human, map, game, {});
    const orderStub: any = {
        orderType: 1, minimapAllowed: true, singleSelectionRequired: false,
        set: () => orderStub, isValid: () => true,
    };
    handler.selectAction = { setForce: () => handler.selectAction, setTypeSelect: () => handler.selectAction, isValidTarget: () => false };
    handler.defaultActions = [orderStub];
    const action = handler.getDefaultAction(unit, [unit], { gameObject: undefined, tile: { rx: 1, ry: 1, z: 0 } },
        ActionFilter.All, false, false, undefined, false);
    return { action, orderStub };
}

describe('cursor action for a PlayerControl house', () => {
    test('order cursor for PlayerControl unit', () => {
        // B-AC-20: 0x700600 offers move/deploy/enter when the owner passes ControlledByPlayer.
        const allied = unitOf(ally);
        const campaign = cursorFor(true, allied);
        expect(campaign.action).toBe(campaign.orderStub);
        // A house without the flag gets no order, nor does the flag outside a campaign.
        expect(cursorFor(true, unitOf(other)).action).toBeUndefined();
        expect(cursorFor(false, allied).action).toBeUndefined();
        // The own unit, both modes.
        const own = unitOf(human);
        const ownCursor = cursorFor(false, own);
        expect(ownCursor.action).toBe(ownCursor.orderStub);
    });
});
