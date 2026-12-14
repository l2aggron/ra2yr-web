import { Warhead } from "@/game/Warhead";
import { Coords } from "@/game/Coords";
import { clamp, fnv32a, pushHashDouble, pushHashString } from "@/util/math";
import { getWindVector } from "@/game/gas/windTable";
// The particle-type keys this file needs: the shape ParticleRules.ts parses
// [Particles] into, adapted by GasCloudTrait.resolveParticleType.
export interface GasParticleType {
    /** The [Particles] section name: the rules type's identity, folded into the hash. */
    name: string;
    /** [Particle] Image: the SHP the particle is drawn from (section name when absent). */
    image: string;
    /** [Particle] Translucency percent, fixed per particle at construction (ctor 0x62B5E0:73). */
    translucency: number;
    /** [Particle] StartStateAI: the state a particle is born in (ctor 0x62B5E0:72). */
    startStateAI: number;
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
    public state: number;
    public expired = false;
    private remainingDC: number;
    constructor(
        public readonly id: number,
        public readonly type: GasParticleType,
        /** The cell the particle was born over. Kept for that spawn record only (AC-9) - the damage tick re-resolves the current cell from `location` on every tick, since drift and wind move the two apart over the particle's life. */
        public readonly tile: any,
        public location: { x: number; y: number },
        public velocity: { x: number; y: number },
        public speed: number,
        public remainingEC: number,
    ) {
        this.remainingDC = type.maxDC;
        // ParticleClass ctor 0x62B5E0:72 - the state starts at StartStateAI, not 0.
        this.state = type.startStateAI;
    }
    /**
     * Deliberately not retail's own order (0x62BD50 body, then Dispatch's
     * `if (--RemainingEC == 0) expired = 1`): decrementing first here, rather
     * than after the body runs, matches this engine's AC-30/AC-32 state-timing
     * tests exactly but means the tick that empties RemainingEC does no
     * drift/damage/move of its own - a real, accepted simplification, not
     * retail's own sequencing.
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
        // 0x62C200: MapClass::GetCellAt(this->Location) - the cell is
        // re-derived from where the particle is NOW, not from `this.tile`
        // (its birth cell), so drift and wind carry the damage with it.
        const tile = game.map.tiles.getByMapCoords(
            Math.floor(this.location.x / Coords.LEPTONS_PER_TILE),
            Math.floor(this.location.y / Coords.LEPTONS_PER_TILE),
        );
        // Off the tile array (drifted past the map edge) there is no cell and
        // so nothing to damage this tick. The MaxDC reload above has already
        // run, so the cadence is unaffected. Retail's GetCellAt 0x565730 is
        // understood (YRpp MapClass::InvalidCell, not re-read in our
        // decompile) to return an empty dummy cell there - same outcome.
        if (!tile) {
            return;
        }
        // Kill credit is 'attacker NULL': weaponInfo carries the system's
        // owning house and no obj, the shape Game.destroyObject already
        // credits (SPEC-GAS-7/8/9/10 - no AltObject list, the tick is
        // strictly per-cell, so no falloff and no CellSpread propagation).
        // Warhead.inflictDamage runs the same reaction pipeline as any
        // other damage source, including the InfDeath pick the Virus
        // mutate-death stub keys off.
        const killer = house ? { player: house } : undefined;
        for (const obj of game.map.getObjectsOnTile(tile)) {
            if (!warhead.canDamage(obj, tile, obj.zone)) {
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
        // Retail: (Fetch_ID() + (MaxEC - RemainingEC)) % ((Fetch_ID() & 1) + StateAIAdvance).
        // The id term phases each particle's steps so a cloud does not
        // animate in lockstep; `this.id` is the system's deterministic
        // sequential id standing in for Fetch_ID(). The numerator may be
        // negative (RemainingEC starts above MaxEC); JS `%` truncates like C,
        // and -0 === 0, so the retail comparison holds unchanged.
        const phase = this.id + this.type.maxEC - this.remainingEC;
        // Floored to 1: a StateAIAdvance=0 particle would otherwise divide by
        // zero on an even id (age % 0 is NaN, which never equals 0), stalling
        // the state counter - and DeleteOnStateLimit with it - forever.
        const divisor = Math.max(1, (this.id & 1) + this.type.stateAIAdvance);
        if (phase % divisor !== 0) {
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
    /**
     * The particle's share of GasCloudTrait.getHash (SPEC-NET-HASHCOV-6), in debugGetState
     * key order. The type goes in as its [Particles] section name; location, velocity and speed are
     * fractions.
     */
    getHash(): number {
        const out = [this.id];
        pushHashString(out, this.type?.name);
        out.push(this.tile?.rx ?? -1, this.tile?.ry ?? -1);
        pushHashDouble(out, this.location.x);
        pushHashDouble(out, this.location.y);
        pushHashDouble(out, this.velocity.x);
        pushHashDouble(out, this.velocity.y);
        pushHashDouble(out, this.speed);
        out.push(this.remainingEC, this.state, this.expired ? 1 : 0, this.remainingDC);
        return fnv32a(out);
    }
    debugGetState(): Record<string, number | string | boolean | null> {
        return {
            id: this.id,
            type: this.type?.name ?? null,
            tileRx: this.tile?.rx ?? -1,
            tileRy: this.tile?.ry ?? -1,
            x: this.location.x,
            y: this.location.y,
            vx: this.velocity.x,
            vy: this.velocity.y,
            speed: this.speed,
            remainingEC: this.remainingEC,
            state: this.state,
            expired: this.expired,
            remainingDC: this.remainingDC,
        };
    }
}
