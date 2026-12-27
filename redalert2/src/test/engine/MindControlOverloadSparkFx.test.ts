import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const { EventType } = await import('@/game/event/EventType');
const { Coords } = await import('@/game/Coords');
const { MindControlOverloadSparkFxHandler } = await import('@/engine/renderable/fx/handler/MindControlOverloadSparkFxHandler');
type EventType = number;

// Task yr-mastermind-overload-anim, AC-7.
//
// Retail CaptureManagerClass::HandleOverload (gamemd.exe 0x471A50): on every
// damaging overload tick the controller spawns FIVE Rules->DefaultSparkSystem
// particle systems at Location + (Random(-200,200), Random(-200,200), +100).
// The port renders each as one SparkSystemFx off EventType.MindControlOverloadDamage.

class EventBusStub {
    public handlers = new Map<EventType, ((event: any) => void)[]>();
    subscribe(type: EventType, handler: (event: any) => void) {
        this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
        return { dispose: () => this.handlers.set(type, (this.handlers.get(type) ?? []).filter((h) => h !== handler)) };
    }
    dispatch(type: EventType, event: any) {
        (this.handlers.get(type) ?? []).forEach((handler) => handler(event));
    }
}

const stubController = (worldPosition = new THREE.Vector3(1000, 20, 3000)) => ({
    position: { worldPosition },
});

function harness() {
    const events = new EventBusStub();
    const effects: any[] = [];
    const handler = new MindControlOverloadSparkFxHandler({ events, currentTick: 4, rules: {
        combatDamage: { defaultSparkSystem: 'Custom' }, audioVisual: { gravity: 6 },
        getParticleSystem(name: string) { expect(name).toBe('Custom'); return { holdsWhat: 'Spark', particleCap: 6, sparkSpawnFrames: 1 }; },
        getParticle: () => ({ colorList: [[255,255,255], [255,0,0]] }),
    } } as any, { addEffect: (fx: any) => effects.push(fx) } as any);
    handler.init();
    return { events, effects, handler };
}

const overload = (target: any, tier = 1, damage = 50) => ({ type: EventType.MindControlOverloadDamage, target, tier, damage });

describe('MindControlOverloadSparkFxHandler', () => {
    test('one damaging overload tick adds five sparks scattered +-200 leptons around the controller, 100 leptons up', () => {
        const { events, effects } = harness();
        const controller = stubController();

        events.dispatch(EventType.MindControlOverloadDamage, overload(controller));

        expect(effects.length).toBe(5);
        const lift = Coords.tileHeightToWorld(100 / 104);
        expect(lift).toBeGreaterThan(0);
        for (const spark of effects) {
            expect(spark.get3DObject().name).toBe('fx_spark');
            expect(Math.abs(spark.get3DObject().position.x - 1000)).toBeLessThanOrEqual(200);
            expect(Math.abs(spark.get3DObject().position.z - 3000)).toBeLessThanOrEqual(200);
            expect(spark.get3DObject().position.y).toBeCloseTo(20 + lift, 6);
        }
        // the burst is spread, not five copies of one point
        const distinct = new Set(effects.map((s: any) => `${s.get3DObject().position.x},${s.get3DObject().position.z}`));
        expect(distinct.size).toBeGreaterThan(1);
        // the controller's own position is not mutated
        expect(controller.position.worldPosition.y).toBe(20);
    });

    test('the lethal tick still sparks - retail spawns the systems before ReceiveDamage', () => {
        const { events, effects } = harness();
        events.dispatch(EventType.MindControlOverloadDamage, overload(stubController(), 3, 9999));
        expect(effects.length).toBe(5);
    });

    test('other events add nothing', () => {
        const { events, effects } = harness();
        const controller = stubController();
        events.dispatch(EventType.MindControlOverload, { type: EventType.MindControlOverload, target: controller });
        events.dispatch(EventType.InflictDamage, { target: controller, attacker: undefined });
        expect(effects.length).toBe(0);
    });

    test('unsubscribes on dispose', () => {
        const { events, effects, handler } = harness();
        handler.dispose();
        events.dispatch(EventType.MindControlOverloadDamage, overload(stubController()));
        expect(effects.length).toBe(0);
    });
});

describe('MindControlOverloadSparkFxHandler wiring', () => {
    test('WorldView constructs and inits the handler alongside the parasite one', () => {
        const source = readFileSync(import.meta.dir + '/../../gui/screen/game/WorldView.ts', 'utf8');
        expect(source.includes("import { MindControlOverloadSparkFxHandler } from '@/engine/renderable/fx/handler/MindControlOverloadSparkFxHandler';")).toBe(true);
        expect(/new MindControlOverloadSparkFxHandler\(this\.game, renderableManager as any\);/.test(source)).toBe(true);
        expect(/mindControlOverloadSparkFxHandler\.init\(\);/.test(source)).toBe(true);
        expect(/this\.disposables\.add\(mindControlOverloadSparkFxHandler\);/.test(source)).toBe(true);
    });
});
