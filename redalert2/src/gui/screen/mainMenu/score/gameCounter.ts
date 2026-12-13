// Games ended since the page loaded, shown in the score screen header (TXT_GAME).
// Retail: InitGame sets it to 0 (c:252511), a game end adds 1 (c:536055, c:536378).
let gamesEnded = 0;
let lastCountedGameId: string | undefined;

/** Counts a game end once per game id and returns the game number (the first game is 1). */
export function noteGameEnded(gameId: string): number {
    if (gameId !== lastCountedGameId) {
        lastCountedGameId = gameId;
        gamesEnded++;
    }
    return gamesEnded;
}

export function getGameNumber(): number {
    return gamesEnded;
}
