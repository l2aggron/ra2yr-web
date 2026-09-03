import { EventType } from '@/game/event/EventType';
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
interface GameObject {
    isVehicle: () => boolean;
    isAircraft: () => boolean;
    rules: {
        organic?: boolean;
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
        // system at the victim's coords before calling ReceiveDamage. The squid
        // and the dog (Organic=yes) take the grapple branch (UpdateSquid,
        // 0x6297F0) instead and get no such burst.
        this.disposables.add(this.game.events.subscribe(EventType.InflictDamage, (event: DamageEvent) => {
            const target = event.target;
            const parasite = event.attacker?.obj;
            if ((target.isVehicle() || target.isAircraft()) &&
                parasite &&
                !parasite.rules.organic &&
                target.parasiteableTrait?.getParasite() === parasite &&
                target.healthTrait.health > 0) {
                const position = target.position.worldPosition.clone();
                position.y += Coords.tileHeightToWorld(0.5);
                const duration = 20 / GameSpeed.BASE_TICKS_PER_SECOND;
                const sparkFx = new SparkFx(position, new THREE.Color(1, 1, 1), duration, this.game.speed);
                this.renderableManager.addEffect(sparkFx);
            }
        }));
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
