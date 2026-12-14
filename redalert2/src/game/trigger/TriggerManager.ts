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
    targets: MapObject[];
    remainingTargets: Set<MapObject>;
    disabled: boolean;
    /** False when the trigger's flag for the campaign slider is 0: it can never be enabled (SPEC-TRIG-40). */
    difficultyAllowed: boolean;
    finished: boolean;
    /** The trigger's one timer, read by events 13 and 51 (retail Trigger+0x34/+0x3C, SPEC-TRIG-19, -88). */
    timer: TriggerTimer;
}
/** The global variable events (0x7263A0 c:664546-664549) and the local ones (0x7263D0 c:664558-664561). */
const GLOBAL_VARIABLE_KINDS: ReadonlySet<number> = new Set([TriggerEventType.GlobalIsSet, TriggerEventType.GlobalIsCleared]);
const LOCAL_VARIABLE_KINDS: ReadonlySet<number> = new Set([TriggerEventType.LocalIsSet, TriggerEventType.LocalIsCleared]);
export class TriggerManager {
    private disposables: CompositeDisposable;
    private triggerInstances: Map<string, TriggerInstance>;
    private targetsByTag: Map<string, MapObject[]>;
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
        for (const cellTag of context.map.getCellTags()) {
            const tile = context.map.tiles.getByMapCoords(cellTag.coords.x, cellTag.coords.y);
            if (tile) {
                let targets = this.targetsByTag.get(cellTag.tagId);
                if (!targets) {
                    targets = [];
                    this.targetsByTag.set(cellTag.tagId, targets);
                }
                targets.push(tile);
            }
            else {
                console.warn(`CellTag out of bounds at (${cellTag.coords.x}, ${cellTag.coords.y}). Skipping.`);
            }
        }
        for (const [id, variable] of context.map.getVariables()) {
            this.localVariables.set(id, variable.clone());
        }
        for (const trigger of context.map.getTriggers()) {
            this.triggerInstances.set(trigger.id, this.createTriggerInstance(trigger, context));
        }
        this.disposables.add(context.events.subscribe(event => this.pendingGameEvents.push(event)));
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
            remainingTargets: new Set(trigger.tag.repeatType === TagRepeatType.OnceAll ? targets : []),
            disabled: trigger.disabled || !difficultyAllowed,
            difficultyAllowed,
            finished: false,
            house,
            eventHouse: undefined,
            // 0x725FA0 c:664441-664443: start = Frame, duration 0.
            timer: { start: context.currentTick, duration: 0 },
        };
        // 0x725FA0 c:664485 runs ResetTimers before the difficulty check (c:664486-664490), so a
        // trigger made disabled still has its timer armed (SPEC-TRIG-86).
        this.resetTimers(instance, context);
        return instance;
    }
    /**
     * ResetTimers 0x726400 (c:664576-664600): for each event in walk order, kind 13 sets the timer to
     * {tick, Value * 15} and kind 51 to {tick, (Random(0, Value) + Value / 2) * 15}; the last one walked
     * (the first of the INI line) wins, and every kind 51 draws (SPEC-TRIG-19).
     * ceiling: kind 51 draws from the game's one Prng; retail draws from the Scenario RNG
     * (ScenarioClass+0x218, c:664590), a separate stream, so the draws of other game code interleave
     * differently. Upgrade path: a Scenario Prng owned by the game, seeded as retail seeds it.
     */
    private resetTimers(instance: TriggerInstance, context: GameContext): void {
        for (const condition of instance.conditions) {
            const kind = condition.event.type;
            if (!isTimerKind(kind)) {
                continue;
            }
            const value = Number(condition.event.params[1]);
            const seconds = kind === TriggerEventType.ElapsedTime
                ? value
                : context.generateRandomInt(0, value) + Math.trunc(value / 2);
            instance.timer = { start: context.currentTick, duration: seconds * GameSpeed.BASE_TICKS_PER_SECOND };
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
     * One walk per enabled, unfinished trigger, as RegisterEvent 0x7264C0 (c:664612-664650): every event
     * is checked in walk order, with no break at a false one (SPEC-TRIG-15).
     * ceiling: the port walks each trigger once per tick and each event sees every game event of the
     * tick at once; retail raises per event kind and per game event, from several sites (SPEC-TRIG-9,
     * SPEC-TRIG-90). Upgrade path: row 1.4b-2 trigger-raise.
     */
    update(context: GameContext): void {
        const events = this.pendingGameEvents.splice(0, this.pendingGameEvents.length);
        for (const instance of this.triggerInstances.values()) {
            if (!instance.finished && !instance.disabled) {
                let allConditionsMet = true;
                // The persistent flag starts as "the tag is Persistent" (0x6E53A0 c:614539) and an event
                // of FLAG_KINDS_ALWAYS that holds sets it for the rest of the walk, and one of
                // FLAG_KINDS_WITH_HOUSE does so only when the trigger has a house (c:657639, SPEC-TRIG-17).
                let persistent = instance.trigger.tag.repeatType === TagRepeatType.Repeat;
                const triggeredTargets: MapObject[] = [];
                for (const condition of instance.conditions) {
                    const result = condition.check(context, events, instance.timer);
                    const holds = typeof result === "boolean" ? result : result.length > 0;
                    if (typeof result !== "boolean") {
                        triggeredTargets.push(...result);
                    }
                    if (!holds) {
                        allConditionsMet = false;
                        continue;
                    }
                    const kind = condition.event.type;
                    if (FLAG_KINDS_ALWAYS.has(kind) || (instance.house !== undefined && FLAG_KINDS_WITH_HOUSE.has(kind))) {
                        persistent = true;
                    }
                    // 0x7264C0 c:664630-664631: an event that holds and carries a house (TEvent+0x54,
                    // written by the entry kinds, c:657568) sets Trigger+0x2C, which action house value
                    // 8997 reads (SPEC-TRIG-65). The last one in walk order wins: the first of the INI
                    // line (SPEC-TRIG-89).
                    const eventHouse = condition.getEventHouse?.(events);
                    if (eventHouse !== undefined) {
                        instance.eventHouse = eventHouse;
                    }
                }
                if (allConditionsMet) {
                    // 0x7264C0 c:664643-664647: a holding walk with the flag set re-arms the timer,
                    // before the tag decides whether to fire (SPEC-TRIG-18).
                    if (persistent) {
                        this.resetTimers(instance, context);
                    }
                    const trigger = instance.trigger;
                    let targets: MapObject[] = [];
                    if (trigger.tag.repeatType === TagRepeatType.OnceAll) {
                        for (const target of triggeredTargets) {
                            instance.remainingTargets.delete(target);
                        }
                        if (instance.remainingTargets.size) {
                            continue;
                        }
                        targets = triggeredTargets.length ? [triggeredTargets[triggeredTargets.length - 1]] : [];
                    }
                    else {
                        targets = instance.targets;
                    }
                    this.executeActions(instance, targets, context);
                    if (trigger.tag.repeatType !== TagRepeatType.Repeat) {
                        instance.finished = true;
                    }
                }
            }
        }
    }
    /** Runs the actions in line order; each reads the instance's houses (triggerHouse.ts). */
    private executeActions(instance: TriggerInstance, targets: MapObject[], context: GameContext): void {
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
        this.triggerInstances.delete(triggerId);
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
     * slot holds false) changes nothing either; a new value is stored and re-arms the triggers that
     * read the slot (c:538954-538960, SPEC-TRIG-23, -24).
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
        this.resetTimersOnVariable(id, GLOBAL_VARIABLE_KINDS);
    }
    getLocalVariable(id: string): boolean {
        return inSlots(id, LOCAL_VARIABLE_COUNT) && !!this.localVariables.get(id)?.value;
    }
    /**
     * An index past the 100 slots changes nothing (0x689910 c:539071). A set to the value held changes
     * nothing; a new value is stored and re-arms the triggers that read the slot (c:539073-539079).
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
     * map's trigger list, never sorted), each with its id, disabled, finished, the remaining
     * targets as indices into its target list, the event house (present, then its index in house
     * order), the timer (start, then duration), and each condition's fields; then the global and
     * the local variables in Map order, each as id and truth; then the type of each pending event.
     * Skipped: difficultyAllowed and the trigger's own house (fixed when the instance is built), the
     * targets (the map's tag lines and the objects they created, fixed at init) and the names of the
     * global variables (the rules).
     */
    getHash(): number {
        const out: number[] = [this.triggerInstances.size];
        for (const [id, instance] of this.triggerInstances) {
            pushHashString(out, id);
            out.push(instance.disabled ? 1 : 0, instance.finished ? 1 : 0, instance.remainingTargets.size);
            for (const target of instance.remainingTargets) {
                out.push(instance.targets.indexOf(target));
            }
            out.push(instance.eventHouse === undefined ? 0 : 1, this.eventHouseIndex(instance));
            out.push(instance.timer.start, instance.timer.duration);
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
                remainingTargets: [...instance.remainingTargets].map(target => instance.targets.indexOf(target)),
                eventHouse: instance.eventHouse === undefined ? null : this.eventHouseIndex(instance),
                timer: { start: instance.timer.start, duration: instance.timer.duration },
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
