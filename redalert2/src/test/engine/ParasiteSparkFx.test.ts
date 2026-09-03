import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

// SparkFx reaches shader-particle-engine, whose UMD bundle resolves a bare
// `THREE` global at module-evaluation time; in the app setupThreeGlobal
// publishes it on `window`. bun test has neither a DOM nor that global, and the
// CJS bundle is evaluated before any top-level statement of an importing
// module, so both have to be in place before the dynamic imports below.
(globalThis as any).window ??= globalThis;
(globalThis as any).THREE ??= THREE;

const { EventType } = await import('@/game/event/EventType');
const { ParasiteSparkFxHandler } = await import('@/engine/renderable/fx/handler/ParasiteSparkFxHandler');
type EventType = number;

// Task yr-terror-drone-attack-anim.
//
// Retail ParasiteClass::Update (gamemd.exe 0x629FD0, [DRON] Primary=DroneJump,
// Warhead=Parasite): while a terror drone is inside a vehicle, every damage
// tick spawns a particle system at the victim's coords and then calls
// ReceiveDamage. [DroneJump] carries no Anim= and [Parasite] no AnimList, so
// that particle burst plus the Rocker=yes tilt IS the whole retail visual of an
// infestation -- there is no drone sprite and no explosion anim to draw.
//
// The port models the burst with SparkFx, driven off EventType.InflictDamage by
// ParasiteSparkFxHandler. The bug the user hit was that the handler was never
// constructed anywhere, so the ticks dealt damage in silence.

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

function stubVictim({ health = 100, worldPosition = new THREE.Vector3(10, 20, 30), isAircraft = false } = {}) {
    const victim: any = {
        isVehicle: () => !isAircraft,
        isAircraft: () => isAircraft,
        rules: {},
        position: { worldPosition },
        healthTrait: { health },
        parasiteableTrait: {
            parasite: undefined as any,
            getParasite() { return this.parasite; },
        },
    };
    return victim;
}

const stubParasite = ({ organic = false } = {}) => ({
    isVehicle: () => true,
    isAircraft: () => false,
    rules: { organic },
    position: { worldPosition: new THREE.Vector3() },
    healthTrait: { health: 100 },
});

function harness() {
    const events = new EventBusStub();
    const effects: any[] = [];
    const handler = new ParasiteSparkFxHandler({ events, speed: { value: 1 } } as any, { addEffect: (fx: any) => effects.push(fx) } as any);
    handler.init();
    return { events, effects, handler };
}

const damage = (victim: any, attackerObj: any) => ({ target: victim, attacker: { obj: attackerObj } });

describe('ParasiteSparkFxHandler', () => {
    test('spawns one spark burst per damage tick dealt by the parasite riding the victim', () => {
        const { events, effects } = harness();
        const victim = stubVictim();
        const drone = stubParasite();
        victim.parasiteableTrait.parasite = drone;

        events.dispatch(EventType.InflictDamage, damage(victim, drone));
        events.dispatch(EventType.InflictDamage, damage(victim, drone));

        expect(effects.length).toBe(2);
        // Retail spawns the system at the victim's coords; the port lifts it
        // half a tile so the sparks read on top of the hull.
        const spark: any = effects[0];
        expect(spark.constructor.name).toBe('SparkFx');
        expect(spark.pos.x).toBe(10);
        expect(spark.pos.z).toBe(30);
        expect(spark.pos.y).toBeGreaterThan(20);
    });

    test('ignores damage from anyone other than the victim\'s own parasite', () => {
        const { events, effects } = harness();
        const victim = stubVictim();
        victim.parasiteableTrait.parasite = stubParasite();

        events.dispatch(EventType.InflictDamage, damage(victim, stubParasite()));
        events.dispatch(EventType.InflictDamage, { target: victim, attacker: undefined });

        expect(effects.length).toBe(0);
    });

    test('draws nothing for an organic parasite - retail routes the squid and the dog to the grapple branch', () => {
        const { events, effects } = harness();
        const victim = stubVictim();
        const squid = stubParasite({ organic: true });
        victim.parasiteableTrait.parasite = squid;

        events.dispatch(EventType.InflictDamage, damage(victim, squid));

        expect(effects.length).toBe(0);
    });

    test('stops once the victim is dead', () => {
        const { events, effects } = harness();
        const victim = stubVictim({ health: 0 });
        const drone = stubParasite();
        victim.parasiteableTrait.parasite = drone;

        events.dispatch(EventType.InflictDamage, damage(victim, drone));

        expect(effects.length).toBe(0);
    });

    test('an infantry victim gets no burst - it has no parasiteableTrait to name a rider', () => {
        const { events, effects } = harness();
        const conscript: any = {
            isVehicle: () => false,
            isAircraft: () => false,
            rules: {},
            position: { worldPosition: new THREE.Vector3() },
            healthTrait: { health: 100 },
        };

        events.dispatch(EventType.InflictDamage, damage(conscript, stubParasite()));

        expect(effects.length).toBe(0);
    });

    test('unsubscribes on dispose', () => {
        const { events, effects, handler } = harness();
        const victim = stubVictim();
        const drone = stubParasite();
        victim.parasiteableTrait.parasite = drone;

        handler.dispose();
        events.dispatch(EventType.InflictDamage, damage(victim, drone));

        expect(effects.length).toBe(0);
    });
});

describe('ParasiteSparkFxHandler wiring', () => {
    // The regression itself: the class existed and worked, but WorldView never
    // built one, so nothing was ever subscribed to InflictDamage and the
    // infestation played out with no visual at all.
    test('WorldView constructs and inits the handler alongside the other fx handlers', () => {
        const source = readFileSync(import.meta.dir + '/../../gui/screen/game/WorldView.ts', 'utf8');
        // asserted as booleans: a failing toContain on a 20 KB source dumps the whole file
        expect(source.includes("import { ParasiteSparkFxHandler } from '@/engine/renderable/fx/handler/ParasiteSparkFxHandler';")).toBe(true);
        expect(/new ParasiteSparkFxHandler\(this\.game, renderableManager as any\);/.test(source)).toBe(true);
        expect(/parasiteSparkFxHandler\.init\(\);/.test(source)).toBe(true);
        expect(/this\.disposables\.add\(parasiteSparkFxHandler\);/.test(source)).toBe(true);
    });
});
