import { discoveryRaises } from "./triggerDiscovery";
import type { Techno } from "@/game/gameobject/Techno";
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
import { TAG_CHANGE, TAG_RELEASE, type TagChange, type TagRelease, ATTACH_HOUSE, ATTACH_LOGIC, ATTACH_MAP, LATCH_KINDS, OVERFLIGHT, PLAIN_KINDS, RAISED_KIND_ONLY, actionAttach, bridgeRaises, cellRaises, destroyedBridgeSpec, eventAttach, isHousePassTick, isOverflightTick, lastCell, lineFlags, mapZoneView, objectRaises, overflightRaises, runLogicLoop, underAttackHouse, type CellRaiseView, type ZoneCell } from "@/game/trigger/triggerRaise";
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
    /**
     * The objects, then the cells, that held the trigger's tag at init (SPEC-TRIG-44, -112), then each object that
     * took a tag later (SPEC-TRIG-126). It never shrinks. A team tag starts empty.
     */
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
     * The objects that hold the tag (retail Object+0x34 == tag), in the order of the world's objects at init, then
     * the cells that hold it (Cell+0x3C), in `[CellTags]` order (SPEC-TRIG-112). A raise that detaches its object
     * takes it out (RaiseEvent c:614571-614580, SetReference(0) asm:873347-873353, SPEC-TRIG-109); a death does not
     * (no other call of 0x5F5B50 with 0 but c:618618). A raise with a cell takes out that cell, whatever tag it
     * holds (0x485250(0), asm:1279353-1279367).
     * Team membership changes follow the event queue (SPEC-TRIG-126).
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
    private hasDiscoveryEvent = false;
    private readonly discovered = new Set<number>();
    private firstPass = true;
    private readonly teamTags: TagInstance[] = [];
    private readonly tagInstances = new Map<unknown, TagInstance>();
    private readonly definitions = new Map<string, Trigger>();
    private warnedBeforeInit = false;
    private triggerInstances: Map<string, TriggerInstance>;
    private targetsByTag: Map<string, TagHolder[]>;
    private conditionFactory: TriggerConditionFactory;
    private executorFactory: TriggerExecutorFactory;
    private pendingGameEvents: any[];
    // Immutable paths let each queued event retain the busy tags of its send, including
    // ancestors of a deferred raise. MapTag identity distinguishes copies made for teams.
    private executingTags: readonly MapTag[] = [];
    // MapFile and trigger conditions use numeric slots. Script lines pass decimal strings.
    private globalVariables: Map<number, Variable>;
    private localVariables: Map<number, Variable>;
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
     * every tag with the logic flag, those on the map list or on a house list too.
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
    /**
     * The house lists (retail House+0x38: items +0x3C, count +0x48), filled at scenario start in tag order
     * (c:535539-535558; SPEC-TRIG-99): each tag with the house flag, under the house of its root trigger. A tag whose
     * root trigger has no house is on no list (c:535543). Two raisers walk a list (`update`): the house pass raises
     * kind 8 from the last tag to the first (SPEC-TRIG-99), an attack on a building of the house raises kind 6 from the
     * first tag to the last (NotifyUnderAttack 0x4F93E0, SPEC-TRIG-122).
     * ceiling: the lists are fixed at init and list the tags in `[Tags]` order, as `mapTags` does; a destroyed tag stays
     * on its list with its triggers finished, where retail's AnnounceExpiredPointer (c:614216) may take it out (not
     * read), and retail lists the tags in the order of the TagType array, as for `mapTags`. The two differ only when a
     * raise of the pass destroys a tag at a lower index than the one being raised. Upgrade path: take a destroyed tag
     * off its list, number the tags in TagType array order, and read the other writers of House+0x38.
     */
    private houseTags: Map<Player, TagInstance[]>;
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
     * Outside the hash: `update` clears the flag before it returns, and a write after it, by a script line
     * (team/scriptActions.ts), sets the flag only with a new value of a variable, which the hash folds.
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
        this.houseTags = new Map();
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
            this.localVariables.set(Number(id), variable.clone());
        }
        for (const trigger of context.map.getTriggers()) {
            this.definitions.set(trigger.id, trigger);
            this.hasDiscoveryEvent ||= trigger.events.some((event: { type: number }) => event.type === TriggerEventType.DiscoveredByPlayer);
            this.triggerInstances.set(trigger.id, this.createTriggerInstance(trigger, this.targetsByTag.get(trigger.tag.id) ?? [], context));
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
        this.disposables.add(context.events.subscribe(event => {
            // The grant notification is for effects. The pickup already raised 49 and queued 50.
            if (event.type === EventType.CratePickup) return;
            // Keep the type at the top level for pendingFields (SPEC-TRIG-13).
            this.pendingGameEvents.push(this.executingTags.length
                ? { type: event.type, event, executingTags: this.executingTags }
                : event);
        }));
    }
    /**
     * One TagInstance per map tag, in `[Tags]` order, the logic list (SPEC-TRIG-91..93), the map list and the zone cell
     * of each tag (SPEC-TRIG-116), and the house lists (SPEC-TRIG-99). The chain starts at the trigger the tag line names and follows each trigger's link.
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
            const tagInstance = this.registerTag(tag, instances);
            const { attach } = tagInstance;
            this.tags.push(tagInstance);
            if (attach & ATTACH_MAP) {
                this.mapTags.push(tagInstance);
                this.hasZoneTags ||= tagInstance.kinds.has(TriggerEventType.ZoneEntryBy);
            }
            const zoneCell = lastCell(this.targetsByTag.get(tag.id) ?? []);
            if (zoneCell !== undefined) {
                this.zoneCells.set(tagInstance, zoneCell);
            }
            if (attach & ATTACH_LOGIC) {
                this.logicTags.push(tagInstance);
            }
            // The owner is the house of the root trigger, Tag→TagType+0xA0 (c:535542), the last of the chain; with no
            // owner the tag goes on no house list (c:535543).
            const owner = instances.at(-1)?.house;
            if (attach & ATTACH_HOUSE && owner !== undefined) {
                let list = this.houseTags.get(owner);
                if (list === undefined) {
                    list = [];
                    this.houseTags.set(owner, list);
                }
                list.push(tagInstance);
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
    private registerTag(tag: MapTag, instances: TriggerInstance[]): TagInstance {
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
            tag, instances, attach, kinds: new Set(kinds), attached,
            get instanceCount() { return attached.size; },
        };
        for (const member of instances) {
            member.attached = attached;
        }
        this.tagInstances.set(tag, tagInstance);
        return tagInstance;
    }

    /** TeamClass +0x70 owns a fresh chain (c:617261-617268, 614152-614164), outside the scenario lists. */
    createTeamTag(tagId: string): MapTag | undefined {
        if (!this.context) {
            if (!this.warnedBeforeInit) {
                console.warn("Cannot create team tag before TriggerManager.init", tagId);
                this.warnedBeforeInit = true;
            }
            return undefined;
        }
        const source = this.tags.find(entry => entry.tag.id === tagId);
        if (!source) return undefined;
        const tag = { ...source.tag };
        const instances: TriggerInstance[] = [];
        const targets: TagHolder[] = [];
        let trigger = this.definitions.get(tag.triggerId);
        while (trigger) {
            instances.unshift(this.createTriggerInstance({ ...trigger, tag }, targets, this.context));
            trigger = trigger.attachedTrigger;
        }
        this.teamTags.push(this.registerTag(tag, instances));
        return tag;
    }

    isTagLive(tag: { id: string }): boolean {
        return this.tagInstances.has(tag);
    }

    // ceiling: changes from an action during update run next tick with that action's game events.
    // Apply them inline when actions can raise events synchronously as in retail.
    tagChanged(object: TagChange["object"], from: unknown, to: unknown): void {
        this.pendingGameEvents.push({ type: TAG_CHANGE, object, from, to } satisfies TagChange);
    }

    /** A morph hands the tag of `source` to `object` (SPEC-TRIG-184). */
    tagMoved(source: { readonly id: number }, object: TagChange["object"], tag: unknown): void {
        this.pendingGameEvents.push({ type: TAG_CHANGE, object, from: undefined, to: tag, source } satisfies TagChange);
    }

    releaseTeamTag(tag: TagRelease["tag"]): void {
        this.pendingGameEvents.push({ type: TAG_RELEASE, tag } satisfies TagRelease);
    }

    private changeHolder({ object, from, to, source }: TagChange): void {
        const holder = object as unknown as MapObject;
        const held = this.holderTag.get(holder);
        const next = this.tagInstances.get(to);
        if (source) {
            const old = source as unknown as MapObject;
            if (!next || this.holderTag.get(old) !== next) {
                // An earlier raise of this update detached the old object, so there was no tag to move.
                if (object.tag === to) object.tag = undefined;
                return;
            }
            next.attached.delete(old);
            this.holderTag.delete(old);
        }
        if (held && (held === this.tagInstances.get(from) || next)) {
            held.attached.delete(holder);
            this.holderTag.delete(holder);
        }
        if (next) {
            next.attached.add(holder);
            this.holderTag.set(holder, next);
            // Conditions share a growing list. Only the current holders receive raises and actions.
            const targets = next.instances[0]?.targets;
            if (targets && !targets.includes(holder)) targets.push(holder);
        } else if (to && object.tag === to) {
            // The tag died after the join, in the same update (action 70).
            // ceiling: had a raise retired it before the join, retail's AddMember would keep the object's old tag
            // (c:618496-618501), and `held` is already dropped above. No path does this: joins come from updateTeams, after
            // `update`, and a join made by an action asks isTagLive first. Upgrade path: apply changes inline.
            object.tag = undefined;
        }
    }

    private retireTeamTag(tag: TagInstance): void {
        const index = this.teamTags.indexOf(tag);
        if (index < 0) return;
        for (const instance of tag.instances) instance.finished = true;
        for (const holder of tag.attached) this.detach(holder, tag);
        this.teamTags.splice(index, 1);
        this.tagInstances.delete(tag.tag);
    }

    private createTriggerInstance(trigger: Trigger, targets: TagHolder[], context: GameContext): TriggerInstance {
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
     * The trigger pass of one tick, in five parts (SPEC-TRIG-9, -98, -99, -113, -117, -118, -121, -122). A trigger is walked
     * only inside a raise of a kind (RaiseEvent 0x6E53A0); no part walks a trigger without one.
     *
     * First, the object, cell and bridge raises: the game events of the tick in the order they were sent. A cell entry
     * (EnterTile) gives the raises of triggerRaise.ts `cellRaises`, which reads each tag after the raise before it,
     * the tag of the entered cell once for 1, 59, 53, 54. The destroy of a bridge piece with a spec gives the raises
     * of 31 of triggerRaise.ts `bridgeRaises`, one strip per piece, each cell's tag read after the raise before it; a
     * bridge overlay holds no tag, so it has no other raise. Any other event gives the raises `objectRaises` gives it,
     * in that order; each raise reads the tag of its holder again, so a detach by one raise takes the later raises of
     * the same event off that tag. Each raise walks the chain with that one event. Every tag is raised, a tag with the
     * house flag too. After the object raises of an event, an attack on a building (triggerRaise.ts `underAttackHouse`:
     * a qualifying hit or the first link of a temporal, SPEC-TRIG-122..-124) raises kind 6 on the house list of the
     * building's owner at the hit, from the first tag to the last, with no object, no cell and no game event; the
     * building need not hold a tag.
     *
     * Second, mark visible technos on the first pass and raise 4 on later discoveries (SPEC-TRIG-129).
     *
     * Third, on a tick that is a multiple of 16, the overflight raises 59 (triggerRaise.ts `overflightRaises`,
     * SPEC-TRIG-117), in world object order, each with its `OVERFLIGHT` record as its one event.
     *
     * Fourth, on a tick that is a multiple of 8, the house pass (0x4F8440 c:210614-210618, SPEC-TRIG-99): each house,
     * in house order (`players`, defeated houses too, c:291572-291577), raises kind 8 on its house list from the last
     * tag to the first, with no object, no cell (the empty cell of c:207483) and no game event. A retail frame runs its
     * houses after its objects (c:291541-291577), so the house pass of frame F follows F's object raises.
     *
     * Fifth, the logic loop 0x55AFB0 over the logic list (triggerRaise.ts `runLogicLoop`), then its
     * end: an expired mission timer stops (c:291343-291364) and the variable flag clears (c:291366).
     * A retail frame runs this loop before its objects and houses, so the raises of frame F come before
     * the loop of frame F + 1; here the first four parts play frame F and the loop follows.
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
        const events: any[] = [];
        for (const pending of this.pendingGameEvents.splice(0)) {
            const event = pending.executingTags ? pending.event : pending;
            if (event.type === TAG_CHANGE) {
                this.changeHolder(event);
                continue;
            }
            if (event.type === TAG_RELEASE) {
                const tag = this.tagInstances.get(event.tag);
                if (tag?.instanceCount === 0) this.retireTeamTag(tag);
                continue;
            }
            events.push(event);
            const previous = this.executingTags;
            if (pending.executingTags) this.executingTags = pending.executingTags;
            try {
                this.raiseGameEvent(event, context);
            } finally {
                this.executingTags = previous;
            }
        }
        if (context.isCampaign && context.localPlayer && this.hasDiscoveryEvent) {
            this.discover(context);
        }
        this.firstPass = false;
        if (isOverflightTick(context.currentTick)) {
            for (const raise of overflightRaises(context.world.getAllObjects(), this.cellView.tagOf)) {
                const record = { type: OVERFLIGHT, target: raise.cell, source: raise.object };
                this.raiseEvent(raise.tag, raise.kind, [record], context, raise.object as MapObject, raise.cell as TagHolder);
            }
        }
        if (isHousePassTick(context.currentTick)) {
            for (const house of this.players) {
                const list = this.houseTags.get(house);
                if (list === undefined) {
                    continue;
                }
                for (let k = list.length - 1; k >= 0; k--) {
                    this.raiseEvent(list[k], TriggerEventType.AnyEvent, [], context);
                }
            }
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
    private raiseGameEvent(event: any, context: GameContext): void {
        if (event.type === EventType.EnterTile) {
            // With no line flag and no zone tag on the map, only a tag of the cell or of the object can be raised.
            if (this.lineFlags.size === 0 && !this.hasZoneTags && !this.holderTag.has(event.target) && !this.holderTag.has(event.source)) {
                return;
            }
            for (const raise of cellRaises(event, this.cellView)) {
                this.raiseEvent(raise.tag, raise.kind, [event], context, raise.object as MapObject, raise.cell as TagHolder | undefined);
            }
            return;
        }
        const bridge = destroyedBridgeSpec(event);
        if (bridge !== undefined) {
            // ceiling: retail raises the strip inside the damage call of the piece (0x57C2B0 and its kin, c:316340);
            // the port raises it here, at the piece's destroy event, in the order of the tick's events.
            for (const raise of bridgeRaises(bridge, this.cellView)) {
                this.raiseEvent(raise.tag, raise.kind, [event], context);
            }
            return;
        }
        // Only an event whose target or source holds a tag can make an object raise; the rest are not classified.
        if (this.holderTag.has(event.target) || this.holderTag.has(event.source)) {
            for (const raise of objectRaises(event, context.rules.audioVisual.conditionRed)) {
                const tag = this.holderTag.get(raise.holder as MapObject);
                if (tag !== undefined) {
                    this.raiseEvent(tag, raise.kind, [event], context, raise.object as MapObject);
                }
            }
        }
        // NotifyUnderAttack 0x4F93E0 (c:210963-210968): forward, no object, no cell, no game event. A building
        // need not hold a tag for its house's list to be raised.
        if (this.houseTags.size === 0) {
            return;
        }
        const underAttack = this.houseTags.get(underAttackHouse(event) as Player);
        if (underAttack !== undefined) {
            for (let k = 0; k < underAttack.length; k++) {
                this.raiseEvent(underAttack[k], TriggerEventType.AttackedByAny, [], context);
            }
        }
    }
    // ceiling: polling can lag a tick and misses a reveal that ends within the tick.
    // A MapShroud reveal hook and the callers of 0x6F4A40 would also allow re-arming.
    private discover(context: GameContext): void {
        const player = context.localPlayer;
        const shroud = context.mapShroudTrait.getPlayerShroud(player);
        const visible = (obj: Techno) => obj.isSpawned && !obj.isDestroyed
            && context.map.tileOccupation.calculateTilesForGameObject(obj.tile, obj)
                .some((tile: unknown) => !shroud.isShrouded(tile, obj.tileElevation));
        for (const obj of discoveryRaises(context.world.getAllObjects(), visible, this.discovered)) {
            if (this.firstPass || obj.owner === player) continue;
            const holder = obj as MapObject & Techno;
            const tag = this.holderTag.get(holder);
            if (tag?.kinds.has(TriggerEventType.DiscoveredByPlayer)) {
                this.raiseEvent(tag, TriggerEventType.DiscoveredByPlayer, [], context, holder);
            }
        }
    }

    /**
     * SetReference(0) 0x5F5B50 (asm:873347-873353) drops the raised tag if the object holds it
     * (c:614573). The object field may already point to a later assignment in the queue.
     */
    private detach(object: TagHolder, tag: TagInstance): void {
        if (tag.attached.delete(object)) {
            if ("tag" in object && object.tag === tag.tag) object.tag = undefined;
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
     * with no break at a false one (SPEC-TRIG-15). `kind` is the raised kind: every walk is inside a raise
     * (SPEC-TRIG-121). For each event:
     * 1. a set mask bit holds it with no test (c:664625);
     * 2. else an event of RAISED_KIND_ONLY whose kind is not the raised kind is false with no check
     *    (0x71E940 c:657504-657543);
     * 3. else, in a raise of its own kind, an event of PLAIN_KINDS holds with no check (c:657637-657639);
     *    PLAIN_KINDS is a subset of RAISED_KIND_ONLY, so steps 2 and 3 decide every event of PLAIN_KINDS and
     *    its condition has no check (PlainKindCondition.ts);
     * 4. else its check decides, and a holding event of a flag kind sets the persistent flag
     *    (triggerWalk.ts, SPEC-TRIG-17);
     * 5. a holding event, by any of the steps above, gives the house its condition stored (TEvent+0x54) when that
     *    is set (c:664630-664631, SPEC-TRIG-89) and, when the persistent flag is set, an event of
     *    LATCH_KINDS sets its mask bit (c:664632-664633).
     * A walk where every event holds re-arms the timer when the flag is set (c:664643-664647,
     * SPEC-TRIG-18). Returns true when every event holds.
     */
    private walk(instance: TriggerInstance, kind: number, events: any[], context: GameContext): boolean {
        let allHold = true;
        // The flag starts as "the tag is Persistent" (0x6E53A0 c:614539).
        let persistent = instance.trigger.tag.repeatType === TagRepeatType.Repeat;
        for (let index = 0; index < instance.conditions.length; index++) {
            const condition = instance.conditions[index];
            const eventKind = condition.event.type;
            const bit = 1 << index;
            let holds: boolean;
            if (instance.mask & bit) {
                holds = true;
            }
            else if (eventKind !== kind && RAISED_KIND_ONLY.has(eventKind)) {
                holds = false;
            }
            else if (eventKind === kind && PLAIN_KINDS.has(kind)) {
                // The site that raised the kind is its test (c:657637-657639, SPEC-TRIG-108).
                holds = true;
            }
            else {
                const result = condition.check(context, events, instance.timer);
                holds = typeof result === "boolean" ? result : result.length > 0;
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
            if (persistent && LATCH_KINDS.has(eventKind)) {
                instance.mask |= bit;
            }
        }
        if (!allHold) {
            return false;
        }
        if (persistent) {
            this.resetTimers(instance, context);
        }
        return true;
    }
    /** TeamClass::Update (c:617646-617656) and the strength count (c:618447-618454). */
    raiseTeamLeavesMap(direction: "forward" | "reverse"): void {
        // ceiling: retail retries the same index after a forward fire, which can loop forever
        // on a persistent tag. Visit each original tag once. Finished triggers skip the walk.
        const tags = this.logicTags.slice();
        if (direction === "reverse") tags.reverse();
        for (const tag of tags) {
            this.raiseEvent(tag, TriggerEventType.TeamLeavesMap, [], this.context);
        }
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
     * Each fire takes its targets from the holders at that point (action 14, c:611292-611308).
     * A nested raise skips the tag executing actions (+0x35, c:614534-614537).
     * ceiling: ArmageddonMode is not modelled.
     * ceiling: retail hands the actions the raise object and cell (FireActions c:614542), and the logic loop
     * passes no object and the empty cell 0xABCCD8; what each action reads of them was not read, so the port
     * hands them the holders of the tag at the fire. Upgrade path: hand each executor the raise object and cell.
     */
    private raiseEvent(tag: TagInstance, kind: number, events: any[], context: GameContext, object?: MapObject, cell?: TagHolder): boolean {
        if (this.executingTags.includes(tag.tag)) return false;
        let fired = false;
        let destroyTag = false;
        let detach = false;
        const persistence = tag.tag.repeatType;
        for (const instance of tag.instances) {
            if (instance.finished || instance.disabled || !this.walk(instance, kind, events, context)) {
                continue;
            }
            if (persistence === TagRepeatType.OnceAll && tag.instanceCount !== 1) {
                detach = true;
                continue;
            }
            const semiPersistent = persistence === TagRepeatType.OnceAll;
            // RaiseEvent alone sets the busy byte +0x35 (c:614537). A forced trigger (0x7265C0) leaves it clear.
            const previous = this.executingTags;
            this.executingTags = [...previous, tag.tag];
            try {
                this.executeActions(instance, [...tag.attached], context);
            } finally {
                this.executingTags = previous;
            }
            fired = true;
            if (persistence !== TagRepeatType.Repeat) {
                instance.finished = true;
                destroyTag = true;
                detach ||= !semiPersistent;
            }
        }
        if (detach && object !== undefined) {
            this.detach(object, tag);
        }
        if (detach && cell !== undefined) {
            this.detachCell(cell);
        }
        if (destroyTag && this.teamTags.includes(tag)) {
            this.retireTeamTag(tag);
        } else if (destroyTag) {
            // ceiling: finished map tags retain their other holders. Unlink them with the map lists
            // when map tag destruction models AnnounceExpiredPointer (c:418743-418754).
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
    /** Snapshot before actions can retire a team tag. Map first, then teams in creation order. */
    private matchingInstances(id: string): TriggerInstance[] {
        const map = this.triggerInstances.get(id);
        const matches = map ? [map] : [];
        for (const tag of this.teamTags) {
            for (const instance of tag.instances) {
                if (instance.trigger.id === id && !instance.finished) matches.push(instance);
            }
        }
        return matches;
    }

    setTriggerEnabled(triggerId: string, enabled: boolean): void {
        for (const instance of this.matchingInstances(triggerId)) {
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
    // ceiling: a team join of this very tick is still queued (tagChanged), so its tag misses the raise.
    // Upgrade path: apply tag changes inline.
    raiseCratePickup(source: MapObject): void {
        this.raiseGameEvent({ type: EventType.CratePickup, source }, this.context);
        // Retail leaves before it sets the flag when 49 killed the picker (asm:220609-220616).
        if ((source as { isDestroyed?: boolean }).isDestroyed) return;
        // Scenario+0x34BE survives until the logic pass, without a second object raise.
        this.pendingGameEvents.push({ type: EventType.CratePickup });
    }
    /** Successful selection, TechnoClass 0x6FBFA0 (c:631634-631638). */
    raiseSelected(object: MapObject): void {
        const tag = this.holderTag.get(object);
        if (tag) {
            this.raiseEvent(tag, TriggerEventType.SelectedByPlayer, [], this.context, object);
        }
    }
    forceTrigger(triggerId: string, context: GameContext): void {
        // ceiling: the port always builds a map instance, even for a team-only tag. Omit it
        // when the reader distinguishes unreferenced types. No stock team trigger uses action 22.
        // 0x7265C0 (action 22, c:664659) returns at once when the byte at +0x44
        // is clear; the difficulty check in the ctor clears it (c:664490).
        const map = this.triggerInstances.get(triggerId);
        for (const instance of this.matchingInstances(triggerId)) {
            if (!instance.disabled && instance.difficultyAllowed && (instance === map || !instance.finished)) {
                this.executeActions(instance, [...instance.attached], context);
            }
        }
    }
    destroyTrigger(triggerId: string): void {
        for (const instance of this.matchingInstances(triggerId)) instance.finished = true;
        this.triggerInstances.delete(triggerId);
    }
    destroyTag(tagId: string): void {
        for (const [id, instance] of this.triggerInstances) {
            if (instance.trigger.tag.id === tagId) {
                instance.finished = true;
                this.triggerInstances.delete(id);
            }
        }
        for (const tag of [...this.teamTags]) {
            if (tag.tag.id === tagId) this.retireTeamTag(tag);
        }
    }
    /** An index past the 50 slots reads false (0x689760 c:538994). */
    getGlobalVariable(id: string): boolean {
        return inSlots(id, GLOBAL_VARIABLE_COUNT) && !!this.globalVariables.get(Number(id))?.value;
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
        const variable = this.globalVariables.get(Number(id));
        if (variable === undefined) {
            this.globalVariables.set(Number(id), new Variable(this.globalVariableNames[Number(id)] ?? "", value));
        }
        else {
            variable.value = value;
        }
        this.variableChanged = true;
        this.resetTimersOnVariable(id, GLOBAL_VARIABLE_KINDS);
    }
    getLocalVariable(id: string): boolean {
        return inSlots(id, LOCAL_VARIABLE_COUNT) && !!this.localVariables.get(Number(id))?.value;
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
        const variable = this.localVariables.get(Number(id));
        if (variable === undefined) {
            this.localVariables.set(Number(id), new Variable("No name", value));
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
        // ceiling: map first, then teams. Track retail allocation order if team tags use
        // event 51 and the order of random draws matters. No stock team tag uses it.
        for (const instance of [...this.triggerInstances.values(), ...this.teamTags.flatMap(tag => tag.instances)]) {
            if (instance.finished) {
                continue;
            }
            const reads = instance.conditions.some(condition => kinds.has(condition.event.type) && Number(condition.event.params[1]) === index);
            if (reads) {
                this.resetTimers(instance, this.context);
            }
        }
    }
    private pushInstance(out: number[], id: string, instance: TriggerInstance): void {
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
    private pendingFields(): number[] {
        const fields: number[] = [];
        for (const event of this.pendingGameEvents) {
            fields.push(event.type);
            if (event.type === TAG_CHANGE) {
                fields.push(event.object.id);
                if (event.source) fields.push(event.source.id);
            }
        }
        return fields;
    }
    /**
     * SPEC-NET-HASHCOV-8, in debugGetState key order: the instances in Map order (the order of the
     * map's trigger list, never sorted), each with its id, disabled, finished, the objects that still
     * hold its tag, cells too (InstanceCount, then each as its index into the target list, in attach order), the event house (present, then its index in house
     * order), the timer (start, then duration), the fired mask, and each condition's fields; then the
     * global and the local variables in Map order, each as id and truth; then the type of each pending
     * event, with the object id for a tag change. Live team tags follow in creation order.
     * Skipped: difficultyAllowed and the trigger's own house (fixed when the instance is built), the
     * targets (condition history, used as indices above), the tags (their chains and
     * flags are fixed at init; their `attached` sets are folded per instance above, and `holderTag` is
     * their inverse), the line flags of the cells (fixed by the map at init), the map list, the house lists and the zone cells of
     * the tags (fixed at init), the names of the global variables (the rules) and the variable flag (it follows the values, see
     * `variableChanged`). The overflight records (`OVERFLIGHT`) live only inside `update` and never reach the pending events.
     * The busy tags saved with a pending event are skipped too: they follow from the raises of the last tick.
     */
    getHash(): number {
        const out: number[] = [this.triggerInstances.size];
        for (const [id, instance] of this.triggerInstances) {
            this.pushInstance(out, id, instance);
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
        out.push(this.pendingGameEvents.length, ...this.pendingFields());
        if (this.teamTags.length) {
            out.push(this.teamTags.length);
            for (const tag of this.teamTags) {
                pushHashString(out, tag.tag.id);
                out.push(tag.instances.length);
                for (const instance of tag.instances) this.pushInstance(out, instance.trigger.id, instance);
            }
        }
        if (this.discovered.size) out.push(this.discovered.size, ...this.discoveryIds());
        return fnv32a(out);
    }
    private discoveryIds(): number[] {
        return [...this.discovered].sort((a, b) => a - b);
    }
    /**
     * The state `getHash` folds, as JSON values. Instances and variables are arrays: a trigger id
     * reads as a number, and an object keyed by it would reorder the keys.
     */
    debugGetState(): {
        instances: Array<Record<string, unknown>>;
        globalVariables: Array<{ id: number; value: boolean }>;
        localVariables: Array<{ id: number; value: boolean }>;
        pendingEvents: number[];
        discovered?: number[];
        teamTags: Array<{ id: string; instances: Array<Record<string, unknown>> }>;
    } {
        const variables = (map: Map<number, Variable>) => [...map].map(([id, variable]) => ({ id, value: !!variable.value }));
        const state = (id: string, instance: TriggerInstance) => ({
            id,
            disabled: instance.disabled,
            finished: instance.finished,
            attached: [...instance.attached].map(target => instance.targets.indexOf(target)),
            eventHouse: instance.eventHouse === undefined ? null : this.eventHouseIndex(instance),
            timer: { start: instance.timer.start, duration: instance.timer.duration },
            mask: instance.mask,
            conditions: instance.conditions.map(condition => ({ condition: condition.constructor.name, ...condition.debugGetFields() })),
        });
        return {
            instances: [...this.triggerInstances].map(([id, instance]) => state(id, instance)),
            globalVariables: variables(this.globalVariables),
            localVariables: variables(this.localVariables),
            pendingEvents: this.pendingFields(),
            ...(this.discovered.size ? { discovered: this.discoveryIds() } : {}),
            teamTags: this.teamTags.map(tag => ({
                id: tag.tag.id,
                instances: tag.instances.map(instance => state(instance.trigger.id, instance)),
            })),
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
