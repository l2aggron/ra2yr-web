import { CompositeDisposable } from '@/util/disposable/CompositeDisposable';
import { Coords } from '@/game/Coords';
import { EventType } from '@/game/event/EventType';
import { ChannelType } from '@/engine/sound/ChannelType';
interface Game {
    events: {
        subscribe: (handler: (event: any) => void) => (() => void) | {
            dispose: () => void;
        };
    };
}
interface RenderableManager {
    createTransientAnim: (name: string, callback: (anim: any) => void) => any;
}
interface PlaybackHandle {
    isPlaying(): boolean;
    stop(): void;
}
interface WorldSound {
    playEffect: (key: string, position: any, player: any) => PlaybackHandle | undefined;
}
interface Sound {
    play: (key: string, channel: ChannelType) => void;
}
interface Tile {
    rx: number;
    ry: number;
    z: number;
}
interface TriggerAnimEvent {
    type: EventType.TriggerAnim;
    name: string;
    tile: Tile;
    worldPos?: any;
}
interface TriggerSoundFxEvent {
    type: EventType.TriggerSoundFx;
    soundId: string;
    tile?: Tile;
    /** Set by trigger action 99 only: the sound's waypoint coordinate and cell object. */
    at?: {
        worldPos: WorldPos;
        object?: any;
    };
}
interface TriggerStopSoundFxEvent {
    type: EventType.TriggerStopSoundFx;
    tile: Tile;
    worldPos: WorldPos;
    object?: any;
}
interface WorldPos {
    x: number;
    y: number;
    z: number;
}
/**
 * Plays the game-side "trigger an effect here" events: a transient anim by
 * name, or a soundmd.ini sound (`MIGMove`, `MIGMissionAborted`, ...). With a
 * tile the sound goes through `WorldSound.playEffect` (shroud, distance, the
 * per-player gate); without one - the map trigger action "play sound"
 * (`PlaySoundFxExecutor`) - it plays globally on the effect channel. An
 * unknown sound name is warned about by `Sound.getSoundSpec`, never thrown.
 *
 * Trigger action 99 (an event with `at`) keeps its handle, so that action 116
 * (`TriggerStopSoundFx`) can stop it (SPEC-TRIGSND-2..7): a sound on a building or
 * terrain object is kept per object, one per object; a free-standing one is kept
 * per exact coordinate. These maps are view state: the simulation and its hash
 * never read them. Sounds without `at` are never stored and never stopped here.
 */
export class TriggerActionFxHandler {
    private game: Game;
    private renderableManager: RenderableManager;
    private worldSound: WorldSound;
    private sound: Sound;
    private localPlayer: any;
    private disposables: CompositeDisposable;
    /** Action-99 sounds on an object (retail ObjectClass::CustomSound, +0x64). */
    private objectSounds = new Map<any, PlaybackHandle>();
    /** Free-standing action-99 sounds by exact coordinate (retail trigger-sound list, flag 1). */
    private pointSounds = new Map<string, PlaybackHandle[]>();
    constructor(game: Game, renderableManager: RenderableManager, worldSound: WorldSound, sound: Sound, localPlayer: any) {
        this.game = game;
        this.renderableManager = renderableManager;
        this.worldSound = worldSound;
        this.sound = sound;
        this.localPlayer = localPlayer;
        this.disposables = new CompositeDisposable();
        this.handleEvent = (event: TriggerAnimEvent | TriggerSoundFxEvent | TriggerStopSoundFxEvent | { type: EventType }) => {
            switch (event.type) {
                case EventType.TriggerAnim: {
                    const animEvent = event as TriggerAnimEvent;
                    this.renderableManager.createTransientAnim(animEvent.name, (anim) => {
                        anim.setPosition(animEvent.worldPos ?? this.tileToWorld(animEvent.tile));
                    });
                    break;
                }
                case EventType.TriggerSoundFx: {
                    const soundEvent = event as TriggerSoundFxEvent;
                    if (!soundEvent.tile) {
                        this.sound.play(soundEvent.soundId, ChannelType.Effect);
                        break;
                    }
                    if (soundEvent.at) {
                        this.playAt(soundEvent.soundId, soundEvent.at);
                        break;
                    }
                    this.worldSound.playEffect(soundEvent.soundId, this.tileToWorld(soundEvent.tile), this.localPlayer);
                    break;
                }
                case EventType.TriggerStopSoundFx: {
                    this.stopAt(event as TriggerStopSoundFxEvent);
                    break;
                }
            }
        };
    }
    private handleEvent: (event: any) => void;
    /** Action 99: retail 0x6DE845 (object -> 0x5F6CB0, otherwise 0x750E20 with flag 1). */
    private playAt(soundId: string, at: NonNullable<TriggerSoundFxEvent['at']>): void {
        this.pruneFinished();
        if (at.object) {
            // A new custom sound replaces the object's previous one (SPEC-TRIGSND-6). Played
            // on the object, it follows it and ends when WorldSound sees it removed.
            this.objectSounds.get(at.object)?.stop();
            this.objectSounds.delete(at.object);
            const handle = this.worldSound.playEffect(soundId, at.object, this.localPlayer);
            if (handle) {
                this.objectSounds.set(at.object, handle);
            }
            return;
        }
        const handle = this.worldSound.playEffect(soundId, at.worldPos, this.localPlayer);
        if (handle) {
            const key = this.pointKey(at.worldPos);
            const handles = this.pointSounds.get(key);
            if (handles) {
                handles.push(handle);
            }
            else {
                this.pointSounds.set(key, [handle]);
            }
        }
    }
    /**
     * Action 116: retail 0x6E1980. With an object only that object's sound stops, and the
     * point sounds at the same coordinate keep playing (SPEC-TRIGSND-5); otherwise every
     * action-99 sound at exactly that coordinate stops (0x750F40(coord, 1)).
     */
    private stopAt(event: TriggerStopSoundFxEvent): void {
        this.pruneFinished();
        // ceiling: a hard stop. Retail calls AudioController::End (0x405FD0), which YRpp says
        // lets the sound fade out; PlaybackHandle has no fade. Add a fade to AudioSystem if a
        // retail capture shows one.
        if (event.object) {
            this.objectSounds.get(event.object)?.stop();
            this.objectSounds.delete(event.object);
            return;
        }
        const key = this.pointKey(event.worldPos);
        this.pointSounds.get(key)?.forEach((handle) => handle.stop());
        this.pointSounds.delete(key);
    }
    /** Drops the handles of sounds that ended by themselves (one-shots, removed objects). */
    private pruneFinished(): void {
        for (const [object, handle] of this.objectSounds) {
            if (!handle.isPlaying()) {
                this.objectSounds.delete(object);
            }
        }
        for (const [key, handles] of this.pointSounds) {
            const playing = handles.filter((handle) => handle.isPlaying());
            if (playing.length) {
                this.pointSounds.set(key, playing);
            }
            else {
                this.pointSounds.delete(key);
            }
        }
    }
    /** Retail matches all three axes exactly; both actions compute the coordinate the same way. */
    private pointKey(worldPos: WorldPos): string {
        return `${worldPos.x},${worldPos.y},${worldPos.z}`;
    }
    /** Debug probe (`__ra2debug.triggerSounds()`): the action-99 sounds still playing. */
    getPlayingCounts(): {
        atPoint: number;
        onObject: number;
    } {
        this.pruneFinished();
        let atPoint = 0;
        this.pointSounds.forEach((handles) => (atPoint += handles.length));
        return { atPoint, onObject: this.objectSounds.size };
    }
    /** Debug probe: the playing action-99 point sounds per coordinate. */
    getPointSounds(): Array<WorldPos & {
        count: number;
    }> {
        this.pruneFinished();
        return [...this.pointSounds].map(([key, handles]) => {
            const [x, y, z] = key.split(',').map(Number);
            return { x, y, z, count: handles.length };
        });
    }
    private tileToWorld(tile: Tile) {
        return Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z);
    }
    init(): void {
        this.disposables.add(this.game.events.subscribe(this.handleEvent));
    }
    dispose(): void {
        this.disposables.dispose();
        this.objectSounds.forEach((handle) => handle.stop());
        this.objectSounds.clear();
        this.pointSounds.forEach((handles) => handles.forEach((handle) => handle.stop()));
        this.pointSounds.clear();
    }
}
