import { ChannelType } from '@/engine/sound/ChannelType';
import type { Eva } from '@/engine/sound/Eva';
import { EvaPriority, VoxType } from '@/engine/sound/EvaSpecs';
import type { Mixer } from '@/engine/sound/Mixer';
import { SoundKey } from '@/engine/sound/SoundKey';
import { movieVolume, type MovieHold } from './MoviePlayer';

export interface RadarClip {
    readonly ready: boolean;
    readonly failed: boolean;
    readonly ended: boolean;
    play(volume: number): void;
    pause(): void;
    dispose(): void;
}

interface RadarDeps {
    eva: Pick<Eva, 'cancelLine' | 'clearQueues' | 'play' | 'isIdle' | 'mute' | 'unmute' | 'pause' | 'resume'>;
    mixer: Mixer;
    hold: MovieHold;
    audio: { musicPlaying(): boolean; pauseMusic(): void; resumeMusic(): void };
    available(): boolean;
    loop(key: SoundKey): { stop(): void } | undefined;
    load(name: string): RadarClip;
    warn(name: string): void;
}

type Phase = 'idle' | 'eva' | 'fade' | 'opening' | 'movie' | 'static' | 'closing';
const announcement = 'EVA_IncomingTransmission';
const effects = [ChannelType.Effect, ChannelType.Ambient];
const owner = 'radar';

export class RadarTransmission {
    phase: Phase = 'idle';
    frame = 0;
    private queue: { clip: RadarClip; pauses: boolean; name: string }[] = [];
    private holds = new Set<string>();
    private loop?: { stop(): void };
    private elapsed = 0;
    private last?: number;
    private startFrame = 0;
    private closingDown = false;
    private disposed = false;
    private audioPaused = false;
    private simulationPaused = false;

    constructor(private deps: RadarDeps) {}

    get announcing() { return this.phase === 'eva' || this.phase === 'fade'; }
    get minimapVisible() { return this.phase === 'idle' ? this.deps.available() : this.announcing && this.frame === 32; }
    get movie() { return this.phase === 'movie' ? this.queue[0]?.clip : undefined; }

    trigger(name: string, pauses: boolean, mode: { campaign: boolean; solo: boolean; replay: boolean; resuming: boolean }) {
        if (mode.campaign && mode.solo && !mode.replay && !mode.resuming) this.enqueue(name, pauses);
    }

    enqueue(name: string, pauses: boolean) {
        if (!this.disposed) this.queue.push({ name, pauses, clip: this.deps.load(name) });
    }

    setHeld(key: string, held: boolean) {
        if (this.disposed) return;
        const before = this.holds.size > 0;
        if (held) this.holds.add(key);
        else this.holds.delete(key);
        if (before === !!this.holds.size) return;
        this.last = undefined;
        if (held) this.movie?.pause();
        else if (!this.movie?.ended && !this.movie?.failed) this.movie?.play(movieVolume(this.deps.mixer));
    }

    update(timeMs: number) {
        if (this.disposed || this.holds.size) return;
        this.elapsed += timeMs - (this.last ?? timeMs);
        this.last = timeMs;
        const { eva, mixer, audio, available } = this.deps;
        if (this.phase === 'idle') {
            while (this.queue[0]?.clip.failed) this.drop();
            if (!this.queue[0]?.clip.ready) return;
            this.frame = available() ? 32 : 0;
            this.phase = 'eva';
            eva.clearQueues();
            eva.play(announcement, VoxType.Standard, EvaPriority.Critical);
            eva.mute();
        }
        if (this.phase === 'eva') {
            if (!eva.isIdle(announcement)) return;
            this.phase = 'fade';
            this.elapsed = 0;
        }
        if (this.phase === 'fade') {
            // ceiling: 0x407100 gives a one-second full sweep. Confirm the stream rate in retail.
            if (audio.musicPlaying() && mixer.gain(ChannelType.Music) > 0 && this.elapsed < 1000) {
                mixer.setFactor(ChannelType.Music, 1 - this.elapsed / 1000, owner);
                return;
            }
            eva.unmute();
            eva.pause();
            audio.pauseMusic();
            mixer.setFactor(ChannelType.Music, 1, owner);
            this.audioPaused = true;
            for (const channel of effects) mixer.setFactor(channel, 0.5, owner);
            this.move('opening', this.frame === 32 ? 25 : 0);
        }
        if (this.phase === 'movie') {
            const { clip } = this.queue[0];
            if (!clip.failed && !clip.ended) return;
            this.releaseGame();
            this.drop();
            while (this.queue[0]?.clip.failed) this.drop();
            if (this.queue.length) this.move('static', 25);
            else {
                this.releaseAudio();
                this.move('closing', available() ? 25 : 32);
            }
        }
        // RadarClass 0x656CB0, four ticks of timeGetTime() >> 4 per step.
        const steps = Math.floor(this.elapsed / 64);
        this.frame = this.closingDown ? Math.max(0, 32 - steps) : Math.min(32, this.startFrame + steps);
        if (this.frame !== (this.closingDown ? 0 : 32)) return;
        this.loop?.stop();
        this.loop = undefined;
        if (this.phase === 'closing') {
            this.phase = 'idle';
            return;
        }
        const { clip, pauses } = this.queue[0];
        if (!clip.ready && !clip.failed) return;
        this.phase = 'movie';
        if (clip.failed) return;
        if (pauses) {
            this.simulationPaused = true;
            this.deps.hold.set(owner, true);
            // ceiling: mute active sources until AudioSystem supports pausing each source.
            for (const channel of effects) mixer.setMuted(channel, true, owner);
        }
        clip.play(movieVolume(mixer));
    }

    private move(phase: 'opening' | 'static' | 'closing', frame: number) {
        this.phase = phase;
        this.elapsed = 0;
        this.startFrame = this.frame = frame;
        this.closingDown = phase === 'closing' && frame === 32;
        this.loop = this.deps.loop(phase === 'closing' ? SoundKey.MovieOff : SoundKey.MovieOn);
    }

    private drop() {
        const { clip, name } = this.queue.shift()!;
        if (clip.failed) this.deps.warn(name);
        clip.dispose();
    }

    private releaseGame() {
        if (!this.simulationPaused) return;
        this.simulationPaused = false;
        this.deps.hold.set(owner, false);
        for (const channel of effects) this.deps.mixer.setMuted(channel, false, owner);
    }

    private releaseAudio() {
        if (!this.audioPaused) return;
        this.audioPaused = false;
        const { eva, audio, mixer } = this.deps;
        eva.resume();
        audio.resumeMusic();
        for (const channel of effects) mixer.setFactor(channel, 1, owner);
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        if (this.announcing) {
            this.deps.eva.cancelLine(announcement);
            this.deps.eva.unmute();
        }
        if (this.phase === 'fade') this.deps.mixer.setFactor(ChannelType.Music, 1, owner);
        this.loop?.stop();
        this.releaseGame();
        this.releaseAudio();
        while (this.queue.length) this.drop();
        this.phase = 'idle';
    }
}
