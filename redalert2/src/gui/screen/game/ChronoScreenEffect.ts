import { ChannelType } from '@/engine/sound/ChannelType';
import { SoundKey } from '@/engine/sound/SoundKey';

interface PlaybackHandle {
    stop(): void;
}
interface ChronoDeps {
    onActiveChange?(active: boolean): void;
    eva: { stop(clearQueues: boolean): void; mute(): void; unmute(): void };
    sound: { play(key: SoundKey, channel: ChannelType): PlaybackHandle | undefined };
    mixer: { setMuted(channel: ChannelType, muted: boolean): void };
    /** Retail SetScenarioClassTimer(0) 0x6849xx: the game stops while the white screen holds. */
    pauseGame: () => void;
    /** Retail ProcessIntroTimer 0x684180. */
    resumeGame: () => void;
}
/** Retail frames of phase 2, the white flash (0x53B560 c:264227-264233). */
const FLASH_FRAMES = 45;

/**
 * The logic of the retail chrono screen (action 127): start 0x53B460 (c:264162-264203), frame 0x53B560
 * (c:264214-264282). Phase 1 runs N frames (distortion out), phase 2 runs 45 (white), phase 3 runs N
 * (distortion in), phase 0 is inactive. ChronoScreenPass reads the snapshot number
 * and the distortion and white blend from 0x53BBA0.
 */
export class ChronoScreenEffect {
    phase: 0 | 1 | 2 | 3 = 0;
    framesLeft = 0;
    totalFrames = 0;
    snapshot = 0;

    get frame(): number {
        return this.phase === 1 ? this.totalFrames - this.framesLeft : this.phase === 3 ? this.framesLeft : 0;
    }

    get strength(): number {
        const f = this.frame;
        return 0.001 * f * (f + 1);
    }

    get whiteness(): number {
        if (!this.isActive()) return 0;
        return this.phase === 2 ? 1 : Math.floor(255 * this.frame / this.totalFrames) / 256;
    }

    private tickMs = 0;
    private lastTime?: number;
    private accumulated = 0;
    private held = false;
    private gamePaused = false;
    private soundHandle?: PlaybackHandle;

    constructor(private deps: ChronoDeps) {
    }

    isActive(): boolean {
        return this.phase !== 0;
    }

    /**
     * Retail 0x53B460. `frames` <= 0 does nothing (c:264169). `tickMs` is one effect frame in ms.
     * ceiling: retail counts effect frames in logical frames; the port counts them on the wall clock at
     * the tick period of the speed at the start (the drift is up to one frame in phases 1 and 2; phase 3
     * runs while the game is paused, as in retail). An effect that starts on the last tick before the campaign
     * menu pauses keeps the old period when the player picks another speed there. Upgrade path: step from the simulation tick.
     * ceiling: a repeated start while the game is paused by an earlier start keeps that one pause (retail
     * stacks a second pause count on its own).
     */
    start(frames: number, tickMs: number): void {
        if (!(frames > 0)) {
            return;
        }
        this.soundHandle?.stop();
        // AudioMixer::Shutdown + VoxStop(true) (asm:10518-10527, asm:1462333-1462354), then the Out sound.
        this.deps.eva.stop(true);
        this.soundHandle = this.deps.sound.play(SoundKey.LetsDoTheTimeWarpOutAgain, ChannelType.Ui);
        // ceiling: retail's SetVocClassEnabled(0) + AudioMixer::Shutdown silence every sound; the port mutes
        // the Effect and Ambient channels. A menu cancel during the effect unmutes them early.
        this.deps.mixer.setMuted(ChannelType.Effect, true);
        this.deps.mixer.setMuted(ChannelType.Ambient, true);
        this.deps.eva.mute();
        const wasActive = this.isActive();
        this.snapshot++;
        this.phase = 1;
        this.framesLeft = frames;
        this.totalFrames = frames;
        this.tickMs = tickMs;
        if (!wasActive) this.deps.onActiveChange?.(true);
        this.lastTime = undefined;
        this.accumulated = 0;
    }

    /** One frame of 0x53B560. */
    step(): void {
        if (this.phase === 0) {
            return;
        }
        this.framesLeft--;
        if (this.phase === 1) {
            if (this.framesLeft <= 0) {
                this.phase = 2;
                this.framesLeft = FLASH_FRAMES;
            }
        }
        else if (this.phase === 2) {
            if (this.framesLeft === 1 && !this.gamePaused) {
                // SetScenarioClassTimer(0) at duration 1 (asm:558396).
                this.gamePaused = true;
                this.deps.pauseGame();
            }
            if (this.framesLeft <= 0) {
                // The new view is redrawn into the snapshot, the Out sound is cut, the In sound plays (asm:558427-558432).
                this.soundHandle?.stop();
                this.soundHandle = this.deps.sound.play(SoundKey.LetsDoTheTimeWarpInAgain, ChannelType.Ui);
                this.snapshot++;
                this.phase = 3;
                this.framesLeft = this.totalFrames;
            }
        }
        else if (this.framesLeft <= 0) {
            this.finish();
        }
    }

    /** End of phase 3: ProcessIntroTimer, release the channel, sounds on, `mute--` (asm:558445-558456). */
    private finish(): void {
        if (this.gamePaused) {
            this.gamePaused = false;
            this.deps.resumeGame();
        }
        this.soundHandle?.stop();
        this.soundHandle = undefined;
        this.deps.mixer.setMuted(ChannelType.Effect, false);
        this.deps.mixer.setMuted(ChannelType.Ambient, false);
        this.deps.eva.unmute();
        this.phase = 0;
        this.framesLeft = 0;
        this.deps.onActiveChange?.(false);
    }

    /**
     * Run on every render frame. Steps the effect by the wall clock, then drains: while the status is 0 the
     * radar AI calls `mute--` (asm:1028817-1028832, c:494395-494399; clamped at 0).
     * The retail drain skips radar mode 4 while the transmission is announced.
     */
    update(timeMs: number, announcing = false): void {
        if (this.phase === 0) {
            if (!announcing) this.deps.eva.unmute();
            return;
        }
        if (this.held) {
            return;
        }
        if (this.lastTime !== undefined) {
            this.accumulated += timeMs - this.lastTime;
            const steps = Math.floor(this.accumulated / this.tickMs);
            this.accumulated -= steps * this.tickMs;
            for (let i = 0; i < steps; i++) {
                this.step();
            }
        }
        this.lastTime = timeMs;
    }

    /**
     * Hold the clock while the single-player menu is open; the held time is not caught up after release.
     * ceiling: retail's menu is modal in a way the planner did not read; the port stops the effect clock.
     */
    setHeld(held: boolean): void {
        this.held = held;
        this.lastTime = undefined;
        this.accumulated = 0;
    }

    dispose(): void {
        this.soundHandle?.stop();
        this.soundHandle = undefined;
    }
}

/** Saves see only the script lock. The world also observes the temporary lock at 0x54F200. */
export class ChronoInputLock {
    private scriptLocked = false;
    private active = false;

    constructor(private apply: (locked: boolean) => void) {}

    isInputLocked(): boolean {
        return this.scriptLocked;
    }

    setInputLocked(locked: boolean): void {
        this.scriptLocked = locked;
        this.apply(this.scriptLocked || this.active);
    }

    setActive(active: boolean): void {
        this.active = active;
        this.setInputLocked(this.scriptLocked);
    }
}

/**
 * The pause pair of the effect: SetScenarioClassTimer(0) / ProcessIntroTimer. The EVA pause pair runs in every
 * mode (retail calls 0x406F00 unconditionally); the game speed pause only in single player (retail GameMode 0/5).
 * ceiling: the retail cursor hide is not ported; a speed of EPSILON stops the
 * tick-driven timers anyway.
 * `kick` runs one game turn after the speed is restored: the turn manager applies desiredSpeed only inside a turn,
 * and at a speed of EPSILON the game loop never runs a turn again (the menu cancel path does the same).
 */
export function chronoGamePause(
    isSinglePlayer: boolean,
    game: { desiredSpeed: { value: number } },
    eva: { pause(): void; resume(): void },
    kick: () => void = () => {},
): { pause: () => void; resume: () => void; setSpeed: (multiplier: number) => boolean } {
    let savedSpeed: number | undefined;
    return {
        setSpeed: multiplier => {
            if (savedSpeed === undefined) return false;
            savedSpeed = multiplier;
            return true;
        },
        pause: () => {
            eva.pause();
            if (isSinglePlayer && savedSpeed === undefined) {
                savedSpeed = game.desiredSpeed.value;
                game.desiredSpeed.value = Number.EPSILON;
            }
        },
        resume: () => {
            eva.resume();
            if (savedSpeed !== undefined) {
                game.desiredSpeed.value = savedSpeed;
                savedSpeed = undefined;
                kick();
            }
        },
    };
}
