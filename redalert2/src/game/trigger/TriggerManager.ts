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
interface TriggerInstance {
    trigger: Trigger;
    conditions: TriggerCondition[];
    targets: MapObject[];
    remainingTargets: Set<MapObject>;
    disabled: boolean;
    /** False when the trigger's flag for the campaign slider is 0: it can never be enabled (SPEC-TRIG-40). */
    difficultyAllowed: boolean;
    finished: boolean;
}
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
    constructor() {
        this.disposables = new CompositeDisposable();
        this.triggerInstances = new Map();
        this.targetsByTag = new Map();
        this.conditionFactory = new TriggerConditionFactory();
        this.executorFactory = new TriggerExecutorFactory();
        this.pendingGameEvents = [];
        this.globalVariables = new Map();
        this.localVariables = new Map();
    }
    init(context: GameContext): void {
        this.campaignDifficulty = context.isCampaign ? context.gameOpts.campaign?.difficulty : undefined;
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
        const slider = this.campaignDifficulty;
        const difficultyAllowed = slider === undefined
            || Boolean([trigger.difficulties?.easy, trigger.difficulties?.medium, trigger.difficulties?.hard][slider]);
        return {
            trigger,
            conditions: trigger.events
                .map(event => {
                const condition = this.conditionFactory.create(event, trigger);
                condition.setTargets(targets);
                condition.init(context);
                return condition;
            })
                .sort((a, b) => Number(b.blocking) - Number(a.blocking)),
            targets,
            remainingTargets: new Set(trigger.tag.repeatType === TagRepeatType.OnceAll ? targets : []),
            disabled: trigger.disabled || !difficultyAllowed,
            difficultyAllowed,
            finished: false
        };
    }
    update(context: GameContext): void {
        const events = this.pendingGameEvents.splice(0, this.pendingGameEvents.length);
        for (const instance of this.triggerInstances.values()) {
            if (!instance.finished && !instance.disabled) {
                let allConditionsMet = true;
                const triggeredTargets: MapObject[] = [];
                for (const condition of instance.conditions) {
                    const result = condition.check(context, events);
                    if (typeof result === "boolean") {
                        if (!result) {
                            allConditionsMet = false;
                        }
                    }
                    else if (result.length) {
                        triggeredTargets.push(...result);
                    }
                    else {
                        allConditionsMet = false;
                    }
                    if (condition.blocking && !allConditionsMet) {
                        break;
                    }
                }
                if (allConditionsMet) {
                    const trigger = instance.trigger;
                    instance.conditions.forEach(condition => condition.reset?.());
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
                    this.executeActions(trigger, targets, context);
                    if (trigger.tag.repeatType !== TagRepeatType.Repeat) {
                        instance.finished = true;
                    }
                }
            }
        }
    }
    private executeActions(trigger: Trigger, targets: MapObject[], context: GameContext): void {
        for (const action of trigger.actions) {
            const executor = this.executorFactory.create(action, trigger);
            executor.execute(context, targets as any);
        }
    }
    setTriggerEnabled(triggerId: string, enabled: boolean): void {
        const instance = this.triggerInstances.get(triggerId);
        if (instance) {
            // 0x6E2AF0 (action 53, c:612397-612403) enables an instance only
            // when its flag for the slider is 1.
            instance.disabled = !enabled || !instance.difficultyAllowed;
        }
    }
    forceTrigger(triggerId: string, context: GameContext): void {
        const instance = this.triggerInstances.get(triggerId);
        // 0x7265C0 (action 22, c:664659) returns at once when the byte at +0x44
        // is clear; the difficulty check in the ctor clears it (c:664490).
        // ceiling: retail also blocks a plainly disabled trigger here; the port
        // still forces it (SPEC-TRIG-43, diverges).
        if (instance && instance.difficultyAllowed) {
            this.executeActions(instance.trigger, instance.targets, context);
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
    getGlobalVariable(id: string): boolean {
        return !!this.globalVariables.get(id)?.value;
    }
    toggleGlobalVariable(id: string, value: boolean): void {
        const variable = this.globalVariables.get(id);
        if (variable === undefined) {
            this.globalVariables.set(id, new Variable("No name", value));
        }
        else {
            variable.value = value;
        }
    }
    getLocalVariable(id: string): boolean {
        return !!this.localVariables.get(id)?.value;
    }
    toggleLocalVariable(id: string, value: boolean): void {
        const variable = this.localVariables.get(id);
        if (variable === undefined) {
            this.localVariables.set(id, new Variable("No name", value));
        }
        else {
            variable.value = value;
        }
    }
    /**
     * SPEC-NET-HASHCOV-8, in debugGetState key order: the instances in Map order (the order of the
     * map's trigger list, never sorted), each with its id, disabled, finished, the remaining
     * targets as indices into its target list, and each condition's fields; then the global and
     * the local variables in Map order, each as id and truth; then the type of each pending event.
     * Skipped: difficultyAllowed (fixed when the instance is built) and the targets (the map's tag
     * lines and the objects they created, fixed at init).
     */
    getHash(): number {
        const out: number[] = [this.triggerInstances.size];
        for (const [id, instance] of this.triggerInstances) {
            pushHashString(out, id);
            out.push(instance.disabled ? 1 : 0, instance.finished ? 1 : 0, instance.remainingTargets.size);
            for (const target of instance.remainingTargets) {
                out.push(instance.targets.indexOf(target));
            }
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
                pushHashString(out, id);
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
                conditions: instance.conditions.map(condition => ({ condition: condition.constructor.name, ...condition.debugGetFields() })),
            })),
            globalVariables: variables(this.globalVariables),
            localVariables: variables(this.localVariables),
            pendingEvents: this.pendingGameEvents.map(event => event.type),
        };
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
