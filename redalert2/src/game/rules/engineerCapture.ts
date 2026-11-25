// Engineer capture arithmetic. Kept free of imports so the statically loaded
// lobby module can read it without pulling in the game-object graph.

/**
 * Hit points one engineer removes, InfantryClass::Mission_Enter 0x519630
 * (gamemd.exe.c:237604-237635): min(hp - trunc(S*CR*0.5), S*(1-CR*0.5)*0.5),
 * the min truncated toward zero.
 */
export function retailEngineerHit(hp: number, strength: number, conditionRed: number): number {
    return Math.trunc(Math.min(hp - Math.trunc(strength * conditionRed * 0.5), strength * (1 - conditionRed * 0.5) * 0.5));
}

/** Engineers needed to take a full-health building: damaging entries plus the capturing one. */
export function engineersToCapture(conditionRed: number, strength: number = 1000): number {
    let hp = strength;
    let hits = 0;
    while (hp / strength > conditionRed) {
        const hit = retailEngineerHit(hp, strength, conditionRed);
        // A modded ConditionRed outside (0, 1] gives a non-positive hit; stop
        // rather than loop forever, since no further entry would lower the health.
        if (hit <= 0) {
            break;
        }
        hp -= hit;
        hits++;
    }
    return hits + 1;
}
