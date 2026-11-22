import { EventType } from '@/game/event/EventType';
import type { DiskLaserStepEvent } from '@/game/event/DiskLaserStepEvent';
import { CompositeDisposable } from '@/util/disposable/CompositeDisposable';
import { GameSpeed } from '@/game/GameSpeed';
import { LaserFx } from '@/engine/renderable/fx/LaserFx';
import { laserBeamColor } from '@/engine/renderable/fx/laserBeamColor';
import * as THREE from 'three';
interface Game {
    events: {
        subscribe: (event: EventType, handler: (event: any) => void) => any;
    };
    speed: {
        value: number;
    };
}
interface RenderableManager {
    addEffect: (effect: any) => void;
}
/**
 * Width of every DiskLaser segment and of its beam. Retail LaserDrawClass
 * respects Thickness only WHERE IsHouseColor (YRpp LaserDrawClass.h, `int
 * Thickness; // only respected if IsHouseColor`), and DiskLaserClass::Update
 * never sets it, so a non-house-coloured disc draws ring and beam at the one
 * default width - the engine's base laser width, 2.
 */
const DISK_LASER_WIDTH = 2;
/**
 * Draws the segments of each live DiskLaser link step (DiskLaserTrait) as they
 * happen: the ring round the firer where it stands at that step, then the beam
 * to where the target stands when the hit lands.
 */
export class DiskLaserFxHandler {
    private disposables = new CompositeDisposable();
    constructor(private game: Game, private renderableManager: RenderableManager, private camera: THREE.Camera) {
    }
    init(): void {
        this.disposables.add(this.game.events.subscribe(EventType.DiskLaserStep, (event: DiskLaserStepEvent) => {
            const colorHex = laserBeamColor(event.weapon.rules, event.firer.owner.color.asHex());
            if (colorHex === undefined) {
                return;
            }
            const color = new THREE.Color(colorHex);
            const secondsPerTick = 1 / GameSpeed.BASE_TICKS_PER_SECOND / this.game.speed.value;
            for (const segment of event.segments) {
                this.renderableManager.addEffect(new LaserFx(this.camera, new THREE.Vector3(segment.from.x, segment.from.y, segment.from.z), new THREE.Vector3(segment.to.x, segment.to.y, segment.to.z), color, segment.durationTicks * secondsPerTick, DISK_LASER_WIDTH, segment.endIntensity));
            }
        }));
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
