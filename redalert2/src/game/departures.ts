import type { Game } from './Game';
import type { Player } from './Player';
import { ObjectType } from '@/engine/type/ObjectType';

export interface PendingDeparture {
    player: number;
    deadline: number;
    votes: { voter: number; recipient: number }[];
}

export function eligibleAllies(game: Game, player: Player): Player[] {
    if (player.isObserver) return [];
    const settings = game.rules.mpDialogSettings;
    if (!settings.mustAlly || settings.allyChangeAllowed) return [];
    return game.alliances.getAllies(player).filter((p: Player) => !p.isAi && !p.defeated && !p.dropped && !p.resigned);
}

export function hostRecipient(game: Game, allies: Player[]): Player | undefined {
    const rule = game.gameOpts?.leaveRule ?? 'strongest';
    if (rule === 'classic') return undefined;
    if (rule === 'strongest') return [...allies].sort((a, b) => b.score - a.score)[0];
    const ranked = allies.map(player => {
        const assets = player.getOwnedObjects(true);
        const cost = assets.reduce((sum, obj: any) => sum + obj.rules.cost, 0);
        const canBuild = rule === 'noBuild' && assets.some((obj: any) =>
            (obj.type === ObjectType.Building && obj.rules.constructionYard) ||
            (obj.type === ObjectType.Vehicle && game.rules.general.baseUnit.includes(obj.name)));
        return { player, cost, canBuild };
    });
    ranked.sort((a, b) => Number(a.canBuild) - Number(b.canBuild) || a.cost - b.cost);
    return ranked[0]?.player;
}

export function depart(game: Game, player: Player): boolean {
    if (game.gameOpts?.leaveRule && game.gameOpts.leaveVote) {
        const id = game.getPlayerNumber(player);
        if (!game.pendingDepartures.some(entry => entry.player === id)) {
            game.pendingDepartures.push({ player: id, deadline: game.currentTick + 1200, votes: [] });
        }
        return false;
    }
    const transferred = game.redistributeAllPlayerAssets(player);
    game.removeAllPlayerAssets(player);
    return transferred;
}

export function castVote(game: Game, voter: Player, player: number, recipient: number): void {
    const entry = game.pendingDepartures.find(entry => entry.player === player);
    if (!entry || game.currentTick >= entry.deadline) return;
    const allies = eligibleAllies(game, game.getPlayer(player));
    if (!allies.includes(voter) || !allies.some(ally => game.getPlayerNumber(ally) === recipient)) return;
    const id = game.getPlayerNumber(voter);
    if (!entry.votes.some(vote => vote.voter === id)) entry.votes.push({ voter: id, recipient });
}

export function settleDepartures(game: Game): void {
    game.pendingDepartures = game.pendingDepartures.filter(entry => {
        const player = game.getPlayer(entry.player);
        if (player.defeated) return false;
        const allies = eligibleAllies(game, player);
        const ids = allies.map(ally => game.getPlayerNumber(ally));
        const votes = entry.votes.filter(vote => ids.includes(vote.voter));
        let chosen: Player | undefined;
        if (allies.length && votes.every(vote => ids.includes(vote.recipient))) {
            if (allies.length === 1) chosen = allies[0];
            else if (votes.length === allies.length) {
                if (votes.every(vote => vote.recipient === votes[0].recipient)) chosen = game.getPlayer(votes[0].recipient);
            }
            else if (game.currentTick < entry.deadline) return true;
        }
        game.redistributeAllPlayerAssets(player, chosen, allies);
        game.removeAllPlayerAssets(player);
        return false;
    });
}
