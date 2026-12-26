import { test, expect, mock } from "bun:test";
import { IniSection } from "@/data/IniSection";
import { CratePickupEvent } from "@/game/event/CratePickupEvent";
import { CrateRules } from "@/game/rules/CrateRules";
import { PowerupsRules } from "@/game/rules/PowerupsRules";
import { CrateGeneratorTrait } from "@/game/trait/CrateGeneratorTrait";
import { NotifyTick } from "@/game/trait/interface/NotifyTick";
import { PowerupType as P } from "@/game/type/PowerupType";

function setup(value: number, name = "CRATE") {
    const trait = new CrateGeneratorTrait(false);
    const crate = { value, name, tile: {}, dispose: mock(() => {}) };
    const owner = { credits: 0, cratesPickedUp: 0, country: { isPassive: () => false }, isCombatant: () => true };
    const unit = { owner };
    const crateRules = new CrateRules().readIni(new IniSection("CrateRules").fromJson({
        CrateImg: "CRATE", WoodCrateImg: "CRATE", WaterCrateImg: "WCRATE",
        SilverCrate: "Reveal", WoodCrate: "Money", WaterCrate: "Darkness",
        SoloCrateMoney: "4321", CrateRegen: "1",
    }));
    const section = new IniSection("Powerups").fromJson({
        Reveal: "3,R,no", Gas: "1,G,yes", Darkness: "0,D,yes", Money: "2,M,yes,2000",
    });
    const game = {
        isCampaign: false,
        rules: { crateRules, powerups: new PowerupsRules().readIni(section.entries as Map<string, string>),
            getIni: () => ({ getSection: () => section }), getOverlayId: () => 1 },
        generateRandomInt: mock((_min: number, _max: number) => 1),
        generateRandom: mock(() => 0),
        events: { dispatch: mock((_event: CratePickupEvent) => {}) },
        mapShroudTrait: { revealMap: mock(() => {}), resetShroud: mock(() => {}) },
        map: { mapBounds: { isWithinBounds: () => true }, getGroundObjectsOnTile: () => [],
            terrain: { getPassableSpeed: () => 1 }, getTileZone: () => 0 },
        createObject: () => ({ ...crate, dispose: mock(() => {}) }),
        spawnObject: () => {},
        unspawnObject: mock((_obj: unknown) => {}),
    };
    return { game, trait, crate, unit, owner, pickup: () => trait.pickupCrate(unit, crate, game) };
}

test("AC-1 removes the map crate before granting and records pickup", () => {
    const { game, crate, unit, owner, pickup } = setup(8);
    game.mapShroudTrait.revealMap.mockImplementation(() => {
        expect(game.unspawnObject).toHaveBeenCalledWith(crate);
        expect(crate.dispose).toHaveBeenCalledTimes(1);
    });
    expect(pickup()).toBe(P.Reveal);
    expect(game.mapShroudTrait.revealMap).toHaveBeenCalledTimes(1);
    expect(owner.cratesPickedUp).toBe(1);
    expect(game.events.dispatch).toHaveBeenCalledWith(new CratePickupEvent(
        expect.objectContaining({ type: P.Reveal }), owner, unit, crate.tile));
});

test("AC-2 fixed overlay numbers follow trigger order", () => {
    const expected = [P.Money, P.Unit, P.HealBase, P.Cloak, P.Explosion, P.Napalm, P.Money,
        P.Darkness, P.Reveal, P.Armor, P.Speed, P.Firepower, P.ICBM, undefined,
        P.Veteran, undefined, P.Gas, P.Tiberium, undefined];
    const { trait, crate, game } = setup(0);
    expect(expected.map((_, value) => trait.peekInsideCrate({ ...crate, value }, game))).toEqual(expected);
    expect(setup(6).pickup()).toBe(P.Money);
});

for (const value of [13, 15, 16, 18]) {
    test(`AC-2 unsupported number ${value} consumes the crate only`, () => {
        const { crate, pickup, game, owner } = setup(value);
        expect(pickup()).toBeUndefined();
        expect(crate.dispose).toHaveBeenCalledTimes(1);
        expect(owner.cratesPickedUp).toBe(0);
        expect(game.events.dispatch).not.toHaveBeenCalled();
    });
}

for (const [index, type] of [P.Money, P.Money, P.Reveal, P.Reveal, P.Reveal, undefined].entries()) {
    test(`AC-3 inclusive draw ${index + 1} uses retail order and all shares`, () => {
        const { game, trait, crate, pickup } = setup(index ? 255 : 19, "WCRATE");
        game.generateRandomInt.mockReturnValue(index + 1);
        expect(trait.peekInsideCrate(crate, game)).toBeUndefined();
        expect(game.generateRandomInt).not.toHaveBeenCalled();
        expect(pickup()).toBe(type);
        // A Money result draws once more, for its sum.
        expect(game.generateRandomInt).toHaveBeenCalledTimes(type === P.Money ? 2 : 1);
        expect(game.generateRandomInt.mock.calls[0]).toEqual([1, 6]);
        expect(crate.dispose).toHaveBeenCalledTimes(1);
    });
}

test("AC-4 wood overrides silver and the campaign sum is exact", () => {
    const { game, pickup, owner } = setup(0);
    game.isCampaign = true;
    expect(pickup()).toBe(P.Money);
    expect(owner.credits).toBe(4321);
    expect(game.generateRandom).not.toHaveBeenCalled();
});

test("AC-4 a numbered money crate pays the ordinary sum in a campaign", () => {
    const { game, pickup, owner } = setup(6);
    game.isCampaign = true;
    game.generateRandomInt.mockReturnValue(2450);
    expect(pickup()).toBe(P.Money);
    expect(owner.credits).toBe(2450);
    expect(game.generateRandomInt).toHaveBeenCalledTimes(1);
    expect(game.generateRandomInt).toHaveBeenCalledWith(2000, 2900);
});

test("AC-4 a money crate of trigger action 108 pays the campaign sum in a campaign only", () => {
    for (const campaign of [true, false]) {
        const { game, trait, unit, owner } = setup(0);
        game.isCampaign = campaign;
        game.generateRandomInt.mockReturnValue(2450);
        const slot = trait.spawnCrateAt({ rampType: 0 }, { type: P.Money, data: 2000, solo: true }, game);
        trait.pickupCrate(unit, slot, game);
        expect(owner.credits).toBe(campaign ? 4321 : 2450);
    }
});

test("AC-4 separate images select silver, wood and water, water wins ties", () => {
    for (const [image, type] of [["CRATE", P.Reveal], ["WOOD", P.Money], ["WCRATE", P.Darkness]] as const) {
        const { game, pickup, trait, crate } = setup(0, image);
        game.isCampaign = true;
        game.rules.crateRules.woodCrateImg = "WOOD";
        expect(trait.peekInsideCrate(crate, game)).toBe(type);
        expect(pickup()).toBe(type);
    }
    const { game, pickup } = setup(0);
    game.isCampaign = true;
    game.rules.crateRules.waterCrateImg = "CRATE";
    expect(pickup()).toBe(P.Darkness);
});

test("AC-5 passive house leaves a skirmish crate, campaign still consumes", () => {
    const { game, owner, pickup, crate } = setup(8);
    owner.country.isPassive = () => true;
    expect(pickup()).toBeUndefined();
    expect(game.unspawnObject).not.toHaveBeenCalled();
    owner.isCombatant = () => false;
    game.isCampaign = true;
    expect(pickup()).toBeUndefined();
    expect(crate.dispose).toHaveBeenCalledTimes(1);
    expect(owner.cratesPickedUp).toBe(0);
});

test("AC-6 map crate remains collectible after the slot expires", () => {
    const { game, trait, crate, pickup } = setup(8);
    const slot = trait.spawnCrateAt({ rampType: 0 }, { type: P.Darkness }, game);
    expect(trait.peekInsideCrate(slot, game)).toBe(P.Darkness);
    for (let i = 0; i < 450; i++) trait[NotifyTick.onTick](game);
    expect(slot.dispose).toHaveBeenCalledTimes(1);
    expect(crate.dispose).not.toHaveBeenCalled();
    expect(pickup()).toBe(P.Reveal);
});
