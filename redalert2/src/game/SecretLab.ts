import { ObjectType } from "@/engine/type/ObjectType";
import { TechnoRules } from "@/game/rules/TechnoRules";

interface SecretLabBuilding {
    secretProduction?: TechnoRules;
}

/**
 * The pool a Secret Lab draws its bonus from: retail concatenates
 * [General] SecretInfantry, SecretUnits and SecretBuildings into ONE index
 * space (Rules+0xD04/0xD20/0xD3C with counts at +0xD10/+0xD2C/+0xD48, total at
 * +0xD54), so the odds of a category are proportional to its list length --
 * stock rules give 4 infantry, 3 units, 1 building, hence 1/8 for GTGCAN.
 * A name with no rules is dropped, as retail's TypeList never stores it.
 */
export function getSecretLabCandidates(rules: any): TechnoRules[] {
    const lists: [string[], ObjectType][] = [
        [rules.general.secretInfantry, ObjectType.Infantry],
        [rules.general.secretUnits, ObjectType.Vehicle],
        [rules.general.secretBuildings, ObjectType.Building],
    ];
    const candidates: TechnoRules[] = [];
    for (const [names, type] of lists) {
        for (const name of names) {
            if (rules.hasObject(name, type)) {
                candidates.push(rules.getObject(name, type) as TechnoRules);
            }
            else {
                console.warn(`[SecretLab] no ${ObjectType[type]} rules for "${name}" listed in [General]; dropped from the draw`);
            }
        }
    }
    return candidates;
}

/**
 * Deal every Secret Lab its bonus type, once, at scenario start -- retail
 * SecretLab_PickProduction (gamemd.exe @0x68C050), whose single caller sits in
 * the scenario-start routine @0x686890. Nothing re-runs it, so capturing a lab
 * never re-rolls what it grants.
 *
 * The de-duplication is reproduced as retail wrote it, i.e. broken: the scratch
 * array whose picked element is compacted away is never read back, so the type
 * lists are indexed with the RAW random number and only the upper bound
 * shrinks. Two labs can therefore be dealt the same bonus, and later labs skew
 * toward the head of the list. Deliberate (see the task's Q5).
 */
export function drawSecretLabProduction(labs: SecretLabBuilding[], candidates: TechnoRules[], generateRandomInt: (min: number, max: number) => number): void {
    // More labs than candidates and retail bails out entirely -- nobody gets a
    // bonus at all.
    if (!labs.length || !candidates.length || labs.length > candidates.length) {
        return;
    }
    let available = candidates.length;
    for (const lab of labs) {
        const roll = generateRandomInt(0, available - 1);
        // Retail guards the decrement with `if (roll < available)`, which the
        // draw range makes unconditionally true.
        available--;
        lab.secretProduction = candidates[roll];
    }
}
