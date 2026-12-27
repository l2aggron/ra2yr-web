import { EventType } from '@/game/event/EventType';
import { CompositeDisposable } from '@/util/disposable/CompositeDisposable';
import { createSpark, type SparkGame } from '@/engine/renderable/fx/SparkSystemFx';
import type * as THREE from 'three';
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
interface GameObject {
    isVehicle: () => boolean;
    isAircraft: () => boolean;
    rules: {
        organic?: boolean;
        naval?: boolean;
    };
    position: {
        worldPosition: THREE.Vector3;
    };
    parasiteableTrait?: {
        getParasite: () => GameObject | undefined;
    };
    healthTrait: {
        health: number;
    };
}
interface Attacker {
    obj?: GameObject;
}
interface DamageEvent {
    target: GameObject;
    attacker?: Attacker;
}
export class ParasiteSparkFxHandler {
    private game: Game;
    private renderableManager: RenderableManager;
    private disposables: CompositeDisposable;
    constructor(game: Game, renderableManager: RenderableManager) {
        this.game = game;
        this.renderableManager = renderableManager;
        this.disposables = new CompositeDisposable();
    }
    init(): void {
        // Retail ParasiteClass::Update (gamemd.exe 0x629FD0): on every damage
        // tick against a non-infantry victim the parasite spawns a particle
        // system at the victim's coords before calling ReceiveDamage. Only naval organic parasites grapple.
        this.disposables.add(this.game.events.subscribe(EventType.InflictDamage, (event: DamageEvent) => {
            const target = event.target;
            const parasite = event.attacker?.obj;
            if ((target.isVehicle() || target.isAircraft()) &&
                parasite &&
                !(parasite.rules.organic && parasite.rules.naval) &&
                target.parasiteableTrait?.getParasite() === parasite &&
                target.healthTrait.health > 0) {
                const fx = createSpark(this.game, this.game.rules.combatDamage.defaultSparkSystem, target.position.worldPosition, target as any);
                if (fx) this.renderableManager.addEffect(fx);
            }
        }));
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
