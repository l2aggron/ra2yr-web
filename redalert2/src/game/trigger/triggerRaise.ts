import { EventType } from "@/game/event/EventType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { crushesAllWalls } from "@/game/gameobject/unit/crush";
import { isVehicleBuilding } from "@/game/houseTracking";

// SetReference and team destruction share the game event queue (SPEC-TRIG-126).
export const TAG_CHANGE = -1;
export const TAG_RELEASE = -2;
export interface TagChange {
    type: typeof TAG_CHANGE;
    object: { readonly id: number; tag?: unknown };
    from: unknown;
    to: unknown;
    /** The object that `object` replaces: the tag moves only while this one still holds it. */
    source?: { readonly id: number };
}
export interface TagRelease {
    type: typeof TAG_RELEASE;
    tag: { id: string };
}

/**
 * The parts of retail's event raise that do not belong to one trigger walk (triggerWalk.ts): where a
 * tag attaches (its list), which event kinds answer only the raise of their own kind, which kinds the
 * fired mask latches, the order in which the logic loop raises the logic tags (SPEC-TRIG-8..13, -91..97),
 * the frames of the house pass (SPEC-TRIG-99), and the raises that the game events of objects make (SPEC-TRIG-98, -107..-111, -113, -114, -116..-118). Addresses are
 * gamemd.exe 1.001; `c:` and `asm:` are lines of
 * kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/gamemd.exe.c and gamemd.exe.asm.
 */

/**
 * The attach flags of a tag: the OR over the events and the actions of every trigger of its chain
 * (TriggerType 0x7271E0 c:665441-665466, TagType 0x6E61F0 asm:1281013-1281035). At scenario start a
 * tag with bit 4 joins the map list, with bit 0x10 the logic list, with bit 8 the list of its house
 * (c:535506-535558).
 */
export const ATTACH_CELL = 1;
export const ATTACH_OBJECT = 2;
export const ATTACH_MAP = 4;
export const ATTACH_HOUSE = 8;
export const ATTACH_LOGIC = 0x10;

/** The event table 0x71F680 (asm:1375086-1375160), one kind list per flag. */
const EVENT_ATTACH: ReadonlyArray<readonly [number, ReadonlySet<number>]> = [
    [ATTACH_CELL, new Set([0, 1, 4, 8, 24, 25, 26, 31, 53, 54, 59])],
    [ATTACH_OBJECT, new Set([0, 1, 2, 4, 6, 7, 8, 29, 33, 34, 35, 38, 39, 40, 41, 42, 43, 44, 48, 49])],
    [ATTACH_MAP, new Set([8, 24])],
    [ATTACH_HOUSE, new Set([3, 5, 8, 9, 10, 11, 12, 15, 16, 17, 18, 19, 20, 21, 22, 30, 32, 52, 55, 56, 57, 58])],
    [ATTACH_LOGIC, new Set([8, 13, 14, 23, 27, 28, 36, 37, 45, 46, 47, 50, 51, 60, 61])],
];

/** The attach flags of one event kind (0x71F680). */
export function eventAttach(kind: number): number {
    let flags = 0;
    for (const [flag, kinds] of EVENT_ATTACH) {
        if (kinds.has(kind)) {
            flags |= flag;
        }
    }
    return flags;
}

/** The action kinds that attach to an object, the only flag an action gives (0x6E3EE0 asm:1276432-1276450). */
const OBJECT_ACTIONS: ReadonlySet<number> = new Set([14, 32, 60, 61, 62, 91, 111]);

/** The attach flags of one action kind (0x6E3EE0). */
export function actionAttach(kind: number): number {
    return OBJECT_ACTIONS.has(kind) ? ATTACH_OBJECT : 0;
}

/**
 * The event kinds that hold only in a raise of their own kind: HasOccured 0x71E940 returns false for
 * them when the raised kind differs (c:657504-657543). Kinds 19-22 stand in that switch too, but the
 * test before it leaves them out (c:657504). Every other kind is tested in a raise of any kind.
 */
export const RAISED_KIND_ONLY: ReadonlySet<number> = new Set([
    1, 2, 3, 4, 6, 7, 18, 23, 24, 25, 26, 29, 31, 33, 34, 35, 38, 39, 40, 41, 42, 43, 44, 48, 49, 50, 53, 54, 59,
]);

/**
 * The event kinds whose mask bit RegisterEvent sets when they hold while the persistent flag is set
 * (0x7264C0 c:664632-664633): StateA 0x71F950 (c:658145-658190) and StateB 0x71F9C0 (c:658194-658212).
 * StateA lists 1-4, 6, 7, 18-26, 29, 31, 33-35, 38-44, 48-50, 53, 54, 59; StateB takes out 1, 6, 31, 44, 59.
 */
export const LATCH_KINDS: ReadonlySet<number> = new Set([
    2, 3, 4, 7, 18, 19, 20, 21, 22, 23, 24, 25, 26, 29, 33, 34, 35, 38, 39, 40, 41, 42, 43, 48, 49, 50, 53, 54,
]);

/**
 * The gates of the logic loop, each read again at the tag it guards (0x55AFB0 reloads the Scenario
 * pointer after every raise group, c:291298, c:291309, c:291318).
 */
export interface LogicGates {
    /** Scenario+0x34BE: a crate was picked up (c:103908). */
    crate(): boolean;
    /** Scenario+0x34AA: a global or a local took a new value (c:538958, c:539077). */
    variable(): boolean;
    /** Scenario+0x34AB: the ambient light stepped (c:291501). */
    light(): boolean;
    /** The mission timer runs and has no time left (c:291319-291332). */
    missionTimer(): boolean;
}

/**
 * The tag loop of 0x55AFB0 (c:291289-291341): each logic tag, from index 0, gets the raises 50 (crate
 * gate), 27, 28, 36, 37 (variable gate), 45, 46 (light gate), 13, 51 (no gate) and 14 (mission-timer
 * gate), in that order. A raise that returns true ends the kinds of that tag (`goto LABEL_22`) and the
 * loop goes on to the next tag. What retail does after the loop (the timer stop c:291343-291364, the
 * flag clear c:291366-291369) is the caller's.
 */
export function runLogicLoop<T>(tags: readonly T[], gates: LogicGates, raise: (tag: T, kind: number) => boolean): void {
    for (let index = 0; index < tags.length; index++) {
        const tag = tags[index];
        if (gates.crate() && raise(tag, 50)) {
            continue;
        }
        if (gates.variable() && (raise(tag, 27) || raise(tag, 28) || raise(tag, 36) || raise(tag, 37))) {
            continue;
        }
        if ((gates.light() && (raise(tag, 45) || raise(tag, 46))) || raise(tag, 13) || raise(tag, 51)) {
            continue;
        }
        if (gates.missionTimer()) {
            raise(tag, 14);
        }
    }
}

/**
 * The kinds that hold with no test in a raise of their own kind: HasOccured 0x71E940 has no case of
 * its own for them after the raised-kind test (c:657506-657543), so they reach the last step and return
 * true (c:657637-657639, SPEC-TRIG-25, -108; for 31 the `default: return 1` at c:657772-657776, SPEC-TRIG-118).
 * The site that raises them is the test.
 */
export const PLAIN_KINDS: ReadonlySet<number> = new Set([4, 6, 7, 29, 31, 33, 38, 39, 40, 41, 42, 43, 48, 49]);

/** The bridge spec of the port (Bridges.ts `BridgeSpec`) as the bridge raise reads it: the head cells and the height. */
export interface BridgeStripSpec {
    start: { rx: number; ry: number };
    end: { rx: number; ry: number };
    isHigh: boolean;
}

/** The reach of the far-head search of a high bridge: 0x570AE0 gives up at step 30 (c:307009-307039, `v53 == 30`). */
export const HIGH_BRIDGE_REACH = 30;

/**
 * The bridge spec of a destroyed bridge piece: the spec of the target of an ObjectDestroy event when the target is a
 * bridge overlay (BridgeTrait `bridgeSpec`, set by Game.ts at init and by CabHutTrait.ts at a repair). Undefined for
 * any other event, and for a bridge piece that has no spec.
 */
export function destroyedBridgeSpec(event: any): BridgeStripSpec | undefined {
    if (event.type !== EventType.ObjectDestroy) {
        return undefined;
    }
    const target = event.target;
    if (!target?.isOverlay?.() || !target.isBridge()) {
        return undefined;
    }
    return target.bridgeTrait?.bridgeSpec ?? undefined;
}

/**
 * The cells of the strip raise 0x575EE0 (c:311258-311408) for one bridge, as retail cell X, Y in raise order
 * (SPEC-TRIG-118). The overlay cell of retail is the port's piece cell one step across the bridge (Game.ts places a
 * piece one cell before its overlay), so the strip runs on the middle line of the three piece lines: the row
 * r = start.ry + 1 for a bridge along x (`start.rx !== end.rx`), the column c = start.rx + 1 for a bridge along y.
 * - Along x, at each x in rising order: (x, r), (x, r + 1), (x, r - 1), (x, r - 2) (c:311331-311367).
 * - Along y, at each y in rising order: (c, y), (c + 1, y), (c - 1, y), (c - 2, y) (c:311368-311403).
 * - A low bridge runs from the start head's step to the end head's step, the end left out (c:311298-311323, the
 *   callers 0x57C870, 0x57C990, 0x57DAF0, 0x57DC20 hand it the two ends of the overlay run).
 * - The high bridge near head lies one step past spec.start and the far head is level with spec.end (SPEC-BRDG-33).
 *   The strip runs from spec.start + 2 up to but excluding spec.end (0x570AE0 c:307129-307144
 *   calls it with head + dir and the far head); when the heads are HIGH_BRIDGE_REACH or more cells apart, the far
 *   head search fails and there is no strip (c:307009-307039).
 * ceiling: the ends come from the spec, not from a live walk over the overlays (the port removes a destroyed overlay):
 * two low bridges in one line with no gap would make one walk in retail and two strips here.
 * ceiling: the fourth cell is the third plus one step in plain arithmetic; retail adds the step to the cell it got,
 * which is the shared off-map cell (g_CellClassArray) when the third lies off the map (c:311361, c:311399). The two
 * differ only at the map edge, where the port's off-map cell holds no tag. Upgrade path: model the off-map cell.
 */
export function* bridgeStrip(spec: BridgeStripSpec): Generator<{ x: number; y: number }> {
    const alongX = spec.start.rx !== spec.end.rx;
    const from = alongX ? spec.start.rx : spec.start.ry;
    const to = alongX ? spec.end.rx : spec.end.ry;
    const nearHead = spec.isHigh ? from + 1 : from;
    if (spec.isHigh && to - nearHead >= HIGH_BRIDGE_REACH) {
        return;
    }
    const line = alongX ? spec.start.ry + 1 : spec.start.rx + 1;
    for (let step = spec.isHigh ? nearHead + 1 : nearHead; step < to; step++) {
        for (const across of [line, line + 1, line - 1, line - 2]) {
            yield alongX ? { x: step, y: across } : { x: across, y: step };
        }
    }
}

/** What `bridgeRaises` reads of the game, each read made when the raise before it has run. */
export interface BridgeRaiseView<T> {
    /** The cell at retail cell X, Y (the tiles' `rx`, `ry`), undefined off the map. */
    cellAt(x: number, y: number): unknown;
    /** The tag `holder` holds now (Cell+0x3C); undefined for none. */
    tagOf(holder: unknown): T | undefined;
}

/**
 * The raises of one destroyed bridge piece with spec `spec`: each cell of `bridgeStrip` that holds a tag raises 31 on
 * it, with no object and no cell (`RaiseEvent(tag, 31, 0, 0, ...)`, c:311309-311403), so no raise detaches anything
 * (c:614571-614580). A generator: the tag of each cell is read after the raises before it (SPEC-TRIG-118).
 * ceiling: the port raises one strip per destroyed piece, the main piece and each domino piece (BridgeTrait.ts
 * `onDestroy`). Retail raises from the six destroy paths (c:316340, c:316017, c:317366, c:317048, c:307142,
 * c:311655): whether 0x571490 calls 0x571050 twice for one cell was not read, so a whole bridge may take n + 1 strips
 * in retail where the port makes n, and the domino of a low bridge here can make strips retail does not.
 * Upgrade path: raise from the bridge's own destroy paths once they are read.
 * ceiling: a hit on a whole head of a low bridge turns it into a stub in retail with no raise (c:315974-315995,
 * c:316304-316321); the port destroys the head piece, so it raises. Upgrade path: the stub stage of a low bridge.
 */
export function* bridgeRaises<T>(spec: BridgeStripSpec, view: BridgeRaiseView<T>): Generator<CellRaise<T>> {
    for (const { x, y } of bridgeStrip(spec)) {
        const cell = view.cellAt(x, y);
        const tag = cell === undefined ? undefined : view.tagOf(cell);
        if (tag !== undefined) {
            yield { tag, kind: 31, object: undefined, cell: undefined };
        }
    }
}

/**
 * One raise that a game event makes: the tag that `holder` holds is raised with `kind`, and `object` is
 * the object retail hands RaiseEvent (its a3), the one a fire detaches (c:614571-614580).
 */
export interface ObjectRaise {
    holder: unknown;
    kind: number;
    object: unknown;
}

/** The attacker info of the port (Warhead.ts WeaponInfo): the shooter, the destroyer techno, the house. */
interface AttackerInfo {
    obj?: unknown;
    destroyer?: unknown;
    player?: unknown;
}

/**
 * The shooting techno of ReceiveDamage (`v30`) is there when the attacker info names a shooter or a
 * destroyer. A house alone (the Lightning Storm sends `{ player }`) is no shooter: the damage raises that
 * need one (38, 39, 40, the second 41, 6, 44: c:418938, c:418954, c:418972, c:418986, c:419007, c:419018)
 * stay out, as event 44 does in its check (`!a7`, c:657637).
 */
export function hasShooter(info: AttackerInfo | undefined): boolean {
    return !!info && (!!info.obj || !!info.destroyer);
}

/**
 * A killer is there when the attacker info names a shooter, a destroyer or a house: ReceiveDamage calls
 * Record_The_Kill with the shooter (vtbl+224) or, when only a house killed, the house path (vtbl+228,
 * c:418997-419000), and either raises the killer kinds (c:636331-636346).
 */
function hasKiller(info: AttackerInfo | undefined): boolean {
    return !!info && (!!info.obj || !!info.destroyer || !!info.player);
}

/**
 * The raises of one game event of the port, in retail order (SPEC-TRIG-98, -107). `conditionRed` is rules
 * [AudioVisual] ConditionRed. Events of other types raise nothing.
 * - InflictDamage, ObjectClass::ReceiveDamage (c:418891-418987): the yellow stage when the hit takes the
 *   object from at least half its strength to below half and leaves it alive (c:418897, an `else if` after
 *   the cap of a killing hit); the red stage, which replaces it, when the hit takes it from above
 *   Strength * ConditionRed to below that, a killing hit too (c:418901-418903). Yellow raises 39 (shooter
 *   present) then 42 (c:418936-418948), red 40 (shooter present) then 43 (c:418952-418964); a hit from
 *   full strength then raises 38 (shooter present), 41, and 41 again when a shooter is present
 *   (c:418968-418987). A shooter is `hasShooter`; a house alone is none.
 * - ObjectAttacked: 6 then 44 when the damage is above 0 (c:418888), a shooter is present and the hit did
 *   not kill (`v13 != 4`, c:419005-419024); the port sends this event after the damage, so they follow the
 *   kinds above.
 * - ObjectDestroy, Record_The_Kill (vtbl+224, called at c:418998): for an object that is not a vehicle,
 *   TechnoClass 0x702D40 raises 6, 4 and 7 when a killer (`hasKiller`: a shooter or a house) is present, then 48 and 29 (c:636136-636166); for a
 *   vehicle, UnitClass 0x744720 raises 7 when a killer is present, 48 and 29, then calls the base, which
 *   raises 6 and 4 when a killer is present and leaves out 7, 48, 29 for a Unit (c:687177-687189, c:636151).
 * - ObjectOwnerChange: 48 then 29, as the capture 0x7014A0 calls the same slot with no killer (c:635190).
 * - EnterObject: 1 on the tag of the target, with the entering object as the raise object (c:237392-237969,
 *   c:241970, c:680260).
 * - CratePickup: 49 on the tag of the unit that picked the crate up, itself the raise object (c:103904).
 * ceiling: the gate `+0x338`/HasAnyMission of 0x744720 (c:687180) was not read; every vehicle death raises.
 * ceiling: the 48 that an entry raises on the entering object's own tag (c:237447, c:237657, c:680324) and
 * the 6/44 of a bullet by its warhead byte +341 (c:84046-84047) were not read; neither is raised.
 * ceiling: retail stops the kinds of one site once the object is no longer alive (`+144`, e.g. c:418942);
 * the port plays the events of a tick at its end, so every raise of an event runs.
 */
export function objectRaises(event: any, conditionRed: number): ObjectRaise[] {
    const raises: ObjectRaise[] = [];
    const on = (holder: unknown, object: unknown, ...kinds: number[]) => {
        for (const kind of kinds) {
            raises.push({ holder, kind, object });
        }
    };
    switch (event.type) {
        case EventType.InflictDamage: {
            const target = event.target;
            const attacker = hasShooter(event.attacker);
            const before: number = event.prevHitPoints;
            const after: number = event.hitPoints;
            const strength: number = event.maxHitPoints;
            const red = strength * conditionRed;
            let stage = 1;
            if (after > 0 && before >= strength >> 1 && after < strength >> 1) {
                stage = 2;
            }
            if (before > red && after < red) {
                stage = 3;
            }
            if (stage === 2) {
                if (attacker) on(target, target, 39);
                on(target, target, 42);
            }
            else if (stage === 3) {
                if (attacker) on(target, target, 40);
                on(target, target, 43);
            }
            if (after !== before && before === strength) {
                if (attacker) on(target, target, 38);
                on(target, target, 41);
                if (attacker) on(target, target, 41);
            }
            break;
        }
        case EventType.ObjectAttacked:
            // ReceiveDamage returns before any raise when the damage is 0 (c:418888) and takes the heal
            // branch, which raises nothing, when it is below 0 (c:419037-419043).
            if (event.damage > 0 && !event.targetDies && hasShooter(event.attacker)) {
                on(event.target, event.target, 6, 44);
            }
            break;
        case EventType.ObjectDestroy: {
            const target = event.target;
            const killer = hasKiller(event.attackerInfo);
            if (target.isVehicle() && killer && !hasShooter(event.attackerInfo)) {
                // A house alone killed it: ReceiveDamage calls vtbl+228 = 0x703230 (c:418997-419000), which
                // raises 6 and 4 and leaves 7, 48, 29 out for a Unit (WhatAmI 1, c:636326-636356).
                // ceiling: retail also takes this path when a shooter exists but the killing house is not its
                // house (c:418997); the port does not model that case.
                on(target, target, 6, 4);
            }
            else if (target.isVehicle()) {
                if (killer) on(target, target, 7);
                on(target, target, 48, 29);
                if (killer) on(target, target, 6, 4);
            }
            else {
                if (killer) on(target, target, 6, 4, 7);
                on(target, target, 48, 29);
            }
            break;
        }
        case EventType.ObjectOwnerChange:
            on(event.target, event.target, 48, 29);
            break;
        case EventType.EnterObject:
            on(event.target, event.source, 1);
            break;
        case EventType.CratePickup:
            on(event.source, event.source, 49);
            break;
    }
    return raises;
}

/**
 * The house whose list a game event raises with kind 6, or undefined (SPEC-TRIG-122..-124). Retail
 * HouseClass::NotifyUnderAttack 0x4F93E0 raises 6 on every tag of the house list, from the first to the last, with
 * no object and the empty cell (c:210963-210968); its early return on IsVehicle (c:210905-210909) never fires from
 * the two callers, which test the same slot first. The callers:
 * - ObjectAttacked, BuildingClass::ReceiveDamage 0x442230 (c:57966-57976): the building is alive after the hit,
 *   there is a shooter (`hasShooter`), the damage state is not 0 (here: damage above 0, the gate of the object raise
 *   6/44, SPEC-TRIG-107), the type is not Insignificant (type+562) and IsVehicle (vtbl+0x80) is false. There is
 *   no alliance test.
 * - TemporalWarpStart, TemporalClass::Fire 0x71AF20 at the first link (c:654454-654467): the target is a building
 *   (WhatAmI 6), not Insignificant, and IsVehicle is false. No damage gate and no alive gate.
 * The house is the event's `owner`, the target's house when the event was made (retail reads `target+540` at the
 * call, c:57975, c:654462).
 * ceiling: the house lists are fixed at init (TriggerManager.ts `houseTags`), where retail re-reads the count at each
 * step of the walk (c:210967), so a tag that a raise adds to the list is not raised in the same walk. Upgrade path: the
 * other writers of House+0x38.
 * ceiling: the port raises at the end of the tick, after every hit of the tick, where retail raises inside the hit;
 * the house is captured at the hit, so a capture later in the tick does not move the list. Upgrade path: raise from
 * the damage call.
 * ceiling: retail 0x442230 returns before any damage when the building hits itself and its type byte +0xCA0 is clear
 * (asm:118118-118126); the key of +0xCA0 is not read, and a self-hit that the port lets through also raises 6 here.
 * Two more branches of 0x442230 return 0 before the raise: v7[5823] && !(_BYTE)v84 (c:57756) and
 * v7[5814] && v7[563] (c:57766). Byte 563 is Immune (c:422121-422123): Warhead.canDamage already refuses an Immune
 * target for a warhead that is not temporal, without the test of v7[5814]. The keys of 5814 and 5823 and the argument
 * v84 are not identified, and the first branch is not modelled. Upgrade path: identify them and gate the damage itself.
 */
export function underAttackHouse(event: any): unknown | undefined {
    switch (event.type) {
        case EventType.ObjectAttacked:
            if (!(event.damage > 0 && !event.targetDies && hasShooter(event.attacker))) {
                return undefined;
            }
            break;
        case EventType.TemporalWarpStart:
            break;
        default:
            return undefined;
    }
    const target = event.target;
    if (!target.isBuilding() || target.rules.insignificant || isVehicleBuilding(target)) {
        return undefined;
    }
    return event.owner;
}

/**
 * True for an infantryman whose type has `Agent=yes`: WhatAmI 15 and InfantryType+0xEC4 (c:180438-180440, the
 * reader c:244940-244944). The cell entry raises 53 and 54 only for such an object.
 */
export function isAgent(object: any): boolean {
    return !!object?.isInfantry?.() && !!object.rules?.agent;
}

/** The line flags of a cell (CellClass+0x140), set at scenario start by PostProcessReveal (c:300584-300628). */
export const ROW_FLAG = 0x100000;
export const COLUMN_FLAG = 0x200000;

/** One raise of a cell entry: `tag` is raised with `kind`; `object` is the entering object, `cell` the raise cell (a4). */
export interface CellRaise<T> {
    tag: T;
    kind: number;
    object: unknown;
    cell: unknown;
}

/** A cell as the zone test reads it: retail cell X, Y, the level (CellClass+283), and the land type on a bridge, if any. */
export interface ZoneCell {
    rx: number;
    ry: number;
    z: number;
    onBridgeLandType?: unknown;
}

/** What the zone test 0x56D100 reads of the map. */
export interface ZoneView {
    /**
     * The zone of `cell` (at bridge level when `onBridge`) for the movement of `mover`; undefined for a cell in no zone.
     * Retail 0x56D230 (c:304132-304210) reads the zone map of the mover's MovementZone.
     */
    zoneOf(cell: ZoneCell, onBridge: boolean, mover: any): number | undefined;
    /** `[Map] Size` width and height (MapClass+0xF4, +0xF8). */
    mapSize(): { width: number; height: number };
    /** The local size in cells, `[Map] LocalSize` (MapClass+0xFC..+0x108). */
    localSize(): { x: number; y: number; width: number; height: number };
}

/**
 * The zone view of a game map (GameMap): the zone of a cell is its island in the passability graph of the mover
 * (Terrain.ts `getIslandIdMap`, keyed by speed type, infantry or not, and `crushesAllWalls`, as HoverLocomotor.ts passes
 * them), the size `[Map] Size` (MapBounds keeps it in half cells) and the local size the raw `[Map] LocalSize`.
 * Reading a zone brings the graph of that key up to date, as a path search would: the zone raise calls it only while
 * the map list holds a tag with an event 24 (SPEC-TRIG-116).
 * ceiling: the islands of the port are not the zones of 0x56D230: retail reads a zone map per MovementZone, the port the
 * graph per speed type with its blockers (buildings, walls, reserved cells), so a zone can differ around buildings and
 * walls, and retail's branch for MovementZone -1 (always holds) has no port value. Upgrade path: a zone map per
 * MovementZone built as 0x56D230 reads it.
 * ceiling: MapBounds raises the local X to 2 and caps the local width (MapBounds.fromMapFile); whether retail clamps
 * MapClass+0xFC the same way was not read.
 */
export function mapZoneView(map: any): ZoneView {
    // Terrain.getIslandIdMap is private; MapApi.ts reads it the same way.
    const terrain = map.terrain as any;
    return {
        zoneOf: (cell, onBridge, mover) => terrain
            .getIslandIdMap(mover.rules.speedType, mover.isInfantry(), crushesAllWalls(mover.rules.movementZone))
            .get(cell, onBridge),
        mapSize: () => {
            const full = map.mapBounds.getFullSize();
            return { width: full.width / 2, height: full.height / 2 };
        },
        localSize: () => map.mapBounds.getRawLocalSize(),
    };
}

/**
 * LayerClass::IsWithinUsableArea 0x578460 with a3 = 1 (c:313188-313211), for the cell at retail X `rx`, Y `ry` and
 * level `level` (CellClass+283): x + y lies in (level + W + 2 * L.y, level + W + 2 * (L.y + L.h) + 2], x - y is below
 * 2 * (L.x + L.w) - W and y - x below W - 2 * L.x, where W is `[Map] Size` width and L the local size.
 * ceiling: retail adds 1 to the level when the byte CellClass+284 is set and x + y is below level + W + 2 * L.y + 4
 * (c:313198-313199); the byte was not read and counts as 0. Upgrade path: read the writers of CellClass+284.
 */
export function isWithinUsableArea(rx: number, ry: number, level: number, size: { width: number }, local: { x: number; y: number; width: number; height: number }): boolean {
    const sum = rx + ry;
    const width = size.width;
    return sum > level + width + 2 * local.y
        && sum <= level + width + 2 * (local.y + local.height) + 2
        && rx - ry < 2 * (local.x + local.width) - width
        && ry - rx < width - 2 * local.x;
}

/** The map diamond of 0x56D100 (c:304106-304109): x + y in (W, W + 2H], |x - y| below W, with W, H the `[Map] Size`. */
export function inMapDiamond(rx: number, ry: number, size: { width: number; height: number }): boolean {
    const sum = rx + ry;
    return sum > size.width && rx - ry < size.width && ry - rx < size.width && sum <= size.width + 2 * size.height;
}

/**
 * The zone test of a zone raise, 0x56D100 (c:304089-304127, `retn 18h` asm:639747) as 0x4D85D0 calls it (asm:377155-377259):
 * a2 the zone cell of the tag, a3 the mover's cell, a4 its MovementZone (TechnoType+0x5B4), a5 bit 0x100 of the tag cell's
 * flags, a6 IsOnBridge of the mover (vtbl+0xBC), a7 = 0. A tag cell outside the usable area of 0x578460 and inside the
 * map diamond holds for every mover; otherwise both cells must have a zone, and the same one, the tag cell's read at
 * bridge level when it has a bridge, the mover's at its own level. With a7 = 0 the mover-side shortcut (c:304120) never
 * runs.
 * ceiling: the port's mover cell is the cell it entered; retail reads the cell of the locomotor's destination
 * (GetDestination, vtbl+0x4C). Upgrade path: hand the raise the locomotor's destination cell.
 */
export function zoneEntryHolds(view: ZoneView, zoneCell: ZoneCell, mover: any, moverCell: ZoneCell): boolean {
    const size = view.mapSize();
    if (!isWithinUsableArea(zoneCell.rx, zoneCell.ry, zoneCell.z, size, view.localSize()) && inMapDiamond(zoneCell.rx, zoneCell.ry, size)) {
        return true;
    }
    const moverZone = view.zoneOf(moverCell, !!mover.onBridge, mover);
    const tagZone = view.zoneOf(zoneCell, zoneCell.onBridgeLandType !== undefined, mover);
    return tagZone !== undefined && tagZone === moverZone;
}

/**
 * The zone cell of a tag (Tag+0x30): its last target when that is a cell. The targets of a tag are its objects, then its
 * cells in `[CellTags]` order with a skipped line left out (TriggerManager.ts `init`), and the `[CellTags]` reader writes
 * Tag+0x30 at each line it does not skip (asm:1279435-1279443, call c:145603), so the last one wins. A detach does not
 * clear it. Undefined when no cell holds the tag.
 * ceiling: retail keeps {0, 0} (the constructor, c:614112) for a tag that no cell holds and tests that cell; the port
 * gives such a tag no zone raise. Upgrade path: a zone cell {0, 0} and a cell lookup off the map.
 */
export function lastCell(targets: readonly unknown[]): ZoneCell | undefined {
    const last = targets[targets.length - 1] as ZoneCell | undefined;
    return last !== undefined && typeof last === "object" && "rx" in last ? last : undefined;
}

/** What `cellRaises` reads of the game, each read made when the raise before it has run. */
export interface CellRaiseView<T> extends ZoneView {
    /**
     * The map list (retail 0x8B41AC, filled at scenario start in tag order, c:535505-535522): every tag with the map flag,
     * in `[Tags]` order. A destroyed tag stays on it; its triggers are finished, so its raise walks none. Retail takes it
     * off and steps the loop index back (c:614257-614286), which visits the same tags.
     */
    zoneTags(): readonly T[];
    /** The zone cell of `tag` (`lastCell`), or undefined. */
    zoneCell(tag: T): ZoneCell | undefined;
    /** The tag `holder` holds now: Object+0x34 for an object, Cell+0x3C for a cell; undefined for none. */
    tagOf(holder: unknown): T | undefined;
    /** True when the chain of `tag` has an event of `kind` (TagClass::HasCrossesHorizontalLineEvent, ...Vertical...). */
    chainHas(tag: T, kind: number): boolean;
    /** The line flags of `cell`; for undefined, those of the one cell retail returns for every coordinate off the map. */
    lineFlags(cell: unknown): number;
    /** The cell at retail cell X, Y (the tiles' `rx`, `ry`), undefined off the map. */
    cellAt(x: number, y: number): unknown;
    /** The line scan rect, MapClass+0x124 (GameMap.ts `getLineScanRect`). */
    scanRect(): { x: number; y: number; width: number; height: number };
}

/**
 * The raises of one cell entry (an EnterTile game event: `target` the cell, `source` the object), in the order of
 * FootClass::UpdatePosition 0x4D85D0, branch a4 == 2 (c:180429-180482), then the object's own tag (0x6F5090,
 * c:626965-626967). A generator: the caller runs each raise before it asks for the next, so every tag below is read
 * after the raises before it, as retail reads it (SPEC-TRIG-113, -114).
 * 1. An object in the air raises nothing.
 * 2. The tag of the entered cell is read once (v43, c:180429). Unless the cell has a bridge and the object is not on
 *    it (`(flags & 0x500) == 0 || OnBridge`, c:180430), that tag gets 1, 59 and, for an agent (`isAgent`), 53, 54
 *    (c:180435-180445). A detach by the raise of 1 does not take the later kinds off that tag.
 * 3. When the entered cell has the row flag, each cell of its row in the scan rect, in rising x, whose tag has an
 *    event 25 gets 25 (c:180450-180466).
 * 4. The column flag is read at the last cell the row scan read, or at the entered cell when no row scan ran
 *    (asm:377074, asm:377103-377106). When it is set, each cell of the entered cell's column in the scan rect, in
 *    rising y, whose tag has an event 26 gets 26 (c:180467-180482).
 * 5. Each tag of the map list (`zoneTags`, read before each tag), with or without a tag on the entered cell and with no
 *    bridge gate, whose chain has an event 24 (asm:1281148) and that has a zone cell gets 24 when `zoneEntryHolds`
 *    holds for that cell and the object (c:180483-180512, SPEC-TRIG-116).
 * 6. While the object is alive (+144, c:180544-180546), its own tag gets 34 with no cell.
 * The raise cell of 1, 59, 53, 54, 25, 26 and 24 is the entered cell (vtbl+0x1B8 of the object), not the cell of the
 * raised tag. For 24 retail passes the cell of GetDestination (asm:377224-377250); see the ceiling of `zoneEntryHolds`.
 * ceiling: retail raises on arrival in the cell (a4 == 2); the port raises at each change of cell (MoveTrait.ts
 * EnterTileEvent). Whether a flying object passes 0x4D85D0(2) was not read; the port raises nothing for it, and its 59
 * comes from the overflight (`overflightRaises`). Upgrade path: read the callers of 0x4D85D0 for an aircraft.
 * ceiling: of the gate bits 0x500 only 0x100 is read as "the cell has a bridge" (`onBridgeLandType`); bit 0x400 was
 * not read. Upgrade path: read the writers of CellClass+0x140 bit 0x400.
 */
export function* cellRaises<T>(event: { target: any; source: any }, view: CellRaiseView<T>): Generator<CellRaise<T>> {
    const object = event.source;
    const entered = event.target;
    if (object.zone === ZoneType.Air) {
        return;
    }
    const cellTag = view.tagOf(entered);
    const underBridge = entered.onBridgeLandType !== undefined && !object.onBridge;
    if (cellTag !== undefined && !underBridge) {
        yield { tag: cellTag, kind: 1, object, cell: entered };
        yield { tag: cellTag, kind: 59, object, cell: entered };
        if (isAgent(object)) {
            yield { tag: cellTag, kind: 53, object, cell: entered };
            yield { tag: cellTag, kind: 54, object, cell: entered };
        }
    }
    let flagCell: unknown = entered;
    if (view.lineFlags(entered) & ROW_FLAG) {
        const rect = view.scanRect();
        for (let i = 0; i < rect.width; i++) {
            flagCell = view.cellAt(rect.x + i, entered.ry);
            const lineTag = flagCell === undefined ? undefined : view.tagOf(flagCell);
            if (lineTag !== undefined && view.chainHas(lineTag, 25)) {
                yield { tag: lineTag, kind: 25, object, cell: entered };
            }
        }
    }
    if (view.lineFlags(flagCell) & COLUMN_FLAG) {
        const rect = view.scanRect();
        for (let k = 0; k < rect.height; k++) {
            const lineCell = view.cellAt(entered.rx, rect.y + k);
            const lineTag = lineCell === undefined ? undefined : view.tagOf(lineCell);
            if (lineTag !== undefined && view.chainHas(lineTag, 26)) {
                yield { tag: lineTag, kind: 26, object, cell: entered };
            }
        }
    }
    for (let index = 0; index < view.zoneTags().length; index++) {
        const zoneTag = view.zoneTags()[index];
        if (!view.chainHas(zoneTag, 24)) {
            continue;
        }
        const zoneCell = view.zoneCell(zoneTag);
        if (zoneCell !== undefined && zoneEntryHolds(view, zoneCell, object, entered)) {
            yield { tag: zoneTag, kind: 24, object, cell: entered };
        }
    }
    if (!object.isDestroyed) {
        const ownTag = view.tagOf(object);
        if (ownTag !== undefined) {
            yield { tag: ownTag, kind: 34, object, cell: undefined };
        }
    }
}

/**
 * The line flags of every cell, as PostProcessReveal sets them at scenario start (c:300584-300628): for each cell
 * that holds a tag, a chain with an event 25 gives the row flag to each cell of its row in the scan rect; else a
 * chain with an event 26 gives the column flag to each cell of its column in the scan rect. A coordinate off the
 * map writes the one shared cell (CellCoord_To_CellObj 0x5657A0, `g_CellClassArray`), whose flags the entry code
 * reads back for every coordinate off the map; `offMap` holds them.
 */
export function lineFlags<T>(holders: Iterable<readonly [unknown, T]>, view: Pick<CellRaiseView<T>, "chainHas" | "cellAt" | "scanRect">): { flags: Map<unknown, number>; offMap: number } {
    const flags = new Map<unknown, number>();
    let offMap = 0;
    const mark = (cell: unknown, flag: number) => {
        if (cell === undefined) {
            offMap |= flag;
        }
        else {
            flags.set(cell, (flags.get(cell) ?? 0) | flag);
        }
    };
    for (const [holder, tag] of holders) {
        const at = holder as { rx: number; ry: number };
        if (view.chainHas(tag, 25)) {
            const rect = view.scanRect();
            for (let i = 0; i < rect.width; i++) {
                mark(view.cellAt(rect.x + i, at.ry), ROW_FLAG);
            }
        }
        else if (view.chainHas(tag, 26)) {
            const rect = view.scanRect();
            for (let k = 0; k < rect.height; k++) {
                mark(view.cellAt(at.rx, rect.y + k), COLUMN_FLAG);
            }
        }
    }
    return { flags, offMap };
}

/**
 * The game event record of an overflight raise: `target` the cell under the object, `source` the object. It is the one
 * event of its raise 59, which event 59 reads in that raise (EnteredByCondition.ts).
 */
export const OVERFLIGHT = "TriggerOverflight";

/** The frame period of the overflight raise: `CurrentFrame % 16 == 0` (0x4DA530 c:181812). */
export const OVERFLIGHT_PERIOD = 16;

/** True on a tick whose objects in the air raise the overflight 59 (0x4DA530 c:181812, the global frame). */
export function isOverflightTick(tick: number): boolean {
    return tick % OVERFLIGHT_PERIOD === 0;
}

/** The frame period of the house pass: `CurrentFrame % 8 == 0` (0x4F8440 c:210614, SPEC-TRIG-99). */
export const HOUSE_PASS_PERIOD = 8;

/** True on a tick whose houses raise kind 8 on their house lists (0x4F8440 c:210614, the global frame). */
export function isHousePassTick(tick: number): boolean {
    return tick % HOUSE_PASS_PERIOD === 0;
}

/**
 * The overflight raises of one tick, FootClass AI 0x4DA530 (c:181812-181818), for the caller to run on a frame that is a
 * multiple of OVERFLIGHT_PERIOD (`isOverflightTick`): each infantryman, vehicle or aircraft (not a building) that is spawned, alive and in the air (IsInAir, vtbl+0x54) raises 59
 * on the tag that the cell under it holds (GetCell vtbl+0x1BC, Cell+0x3C), with itself as the raise object and that cell
 * as the raise cell (vtbl+0x1B8). No house gate and no bridge gate. A generator, so each cell's tag is read after the
 * raises before it (SPEC-TRIG-117).
 * ceiling: retail raises inside each object's own AI, between that object's moves and the moves of the others; the port
 * raises after the event raises of the tick, in world object order. The gate is the global frame, as in retail.
 * Upgrade path: raise from the object's update.
 */
export function* overflightRaises<T>(objects: Iterable<any>, tagOf: (holder: unknown) => T | undefined): Generator<CellRaise<T>> {
    for (const object of objects) {
        if (object.zone !== ZoneType.Air || !object.isSpawned || object.isDestroyed || !object.isTechno() || object.isBuilding()) {
            continue;
        }
        const cell = object.tile;
        const tag = cell === undefined ? undefined : tagOf(cell);
        if (tag !== undefined) {
            yield { tag, kind: 59, object, cell };
        }
    }
}
