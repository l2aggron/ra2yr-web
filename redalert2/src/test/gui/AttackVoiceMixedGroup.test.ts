// A mixed selection: the speaking unit (highest LeadershipRating) must own the dispatched feedbackWeapon,
// not the unit whose isValid() ran last on the shared AttackOrder.
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { DefaultActionHandler, ActionFilter } from '@/gui/screen/game/worldInteraction/DefaultActionHandler';
import { AttackOrder } from '@/game/order/AttackOrder';

describe('mixed selection attack feedback', () => {
    test('AC-11: [Boris, GI] on a building dispatches Boris\'s secondary weapon', () => {
        const player = {};
        const building: any = { isBuilding: () => true, centerTile: {}, healthTrait: {}, hospitalTrait: undefined, isOverlay: () => false, c4ChargeTrait: undefined, cabHutTrait: undefined };
        const game: any = {
            map: { tileOccupation: {}, tiles: {}, getGroundObjectsOnTile: () => [], isWithinBounds: () => true },
            isValidTarget: () => true,
            areFriendly: () => false,
            mapShroudTrait: { getPlayerShroud: () => null },
            rules: {},
        };
        const weaponOf = (name: string) => ({ name, warhead: { rules: {} } });
        const unit = (weapon: any, leadershipRating: number): any => ({
            owner: player,
            rules: { leadershipRating },
            attackTrait: { isDisabled: () => false, selectWeaponVersus: () => weapon },
            isBuilding: () => false,
            isUnit: () => true,
            moveTrait: { isDisabled: () => false },
        });
        const borisWeapon = weaponOf('Flare');
        const boris = unit(borisWeapon, 8);
        const gi = unit(weaponOf('M60'), 1);
        const handler: any = new DefaultActionHandler({}, player, {}, { tileOccupation: {} });
        handler.selectAction = { setForce() { return this; }, setTypeSelect() { return this; }, isValidTarget: () => false };
        handler.defaultActions = [new AttackOrder(game)];
        const orders: any[] = [];
        handler.onOrder.subscribe((o: any) => orders.push(o));
        const hover = { gameObject: building, tile: {} };
        handler.execute(hover, [boris, gi], ActionFilter.All, false, false, undefined);
        expect(orders).toHaveLength(1);
        expect(orders[0].feedbackUnit).toBe(boris);
        expect(orders[0].feedbackWeapon).toBe(borisWeapon);
    });
});
