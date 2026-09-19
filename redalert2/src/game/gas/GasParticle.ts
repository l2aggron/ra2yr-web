import { Warhead } from "@/game/Warhead";
import { clamp } from "@/util/math";
import { getWindVector } from "@/game/gas/windTable";
// The particle-type keys this file needs (kflow/tasks/ACTIVE/yr-gas-cloud-particles
// change set #1). Rules parsing of [Particles] itself belongs to a companion
// task; this is the shape that parsing is expected to produce.
export interface GasParticleType {
    maxDC: number;
    maxEC: number;
    damage: number;
    warhead: Warhead;
    windEffect: number;
    stateAIAdvance: number;
    endStateAI: number;
    deleteOnStateLimit: boolean;
    nextParticle?: GasParticleType;
    nextParticleOffset?: { x: number; y: number };
}
/**
 * A single gas particle: retail ParticleClass under BehavesLike=Gas
 * (ParticleClass::Dispatch 0x62CE40, jump slot 0 -> 0x62BD50).
 */
export class GasParticle {
    public state = 0;
    public expired = false;
    private remainingDC: number;
    constructor(
        public readonly id: number,
        public readonly type: GasParticleType,
        public readonly tile: any,
        public location: { x: number; y: number },
        public velocity: { x: number; y: number },
        public speed: number,
        public remainingEC: number,
    ) {
        this.remainingDC = type.maxDC;
    }
    /**
     * Retail order (0x62BD50 body, then Dispatch's own `if (--RemainingEC ==
     * 0) expired = 1`): the EC countdown is read here first because the state
     * counter's age (`MaxEC - RemainingEC`) must already reflect this tick,
     * and an EC-expiring tick does no further work - its location must stay
     * exactly where NextParticle succession expects to find it.
     */
    tick(game: any, house: any): void {
        this.remainingEC--;
        if (this.remainingEC <= 0) {
            this.expired = true;
            return;
        }
        this.drift(game);
        this.applyDamageTick(game, house);
        this.advanceState();
        if (this.expired) {
            return;
        }
        this.move(game);
    }
    /** 0x62BD50 step 1: even frames only, 1-in-8, one axis, clamped +-2. */
    private drift(game: any): void {
        if (game.currentTick % 2 !== 0) {
            return;
        }
        if (game.generateRandomInt(0, 7) !== 0) {
            return;
        }
        const axis: "x" | "y" = game.generateRandomInt(0, 1) === 0 ? "x" : "y";
        const delta = game.generateRandomInt(-1, 1);
        this.velocity = { ...this.velocity, [axis]: clamp(this.velocity[axis] + delta, -2, 2) };
    }
    /** The damage tick, 0x62C200-0x62C309: every MaxDC frames, per own cell. */
    private applyDamageTick(game: any, house: any): void {
        this.remainingDC--;
        if (this.remainingDC !== 0) {
            return;
        }
        // Damage=0 returns before the reload, so the countdown never lands on
        // exactly 0 again (SPEC-GAS-9) - no further damage checks are needed.
        if (!this.type.damage) {
            return;
        }
        this.remainingDC = this.type.maxDC;
        const warhead = this.type.warhead;
        // Kill credit is 'attacker NULL': weaponInfo carries the system's
        // owning house and no obj, the shape Game.destroyObject already
        // credits (SPEC-GAS-7/8/9/10 - no AltObject list, the tick is
        // strictly per-cell, so no falloff and no CellSpread propagation).
        // Warhead.inflictDamage runs the same reaction pipeline as any
        // other damage source, including the InfDeath pick the Virus
        // mutate-death stub keys off.
        const killer = house ? { player: house } : undefined;
        for (const obj of game.map.getObjectsOnTile(this.tile)) {
            if (!warhead.canDamage(obj, this.tile, obj.zone)) {
                continue;
            }
            const damage = warhead.computeDamage(this.type.damage, obj, game);
            if (damage <= 0) {
                continue;
            }
            warhead.inflictDamage(damage, obj, killer, game);
        }
    }
    /** 0x62BD50 step 3: state advance + EndStateAI wrap/expire. */
    private advanceState(): void {
        const age = this.type.maxEC - this.remainingEC;
        const divisor = (this.id & 1) + this.type.stateAIAdvance;
        if (age % divisor !== 0) {
            return;
        }
        this.state++;
        if (this.state === this.type.endStateAI) {
            if (this.type.deleteOnStateLimit) {
                this.expired = true;
            }
            else {
                this.state = 0;
            }
        }
    }
    /** The Gas mover, 0x62D2A0: a wind-rate step, then velocity on odd frames. */
    private move(game: any): void {
        const windEffect = this.type.windEffect;
        if (windEffect > 0 && game.currentTick % Math.max(1, Math.floor(10 / windEffect)) === 0) {
            const wind = getWindVector(game.rules.general.windDirection);
            this.location = { x: this.location.x + wind.x, y: this.location.y + wind.y };
        }
        if (game.currentTick % 2 === 1) {
            this.location = { x: this.location.x + this.velocity.x, y: this.location.y + this.velocity.y };
        }
    }
}
