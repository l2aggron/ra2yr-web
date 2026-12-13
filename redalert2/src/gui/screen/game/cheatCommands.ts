// Cheat key commands change the simulation on one peer only, so a network game never has them,
// whatever `runtimeVars.cheatsEnabled` says (it is reachable from the console).
export function cheatCommandsAllowed(isSinglePlayer: boolean, cheatsEnabled: boolean): boolean {
    return isSinglePlayer && cheatsEnabled;
}
