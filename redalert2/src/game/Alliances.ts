import { fnv32a } from '@/util/math';
import { Player } from './Player';
import { PlayerList } from './PlayerList';
export enum AllianceStatus {
    Requested = 0,
    Formed = 1
}
class PlayerPair {
    constructor(public first: Player, public second: Player) { }
    has(player: Player): boolean {
        return this.first === player || this.second === player;
    }
    equals(other: PlayerPair): boolean {
        return ((this.first === other.first && this.second === other.second) ||
            (this.first === other.second && this.second === other.first));
    }
}
interface Alliance {
    players: PlayerPair;
    status: AllianceStatus;
}
export class Alliances {
    private alliances: Alliance[] = [];
    /**
     * One-way map alliances `[from, to]`: `from` treats `to` as an ally, `to`
     * does not know it. Retail HouseClass::MakeAlly 0x4F9B70 sets one bit, in
     * the calling house only (`this->Allies |= 1 << other->ArrayIndex`,
     * c:211316); a campaign house's `Allies=` calls it for each name
     * (SPEC-HSCN-7, map-houses-research Q2). Added at campaign load and removed by action 38; a multiplayer game never has one.
     */
    private oneWay: [Player, Player][] = [];
    constructor(private playerList: PlayerList) { }
    findByPlayers(player1: Player, player2: Player): Alliance | undefined {
        const pair = new PlayerPair(player1, player2);
        return this.alliances.find(alliance => alliance.players.equals(pair));
    }
    filterByPlayer(player: Player): Alliance[] {
        return this.alliances.filter(alliance => alliance.players.first === player || alliance.players.second === player);
    }
    request(player1: Player, player2: Player): Alliance | undefined {
        if (!this.canRequestAlliance(player2)) {
            throw new Error(`Player ${player2.name} is not a human combatant.`);
        }
        if (this.canFormAlliance(player1, player2)) {
            if (this.findByPlayers(player1, player2)) {
                throw new Error(`Can't request alliance because an alliance is already pending or formed between ${player1.name} and ${player2.name}.`);
            }
            return this.setAlliance(player1, player2, AllianceStatus.Requested);
        }
    }
    cancelRequest(player1: Player, player2: Player): void {
        const alliance = this.findByPlayers(player1, player2);
        if (!alliance || alliance.status !== AllianceStatus.Requested) {
            throw new Error(`There is no pending alliance request for player ${player2.name} from player ${player1.name}`);
        }
        if (alliance.players.first !== player1) {
            throw new Error(`Can't cancel request initiated by the other player (${player2.name})`);
        }
        this.alliances.splice(this.alliances.indexOf(alliance), 1);
    }
    acceptRequest(player1: Player, player2: Player): void {
        if (this.canFormAlliance(player1, player2)) {
            const alliance = this.findByPlayers(player1, player2);
            if (!alliance || alliance.status !== AllianceStatus.Requested) {
                throw new Error(`There is no pending alliance request for player ${player2.name} from player ${player1.name}`);
            }
            if (alliance.players.first !== player1) {
                throw new Error(`Can't accept own alliance request for player ${player2.name}`);
            }
            alliance.status = AllianceStatus.Formed;
        }
    }
    setAlliance(player1: Player, player2: Player, status: AllianceStatus): Alliance {
        if (!this.canFormAlliance(player1, player2)) {
            throw new Error(`Can't form alliance between players "${player1.name}" and "${player2.name}"`);
        }
        const existing = this.findByPlayers(player1, player2);
        if (existing) {
            throw new Error(`An alliance already exists between players ${player1.name} and ${player2.name}`);
        }
        const alliance: Alliance = {
            players: new PlayerPair(player1, player2),
            status
        };
        this.alliances.push(alliance);
        return alliance;
    }
    breakAlliance(player1: Player, player2: Player): void {
        const alliance = this.findByPlayers(player1, player2);
        if (!alliance || alliance.status !== AllianceStatus.Formed) {
            throw new Error(`There is no alliance between player ${player1.name} and player ${player2.name}`);
        }
        this.alliances.splice(this.alliances.indexOf(alliance), 1);
    }
    /**
     * Retail HouseClass::MakeAlly 0x4F9B70 at scenario load (IKnowWhatImDoing
     * set): `house` allies itself to `other` in one direction. CanAlly
     * 0x501540 refuses the house itself and a house already allied
     * (asm:457519-457535); with IKnowWhatImDoing set it skips the rest, so
     * the multiplayer test `canFormAlliance` does not apply. When `other`
     * already allies itself to `house`, the two bits make a mutual pair.
     */
    makeAlly(house: Player, other: Player): void {
        if (house === other || this.isAlliedWith(house, other)) {
            return;
        }
        const reverse = this.oneWay.findIndex(([from, to]) => from === other && to === house);
        if (reverse !== -1) {
            this.oneWay.splice(reverse, 1);
            this.alliances.push({ players: new PlayerPair(other, house), status: AllianceStatus.Formed });
            return;
        }
        this.oneWay.push([house, other]);
    }
    /** SPEC-TRIG-136. Only the initiator's bit permits a break. A mutual break also needs a notification. */
    makeEnemy(house: Player, other: Player): { allied: boolean; mutual?: Alliance } {
        const mutual = this.findByPlayers(house, other);
        if (mutual?.status === AllianceStatus.Formed) {
            this.breakAlliance(house, other);
            return { allied: true, mutual };
        }
        const index = this.oneWay.findIndex(([from, to]) => from === house && to === other);
        if (index < 0) return { allied: false };
        this.oneWay.splice(index, 1);
        return { allied: true };
    }
    /**
     * Retail HouseClass::IsAlliedWith(HouseClass*) 0x4F9A50 (c:211215-211241),
     * directed: does `house` treat `other` as an ally? It reads the bitfield
     * of `house` only. Unlike retail there is no identity test; the callers
     * compare owners first (Game.isAlliedWithObject).
     */
    isAlliedWith(house: Player, other: Player): boolean {
        return this.areAllied(house, other) || this.oneWay.some(([from, to]) => from === house && to === other);
    }
    /** The houses `house` treats as allies: its mutual partners, then its one-way targets. */
    getAlliesOf(house: Player): Player[] {
        return [...this.getAllies(house), ...this.oneWay.filter(([from]) => from === house).map(([, to]) => to)];
    }
    /** The houses that treat `house` as an ally: its mutual partners, then the sources of one-way edges to it. */
    getHousesAlliedTo(house: Player): Player[] {
        return [...this.getAllies(house), ...this.oneWay.filter(([, to]) => to === house).map(([from]) => from)];
    }
    // ceiling: areAllied, getAllies and haveSharedIntel answer the mutual
    // pairs only, so a one-way map edge is not seen by their ~110 callers
    // (retaliation, damage, orders, detection, radar, triggers, bots). Retail
    // reads one direction at each of them, and which one is unread
    // (map-houses-research "Not read": the retaliation path against a one-way
    // ally, passive-house filters in target evaluation). Upgrade path: move a
    // site to isAlliedWith once its retail caller is read.
    areAllied(player1: Player, player2: Player): boolean {
        const alliance = this.findByPlayers(player1, player2);
        return !!alliance && alliance.status === AllianceStatus.Formed;
    }
    getAllies(player: Player): Player[] {
        return this.filterByPlayer(player)
            .filter(alliance => alliance.status === AllianceStatus.Formed)
            .map(alliance => alliance.players.first === player
            ? alliance.players.second
            : alliance.players.first);
    }
    haveSharedIntel(player1: Player, player2: Player): boolean {
        return (player1.isObserver ||
            player2.isObserver ||
            player1 === player2 ||
            this.areAllied(player1, player2));
    }
    canRequestAlliance(player: Player): boolean {
        return player.isCombatant() && !player.isAi;
    }
    canFormAlliance(player1: Player, player2: Player): boolean {
        const hostilePairs = this.getHostilePlayers();
        if (hostilePairs.filter(pair => pair.has(player1) && !pair.has(player2)).length === 0) {
            return false;
        }
        if (hostilePairs.filter(pair => pair.has(player2) && !pair.has(player1)).length === 0) {
            return false;
        }
        const newPair = new PlayerPair(player1, player2);
        return hostilePairs.filter(pair => !pair.equals(newPair)).length > 0;
    }
    getHostilePlayers(): PlayerPair[] {
        const combatants = this.playerList.getCombatants();
        const hostilePairs: PlayerPair[] = [];
        for (let i = 0; i < combatants.length; i++) {
            for (let j = i + 1; j < combatants.length; j++) {
                if (!this.getAllies(combatants[i]).includes(combatants[j])) {
                    hostilePairs.push(new PlayerPair(combatants[i], combatants[j]));
                }
            }
        }
        return hostilePairs;
    }
    getHash(): number {
        const pairs = this.alliances
            .map(alliance => [
            this.playerList.getPlayerNumber(alliance.players.first),
            this.playerList.getPlayerNumber(alliance.players.second),
            alliance.status
        ])
            .flat();
        // With no one-way edge (every multiplayer game) the input is the pairs
        // alone, so the multiplayer hash stays what it was before the edges.
        const edges = this.oneWay.length
            ? [255, ...this.oneWay.flatMap(([from, to]) => [
                this.playerList.getPlayerNumber(from),
                this.playerList.getPlayerNumber(to)
            ])]
            : [];
        return fnv32a([...pairs, ...edges]);
    }
    debugGetState(): Array<{
        first: Player;
        second: Player;
        status: AllianceStatus;
    }> {
        return this.alliances.map(alliance => ({
            first: alliance.players.first,
            second: alliance.players.second,
            status: alliance.status
        }));
    }
}
