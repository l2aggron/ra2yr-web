import { describe, expect, test } from "bun:test";
import { OilDerrickTrait } from "@/game/gameobject/trait/OilDerrickTrait";
import { NotifyOwnerChange } from "@/game/gameobject/trait/interface/NotifyOwnerChange";
import { NotifySpawn } from "@/game/gameobject/trait/interface/NotifySpawn";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";

const player = () => ({ isNeutral: false, credits: 0 });
const neutral = () => ({ isNeutral: true, credits: 0 });
const place = (owner: any) => {
    // [CAOILD] of rulesmd.ini
    const derrick: any = { owner, rules: { produceCashStartup: 1000, produceCashAmount: 20, produceCashDelay: 100 } };
    const trait: any = new OilDerrickTrait();
    trait[NotifySpawn.onSpawn](derrick);
    return {
        derrick,
        tick: (count: number) => { for (let i = 0; i < count; i++) trait[NotifyTick.onTick](derrick); },
        capture: (next: any) => {
            const old = derrick.owner;
            derrick.owner = next;
            trait[NotifyOwnerChange.onChange](derrick, old);
        },
    };
};

describe("SPEC-INCOME-1..3 the timer of an oil derrick", () => {
    test("a derrick that a player owns from the start pays after 99 ticks, then every 99", () => {
        const { derrick, tick } = place(player());
        tick(98);
        expect(derrick.owner.credits).toBe(0);
        tick(1);
        expect(derrick.owner.credits).toBe(20);
        tick(98);
        expect(derrick.owner.credits).toBe(20);
        tick(1);
        expect(derrick.owner.credits).toBe(40);
    });

    test("a capture from the neutral house pays the bonus and starts the timer again", () => {
        const { derrick, tick, capture } = place(neutral());
        tick(50);
        capture(player());
        expect(derrick.owner.credits).toBe(1000);
        tick(98);
        expect(derrick.owner.credits).toBe(1000);
        tick(1);
        expect(derrick.owner.credits).toBe(1020);
    });

    test("a capture from a player pays no bonus and keeps the timer", () => {
        const { derrick, tick, capture } = place(player());
        tick(50);
        capture(player());
        expect(derrick.owner.credits).toBe(0);
        tick(49);
        expect(derrick.owner.credits).toBe(20);
    });

    test("a neutral derrick earns nothing", () => {
        const { derrick, tick } = place(neutral());
        tick(500);
        expect(derrick.owner.credits).toBe(0);
    });
});
