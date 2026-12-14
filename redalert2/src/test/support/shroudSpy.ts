// MapShroudTrait over an empty map, with a spy on who gets revealed: the
// sight tests of map-houses 1.2b (one-way edges, PlayerControl houses).
import { spyOn } from 'bun:test';
import { MapShroud } from '@/game/map/MapShroud';
import { MapShroudTrait } from '@/game/trait/MapShroudTrait';

/**
 * A MapShroudTrait over a 4x4 empty map with a shroud per combatant, after
 * `init`; `spawn` fires the tile occupation hook a spawning unit fires.
 */
export function shroudTraitFor(alliances: any, combatants: any[], isCampaign = false) {
    let onOccupation: ((e: { object: any; type: string }) => void) | undefined;
    const map = {
        tiles: { getMapSize: () => ({ width: 4, height: 4 }), getMaxTileHeight: () => 0, getAll: () => [] },
        tileOccupation: { onChange: { subscribe: (f: any) => (onOccupation = f), unsubscribe: () => {} } },
    };
    const events: any[] = [];
    const gameState = {
        events: { dispatch: (e: any) => events.push(e) },
        map,
        isCampaign,
        alliances,
        getCombatants: () => combatants,
        getAllPlayers: () => combatants,
    };
    const trait = new MapShroudTrait(map, alliances);
    return {
        trait,
        gameState,
        events,
        init: () => trait.init(gameState),
        spawn: (object: any) => onOccupation!({ object, type: 'added' }),
    };
}

/** The players whose shroud `revealFrom` got `object` while `run` ran, in call order. */
export function revealedFor(trait: MapShroudTrait, players: any[], run: () => void, object: any): any[] {
    const seen: any[] = [];
    const spy = spyOn(MapShroud.prototype, 'revealFrom').mockImplementation(function (this: any, revealed: any) {
        if (revealed === object) {
            seen.push(players.find((p) => trait.getPlayerShroud(p) === this));
        }
    });
    try {
        run();
    } finally {
        spy.mockRestore();
    }
    return seen;
}
