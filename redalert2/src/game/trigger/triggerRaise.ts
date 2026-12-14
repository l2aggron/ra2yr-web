import { EventType } from "@/game/event/EventType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";

/**
 * The parts of retail's event raise that do not belong to one trigger walk (triggerWalk.ts): where a
 * tag attaches (its list), which event kinds answer only the raise of their own kind, which kinds the
 * fired mask latches, the order in which the logic loop raises the logic tags (SPEC-TRIG-8..13, -91..97),
 * and the raises that the game events of objects make (SPEC-TRIG-98, -107..-111). Addresses are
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
 * true (c:657637-657639, SPEC-TRIG-25, -108). The site that raises them is the test.
 */
export const PLAIN_KINDS: ReadonlySet<number> = new Set([6, 7, 29, 38, 39, 40, 41, 42, 43, 48, 49]);

/**
 * The kinds whose raise sites the port does not have yet: the zone entry 24 and the bridge 31 (row 1.4b-2b-2b). A tag
 * with one of them stays on the one walk per tick (SPEC-TRIG-90). Kind 2 is not here: no site of 1.001 raises it and
 * its event never holds (`SpiedByCondition`), so a tag with it is raised like any other (SPEC-TRIG-115).
 */
export const DEFERRED_KINDS: ReadonlySet<number> = new Set([24, 31]);

/**
 * True when the tags of a tag with flags `attach` and event kinds `kinds` take their events from the
 * raises (SPEC-TRIG-93, -98): flags set, no house flag and no map flag (their lists are row 1.4b-2c), and no
 * event of DEFERRED_KINDS.
 */
export function isRaiseDriven(attach: number, kinds: Iterable<number>): boolean {
    if (attach === 0 || (attach & (ATTACH_HOUSE | ATTACH_MAP)) !== 0) {
        return false;
    }
    for (const kind of kinds) {
        if (DEFERRED_KINDS.has(kind)) {
            return false;
        }
    }
    return true;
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

/** What `cellRaises` reads of the game, each read made when the raise before it has run. */
export interface CellRaiseView<T> {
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
 * 5. While the object is alive (+144, c:180544-180546), its own tag gets 34 with no cell.
 * The raise cell of 1, 59, 53, 54, 25 and 26 is the entered cell (vtbl+0x1B8 of the object), not the cell of the
 * raised tag.
 * ceiling: retail raises on arrival in the cell (a4 == 2); the port raises at each change of cell (MoveTrait.ts
 * EnterTileEvent). Whether a flying object passes 0x4D85D0(2), and the overflight 59 of 0x4D85D0 (c:181812-181818),
 * were not read. Upgrade path: row 1.4b-2b-2b.
 * ceiling: of the gate bits 0x500 only 0x100 is read as "the cell has a bridge" (`onBridgeLandType`); bit 0x400 was
 * not read. Upgrade path: read the writers of CellClass+0x140 bit 0x400.
 * ceiling: the zone raise 24 (c:180483-180512) is not here. Upgrade path: row 1.4b-2b-2b.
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
