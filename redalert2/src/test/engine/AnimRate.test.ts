import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { AnimProps } from '@/engine/AnimProps';
import { Animation, AnimationState } from '@/engine/Animation';
import { BoxedVar } from '@/util/BoxedVar';
import { GameSpeed } from '@/game/GameSpeed';

// Task yr-anim-rate-truncation.
//
// Retail converts the `Rate` key once, at art load (`AnimTypeClass::LoadFromINI`,
// gamemd.exe 0x427D00): `mov eax, 384h; cdq; idiv ecx` computes
// `900 / Rate` with a truncating `idiv`, i.e. `Math.floor(900 / Rate)` ticks per
// frame for a positive `Rate`. `Rate=0` and `Rate>900` both truncate to 0 ticks
// per frame, which `AnimClass::Update` (gamemd.exe 0x423AC0) reads as "never
// advance" rather than "every tick".

function propsFor(iniText: string, section: string, frameCount: number = 1000): AnimProps {
    return new AnimProps(new IniFile(iniText).getSection(section) as any, frameCount);
}

describe('AC-1 Rate converts through the truncated retail formula floor(900/Rate)', () => {
    // [rate key, expected ticks per frame == floor(900/rate)]
    const cases: [number, number][] = [
        [900, 1],
        [500, 1],
        [350, 2],
        [300, 3],
        [60, 15],
    ];
    for (const [rateKey, ticksPerFrame] of cases) {
        test(`Rate=${rateKey} converts to ${ticksPerFrame} tick(s) per frame`, () => {
            const props = propsFor(`[TEST]\nRate=${rateKey}\n`, 'TEST');
            const expectedRate = GameSpeed.BASE_TICKS_PER_SECOND / ticksPerFrame;
            expect(props.rate).toBeCloseTo(expectedRate, 9);
        });
    }

    test('Rate=350 must not round to the 1.8-rounds-to-2 answer (3 ticks/frame)', () => {
        // 900/350 = 2.571..., which floors to 2 but would round to 3. The
        // acceptance table calls this out explicitly as the wrong answer.
        const props = propsFor('[TEST]\nRate=350\n', 'TEST');
        expect(props.rate).not.toBeCloseTo(GameSpeed.BASE_TICKS_PER_SECOND / 3, 9);
    });
});

describe('AC-2 Animation advances exactly one frame per floor(900/Rate) ticks at game speed 6', () => {
    // computeGameSpeed(6) === 4, i.e. 60 ticks per second, the network speed
    // rather than the lobby default of 5 (45 ticks per second).
    const speed = new BoxedVar(GameSpeed.computeGameSpeed(6));
    // 60 ticks/second at speed 6.
    const tickMs = 1000 / 60;

    test('Rate=350 (2 ticks/frame): the first new frame lands on the 2nd tick, the second on the 4th', () => {
        const props = propsFor('[TEST]\nRate=350\n', 'TEST');
        const animation = new Animation(props, speed);
        animation.start(0);
        const start = animation.getCurrentFrame();

        animation.update(1 * tickMs);
        expect(animation.getCurrentFrame()).toBe(start);

        animation.update(2 * tickMs);
        expect(animation.getCurrentFrame()).toBe(start + 1);

        animation.update(3 * tickMs);
        expect(animation.getCurrentFrame()).toBe(start + 1);

        animation.update(4 * tickMs);
        expect(animation.getCurrentFrame()).toBe(start + 2);
    });

    test('Rate=200 (the most common stock value, 4 ticks/frame): steps every 4 ticks, not 4.5', () => {
        const props = propsFor('[TEST]\nRate=200\n', 'TEST');
        const animation = new Animation(props, speed);
        animation.start(0);
        const start = animation.getCurrentFrame();

        animation.update(3 * tickMs);
        expect(animation.getCurrentFrame()).toBe(start);

        // If the conversion still divided by 60 (the old, wrong formula), this
        // would need tick 5 (900/200/60*... ~= 4.5 ticks), not tick 4.
        animation.update(4 * tickMs);
        expect(animation.getCurrentFrame()).toBe(start + 1);

        animation.update(8 * tickMs);
        expect(animation.getCurrentFrame()).toBe(start + 2);
    });
});

describe('AC-3 Rate=0 freezes Animation on its start (or end, when reversed) frame', () => {
    test('a forward animation never leaves props.start', () => {
        const props = propsFor('[TEST]\nRate=0\nStart=3\n', 'TEST');
        const animation = new Animation(props, new BoxedVar(GameSpeed.computeGameSpeed(6)));
        animation.start(0);
        expect(animation.getCurrentFrame()).toBe(props.start);

        for (const time of [16, 1000, 60000, 600000]) {
            animation.update(time);
            expect(animation.getCurrentFrame()).toBe(props.start);
        }
    });

    test('a reversed animation never leaves props.end', () => {
        const props = propsFor('[TEST]\nRate=0\nReverse=yes\n', 'TEST');
        const animation = new Animation(props, new BoxedVar(GameSpeed.computeGameSpeed(6)));
        animation.start(0);
        expect(animation.getCurrentFrame()).toBe(props.end);

        for (const time of [16, 1000, 60000, 600000]) {
            animation.update(time);
            expect(animation.getCurrentFrame()).toBe(props.end);
        }
    });
});

describe('AC-4 Rate=0 keeps Animation RUNNING; it must never reach STOPPED', () => {
    test('a long run of updates never flips the state to STOPPED', () => {
        const props = propsFor('[TEST]\nRate=0\nLoopCount=1\n', 'TEST', 4);
        const animation = new Animation(props, new BoxedVar(GameSpeed.computeGameSpeed(6)));
        animation.start(0);
        expect(animation.getState()).toBe(AnimationState.RUNNING);

        for (let time = 100; time <= 600000; time += 100) {
            animation.update(time);
            expect(animation.getState()).not.toBe(AnimationState.STOPPED);
        }
        expect(animation.getState()).toBe(AnimationState.RUNNING);
    });
});

describe('AC-5 Rate>900 truncates to the same 0 ticks/frame as Rate=0', () => {
    test('Rate=1000 is indistinguishable from Rate=0', () => {
        const propsOver = propsFor('[TEST]\nRate=1000\n', 'TEST');
        const propsZero = propsFor('[TEST]\nRate=0\n', 'TEST');
        expect(propsOver.rate).toBe(propsZero.rate);
    });

    test('Rate=1000 freezes the animation on its start frame', () => {
        const props = propsFor('[TEST]\nRate=1000\n', 'TEST');
        const animation = new Animation(props, new BoxedVar(GameSpeed.computeGameSpeed(6)));
        animation.start(0);
        const start = animation.getCurrentFrame();
        animation.update(600000);
        expect(animation.getCurrentFrame()).toBe(start);
        expect(animation.getState()).not.toBe(AnimationState.STOPPED);
    });
});

describe('AC-6 a section with no Rate key defaults to 1 tick per frame', () => {
    test('missing Rate matches an explicit Rate=900', () => {
        const propsDefault = propsFor('[TEST]\nStart=0\n', 'TEST');
        expect(propsDefault.rate).toBeCloseTo(GameSpeed.BASE_TICKS_PER_SECOND / 1, 9);
    });
});

describe('AC-7 RandomRate runs through the same truncated conversion as Rate', () => {
    test('a RandomRate of two equal values matches a Rate of the same value', () => {
        // Both bounds equal so getRandomInt's pick is deterministic, isolating
        // the conversion itself from the random selection.
        const randomProps = propsFor('[TEST]\nRandomRate=350,350\n', 'TEST');
        const plainProps = propsFor('[TEST]\nRate=350\n', 'TEST');
        expect(randomProps.rate).toBeCloseTo(plainProps.rate, 9);
        expect(randomProps.rate).toBeCloseTo(GameSpeed.BASE_TICKS_PER_SECOND / 2, 9);
    });
});
