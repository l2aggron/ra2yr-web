import { TriggerCondition } from "@/game/trigger/TriggerCondition";
/**
 * Events 4, 6, 7, 29, 31, 33, 38-43, 48 and 49: the kinds that hold only in a raise of their own kind (SPEC-TRIG-94) and
 * then hold with no test, because the site that raised the kind is the test (HasOccured 0x71E940 c:657504-657543,
 * c:657637-657639, c:657772-657776; SPEC-TRIG-108). Every walk is inside a raise (SPEC-TRIG-121), so the walk decides
 * each of them before a check (TriggerManager.ts `walk`, steps 2 and 3) and the condition has no `check`. The kinds are
 * triggerRaise.ts PLAIN_KINDS, a subset of RAISED_KIND_ONLY.
 */
export class PlainKindCondition extends TriggerCondition {}
