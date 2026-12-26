import { fnv32a } from '@/util/math';
import { NotifyUnspawn } from './interface/NotifyUnspawn';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyTick } from './interface/NotifyTick';
import { GameObject } from '@/game/gameobject/GameObject';
import { World } from '@/game/World';
import { Warhead } from '@/game/Warhead';
import { MindControlOverloadEvent } from '@/game/event/MindControlOverloadEvent';
import { MindControlOverloadDamageEvent } from '@/game/event/MindControlOverloadDamageEvent';
export class MindControllerTrait {
    private gameObject: GameObject;
    private maxCapacity: number;
    // Retail: the controlling weapon's InfiniteMindControl. It decides both
    // whether capacity is a limit at all (CaptureManager::CanCapture) and
    // whether the controller can overload (HandleOverload's first line).
    private infiniteMindControl: boolean;
    private targets: GameObject[];
    // Retail CaptureManagerClass::HandleOverload: ticks left until the next
    // overload evaluation. The manager's constructor sets 30 and every expiry
    // reloads OverloadFrames[tier] - the countdown runs from creation to death
    // and is never reset, so the phase, not the tier change, decides when the
    // first hit after a capture lands.
    private overloadTimer: number = 30;
    // OverloadDeathSoundPlayed: one MasterMindOverloadDeathSound per episode of
    // damaging ticks, cleared by the first tick that lands in a harmless tier.
    private overloadSoundPlayed: boolean = false;
    // Set when the overload damage itself killed the controller (retail draws no
    // consequence from it beyond the pip; kept as the reason it died).
    public diedOfOverload: boolean = false;
    constructor(gameObject: GameObject, maxCapacity: number = 1, infiniteMindControl: boolean = false) {
        this.gameObject = gameObject;
        this.maxCapacity = maxCapacity;
        this.infiniteMindControl = infiniteMindControl;
        this.targets = [];
    }
    /**
     * [CombatDamage] OverloadCount/OverloadDamage/OverloadFrames: the controller
     * falls into the first tier whose count is >= the number of units it holds
     * (the last tier past the end) and takes damage[tier] raw hit points every
     * frames[tier] ticks. Retail YR: 3,6,10,50 / 0,50,100,500 / 30,60,60,60 -
     * up to three units are free, the fourth starts the burn.
     */
    [NotifyTick.onTick](gameObject: GameObject, game: any): void {
        // Retail HandleOverload @0x471A50, statement by statement: leave unless
        // the weapon is InfiniteMindControl; if the countdown is above zero,
        // spend one tick on it and leave; otherwise re-evaluate the tier, reload
        // the countdown with OverloadFrames[tier] in EVERY tier, and only then
        // look at the damage. The countdown is therefore a free-running cycle
        // (30 frames from creation) and the first hit after a capture lands at
        // its next expiry, not frames[tier] ticks after the capture.
        if (gameObject.isDestroyed || !this.infiniteMindControl) {
            return;
        }
        if (this.overloadTimer > 0) {
            this.overloadTimer--;
            return;
        }
        const overload = game.rules.combatDamage.mindControlOverload;
        if (!overload?.count.length) {
            return;
        }
        const tier = this.overloadTier(overload.count);
        this.overloadTimer = overload.frames[tier] ?? 0;
        const damage = overload.damage[tier] ?? 0;
        if (damage < 1) {
            this.overloadSoundPlayed = false;
            return;
        }
        if (gameObject.healthTrait) {
            // Self-inflicted: no attacker, so no retaliation and no kill credit.
            // Retail ReceiveDamage(OverloadDamage, Rules->C4Warhead, no attacker):
            // Verses, veteran and crate armor and invulnerability all apply
            // (wiki: an armor crate halves the burn).
            gameObject.healthTrait.inflictDamage(this.applyC4Defenses(damage, gameObject, game), undefined as any, game);
            if (!gameObject.healthTrait.health) {
                this.diedOfOverload = true;
                game.destroyObject(gameObject, undefined);
            }
        }
        // Retail order: the damage first, the cue after it, so a lethal tick
        // still announces the overload (and the normal DieSound follows it).
        if (!this.overloadSoundPlayed) {
            this.overloadSoundPlayed = true;
            game.events.dispatch(new MindControlOverloadEvent(gameObject));
        }
        // Retail spawns the five DefaultSparkSystem bursts on every damaging
        // tick, the lethal one included - the fx layer does that off this event.
        game.events.dispatch(new MindControlOverloadDamageEvent(gameObject, tier, damage));
        // Retail: if (damageState > 0 && Owner->IsAlive) write
        // RockingSidewaysPerFrame = +-(tier == 1 ? 0.015 : 0.03), sign by
        // Random(0,100) < 50 - a direct write, not TechnoClass::Rock. The
        // visual rides the same countdown as the damage; there is no timer of
        // its own.
        if (!gameObject.isDestroyed && tier > 0 && gameObject.isVehicle()) {
            gameObject.applyRockingSpeed(game.generateRandom() < 0.5 ? -90 : 90, tier === 1 ? 0.015 : 0.03);
        }
    }
    private c4Warhead?: Warhead;
    /**
     * The overload damage after the C4 warhead's defenses. Rules.getWarhead
     * throws on an unknown section; a mod without [CombatDamage] C4Warhead must
     * not crash the tick, so it logs and burns raw (ceiling: no armor, Verses or
     * invulnerability for that mod).
     */
    private applyC4Defenses(damage: number, gameObject: GameObject, game: any): number {
        try {
            this.c4Warhead ??= new Warhead(game.rules.getWarhead(game.rules.combatDamage.c4Warhead));
        }
        catch (e) {
            console.error('[MindControllerTrait] overload: C4Warhead unavailable, applying raw damage', e);
            return damage;
        }
        return this.c4Warhead.computeDamage(damage, gameObject, game);
    }
    /**
     * SPEC-NET-HASHCOV-2: the overload countdown, the held targets as ids in capture
     * order, and the overload death flag. Skipped: overloadSoundPlayed (sound only);
     * maxCapacity and infiniteMindControl (rules); c4Warhead (a rules cache).
     */
    getHash(): number {
        return fnv32a([this.overloadTimer, this.targets.length, ...this.targets.map((target) => target.id), this.diedOfOverload ? 1 : 0]);
    }
    debugGetState(): { overloadTimer: number; targets: number[]; diedOfOverload: boolean } {
        return { overloadTimer: this.overloadTimer, targets: this.targets.map((target) => target.id), diedOfOverload: this.diedOfOverload };
    }
    get capacity(): number {
        return this.maxCapacity;
    }
    get controlledCount(): number {
        return this.targets.length;
    }
    get overloadFlash(): boolean {
        if (!this.infiniteMindControl || !this.overloadSoundPlayed) return false;
        const overload = this.gameObject.armedTrait.rules.combatDamage.mindControlOverload;
        // ceiling: a mid-countdown tier change uses the current reload until the next hit.
        const elapsed = overload.frames[this.overloadTier(overload.count)] - this.overloadTimer;
        return elapsed >= 0 && elapsed < 10;
    }
    private overloadTier(counts: number[]): number {
        const tier = counts.findIndex(count => this.controlledCount <= count);
        return tier < 0 ? counts.length - 1 : tier;
    }
    isActive(): boolean {
        return this.targets.length > 0;
    }
    /**
     * Retail CaptureManager::CanCapture @0x471C90: a new node is refused only by
     * a finite manager that is full - and never when the limit is one, which is
     * why a Yuri clone swaps its victim instead of being stuck with the first.
     */
    canControlMore(): boolean {
        return this.infiniteMindControl || this.maxCapacity === 1 || this.targets.length < this.maxCapacity;
    }
    isAtCapacity(): boolean {
        return !this.infiniteMindControl && this.targets.length >= this.maxCapacity;
    }
    getTargets(): GameObject[] {
        return this.targets;
    }
    control(target: GameObject, world: World): void {
        if (!this.gameObject) {
            throw new Error("Trait already disposed");
        }
        if (!target.mindControllableTrait) {
            throw new Error(`Target "${target.name}" cannot be mind controlled`);
        }
        if (target.isDisposed) {
            throw new Error(`Target "${target.name}" is disposed`);
        }
        if (!this.canControlMore()) {
            return;
        }
        // Retail CaptureManager::CaptureUnit @0x471D40: a one-node manager frees
        // everything it holds before taking the new victim - that is the Yuri
        // clone swapping targets. Every other manager only appends; a full
        // finite one was already refused above, and an infinite one has no
        // ceiling to evict against.
        if (this.maxCapacity === 1) {
            this.releaseAll(world);
        }
        target.mindControllableTrait.controlBy(this.gameObject, world);
        this.targets.push(target);
    }
    cleanTarget(target: GameObject): void {
        const index = this.targets.indexOf(target);
        if (index !== -1) {
            this.targets.splice(index, 1);
        }
    }
    /** Free every controlled unit (retail CaptureManager::FreeAll — e.g. a drained Psychic Tower). */
    releaseAll(world: World): void {
        for (const target of this.targets) {
            target.mindControllableTrait.restore(world);
        }
        this.targets.length = 0;
    }
    [NotifyUnspawn.onUnspawn](gameObject: GameObject, world: World): void {
        this.releaseAll(world);
    }
    // A controller destroyed while limboed (a passenger inside a destroyed
    // transport) never gets onUnspawn: Game.destroyObject only drops it from
    // its owner. Release here too.
    [NotifyDestroy.onDestroy](gameObject: GameObject, world: World): void {
        this.releaseAll(world);
    }
    dispose(): void {
        this.gameObject = undefined;
    }
}
