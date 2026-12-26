import { ChannelType } from '@/engine/sound/ChannelType';
import type { Mixer } from '@/engine/sound/Mixer';

export async function playWithSound(mixer: Mixer, play: (volume: number) => Promise<void>,
    warn: (error: unknown) => void): Promise<void> {
    const volume = mixer.isMuted(ChannelType.Music) ? 0
        : mixer.getVolume(ChannelType.Music) * mixer.getVolume(ChannelType.Master);
    // EVA, effects and music all feed Master. The video has its own output.
    mixer.setMuted(ChannelType.Master, true, 'movie');
    try {
        await play(Math.min(1, Math.max(0, volume)));
    } catch (error) {
        warn(error);
    } finally {
        mixer.setMuted(ChannelType.Master, false, 'movie');
    }
}

interface ActionMovieDeps {
    player: Pick<MoviePlayer, 'play'>;
    movieAt(index: number): string | undefined;
    turns: { moviePlaying: boolean; isResuming(): boolean };
    timer?: { pause(reason: 'movie'): void; resume(reason: 'movie'): void };
    chrono?: { setHeld(held: boolean): void };
    eva: { pause(): void; resume(): void };
    menuOpen(): boolean;
    input?: { isEnabled(): boolean; setEnabled(enabled: boolean): void };
}

/** Trigger action 10 (SPEC-TRIG-144): the handler of TriggerMovie. */
export function actionMovies({ player, movieAt, turns, timer, chrono, eva, menuOpen, input }: ActionMovieDeps) {
    let playing = 0;
    let inputWasEnabled = false;
    return ({ index }: { index: number }): void => {
        const name = movieAt(index);
        // A save that catches up has shown its movies already.
        if (!name || turns.isResuming()) return;
        if (!playing++) {
            turns.moviePlaying = true;
            timer?.pause('movie');
            chrono?.setHeld(true);
            eva.pause();
            // The movie swallows the release of a held key or button, so let go of them now.
            inputWasEnabled = !!input?.isEnabled();
            input?.setEnabled(false);
        }
        void player.play(name).finally(() => {
            if (--playing) return;
            if (inputWasEnabled) input?.setEnabled(true);
            eva.resume();
            chrono?.setHeld(menuOpen());
            timer?.resume('movie');
            turns.moviePlaying = false;
        });
    };
}

export class MoviePlayer {
    private pending?: Promise<void>;
    constructor(private mixer: Mixer) {}

    get active() { return !!this.pending; }

    play(name: string): Promise<void> {
        const run = () => playWithSound(this.mixer, volume => this.show(name, volume),
            error => console.warn('[MoviePlayer] Skipping', name, error));
        const task = this.pending ? this.pending.then(run) : run();
        this.pending = task;
        return task.finally(() => {
            if (this.pending === task) this.pending = undefined;
        });
    }

    private async show(name: string, volume: number): Promise<void> {
        // The modal top layer escapes the transformed game viewport.
        const cover = document.createElement('dialog');
        cover.className = 'mission-movie';
        cover.style.cssText = 'position:fixed;inset:0;margin:0;border:0;padding:0;background:black;cursor:none;' +
            'width:100vw;height:100vh;max-width:none;max-height:none;display:grid;place-items:center';
        const video = document.createElement('video');
        video.playsInline = true;
        video.volume = volume;
        video.disablePictureInPicture = true;
        video.style.cssText = 'max-width:100vw;max-height:100vh;object-fit:contain;pointer-events:none';
        cover.append(video);
        const listeners = new AbortController();
        try {
            document.getElementById('ra2web-root')!.append(cover);
            cover.showModal();
            await new Promise<void>((resolve, reject) => {
                const swallow = (event: Event) => {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    if (event.type === 'keyup' && (event as KeyboardEvent).key === 'Escape') resolve();
                };
                for (const type of ['keydown', 'keyup', 'keypress', 'click', 'dblclick', 'contextmenu', 'wheel',
                    'mousedown', 'mouseup', 'mousemove', 'pointerdown', 'pointerup', 'pointermove',
                    'touchstart', 'touchmove', 'touchend']) {
                    window.addEventListener(type, swallow, { capture: true, passive: false, signal: listeners.signal });
                }
                cover.oncancel = event => event.preventDefault();
                video.onended = () => resolve();
                video.onerror = () => reject(video.error);
                video.src = '/gameres/movies/md/' + encodeURIComponent(name.toLowerCase()) + '.webm';
                video.play().catch(reject);
            });
        } finally {
            listeners.abort();
            video.pause();
            video.removeAttribute('src');
            video.load();
            cover.close();
            cover.remove();
        }
    }
}
