import { CompositeDisposable } from '@/util/disposable/CompositeDisposable';
import { Coords } from '@/game/Coords';
import { EventType } from '@/game/event/EventType';
import { ChannelType } from '@/engine/sound/ChannelType';
interface Game {
    currentTick: number;
    getWorld(): {
        onObjectRemoved: {
            subscribe(handler: (obj: any) => void): void;
            unsubscribe(handler: (obj: any) => void): void;
        };
    };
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
interface Renderer {
    onFrame: {
        subscribe(handler: (time: number) => void): void;
        unsubscribe(handler: (time: number) => void): void;
    };
}
/** Retail ObjectClass::CustomSound (+0x64) with its CustomSoundController (+0x50). */
interface CustomSound {
    soundId: string;
    handle?: PlaybackHandle;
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
 *
 * An object's sound is its custom sound: on every game frame it is played again
 * when it no longer plays, until action 116 clears it or the object leaves the
 * world (retail 0x5F3E70, SPEC-TRIGSND-6). A free-standing sound plays once.
 */
export class TriggerActionFxHandler {
    private game: Game;
    private renderableManager: RenderableManager;
    private worldSound: WorldSound;
    private sound: Sound;
    private localPlayer: any;
    private renderer: Renderer;
    private disposables: CompositeDisposable;
    /** Action-99 sounds on an object (retail ObjectClass::CustomSound, +0x64). */
    private objectSounds = new Map<any, CustomSound>();
    /** The game tick of the last custom-sound replay pass. */
    private lastReplayTick?: number;
    /** Free-standing action-99 sounds by exact coordinate (retail trigger-sound list, flag 1). */
    private pointSounds = new Map<string, PlaybackHandle[]>();
    constructor(game: Game, renderableManager: RenderableManager, worldSound: WorldSound, sound: Sound, localPlayer: any, renderer: Renderer) {
        this.game = game;
        this.renderableManager = renderableManager;
        this.worldSound = worldSound;
        this.sound = sound;
        this.localPlayer = localPlayer;
        this.renderer = renderer;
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
            const current = this.objectSounds.get(at.object);
            // Retail VocClass::PlayAt (0x7509E0) reuses the running event when it is the
            // same sound (SPEC-TRIGSND-12); another sound replaces it (SPEC-TRIGSND-6).
            if (current?.soundId === soundId && current.handle?.isPlaying()) {
                return;
            }
            current?.handle?.stop();
            const customSound: CustomSound = { soundId };
            this.objectSounds.set(at.object, customSound);
            this.playCustomSound(at.object, customSound);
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
            this.clearCustomSound(event.object);
            return;
        }
        const key = this.pointKey(event.worldPos);
        this.pointSounds.get(key)?.forEach((handle) => handle.stop());
        this.pointSounds.delete(key);
    }
    /**
     * Plays the custom sound on the object, so that it follows the object. WorldSound
     * returns no handle for an unknown sound or a muted one-shot; the next game frame
     * tries again, as retail calls PlayAt every frame.
     * ceiling: a sound id with no soundmd.ini spec or a missing wav is retried every game tick
     * and logs each time (no stock mission does this); drop the custom sound when
     * getSoundSpec finds no spec, if a mod hits it.
     */
    private playCustomSound(object: any, customSound: CustomSound): void {
        customSound.handle = this.worldSound.playEffect(customSound.soundId, object, this.localPlayer);
    }
    /** Retail 0x5F6CB0(obj, -1): CustomSound = -1, then End on its controller. */
    private clearCustomSound(object: any): void {
        this.objectSounds.get(object)?.handle?.stop();
        this.objectSounds.delete(object);
    }
    /** Retail 0x5F4D30 (into limbo) ends the custom sound; the port sees the removal (SPEC-TRIGSND-8). */
    private handleObjectRemoved = (object: any): void => {
        this.clearCustomSound(object);
    };
    /**
     * Retail 0x5F3E70 runs once per game frame: while CustomSound != -1 it calls
     * PlayAt, which restarts a sound that ended. A render frame without a new game
     * tick (a paused game) replays nothing.
     */
    private handleFrame = (): void => {
        const tick = this.game.currentTick;
        if (tick === this.lastReplayTick) {
            return;
        }
        this.lastReplayTick = tick;
        // ceiling: an object in limbo that stays in the world keeps replaying; retail stops
        // at 0x5F4D30 and resumes on leaving limbo. Gate on a limbo flag once the port has one.
        this.objectSounds.forEach((customSound, object) => {
            if (!customSound.handle?.isPlaying()) {
                this.playCustomSound(object, customSound);
            }
        });
    };
    /** Drops the handles of point sounds that ended by themselves (one-shots). */
    private pruneFinished(): void {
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
    /**
     * Debug probe (`__ra2debug.triggerSounds()`): the action-99 point sounds still
     * playing, and the objects that carry a custom sound (set, whether or not its
     * one-shot is between two plays).
     */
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
        const world = this.game.getWorld();
        world.onObjectRemoved.subscribe(this.handleObjectRemoved);
        this.renderer.onFrame.subscribe(this.handleFrame);
        this.disposables.add(() => {
            world.onObjectRemoved.unsubscribe(this.handleObjectRemoved);
            this.renderer.onFrame.unsubscribe(this.handleFrame);
        });
    }
    dispose(): void {
        this.disposables.dispose();
        this.objectSounds.forEach((customSound) => customSound.handle?.stop());
        this.objectSounds.clear();
        this.pointSounds.forEach((handles) => handles.forEach((handle) => handle.stop()));
        this.pointSounds.clear();
    }
}
