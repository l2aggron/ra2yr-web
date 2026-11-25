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
interface WorldSound {
    playEffect: (key: string, position: any, player: any) => void;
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
}
/**
 * Plays the game-side "trigger an effect here" events: a transient anim by
 * name, or a soundmd.ini sound (`MIGMove`, `MIGMissionAborted`, ...). With a
 * tile the sound goes through `WorldSound.playEffect` (shroud, distance, the
 * per-player gate); without one - the map trigger action "play sound"
 * (`PlaySoundFxExecutor`) - it plays globally on the effect channel. An
 * unknown sound name is warned about by `Sound.getSoundSpec`, never thrown.
 */
export class TriggerActionFxHandler {
    private game: Game;
    private renderableManager: RenderableManager;
    private worldSound: WorldSound;
    private sound: Sound;
    private localPlayer: any;
    private disposables: CompositeDisposable;
    constructor(game: Game, renderableManager: RenderableManager, worldSound: WorldSound, sound: Sound, localPlayer: any) {
        this.game = game;
        this.renderableManager = renderableManager;
        this.worldSound = worldSound;
        this.sound = sound;
        this.localPlayer = localPlayer;
        this.disposables = new CompositeDisposable();
        this.handleEvent = (event: TriggerAnimEvent | TriggerSoundFxEvent | { type: EventType }) => {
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
                    this.worldSound.playEffect(soundEvent.soundId, this.tileToWorld(soundEvent.tile), this.localPlayer);
                    break;
                }
            }
        };
    }
    private handleEvent: (event: any) => void;
    private tileToWorld(tile: Tile) {
        return Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z);
    }
    init(): void {
        this.disposables.add(this.game.events.subscribe(this.handleEvent));
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
