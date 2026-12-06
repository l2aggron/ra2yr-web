import { FactoryType, ObjectType, TechnoRules } from "../../../game-api";
import { isRefineryBuilding } from "../common/utils";

// RA1 AI_Raise_Money sell ladder: the luxury tech a broke bot liquidates
// first, in order. Retail YR has no such step (HouseClass::AI_Update 0x4FD500
// knows only the fire sale); the bot is not retail here.
// NOTE: GAAIRC/AMRADR deliberately absent — they're the Allied AIRCRAFT
// FACTORY (and the USA radar); selling them grounds the air force and
// crashes any airborne Harriers. They can still go under the later steps.
export const SELL_LADDER = [
    "GAGAP", "GASPYSAT",
    "GADEPT", "NADEPT", "YADEPT", "YAGRND",
    "NARADR", "NAPSIS",
    "GAWEAT", "GACSPH", "NAMISL", "NAIRON", "YAPPET", "YAGNTC",
    "GATECH", "NATECH", "YATECH",
];

export type OwnedBuilding = { id: number; rules: TechnoRules };

/**
 * SPEC-BOT-19: what a broke bot with no income never sells: its construction
 * yard (it builds the refinery), a power plant (Power > 0: the refinery and
 * the factories need it), a refinery, or an unsellable building.
 */
const neverSold = (rules: TechnoRules): boolean =>
    rules.constructionYard || rules.power > 0 || isRefineryBuilding(rules) || rules.unsellable;

/**
 * SPEC-BOT-19: the one building a broke bot with no income sells on this pass,
 * or undefined. The first step that has a building wins:
 * a. the luxury ladder (`SELL_LADDER`), in its order;
 * b. a base defence (`IsBaseDefense=`, the flag the bot's defence budget counts);
 * c. a second copy of a factory type (`Factory=`); the first copy stays;
 * d. the most expensive other building (rules `Cost=`).
 * Never a building of `neverSold`. Ties go to the lowest id, so the choice is
 * the same on every lockstep client.
 */
export function pickEmergencySale(owned: OwnedBuilding[]): OwnedBuilding | undefined {
    const candidates = owned
        .filter((b) => b.rules.type === ObjectType.Building && !neverSold(b.rules))
        .sort((a, b) => a.id - b.id);
    for (const name of SELL_LADDER) {
        const hit = candidates.find((b) => b.rules.name === name);
        if (hit) {
            return hit;
        }
    }
    const defence = candidates.find((b) => b.rules.isBaseDefense);
    if (defence) {
        return defence;
    }
    const factoryTypesSeen = new Set<FactoryType>();
    for (const b of candidates) {
        if (b.rules.factory === FactoryType.None) {
            continue;
        }
        if (factoryTypesSeen.has(b.rules.factory)) {
            return b;
        }
        factoryTypesSeen.add(b.rules.factory);
    }
    let priciest: OwnedBuilding | undefined;
    for (const b of candidates) {
        if (!priciest || b.rules.cost > priciest.rules.cost) {
            priciest = b;
        }
    }
    return priciest;
}
