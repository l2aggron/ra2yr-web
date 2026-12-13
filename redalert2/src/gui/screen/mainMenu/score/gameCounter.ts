// Games ended since the page loaded, shown in the score screen header (TXT_GAME).
// Retail: InitGame sets it to 0 (c:252511), a game end adds 1 (c:536055, c:536378).
// Keyed on the game object, not game.id: every skirmish has the id '0' (SkirmishScreen).
let gamesEnded = 0;
const countedGames = new WeakSet<object>();

/** Counts a game end once per game object and returns the game number (the first game is 1). */
export function noteGameEnded(game: object): number {
    if (!countedGames.has(game)) {
        countedGames.add(game);
        gamesEnded++;
    }
    return gamesEnded;
}

export function getGameNumber(): number {
    return gamesEnded;
}
