import { EventType } from '@/game/event/EventType';
import type { MindControlOverloadDamageEvent } from '@/game/event/MindControlOverloadDamageEvent';
import { CompositeDisposable } from '@/util/disposable/CompositeDisposable';
import { Coords } from '@/game/Coords';
import { GameSpeed } from '@/game/GameSpeed';
import { SparkFx } from '@/engine/renderable/fx/SparkFx';
import * as THREE from 'three';
interface Game {
    events: {
        subscribe: (event: EventType, handler: (event: any) => void) => {
            dispose: () => void;
        };
    };
    speed: any;
}
interface RenderableManager {
    addEffect: (effect: any) => void;
}
/** Retail spawns this many DefaultSparkSystem instances per damaging overload tick. */
const SPARKS_PER_TICK = 5;
/** Ground-plane scatter of each system, in leptons: Random(-200, 200) on both axes. */
const SCATTER_LEPTONS = 200;
/** Height offset of each system above the controller, in leptons. */
const LIFT_LEPTONS = 100;
export class MindControlOverloadSparkFxHandler {
    private game: Game;
    private renderableManager: RenderableManager;
    private disposables: CompositeDisposable;
    constructor(game: Game, renderableManager: RenderableManager) {
        this.game = game;
        this.renderableManager = renderableManager;
        this.disposables = new CompositeDisposable();
    }
    init(): void {
        // Retail CaptureManagerClass::HandleOverload (gamemd.exe 0x471A50): on
        // every damaging overload tick, including the lethal one, the
        // controller spawns five
        //   new ParticleSystemClass(Rules->DefaultSparkSystem,
        //       Owner->Location + (Random(-200,200), Random(-200,200), +100))
        // (rulesmd.ini:882 DefaultSparkSystem=SparkSys; [SparkSys] at :25936,
        // HoldsWhat=Spark, BehavesLike=Spark, ParticleCap=6, SparkSpawnFrames=1).
        // The port draws each system as one SparkFx, the same primitive the
        // Terror Drone infestation burst uses (ParasiteSparkFxHandler). World
        // x/z are the lepton ground plane, y is height; the scatter is
        // render-side only, so Math.random is fine here.
        this.disposables.add(this.game.events.subscribe(EventType.MindControlOverloadDamage, (event: MindControlOverloadDamageEvent) => {
            const origin = event.target.position.worldPosition;
            const lift = Coords.tileHeightToWorld(LIFT_LEPTONS / (Coords.LEPTONS_PER_TILE / 2));
            const duration = 20 / GameSpeed.BASE_TICKS_PER_SECOND;
            for (let i = 0; i < SPARKS_PER_TICK; i++) {
                const position = origin.clone();
                position.x += Math.random() * 2 * SCATTER_LEPTONS - SCATTER_LEPTONS;
                position.z += Math.random() * 2 * SCATTER_LEPTONS - SCATTER_LEPTONS;
                position.y += lift;
                this.renderableManager.addEffect(new SparkFx(position, new THREE.Color(1, 1, 1), duration, this.game.speed));
            }
        }));
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
