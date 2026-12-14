import { TagRepeatType } from "@/data/map/tag/TagRepeatType";
import { TriggerExecutorFactory } from "@/game/trigger/TriggerExecutorFactory";
import { TriggerConditionFactory } from "@/game/trigger/TriggerConditionFactory";
import { CompositeDisposable } from "@/util/disposable/CompositeDisposable";
import { Variable } from "@/data/map/Variable";
import { Trigger } from "@/data/map/trigger/Trigger";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { TriggerExecutor } from "@/game/trigger/TriggerExecutor";
import { MapObject } from "@/data/map/MapObjects";
import type { CampaignDifficulty } from "@/game/gameopts/GameOpts";
import { fnv32a, pushHashString } from "@/util/math";
import { GameSpeed } from "@/game/GameSpeed";
import { houseOfType, ownerHouseType, type TriggerHouses } from "@/game/trigger/triggerHouse";
import type { Player } from "@/game/Player";
import { TriggerEventType } from "@/data/map/trigger/TriggerEventType";
import { FLAG_KINDS_ALWAYS, FLAG_KINDS_WITH_HOUSE, isTimerKind, type TriggerTimer } from "@/game/trigger/triggerWalk";
import { ATTACH_LOGIC, ATTACH_MAP, LATCH_KINDS, OVERFLIGHT, PLAIN_KINDS, RAISED_KIND_ONLY, actionAttach, bridgeRaises, cellRaises, destroyedBridgeSpec, eventAttach, isOverflightTick, isRaiseDriven, lastCell, lineFlags, mapZoneView, objectRaises, overflightRaises, runLogicLoop, type CellRaiseView, type ZoneCell } from "@/game/trigger/triggerRaise";
import { EventType } from "@/game/event/EventType";
/** What holds a tag: an object (retail Object+0x34) or a cell of the map (Cell+0x3C, a tile with `rx`, `ry`). */
type TagHolder = MapObject | { rx: number; ry: number };
/** Retail SetGlobalToByID 0x689670 (c:538952) and GetGlobalStateByID 0x689760 (c:538994): 50 slots. */
const GLOBAL_VARIABLE_COUNT = 50;
/** Retail SetLocalToByID 0x689910 (c:539071): 100 slots. */
const LOCAL_VARIABLE_COUNT = 100;
/** True for a slot index retail's unsigned bound accepts: an integer in [0, count). */
function inSlots(id: unknown, count: number): boolean {
    const index = Number(id);
    return Number.isInteger(index) && index >= 0 && index < count;
}
interface TriggerInstance extends TriggerHouses<Player> {
    trigger: Trigger;
    conditions: TriggerCondition[];
    /** The objects, then the cells, that held the trigger's tag at init (SPEC-TRIG-44, -112). */
    targets: TagHolder[];
    /**
     * The objects and cells that hold the trigger's tag: the `attached` set of its TagInstance, the same Set object
     * for every trigger of the chain; an empty set of its own for an instance that no tag lists.
     */
    attached: Set<TagHolder>;
    disabled: boolean;
    /** False when the trigger's flag for the campaign slider is 0: it can never be enabled (SPEC-TRIG-40). */
    difficultyAllowed: boolean;
    finished: boolean;
    /** The trigger's one timer, read by events 13 and 51 (retail Trigger+0x34/+0x3C, SPEC-TRIG-19, -88). */
    timer: TriggerTimer;
    /**
     * The fired mask (retail Trigger+0x40): bit i set means the event at walk index i holds with no
     * test (0x7264C0 c:664625). Only the latch of a walk sets a bit (c:664632-664633) and only
     * ResetTimers clears one (c:664586, c:664597); 0x7266C0, which would set one, has no caller
     * (SPEC-TRIG-97). The shift count wraps at 32 in JS as it does in the x86 `shl`.
     */
    mask: number;
}
/** A `[Tags]` line as TagsReader makes it; `triggerId` names the root trigger of the chain. */
interface MapTag {
    id: string;
    repeatType: TagRepeatType;
    triggerId: string;
}
/**
 * A map tag at run time, as retail TagClass (constructor asm:1278531-1278545; SPEC-TRIG-91..93).
 */
interface TagInstance {
    tag: MapTag;
    /**
     * The trigger chain in raise order (retail Tag+0x28, link Trigger+0x28). The constructor inserts
     * the tag's trigger and then each linked trigger at the head (asm:1278649-1278676), so the chain
     * runs from the last linked trigger to the root.
     */
    instances: TriggerInstance[];
    /** The attach flags (triggerRaise.ts): the OR over the events and actions of every trigger of the chain. */
    attach: number;
    /** The event kinds of every trigger of the chain, which the line flags and scans test (SPEC-TRIG-114). */
    kinds: ReadonlySet<number>;
    /**
     * The game events of the objects reach the tag as raises, kind by kind (triggerRaise.ts `isRaiseDriven`,
     * SPEC-TRIG-93, -98); a tag that is not raise-driven keeps the one walk per tick (SPEC-TRIG-90).
     */
    raiseDriven: boolean;
    /**
     * The objects that hold the tag (retail Object+0x34 == tag), in the order of the world's objects at init, then
     * the cells that hold it (Cell+0x3C), in `[CellTags]` order (SPEC-TRIG-112). A raise that detaches its object
     * takes it out (RaiseEvent c:614571-614580, SetReference(0) asm:873347-873353, SPEC-TRIG-109); a death does not
     * (no other call of 0x5F5B50 with 0 but c:618618). A raise with a cell takes out that cell, whatever tag it
     * holds (0x485250(0), asm:1279353-1279367).
     * ceiling: filled once, at init, from the map's tagged objects and cells; a team that hands out its tag
     * (retail 0x5F5B50 with a tag, c:618618) adds nothing. Upgrade path: attach where the team does (row 1.4b-3).
     */
    attached: Set<TagHolder>;
    /**
     * Retail Tag+0x2C, the number of objects and cells that hold the tag: 0 at the constructor
     * (asm:1278545), +1 and -1 where an object (0x5F5B50 asm:873342-873370) or a cell (0x485250
     * c:106238-106264) takes or drops it (SPEC-TRIG-92, -112). Here the size of `attached`.
     */
    readonly instanceCount: number;
}
/** The global variable events (0x7263A0 c:664546-664549) and the local ones (0x7263D0 c:664558-664561). */
const GLOBAL_VARIABLE_KINDS: ReadonlySet<number> = new Set([TriggerEventType.GlobalIsSet, TriggerEventType.GlobalIsCleared]);
const LOCAL_VARIABLE_KINDS: ReadonlySet<number> = new Set([TriggerEventType.LocalIsSet, TriggerEventType.LocalIsCleared]);
export class TriggerManager {
    private disposables: CompositeDisposable;
    private triggerInstances: Map<string, TriggerInstance>;
    private targetsByTag: Map<string, TagHolder[]>;
    private conditionFactory: TriggerConditionFactory;
    private executorFactory: TriggerExecutorFactory;
    private pendingGameEvents: any[];
    private globalVariables: Map<string, Variable>;
    private localVariables: Map<string, Variable>;
    private campaignDifficulty: CampaignDifficulty | undefined;
    /** The houses in house order (the live player list), for the event-house index in the hash. */
    private players: readonly Player[];
    /** The names of the global variables, rules `[VariableNames]` (SPEC-HSCN-63); outside the hash. */
    private globalVariableNames: readonly string[];
    /** The game, set by `init`, for the timer re-arms that Enable and a variable change start outside `update`. */
    private context!: GameContext;
    /** Every map tag in `[Tags]` order. */
    private tags: TagInstance[];
    /**
     * The logic list (retail 0x8B40CC, filled at scenario start in tag order, c:535506-535537; SPEC-TRIG-93):
     * the raise-driven tags with the logic flag, those on the map list too.
     * ceiling: a tag with the logic flag and a house flag is left out; retail lists it, and it also
     * sits on its house list. The port keeps such a tag on the one walk per tick, so it does not
     * fire from two paths in one tick. Upgrade path: row 1.4b-2c.
     */
    private logicTags: TagInstance[];
    /**
     * The map list (retail 0x8B41AC, filled at scenario start in tag order, c:535505-535522; SPEC-TRIG-116): every tag with
     * the map flag (events 8 and 24), in `[Tags]` order. Its one reader is the zone raise of a cell entry.
     * ceiling: the port lists the tags in `[Tags]` order; retail lists them in the order of the TagType array, where a tag
     * that a line read before `[Tags]` names (a `[CellTags]` or object line) takes an earlier index. Upgrade path: number
     * the tags in the order the reader first names them.
     */
    private mapTags: TagInstance[];
    /** True when a tag of the map list has an event 24: only then can a cell entry raise a tag it does not hold. */
    private hasZoneTags: boolean;
    /** The zone cell of each tag that a cell holds at init (Tag+0x30, triggerRaise.ts `lastCell`). Outside the hash: fixed at init. */
    private zoneCells: Map<TagInstance, ZoneCell>;
    /** The trigger instances of the raise-driven tags: `update` leaves them to the raises and the logic loop. */
    private raiseInstances: Set<TriggerInstance>;
    /** The tag whose chain holds each trigger instance; an instance that no tag lists has none. */
    private instanceTag: Map<TriggerInstance, TagInstance>;
    /**
     * The tag each object (retail Object+0x34) and each cell (Cell+0x3C) holds, the inverse of the tags' `attached`
     * sets: a holder is a key exactly while it is in the `attached` set of its tag. Outside the hash for that reason.
     */
    private holderTag: Map<TagHolder, TagInstance>;
    /**
     * The line flags of the cells (retail CellClass+0x140 bits 0x100000, 0x200000) and of the one cell off the map,
     * set once by `init` (triggerRaise.ts `lineFlags`, SPEC-TRIG-114). Outside the hash: fixed by the map at init.
     */
    private lineFlags: Map<unknown, number>;
    private offMapLineFlags: number;
    /** What the cell entry raises read of the game (triggerRaise.ts `cellRaises`); set by `init`. */
    private cellView!: CellRaiseView<TagInstance>;
    /**
     * Retail Scenario+0x34AA: a global or a local took a new value (0x689670 c:538958, 0x689910 c:539077).
     * It gates the raises 27, 28, 36, 37 of the logic loop, which clears it (0x55AFB0 c:291300, c:291366).
     * Outside the hash: only trigger actions write a variable, they run inside `update`, and `update`
     * clears the flag before it returns, so the flag is false whenever a hash is taken.
     */
    private variableChanged: boolean;
    constructor() {
        this.disposables = new CompositeDisposable();
        this.triggerInstances = new Map();
        this.targetsByTag = new Map();
        this.conditionFactory = new TriggerConditionFactory();
        this.executorFactory = new TriggerExecutorFactory();
        this.pendingGameEvents = [];
        this.globalVariables = new Map();
        this.localVariables = new Map();
        this.players = [];
        this.globalVariableNames = [];
        this.tags = [];
        this.logicTags = [];
        this.mapTags = [];
        this.hasZoneTags = false;
        this.zoneCells = new Map();
        this.raiseInstances = new Set();
        this.instanceTag = new Map();
        this.holderTag = new Map();
        this.lineFlags = new Map();
        this.offMapLineFlags = 0;
        this.variableChanged = false;
    }
    init(context: GameContext): void {
        this.context = context;
        this.campaignDifficulty = context.isCampaign ? context.gameOpts.campaign?.difficulty : undefined;
        this.players = context.getAllPlayers();
        // The values start at 0 (the planner did not read the constructor; SPEC-HSCN-64): an unset
        // global reads false, so the value store starts empty and the names stay outside the hash.
        this.globalVariableNames = context.rules.globalVariableNames;
        // Each object holds the tag its map line gave it (Game.createInitialMapTechnos), so a target is the
        // object the line created, in creation order, never a lookup by name and cell (SPEC-TRIG-44).
        for (const obj of context.world.getAllObjects()) {
            if (obj.tag) {
                let targets = this.targetsByTag.get(obj.tag.id);
                if (!targets) {
                    targets = [];
                    this.targetsByTag.set(obj.tag.id, targets);
                }
                targets.push(obj);
            }
        }
        // The cells follow the objects, in `[CellTags]` order. The tag id is the string of the line: retail looks the
        // tag up by name (TagTypeClass::FindOrCreate c:145575). A line for a cell that already has a tag is skipped
        // (c:145597). SPEC-TRIG-112.
        const cellHolders: Array<[TagHolder, string]> = [];
        const tagged = new Set<unknown>();
        for (const cellTag of context.map.getCellTags()) {
            const tile = context.map.tiles.getByMapCoords(cellTag.coords.x, cellTag.coords.y);
            if (!tile) {
                console.warn(`CellTag out of bounds at (${cellTag.coords.x}, ${cellTag.coords.y}). Skipping.`);
                continue;
            }
            if (tagged.has(tile)) {
                continue;
            }
            tagged.add(tile);
            cellHolders.push([tile, cellTag.tagId]);
            let targets = this.targetsByTag.get(cellTag.tagId);
            if (!targets) {
                targets = [];
                this.targetsByTag.set(cellTag.tagId, targets);
            }
            targets.push(tile);
        }
        for (const [id, variable] of context.map.getVariables()) {
            this.localVariables.set(id, variable.clone());
        }
        for (const trigger of context.map.getTriggers()) {
            this.triggerInstances.set(trigger.id, this.createTriggerInstance(trigger, context));
        }
        const zoneView = mapZoneView(context.map);
        this.cellView = {
            tagOf: holder => this.holderTag.get(holder as TagHolder),
            chainHas: (tag, kind) => tag.kinds.has(kind),
            lineFlags: cell => cell === undefined ? this.offMapLineFlags : (this.lineFlags.get(cell) ?? 0),
            cellAt: (x, y) => context.map.tiles.getByMapCoords(x, y),
            scanRect: () => context.map.getLineScanRect(),
            zoneTags: () => this.mapTags,
            zoneCell: tag => this.zoneCells.get(tag),
            zoneOf: zoneView.zoneOf,
            mapSize: zoneView.mapSize,
            localSize: zoneView.localSize,
        };
        this.buildTags(context, cellHolders);
        this.disposables.add(context.events.subscribe(event => this.pendingGameEvents.push(event)));
    }
    /**
     * One TagInstance per map tag, in `[Tags]` order, the logic list (SPEC-TRIG-91..93), the map list and the zone cell
     * of each tag (SPEC-TRIG-116). The chain starts at the trigger the tag line names and follows each trigger's link.
     * ceiling: the reader gives a trigger one tag (TriggerReader.ts, the first tag that names its root),
     * so a second tag that names the same trigger gets an empty chain here; retail builds each tag
     * its own trigger instances (the tag constructor, asm:1278649-1278676). Upgrade path: one trigger
     * instance per tag and trigger.
     */
    private buildTags(context: GameContext, cellHolders: ReadonlyArray<readonly [TagHolder, string]>): void {
        for (const tag of context.map.getTags() as unknown as MapTag[]) {
            const instances: TriggerInstance[] = [];
            let instance = this.triggerInstances.get(tag.triggerId);
            while (instance !== undefined && instance.trigger.tag === tag) {
                instances.unshift(instance);
                const linked: Trigger | undefined = instance.trigger.attachedTrigger;
                instance = linked === undefined ? undefined : this.triggerInstances.get(linked.id);
            }
            let attach = 0;
            const kinds: number[] = [];
            for (const { trigger } of instances) {
                for (const event of trigger.events) {
                    attach |= eventAttach(event.type);
                    kinds.push(event.type);
                }
                for (const action of trigger.actions) {
                    attach |= actionAttach(action.type);
                }
            }
            const attached = new Set<TagHolder>();
            const tagInstance: TagInstance = {
                tag, instances, attach, kinds: new Set(kinds), raiseDriven: isRaiseDriven(attach), attached,
                get instanceCount() { return attached.size; },
            };
            this.tags.push(tagInstance);
            if (attach & ATTACH_MAP) {
                this.mapTags.push(tagInstance);
                this.hasZoneTags ||= tagInstance.kinds.has(TriggerEventType.ZoneEntryBy);
            }
            const zoneCell = lastCell(this.targetsByTag.get(tag.id) ?? []);
            if (zoneCell !== undefined) {
                this.zoneCells.set(tagInstance, zoneCell);
            }
            for (const member of instances) {
                member.attached = attached;
                this.instanceTag.set(member, tagInstance);
            }
            if (tagInstance.raiseDriven) {
                if (attach & ATTACH_LOGIC) {
                    this.logicTags.push(tagInstance);
                }
                for (const member of instances) {
                    this.raiseInstances.add(member);
                }
            }
        }
        // Each object takes the tag of its map line (SPEC-TRIG-44), then each cell the tag of its `[CellTags]` line;
        // InstanceCount counts both (SPEC-TRIG-92, -112).
        const byId = new Map(this.tags.map(tagInstance => [tagInstance.tag.id, tagInstance]));
        for (const obj of context.world.getAllObjects()) {
            const tagInstance = obj.tag ? byId.get(obj.tag.id) : undefined;
            if (tagInstance !== undefined) {
                tagInstance.attached.add(obj);
                this.holderTag.set(obj, tagInstance);
            }
        }
        const cellTags: Array<[TagHolder, TagInstance]> = [];
        for (const [tile, tagId] of cellHolders) {
            const tagInstance = byId.get(tagId);
            if (tagInstance !== undefined) {
                tagInstance.attached.add(tile);
                this.holderTag.set(tile, tagInstance);
                cellTags.push([tile, tagInstance]);
            }
        }
        // The line flags read the tags the cells hold at scenario start (PostProcessReveal c:300584-300628).
        const flags = lineFlags(cellTags, this.cellView);
        this.lineFlags = flags.flags;
        this.offMapLineFlags = flags.offMap;
    }
    private createTriggerInstance(trigger: Trigger, context: GameContext): TriggerInstance {
        const targets = this.targetsByTag.get(trigger.tag.id) ?? [];
        // TriggerClass ctor 0x725FA0 (c:664483-664491): in a campaign a zero
        // flag for the slider switches the trigger off. The index is the
        // slider itself (+0x60C), not 2 - slider.
        // ceiling: outside a campaign the flags are ignored; the source of
        // +0x60C there (dword_A8B278) is not traced.
        const house = this.resolveTriggerHouse(trigger, context);
        const slider = this.campaignDifficulty;
        const difficultyAllowed = slider === undefined
            || Boolean([trigger.difficulties?.easy, trigger.difficulties?.medium, trigger.difficulties?.hard][slider]);
        // The reader 0x727240 prepends each event (c:665588-665589), so the list in memory, and the walk,
        // is the INI line reversed (SPEC-TRIG-6). `trigger.events` keeps the INI order: eventIndex and the
        // debug names still count from the line.
        const conditions = [...trigger.events].reverse().map(event => {
            const condition = this.conditionFactory.create(event, trigger);
            condition.setTargets(targets);
            condition.init(context, house);
            return condition;
        });
        const instance: TriggerInstance = {
            trigger,
            conditions,
            targets,
            // buildTags hands every trigger of a tag's chain that tag's set.
            attached: new Set(),
            disabled: trigger.disabled || !difficultyAllowed,
            difficultyAllowed,
            finished: false,
            house,
            eventHouse: undefined,
            // 0x725FA0 c:664441-664443: start = Frame, duration 0.
            timer: { start: context.currentTick, duration: 0 },
            mask: 0,
        };
        // 0x725FA0 c:664485 runs ResetTimers before the difficulty check (c:664486-664490), so a
        // trigger made disabled still has its timer armed (SPEC-TRIG-86).
        this.resetTimers(instance, context);
        return instance;
    }
    /**
     * ResetTimers 0x726400 (c:664576-664600): for each event in walk order, kind 13 sets the timer to
     * {tick, Value * 15} and kind 51 to {tick, (Random(0, Value) + Value / 2) * 15}; the last one walked
     * (the first of the INI line) wins, and every kind 51 draws (SPEC-TRIG-19). Each of those events
     * also loses its bit of the fired mask (c:664586, c:664597); no other bit changes.
     * ceiling: kind 51 draws from the game's one Prng; retail draws from the Scenario RNG
     * (ScenarioClass+0x218, c:664590), a separate stream, so the draws of other game code interleave
     * differently. Upgrade path: a Scenario Prng owned by the game, seeded as retail seeds it.
     */
    private resetTimers(instance: TriggerInstance, context: GameContext): void {
        for (let index = 0; index < instance.conditions.length; index++) {
            const condition = instance.conditions[index];
            const kind = condition.event.type;
            if (!isTimerKind(kind)) {
                continue;
            }
            const value = Number(condition.event.params[1]);
            const seconds = kind === TriggerEventType.ElapsedTime
                ? value
                : context.generateRandomInt(0, value) + Math.trunc(value / 2);
            instance.timer = { start: context.currentTick, duration: seconds * GameSpeed.BASE_TICKS_PER_SECOND };
            instance.mask &= ~(1 << index);
        }
    }
    /**
     * The trigger's own house (SPEC-TRIG-62): the first house of the HouseType that `House=` names,
     * `<none>` HouseType 0 (0x727240 c:665507-665512, 0x502D30). Retail looks the house up at every
     * RegisterEvent and FireActions call (c:664627, c:664664); the port looks it up once, here.
     * ceiling: a house added while the game runs is not seen by a trigger made before it; no port
     * path adds a house after Game.init. Upgrade path: resolve at each check and each fire.
     * Retail indexes HouseType -1 for an unknown name (undefined behaviour); the port leaves the
     * trigger with no house and warns once.
     */
    private resolveTriggerHouse(trigger: Trigger, context: GameContext): Player | undefined {
        const type = ownerHouseType(trigger.houseName, context.rules);
        if (type === undefined) {
            console.warn(`[TriggerManager] Trigger ${trigger.id} (${trigger.name}): House=${trigger.houseName} names no HouseType; the trigger has no house.`);
            return undefined;
        }
        return houseOfType(type, this.players);
    }
    /**
     * The trigger pass of one tick, in three parts (SPEC-TRIG-9, -90, -98, -113, -118).
     *
     * First, the object, cell and bridge raises: the game events of the tick in the order they were sent. A cell entry
     * (EnterTile) gives the raises of triggerRaise.ts `cellRaises`, which reads each tag after the raise before it,
     * the tag of the entered cell once for 1, 59, 53, 54. The destroy of a bridge piece with a spec gives the raises
     * of 31 of triggerRaise.ts `bridgeRaises`, one strip per piece, each cell's tag read after the raise before it; a
     * bridge overlay holds no tag, so it has no other raise. Any other event gives the raises `objectRaises` gives it,
     * in that order; each raise reads the tag of its holder again, so a detach by one raise takes the later raises of
     * the same event off that tag. Each raise walks the chain with that one event (RaiseEvent 0x6E53A0). Only a
     * raise-driven tag is raised.
     *
     * Then, on a tick that is a multiple of 16, the overflight raises 59 (triggerRaise.ts `overflightRaises`,
     * SPEC-TRIG-117), in world object order. Each one also joins the events of the tick as an `OVERFLIGHT` record, which
     * the walks below read.
     *
     * Second, one walk per enabled, unfinished trigger of every tag that is not raise-driven, with every
     * game event of the tick at once. A Volatile or SemiPersistent fire destroys its tag as RaiseEvent does
     * (c:614581-614595): after the walks, every trigger of that tag's chain is finished, so the other triggers
     * of the chain still get their walk of this tick, as the chain is walked to its end in a raise.
     * ceiling: retail raises such a tag per event kind and per game event, from the house sites and from the cell,
     * zone and bridge sites for a tag with the house flag too, with the raised-kind test and the mask latch; this walk
     * has neither. Upgrade path: row 1.4b-2c (house lists).
     *
     * Third, the logic loop 0x55AFB0 over the logic list (triggerRaise.ts `runLogicLoop`), then its
     * end: an expired mission timer stops (c:291343-291364) and the variable flag clears (c:291366).
     * A retail frame runs this loop before its objects, so the raises of frame F's objects come before
     * the loop of frame F + 1; here the first two parts play the objects of the tick and the loop follows.
     * The gates:
     * - crate (Scenario+0x34BE, set at a pickup, c:103908): the tick holds a CratePickup event;
     * - variable (Scenario+0x34AA): `variableChanged`;
     * - mission timer: the timer runs with no time left (c:291319-291332).
     * ceiling: the light gate (Scenario+0x34AB, set by the ambient step, c:291501) stays closed. Kinds 45
     * and 46 are tested in a raise of any kind (triggerRaise.ts RAISED_KIND_ONLY), so the 13 raise that
     * follows in the same loop tests them just the same; only the count of walks differs. Scenario+0x34A9,
     * which the loop also clears (c:291367), was not read. Upgrade path: set the gate from the ambient step.
     */
    update(context: GameContext): void {
        const events = this.pendingGameEvents.splice(0, this.pendingGameEvents.length);
        for (const event of events) {
            if (event.type === EventType.EnterTile) {
                // With no line flag and no zone tag on the map, only a tag of the cell or of the object can be raised.
                if (this.lineFlags.size === 0 && !this.hasZoneTags && !this.holderTag.has(event.target) && !this.holderTag.has(event.source)) {
                    continue;
                }
                for (const raise of cellRaises(event, this.cellView)) {
                    if (raise.tag.raiseDriven) {
                        this.raiseEvent(raise.tag, raise.kind, [event], context, raise.object as MapObject, raise.cell as TagHolder | undefined);
                    }
                }
                continue;
            }
            const bridge = destroyedBridgeSpec(event);
            if (bridge !== undefined) {
                // ceiling: retail raises the strip inside the damage call of the piece (0x57C2B0 and its kin, c:316340);
                // the port raises it here, at the piece's destroy event, in the order of the tick's events.
                for (const raise of bridgeRaises(bridge, this.cellView)) {
                    if (raise.tag.raiseDriven) {
                        this.raiseEvent(raise.tag, raise.kind, [event], context);
                    }
                }
                continue;
            }
            // Only an event whose target or source holds a tag can raise one; the rest are not classified.
            if (!this.holderTag.has(event.target) && !this.holderTag.has(event.source)) {
                continue;
            }
            for (const raise of objectRaises(event, context.rules.audioVisual.conditionRed)) {
                const tag = this.holderTag.get(raise.holder as MapObject);
                if (tag !== undefined && tag.raiseDriven) {
                    this.raiseEvent(tag, raise.kind, [event], context, raise.object as MapObject);
                }
            }
        }
        if (isOverflightTick(context.currentTick)) {
            for (const raise of overflightRaises(context.world.getAllObjects(), this.cellView.tagOf)) {
                const record = { type: OVERFLIGHT, target: raise.cell, source: raise.object };
                events.push(record);
                if (raise.tag.raiseDriven) {
                    this.raiseEvent(raise.tag, raise.kind, [record], context, raise.object as MapObject, raise.cell as TagHolder);
                }
            }
        }
        const destroyed: TriggerInstance[] = [];
        for (const instance of this.triggerInstances.values()) {
            if (instance.finished || instance.disabled || this.raiseInstances.has(instance)) {
                continue;
            }
            const triggeredTargets = this.walk(instance, undefined, events, context, false);
            if (triggeredTargets === undefined) {
                continue;
            }
            if (instance.trigger.tag.repeatType === TagRepeatType.OnceAll) {
                if (this.fireSemiPersistentWalk(instance, triggeredTargets, context)) {
                    destroyed.push(instance);
                }
                continue;
            }
            this.executeActions(instance, instance.targets, context);
            if (instance.trigger.tag.repeatType !== TagRepeatType.Repeat) {
                destroyed.push(instance);
            }
        }
        for (const instance of destroyed) {
            this.finishTag(instance);
        }
        const cratePicked = events.some(event => event.type === EventType.CratePickup);
        runLogicLoop(this.logicTags, {
            crate: () => cratePicked,
            variable: () => this.variableChanged,
            light: () => false,
            missionTimer: () => context.countdownTimer.isExpired(),
        }, (tag, kind) => this.raiseEvent(tag, kind, events, context));
        context.countdownTimer.stopIfExpired();
        this.variableChanged = false;
    }
    /**
     * A SemiPersistent trigger whose walk per tick held (SPEC-TRIG-110): each target its checks reported
     * stands for one raise with that target as the raise object (c:614562-614567). While InstanceCount
     * is not 1 the target is detached, if it holds the tag (c:614571-614580); at 1 the trigger fires on
     * that target. A walk that reported no target fires only at InstanceCount 1. Returns true when it
     * fired; the caller then destroys the tag (`finishTag`).
     */
    private fireSemiPersistentWalk(instance: TriggerInstance, triggeredTargets: TagHolder[], context: GameContext): boolean {
        if (triggeredTargets.length === 0) {
            if (instance.attached.size === 1) {
                this.executeActions(instance, [], context);
                return true;
            }
            return false;
        }
        for (const target of triggeredTargets) {
            if (instance.attached.size !== 1) {
                this.detach(target, instance.attached);
                continue;
            }
            this.executeActions(instance, [target], context);
            return true;
        }
        return false;
    }
    /**
     * The tag destruction of RaiseEvent (c:614581-614595) for a fire on the per-tick walk: every trigger of
     * the chain of `instance`'s tag is finished, since a destroyed tag is raised no more; an instance that
     * no tag lists finishes alone.
     */
    private finishTag(instance: TriggerInstance): void {
        const tag = this.instanceTag.get(instance);
        for (const member of tag === undefined ? [instance] : tag.instances) {
            member.finished = true;
        }
    }
    /**
     * SetReference(0) 0x5F5B50 (asm:873347-873353) as RaiseEvent calls it: `object` drops the tag whose
     * `attached` set this is, if it holds that tag (c:614573), and InstanceCount falls by one.
     */
    private detach(object: TagHolder, attached: Set<TagHolder>): void {
        if (attached.delete(object)) {
            this.holderTag.delete(object);
        }
    }
    /**
     * 0x485250(0) as RaiseEvent calls it for its raise cell (asm:1279353-1279367): the cell drops the tag it holds,
     * whichever tag that is (no test that it is the raised tag), and that tag's InstanceCount falls by one
     * (c:106243-106247, SPEC-TRIG-112).
     */
    private detachCell(cell: TagHolder): void {
        const held = this.holderTag.get(cell);
        if (held !== undefined) {
            held.attached.delete(cell);
            this.holderTag.delete(cell);
        }
    }
    /**
     * One walk of one trigger, RegisterEvent 0x7264C0 (c:664612-664650): every event in walk order,
     * with no break at a false one (SPEC-TRIG-15). `kind` is the raised kind, undefined on the one walk
     * per tick of a tag off the logic list. For each event:
     * 1. a set mask bit holds it with no test (c:664625);
     * 2. else, in a raise, an event of RAISED_KIND_ONLY whose kind is not the raised kind is false with
     *    no check (0x71E940 c:657504-657543);
     * 3. else, in a raise of its own kind, an event of PLAIN_KINDS holds with no check (c:657637-657639);
     * 4. else its check decides, and a holding event of a flag kind sets the persistent flag
     *    (triggerWalk.ts, SPEC-TRIG-17);
     * 5. a holding event, by any of the steps above, gives the house its condition stored (TEvent+0x54) when that
     *    is set (c:664630-664631, SPEC-TRIG-89) and, when `latch` and the persistent flag is set, an event of
     *    LATCH_KINDS sets its mask bit (c:664632-664633).
     * A walk where every event holds re-arms the timer when the flag is set (c:664643-664647,
     * SPEC-TRIG-18). Returns the targets the checks reported, or undefined when an event is false.
     */
    private walk(instance: TriggerInstance, kind: number | undefined, events: any[], context: GameContext, latch: boolean): TagHolder[] | undefined {
        let allHold = true;
        // The flag starts as "the tag is Persistent" (0x6E53A0 c:614539).
        let persistent = instance.trigger.tag.repeatType === TagRepeatType.Repeat;
        const triggeredTargets: TagHolder[] = [];
        for (let index = 0; index < instance.conditions.length; index++) {
            const condition = instance.conditions[index];
            const eventKind = condition.event.type;
            const bit = 1 << index;
            let holds: boolean;
            if (instance.mask & bit) {
                holds = true;
            }
            else if (kind !== undefined && eventKind !== kind && RAISED_KIND_ONLY.has(eventKind)) {
                holds = false;
            }
            else if (kind !== undefined && eventKind === kind && PLAIN_KINDS.has(kind)) {
                // The site that raised the kind is its test (c:657637-657639, SPEC-TRIG-108).
                holds = true;
            }
            else {
                const result = condition.check(context, events, instance.timer);
                holds = typeof result === "boolean" ? result : result.length > 0;
                if (typeof result !== "boolean") {
                    triggeredTargets.push(...result);
                }
                // HasOccured writes the flag itself (asm:1388575), so an event held by its mask bit does
                // not set it: FLAG_KINDS_ALWAYS whatever the house, FLAG_KINDS_WITH_HOUSE only when the
                // trigger has one (c:657639).
                if (holds && (FLAG_KINDS_ALWAYS.has(eventKind) || (instance.house !== undefined && FLAG_KINDS_WITH_HOUSE.has(eventKind)))) {
                    persistent = true;
                }
            }
            if (!holds) {
                allHold = false;
                continue;
            }
            // An event that holds, by its mask bit too, and carries a house (TEvent+0x54, which the check of an
            // entry kind writes when it holds, c:657568) sets Trigger+0x2C, which action house value 8997 reads
            // (SPEC-TRIG-65). The last one in walk order wins: the first of the INI line (SPEC-TRIG-89).
            const eventHouse = condition.getEventHouse?.();
            if (eventHouse !== undefined) {
                instance.eventHouse = eventHouse;
            }
            if (latch && persistent && LATCH_KINDS.has(eventKind)) {
                instance.mask |= bit;
            }
        }
        if (!allHold) {
            return undefined;
        }
        if (persistent) {
            this.resetTimers(instance, context);
        }
        return triggeredTargets;
    }
    /**
     * RaiseEvent 0x6E53A0 (c:614530-614600): walks every enabled, unfinished trigger of the chain with the
     * raised kind (RegisterEvent returns 0 for a disabled or destroyed trigger, c:664614-664615) and, for
     * each one that holds, acts by the tag's persistence (SPEC-TRIG-10..13, -95, -109):
     * - Volatile: fire, destroy the trigger, mark the tag for destruction, mark the detach (c:614541-614550);
     * - SemiPersistent: while InstanceCount is not 1, only mark the detach; at 1, fire, destroy the
     *   trigger and mark the tag, with no detach (c:614562-614567);
     * - Persistent: fire (c:614552-614559).
     * The chain is walked to its end whatever fired. After it a marked detach takes `object` off the tag if
     * it holds this tag (c:614571-614580) and makes `cell`, the raise cell of a cell entry, drop whatever tag it
     * holds (0x485250(0), asm:1279353-1279367, SPEC-TRIG-112), and a marked tag is destroyed (c:614581-614595): the port finishes
     * every trigger of the tag, since a destroyed tag is raised no more. InstanceCount is read per trigger,
     * and no detach comes before the end of the chain. Returns true when a trigger fired, which ends the
     * kinds of this tag in the logic loop.
     * The actions of a SemiPersistent fire get `[object]` when `object` holds this tag; of the others, and of a
     * SemiPersistent fire whose object does not hold the tag (a cell raise), the trigger's targets.
     * Not modelled: ArmageddonMode and the tag's executing byte (+0x35, c:614534-614537), which guard
     * a raise that starts inside a raise; no port action raises a tag.
     * ceiling: retail hands the actions the raise object and cell (FireActions c:614542), and the logic loop
     * passes no object and the empty cell 0xABCCD8; what each action reads of them was not read, so the port
     * keeps the targets the actions had before (the trigger's targets, or the one holding object of a
     * SemiPersistent fire). Upgrade path: hand each executor the raise object and cell.
     */
    private raiseEvent(tag: TagInstance, kind: number, events: any[], context: GameContext, object?: MapObject, cell?: TagHolder): boolean {
        let fired = false;
        let destroyTag = false;
        let detach = false;
        const persistence = tag.tag.repeatType;
        for (const instance of tag.instances) {
            if (instance.finished || instance.disabled || this.walk(instance, kind, events, context, true) === undefined) {
                continue;
            }
            if (persistence === TagRepeatType.OnceAll && tag.instanceCount !== 1) {
                detach = true;
                continue;
            }
            const semiPersistent = persistence === TagRepeatType.OnceAll;
            // The actions of retail act on the techno or cell that holds the tag, never on the raise object `a3`
            // as such: action 14 (0x6E0AA0) changes every techno whose tag chain holds the trigger
            // (c:611292-611308). So the raise object stands in for the holders only when it holds this tag; an
            // object that walked into a tagged cell holds none, and the actions get the holders (the cell).
            const ownObject = semiPersistent && object !== undefined && tag.attached.has(object);
            this.executeActions(instance, ownObject ? [object] : instance.targets, context);
            fired = true;
            if (persistence !== TagRepeatType.Repeat) {
                instance.finished = true;
                destroyTag = true;
                detach ||= !semiPersistent;
            }
        }
        if (detach && object !== undefined) {
            this.detach(object, tag.attached);
        }
        if (detach && cell !== undefined) {
            this.detachCell(cell);
        }
        if (destroyTag) {
            for (const instance of tag.instances) {
                instance.finished = true;
            }
        }
        return fired;
    }
    /** Runs the actions in line order; each reads the instance's houses (triggerHouse.ts). */
    private executeActions(instance: TriggerInstance, targets: TagHolder[], context: GameContext): void {
        for (const action of instance.trigger.actions) {
            const executor = this.executorFactory.create(action, instance.trigger);
            executor.execute(context, targets as any, instance);
        }
    }
    setTriggerEnabled(triggerId: string, enabled: boolean): void {
        const instance = this.triggerInstances.get(triggerId);
        if (instance) {
            // 0x6E2AF0 (action 53, c:612397-612403) enables an instance only
            // when its flag for the slider is 1.
            instance.disabled = !enabled || !instance.difficultyAllowed;
            // Enable sets the byte and jumps to ResetTimers (asm:1389115-1389118); Disable only clears
            // the byte (asm:1389128-1389132). SPEC-TRIG-87.
            if (enabled && instance.difficultyAllowed) {
                this.resetTimers(instance, this.context);
            }
        }
    }
    forceTrigger(triggerId: string, context: GameContext): void {
        const instance = this.triggerInstances.get(triggerId);
        // 0x7265C0 (action 22, c:664659) returns at once when the byte at +0x44
        // is clear; the difficulty check in the ctor clears it (c:664490).
        // ceiling: retail also blocks a plainly disabled trigger here; the port
        // still forces it (SPEC-TRIG-43, diverges).
        if (instance && instance.difficultyAllowed) {
            this.executeActions(instance, instance.targets, context);
        }
    }
    destroyTrigger(triggerId: string): void {
        const instance = this.triggerInstances.get(triggerId);
        if (instance !== undefined) {
            // The chain of its tag still holds the instance; a finished one is walked no more.
            instance.finished = true;
            this.triggerInstances.delete(triggerId);
        }
    }
    destroyTag(tagId: string): void {
        const triggerIds: string[] = [];
        for (const [id, instance] of this.triggerInstances) {
            if (instance.trigger.tag.id === tagId) {
                triggerIds.push(id);
            }
        }
        for (const id of triggerIds) {
            this.destroyTrigger(id);
        }
    }
    /** An index past the 50 slots reads false (0x689760 c:538994). */
    getGlobalVariable(id: string): boolean {
        return inSlots(id, GLOBAL_VARIABLE_COUNT) && !!this.globalVariables.get(id)?.value;
    }
    /**
     * An index past the 50 slots changes nothing (0x689670 c:538952). A set to the value held (an unset
     * slot holds false) changes nothing either; a new value is stored, sets the variable flag
     * (c:538958) and re-arms the triggers that read the slot (c:538954-538960, SPEC-TRIG-23, -24).
     */
    toggleGlobalVariable(id: string, value: boolean): void {
        if (!inSlots(id, GLOBAL_VARIABLE_COUNT) || this.getGlobalVariable(id) === value) {
            return;
        }
        const variable = this.globalVariables.get(id);
        if (variable === undefined) {
            this.globalVariables.set(id, new Variable(this.globalVariableNames[Number(id)] ?? "", value));
        }
        else {
            variable.value = value;
        }
        this.variableChanged = true;
        this.resetTimersOnVariable(id, GLOBAL_VARIABLE_KINDS);
    }
    getLocalVariable(id: string): boolean {
        return inSlots(id, LOCAL_VARIABLE_COUNT) && !!this.localVariables.get(id)?.value;
    }
    /**
     * An index past the 100 slots changes nothing (0x689910 c:539071). A set to the value held changes
     * nothing; a new value is stored, sets the variable flag (c:539077) and re-arms the triggers
     * that read the slot (c:539073-539079).
     */
    toggleLocalVariable(id: string, value: boolean): void {
        if (!inSlots(id, LOCAL_VARIABLE_COUNT) || this.getLocalVariable(id) === value) {
            return;
        }
        const variable = this.localVariables.get(id);
        if (variable === undefined) {
            this.localVariables.set(id, new Variable("No name", value));
        }
        else {
            variable.value = value;
        }
        this.variableChanged = true;
        this.resetTimersOnVariable(id, LOCAL_VARIABLE_KINDS);
    }
    /**
     * 0x7263A0 / 0x7263D0 (c:664546-664549, c:664558-664561): ResetTimers on every trigger with an event
     * of `kinds` on variable `id`, enabled or not (SPEC-TRIG-23). Retail destroys a fired Volatile
     * trigger, so the port skips a finished instance.
     */
    private resetTimersOnVariable(id: string, kinds: ReadonlySet<number>): void {
        const index = Number(id);
        for (const instance of this.triggerInstances.values()) {
            if (instance.finished) {
                continue;
            }
            const reads = instance.conditions.some(condition => kinds.has(condition.event.type) && Number(condition.event.params[1]) === index);
            if (reads) {
                this.resetTimers(instance, this.context);
            }
        }
    }
    /**
     * SPEC-NET-HASHCOV-8, in debugGetState key order: the instances in Map order (the order of the
     * map's trigger list, never sorted), each with its id, disabled, finished, the objects that still
     * hold its tag, cells too (InstanceCount, then each as its index into the target list, in attach order), the event house (present, then its index in house
     * order), the timer (start, then duration), the fired mask, and each condition's fields; then the
     * global and the local variables in Map order, each as id and truth; then the type of each pending
     * event.
     * Skipped: difficultyAllowed and the trigger's own house (fixed when the instance is built), the
     * targets (the map's tag lines and the objects they created, fixed at init), the tags (their chains and
     * flags are fixed at init; their `attached` sets are folded per instance above, and `holderTag` is
     * their inverse), the line flags of the cells (fixed by the map at init), the map list and the zone cells of the tags (fixed at
     * init), the names of the global variables (the rules) and the variable flag (false whenever a hash is taken, see
     * `variableChanged`). The overflight records (`OVERFLIGHT`) live only inside `update` and never reach the pending events.
     */
    getHash(): number {
        const out: number[] = [this.triggerInstances.size];
        for (const [id, instance] of this.triggerInstances) {
            pushHashString(out, id);
            out.push(instance.disabled ? 1 : 0, instance.finished ? 1 : 0, instance.attached.size);
            for (const target of instance.attached) {
                out.push(instance.targets.indexOf(target));
            }
            out.push(instance.eventHouse === undefined ? 0 : 1, this.eventHouseIndex(instance));
            out.push(instance.timer.start, instance.timer.duration);
            out.push(instance.mask);
            out.push(instance.conditions.length);
            for (const condition of instance.conditions) {
                const fields: number[] = [];
                condition.getHashFields(fields);
                out.push(fnv32a(fields));
            }
        }
        for (const variables of [this.globalVariables, this.localVariables]) {
            out.push(variables.size);
            for (const [id, variable] of variables) {
                // The game keys variables by number (MapFile atoi, executors Number(params[1])), so the id
                // goes in as its decimal text: a bare number has no .length and folded as nothing.
                pushHashString(out, String(id));
                out.push(variable.value ? 1 : 0);
            }
        }
        out.push(this.pendingGameEvents.length, ...this.pendingGameEvents.map(event => event.type));
        return fnv32a(out);
    }
    /**
     * The state `getHash` folds, as JSON values. Instances and variables are arrays: a trigger id
     * reads as a number, and an object keyed by it would reorder the keys.
     */
    debugGetState(): {
        instances: Array<Record<string, unknown>>;
        globalVariables: Array<{ id: string; value: boolean }>;
        localVariables: Array<{ id: string; value: boolean }>;
        pendingEvents: number[];
    } {
        const variables = (map: Map<string, Variable>) => [...map].map(([id, variable]) => ({ id, value: !!variable.value }));
        return {
            instances: [...this.triggerInstances].map(([id, instance]) => ({
                id,
                disabled: instance.disabled,
                finished: instance.finished,
                attached: [...instance.attached].map(target => instance.targets.indexOf(target)),
                eventHouse: instance.eventHouse === undefined ? null : this.eventHouseIndex(instance),
                timer: { start: instance.timer.start, duration: instance.timer.duration },
                mask: instance.mask,
                conditions: instance.conditions.map(condition => ({ condition: condition.constructor.name, ...condition.debugGetFields() })),
            })),
            globalVariables: variables(this.globalVariables),
            localVariables: variables(this.localVariables),
            pendingEvents: this.pendingGameEvents.map(event => event.type),
        };
    }
    /** The event house's index in house order; -1 when there is none (or it is not listed). */
    private eventHouseIndex(instance: TriggerInstance): number {
        return instance.eventHouse === undefined ? -1 : this.players.indexOf(instance.eventHouse);
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
