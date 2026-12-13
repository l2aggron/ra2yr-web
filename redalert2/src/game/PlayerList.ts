import { Player } from './Player';
import { SideType } from './SideType';
export class PlayerList {
    private players: Player[] = [];
    addPlayer(player: Player): void {
        this.players.push(player);
    }
    getPlayerAt(index: number): Player {
        if (index >= this.players.length) {
            throw new RangeError(`Player #${index} out of bounds`);
        }
        return this.players[index];
    }
    getPlayerByName(name: string): Player {
        const player = this.players.find(p => p.name === name);
        if (!player) {
            throw new Error(`Player with name "${name}" not found`);
        }
        return player;
    }
    getPlayerNumber(player: Player): number {
        const index = this.players.indexOf(player);
        if (index === -1) {
            throw new Error(`Player ${player.name} not found`);
        }
        return index;
    }
    getCombatants(): Player[] {
        return this.players.filter(p => p.isCombatant());
    }
    getNonNeutral(): Player[] {
        return this.players.filter(p => !p.isNeutral);
    }
    /**
     * The first house whose HouseType is on the Civilian side, as retail
     * looks it up on demand (c:27466-27475, c:75040-75052, c:570841-570852;
     * map-houses-research Q5). In a skirmish that is `@@NEUTRAL@@`
     * (PlayerFactory.createNeutral picks a Civilian-side country); a campaign
     * map may have none, and then the result is undefined.
     */
    getCivilian(): Player | undefined {
        // Country.side is typed string but holds the SideType number of CountryRules.
        return this.players.find(p => (p.country?.side as unknown) === SideType.Civilian);
    }
    getAll(): Player[] {
        return this.players;
    }
}
