import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { EnterRecyclerTask } from '@/game/gameobject/task/EnterRecyclerTask';
import { AbsorbIntoBuildingTask, canAbsorb } from '@/game/gameobject/task/AbsorbIntoBuildingTask';

/**
 * Outcomes of the fate roll, numbered as retail counts them: the outcome is
 * the number of table entries summed before the sum reached the roll
 * (CaptureManagerClass::DecideUnitFate 0x4723B0, gamemd.exe.asm:192570-192595;
 * the names are the strings at .data:0081B538).
 */
enum CaptureFate {
    Team = 1,
    Grinder = 2,
    Bio = 3,
    Hunt = 4,
    Nothing = 5,
}

/** The loop leaves once this many entries are summed (`cmp var_10, 6`, asm:192577). */
const MAX_TABLE_ENTRIES = 6;

/**
 * Retail CaptureManagerClass::DecideUnitFate 0x4723B0 (gamemd.exe.asm:
 * 192450-192706), run by CaptureUnit after the victim changes hands and by
 * FreeUnit after it goes back to its original owner.
 *
 * 1. The victim's owner at that moment is a human house (HouseClass+0x1EC
 *    IsHumanPlayer, asm:192512-192514) -> nothing, and no roll.
 * 2. The table is chosen from the CONTROLLER's house: its money below
 *    `AICaptureLowMoneyMark` -> LowMoney, else its GetPowerRatio below 1.0
 *    -> LowPower, else the victim's Health / Type->Strength below
 *    `AICaptureWoundedMark` (strictly) -> Wounded, else Normal
 *    (asm:192515-192562).
 * 3. Random(1,100) on the scenario's generator (asm:192565-192570); entries
 *    are summed until the sum reaches the roll, and the count of entries
 *    summed is the outcome. A table that runs out first means nothing.
 * 4. Team -> Hunt (see the ceiling below); Grinder -> the nearest Grinder of
 *    the victim's house, else Hunt; Bio -> the nearest absorber of the
 *    victim's house that admits it, else Hunt; 5 -> nothing; any other count
 *    -> Hunt (asm:192635-192706), armed or not.
 *
 * The roll is the game's synced PRNG, drawn inside the simulation step and
 * only for a victim whose owner is not human, so every peer draws it alike.
 *
 * `game` is the Game: MindControllableTrait receives it under the name
 * `world`.
 */
export function decideCaptureFate(unit: any, controller: any, game: any): void {
    const owner = unit.owner;
    if (!owner.isAi && !owner.isNeutral) {
        return;
    }
    // ceiling: retail runs this for a captured building and for a unit that
    // is freed while off the map: it draws the roll before any building or
    // limbo test (asm:192565 has no such guard). Here neither gets a fate and
    // neither draws the roll. A building has no order queue to take the
    // mission, and a limboed unit (inside a transport or a reactor) has no
    // place on the map to walk from. Peers still draw alike, since every peer
    // skips the same victims; the generator's sequence differs from retail's.
    if (unit.isBuilding() || !unit.isSpawned || unit.isDestroyed) {
        return;
    }
    const general = game.rules.general;
    const house = controller.owner;
    let table: number[];
    if (house.credits < general.aiCaptureLowMoneyMark) {
        table = general.aiCaptureLowMoney;
    }
    else if (isBelowFullPower(house)) {
        table = general.aiCaptureLowPower;
    }
    else if (unit.healthTrait.getHitPoints() / unit.healthTrait.getMaxHitPoints() < general.aiCaptureWoundedMark) {
        table = general.aiCaptureWounded;
    }
    else {
        table = general.aiCaptureNormal;
    }
    const roll = game.generateRandomInt(1, 100);
    let fate = 0;
    let sum = 0;
    for (let i = 0; i < table.length && i < MAX_TABLE_ENTRIES; i++) {
        sum += table[i];
        if (roll <= sum) {
            fate = i + 1;
            break;
        }
    }
    if (!fate || fate === CaptureFate.Nothing) {
        return;
    }
    let task;
    if (fate === CaptureFate.Grinder) {
        const grinder = findNearest(unit, (building: any) => !!building.rules.grinding);
        if (grinder) {
            task = new EnterRecyclerTask(game, grinder);
        }
    }
    else if (fate === CaptureFate.Bio) {
        const absorber = findNearest(unit, (building: any) => canAbsorb(unit, building));
        if (absorber) {
            task = new AbsorbIntoBuildingTask(game, absorber);
        }
    }
    // ceiling: CaptureFate.Team joins the capturer's team in retail
    // (CaptureManagerClass::AddMember) and falls back to Hunt when the
    // capturer has no team or the unit is being freed. The engine has no
    // teams, so Team always hunts - retail's answer for a capturer outside a
    // team. A team's MindControlDecision override of the roll is not modelled
    // either (SPEC-MC-36). Both land with the AI teams.
    if (!task) {
        // ceiling: retail's Mission_Hunt applies to unarmed units too.
        // UnitClass::Mission_Hunt 0x73EFC0 (gamemd.exe.c:683606-683636)
        // deploys a unit whose DeploysInto is a construction yard, or another
        // building when the unit is in a team or the current player's; every
        // other unit runs the foot hunt body 0x4D5350. With no target that
        // body (loc_4D54EE, asm:371837-371888) moves the unit only when its
        // house is not the current player and GameMode_Current == 0; else it
        // calls vt+0x478, a no-op for UnitClass (asm:1713266), and the unit
        // stays in Hunt. HuntTask's own no-target behaviour is the gap
        // (HuntTask.ts ceiling); the deploy branch of 0x73EFC0 is not ported.
        task = new HuntTask(game);
    }
    // Retail queues a new mission; the owner change has already dropped the
    // unit's orders, and this drops whatever reached the queue since.
    const orderTrait = unit.unitOrderTrait;
    orderTrait.clearOrders();
    orderTrait.cancelAllTasks();
    orderTrait.addTask(task);
}

/**
 * Retail HouseClass::GetPowerRatio 0x4FCE30 (asm:450102-450136) below 1.0:
 * PowerOutput < PowerDrain with a drain above 0. HouseClass::UpdatePower
 * 0x508C30 writes PowerOutput 0 while a blackout timer runs or a producer is
 * drained (asm:469345-469367). PowerTrait's `power` is already 0 while
 * drained; the blackout is applied here. PowerTrait.isLowPower does not fit:
 * it reads low during a blackout of a house with no drain, where the ratio is
 * 1.0.
 */
function isBelowFullPower(house: any): boolean {
    // PowerTrait has no getters for these; ProductionTrait reads the same fields.
    const powerTrait = house.powerTrait;
    const output = powerTrait.getBlackoutDuration() > 0 ? 0 : powerTrait.power;
    return powerTrait.drain > 0 && output < powerTrait.drain;
}

/**
 * The building of the unit's house that `accepts` and is nearest to it, by
 * the 3D distance between the two GetCoords cut to an integer
 * (Math::RoundToInt); retail walks the house's Grinders or Absorbers list
 * from the end and keeps a candidate only when it is strictly nearer, so on
 * a tie the one later in the list wins (TechnoClass vtable +0x33C 0x4DFA70
 * and +0x340 0x4DFB70, asm:389059-389300; the decompile labels them
 * FindClosestInfantry and FindClosestUnit). Owned buildings keep their
 * acquisition order here.
 */
function findNearest(unit: any, accepts: (building: any) => boolean): any {
    const buildings = [...unit.owner.buildings];
    const from = unit.position.worldPosition;
    let best;
    let bestDistance = 0x7FFFFFFF;
    for (let i = buildings.length - 1; i >= 0; i--) {
        const building = buildings[i];
        if (building.isDestroyed || !accepts(building)) {
            continue;
        }
        const distance = Math.trunc(from.distanceTo(building.position.worldPosition));
        if (distance < bestDistance) {
            bestDistance = distance;
            best = building;
        }
    }
    return best;
}
