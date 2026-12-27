import { EventType } from '@/game/event/EventType';
import type { MindControlOverloadDamageEvent } from '@/game/event/MindControlOverloadDamageEvent';
import { CompositeDisposable } from '@/util/disposable/CompositeDisposable';
import { Coords } from '@/game/Coords';
import { createSpark, type SparkGame } from '@/engine/renderable/fx/SparkSystemFx';
import { Prng } from '@/game/Prng';
interface Game extends SparkGame {
    events: {
        subscribe: (event: EventType, handler: (event: any) => void) => {
            dispose: () => void;
        };
    };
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
        this.disposables.add(this.game.events.subscribe(EventType.MindControlOverloadDamage, (event: MindControlOverloadDamageEvent) => {
            const origin = event.target.position.worldPosition;
            const lift = Coords.tileHeightToWorld(LIFT_LEPTONS / 104);
            const rng = new Prng(this.game.currentTick ^ Math.imul(origin.x, 31) ^ origin.z);
            for (let i = 0; i < SPARKS_PER_TICK; i++) {
                const position = origin.clone();
                position.x += rng.generateRandomInt(-SCATTER_LEPTONS, SCATTER_LEPTONS);
                position.z += rng.generateRandomInt(-SCATTER_LEPTONS, SCATTER_LEPTONS);
                position.y += lift;
                const fx = createSpark(this.game, this.game.rules.combatDamage.defaultSparkSystem, position, event.target as any);
                if (fx) this.renderableManager.addEffect(fx);
            }
        }));
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
