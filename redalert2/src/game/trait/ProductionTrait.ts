import { updateBaseEdge } from "@/game/house/houseEdge";
import { NotifyTick } from "@/game/trait/interface/NotifyTick";
import { NotifyUnspawn } from "@/game/trait/interface/NotifyUnspawn";
import { NotifyOwnerChange } from "@/game/trait/interface/NotifyOwnerChange";
import { ProductionQueue, QueueStatus, QueueType } from "@/game/player/production/ProductionQueue";
import { InsufficientFundsEvent } from "@/game/event/InsufficientFundsEvent";
import { TechnoRules, FactoryType } from "@/game/rules/TechnoRules";
import { NotifySpawn } from "@/game/trait/interface/NotifySpawn";
import { NotifyPower } from "@/game/trait/interface/NotifyPower";
import { PowerTrait, PowerLevel } from "@/game/player/trait/PowerTrait";
import { ObjectType } from "@/engine/type/ObjectType";
import { X87Chop } from "@/game/math/X87Chop";
/** dbl_7F4E80, the 0.9 of TechnoTypeClass 0x711EE0: the double 0x3FECCCCCCCCCCCCD. */
const RETAIL_BUILD_TIME_SCALE = 0.9;
/** flt_7F4E34: the float32 0.01 that replaces a low-power factor of exactly 0. */
const RETAIL_ZERO_FACTOR = Math.fround(0.01);
export class ProductionTrait implements NotifyTick, NotifySpawn, NotifyUnspawn, NotifyOwnerChange, NotifyPower {
    private rules: any;
    private speedCheat: any;
    private availableObjectRules: Set<any>;
    constructor(rules: any, speedCheat: any) {
        if (!speedCheat || !('value' in speedCheat)) {
            throw new Error('ProductionTrait requires a shared speedCheat BoxedVar');
        }
        this.rules = rules;
        this.speedCheat = speedCheat;
        this.availableObjectRules = new Set();
        [
            ...rules.buildingRules.values(),
            ...rules.infantryRules.values(),
            ...rules.vehicleRules.values(),
            ...rules.aircraftRules.values(),
        ].forEach((rule) => {
            if (rule.owner.length) {
                this.availableObjectRules.add(rule);
            }
        });
    }
    [NotifyTick.onTick](gameState: any): void {
        for (const combatant of gameState.getCombatants()) {
            for (const queue of combatant.production.getAllQueues()) {
                this.tickQueue(queue, combatant, gameState);
            }
        }
    }
    [NotifySpawn.onSpawn](entity: any, gameState: any): void {
        if (entity.isBuilding()) {
            if (!entity.owner.production) {
                updateBaseEdge(entity, gameState.map);
                return;
            }
            const factoryType = entity.rules.factory;
            if (factoryType) {
                if (!entity.owner.production.getPrimaryFactory(factoryType)) {
                    entity.owner.production.setPrimaryFactory(entity, gameState.map);
                } else {
                    updateBaseEdge(entity, gameState.map);
                }
                entity.owner.production.incrementFactoryCount(factoryType);
                if (factoryType === FactoryType.AircraftType) {
                    this.updateAircraftQueueMaxSize(entity.owner, gameState);
                }
            }
        }
        else if (entity.isAircraft() &&
            entity.owner.production &&
            this.rules.general.padAircraft.includes(entity.name)) {
            this.updateAircraftQueueMaxSize(entity.owner, gameState);
        }
    }
    [NotifyUnspawn.onUnspawn](entity: any, gameState: any): void {
        if (entity.isBuilding() && entity.owner.production) {
            this.ensurePrerequisites(entity.owner);
            const factoryType = entity.rules.factory;
            if (factoryType) {
                if (entity.owner.production.getPrimaryFactory(factoryType) === entity) {
                    entity.owner.production.crownPrimaryFactoryHeir(factoryType);
                }
                entity.owner.production.decrementFactoryCount(factoryType);
                if (factoryType === FactoryType.AircraftType) {
                    this.updateAircraftQueueMaxSize(entity.owner, gameState);
                }
            }
        }
        else if (entity.isAircraft() &&
            entity.owner.production &&
            this.rules.general.padAircraft.includes(entity.name)) {
            this.updateAircraftQueueMaxSize(entity.owner, gameState);
        }
    }
    [NotifyOwnerChange.onChange](entity: any, oldOwner: any, gameState: any): void {
        if (entity.isBuilding()) {
            this.ensurePrerequisites(oldOwner);
            const factoryType = entity.rules.factory;
            if (factoryType) {
                // Retail BuildingClass::SetOwningHouse 0x448260 opens with
                // `if (Factory) { AbandonProduction(); Factory = 0; }`: whatever
                // this building was building is destroyed, not handed to the new
                // owner. The FactoryClass hangs off the house's primary factory
                // of that type, so that is the only building with a queue to
                // lose, and FactoryClass::Abandon refunds what was already paid.
                // Mind-controlling a war factory therefore costs the victim the
                // queue - and costs it a second time when the control is
                // released, because the release runs this same transfer.
                const wasPrimaryFactory = oldOwner.production?.getPrimaryFactory(factoryType) === entity;
                if (wasPrimaryFactory) {
                    oldOwner.production.crownPrimaryFactoryHeir(factoryType);
                    this.abandonProduction(oldOwner, factoryType);
                }
                if (entity.owner.production && !entity.owner.production.getPrimaryFactory(factoryType)) {
                    entity.owner.production.setPrimaryFactory(entity, gameState.map);
                } else {
                    updateBaseEdge(entity, gameState.map);
                }
                oldOwner.production?.decrementFactoryCount(factoryType);
                entity.owner.production?.incrementFactoryCount(factoryType);
                if (factoryType === FactoryType.AircraftType) {
                    this.updateAircraftQueueMaxSize(entity.owner, gameState);
                    this.updateAircraftQueueMaxSize(oldOwner, gameState);
                }
            }
        }
        else if (entity.isAircraft() &&
            this.rules.general.padAircraft.includes(entity.name)) {
            this.updateAircraftQueueMaxSize(entity.owner, gameState);
            this.updateAircraftQueueMaxSize(oldOwner, gameState);
        }
    }
    [NotifyPower.onPowerLow](player: any): void {
        if (player.production) {
            player.production.buildSpeedModifier = this.computeLowPowerBuildSpeedModifier(player.powerTrait.power, player.powerTrait.drain);
        }
    }
    [NotifyPower.onPowerRestore](player: any): void {
        if (player.production) {
            player.production.buildSpeedModifier = 1;
        }
    }
    [NotifyPower.onPowerChange](player: any): void {
        if (player.powerTrait?.level === PowerLevel.Low && player.production) {
            player.production.buildSpeedModifier = this.computeLowPowerBuildSpeedModifier(player.powerTrait.power, player.powerTrait.drain);
        }
    }
    /**
     * Retail HouseClass::CalcProductionSpeed 0x6F47A0 (asm 0x6F4803-0x6F487A), every x87 step
     * rounded toward zero (control word 0xE7F, see X87Chop):
     * ratio = GetPowerRatio 0x4FCE30: 1.0 when output >= drain or drain == 0, 0.0 when output == 0,
     *   else output / drain (fidiv), stored to a float32 (fstp dword at 0x6F4808);
     * f = 1.0f - (1.0f - ratio) * LowPowerPenaltyModifier (float32 operands);
     * f <= MinLowPowerProductionSpeed -> Min; ratio < 1 && f >= MaxLowPowerProductionSpeed -> Max;
     * f == 0 -> 0.01f (flt_7F4E34), so a build never divides by zero.
     */
    computeLowPowerBuildSpeedModifier(power: number, drain: number): number {
        const generalRules = this.rules.general;
        const ratio = drain === 0 || power >= drain
            ? 1
            : power === 0 ? 0 : X87Chop.toFloat32(X87Chop.div(power, drain));
        let factor = X87Chop.sub(1, X87Chop.mul(X87Chop.sub(1, ratio), generalRules.lowPowerPenaltyModifier));
        if (factor <= generalRules.minLowPowerProductionSpeed) {
            factor = generalRules.minLowPowerProductionSpeed;
        }
        if (ratio < 1 && factor >= generalRules.maxLowPowerProductionSpeed) {
            factor = generalRules.maxLowPowerProductionSpeed;
        }
        return factor === 0 ? RETAIL_ZERO_FACTOR : factor;
    }
    /**
     * Frames after the MultipleFactory steps. Retail 0x6F47A0 (asm 0x6F48DB-0x6F4914) runs
     * `if (MultipleFactory > 0) repeat (factories - 1) { t = _ftol(fild t * fmul float32 MultipleFactory) }`:
     * a product rounded toward zero, then truncated, once per step.
     */
    static applyMultipleFactory(frames: number, multipleFactory: number, factoryCount: number): number {
        if (!(multipleFactory > 0)) {
            return frames;
        }
        for (let step = factoryCount - 1; step > 0; step--) {
            frames = Math.trunc(X87Chop.mul(frames, multipleFactory));
        }
        return frames;
    }
    /**
     * Whole build frames for one item, retail order. Every product and quotient is rounded toward
     * zero to 53 bits (control word 0xE7F, X87Chop) and every _ftol 0x7C5F00 truncates:
     * 1. base = trunc(fild Cost * fmul double BuildSpeed * fmul double 0.9)   0x711EE0
     *    (BuildSpeed holds a float32 value, see GeneralRules; 0.9 is dbl_7F4E80 = 0x3FECCCCCCCCCCCCD)
     * 2. t = trunc(country BuildTime*Mult (float32) * fimul t)                 0x6F47D3
     * 3. t = trunc(fild t * fmul float32 BuildTimeMultiplier)                  0x6F47EE
     * 4. t = trunc(fild t / f), f the low-power factor                        0x6F4884
     * 5. (factories - 1) x t = trunc(fild t * fmul float32 MultipleFactory)   0x6F4900
     * 6. wall buildings: t = trunc(fild t * fmul double WallBuildSpeedCoefficient), last  0x6F493D
     * 7. stages = clamp(trunc(t / 54), 1, 255), frames = stages * 54
     *    ProductionClass::StartTimer / FactoryClass::GetBuildTimeFrames 0x4C9FB0.
     */
    getBuildTimeFrames(rules: any, factoryCount: number, lowPowerFactor: number): number {
        const general = this.rules.general;
        let frames = Math.trunc(X87Chop.mul(X87Chop.mul(rules.cost, general.buildSpeed), RETAIL_BUILD_TIME_SCALE));
        // ceiling: step 2, the country BuildTime*Mult (SPEC-PROD-28), is not modelled; it would
        // go here as frames = Math.trunc(X87Chop.mul(countryMultiplier, frames)).
        frames = Math.trunc(X87Chop.mul(frames, rules.buildTimeMultiplier));
        frames = Math.trunc(X87Chop.div(frames, lowPowerFactor));
        frames = ProductionTrait.applyMultipleFactory(frames, general.multipleFactory, factoryCount);
        if (rules.type === ObjectType.Building && rules.wall) {
            frames = Math.trunc(X87Chop.mul(frames, general.wallBuildSpeedCoefficient));
        }
        const stages = Math.min(255, Math.max(1, Math.trunc(frames / 54)));
        return stages * 54;
    }
    private updateAircraftQueueMaxSize(player: any, gameState: any): void {
        if (!player.production)
            return;
        gameState.afterTick(new ResizeAircraftQueue(player, gameState), 'aircraft-queue-size');
    }
    private tickQueue(queue: ProductionQueue, player: any, gameState: any): void {
        if (queue.status !== QueueStatus.Active)
            return;
        let hasProgress = false;
        const currentItem = queue.getFirst();
        const factoryType = player.production.getFactoryTypeForQueueType(queue.type);
        const factoryCount = player.production.getFactoryCount(factoryType);
        // ceiling: getBuildTimeFrames runs per active queue per tick (a few BigInt chop ops);
        // the result only changes on a power or factory-count event. Cache it per (rules,
        // factoryCount, buildSpeedModifier) if profiling ever shows it.
        // The build time is a whole number of frames (getBuildTimeFrames); every tick below
        // advances the item by one frame of it. It follows the base Cost: a FactoryPlant
        // discount lowers what is paid (creditsEach), not how long the item takes.
        const itemCost = currentItem.creditsEach;
        const finalBuildTime = currentItem.rules.cost && (gameState.isNetworkGame || !this.speedCheat.value)
            ? this.getBuildTimeFrames(currentItem.rules, factoryCount, player.production.buildSpeedModifier)
            : 54;
        const playerCredits = player.credits;
        const remainingCost = currentItem.creditsEach - currentItem.creditsSpent;
        const affordableAmount = Math.min(player.credits, itemCost / finalBuildTime + currentItem.creditsSpentLeftover, remainingCost);
        if (affordableAmount > 0) {
            const spendAmount = Math.floor(affordableAmount);
            currentItem.creditsSpentLeftover = affordableAmount - spendAmount;
            if (spendAmount) {
                currentItem.creditsSpent += spendAmount;
                currentItem.progress = currentItem.creditsSpent / currentItem.creditsEach;
                player.credits -= spendAmount;
                hasProgress = true;
            }
        }
        else if (!currentItem.creditsEach) {
            const progressIncrement = currentItem.progress * finalBuildTime;
            currentItem.progress = Math.min(1, (1 + progressIncrement) / finalBuildTime);
            hasProgress = true;
        }
        if (hasProgress && currentItem.progress === 1) {
            queue.status = QueueStatus.Ready;
        }
        if (playerCredits > 0 && !player.credits) {
            gameState.events.dispatch(new InsufficientFundsEvent(player));
        }
        if (hasProgress) {
            queue.notifyUpdated();
        }
    }
    /**
     * Empty the queue the given factory type was building for, refunding what
     * the player had already spent (retail FactoryClass::Abandon). A
     * BuildingType factory drives two queues - Structures and Armory - the way
     * FactoryTrait's warp handler treats them.
     */
    private abandonProduction(player: any, factoryType: FactoryType): void {
        const production = player.production;
        if (!production) {
            return;
        }
        const queueTypes = factoryType === FactoryType.BuildingType
            ? [QueueType.Structures, QueueType.Armory]
            : [production.getQueueTypeForFactory(factoryType)];
        for (const queueType of queueTypes) {
            const queue = production.getQueue(queueType);
            const items = queue.getAll().map((item: any) => ({
                rules: item.rules,
                quantity: item.quantity,
                creditsSpent: item.creditsSpent,
            }));
            for (const item of items) {
                queue.pop(item.rules, item.quantity);
                player.credits += item.creditsSpent;
            }
        }
    }
    private ensurePrerequisites(player: any): void {
        if (!player.production)
            return;
        for (const queue of player.production.getAllQueues()) {
            const itemsToRemove = queue.getAll().map(item => ({
                rules: item.rules,
                quantity: item.quantity,
                creditsSpent: item.creditsSpent
            }));
            for (const item of itemsToRemove) {
                if (!player.production.isAvailableForProduction(item.rules)) {
                    queue.pop(item.rules, item.quantity);
                    player.credits += item.creditsSpent;
                }
            }
        }
    }
    getAvailableObjects(): any[] {
        return [...this.availableObjectRules];
    }
}

export class ResizeAircraftQueue {
    constructor(private readonly player: any, private readonly gameState: any) {}
    run(): void {
        const { player, gameState } = this;
        const helipadCapacity = [...player.buildings]
            .filter(building => building.helipadTrait)
            .reduce((total, building) => total + building.dockTrait.numberOfDocks, 0);
        const currentAircraft = player
            .getOwnedObjectsByType(ObjectType.Aircraft, true)
            .filter(aircraft => gameState.rules.general.padAircraft.includes(aircraft.name))
            .length;
        const aircraftQueue = player.production.getQueueForFactory(FactoryType.AircraftType);
        aircraftQueue.maxSize = Math.max(0, helipadCapacity - currentAircraft);
    }
}
