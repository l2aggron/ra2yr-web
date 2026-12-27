import { expect, test } from 'bun:test';
import { Game } from '@/game/Game';
import { EventType } from '@/game/event/EventType';
import { UnitSelection } from '@/game/gameobject/selection/UnitSelection';
import { ArmedTrait } from '@/game/gameobject/trait/ArmedTrait';
import { TntChargeTrait } from '@/game/gameobject/trait/TntChargeTrait';
import { TransportTrait } from '@/game/gameobject/trait/TransportTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';

function scene(passable = true) {
    const owner = {
        lost: 0, killed: 0, score: 0, isInPlayerControl: true,
        addUnitsLost() { this.lost++; }, addUnitsKilled() { this.killed++; },
        addOwnedObject() {}, removeOwnedObject() {},
    };
    const attacker = { ...owner };
    const shots: number[] = [], sounds: string[] = [], deaths: number[] = [];
    const handler = Object.create(SoundHandler.prototype);
    handler.worldSound = { playEffect: (sound: string) => sounds.push(sound) };
    const unit = (id: number) => {
        const obj: any = {
            id, owner, isSpawned: !id, limboData: id ? { inTransport: true } : undefined,
            tile: { rx: id, ry: 2 }, position: { tileElevation: id ? 0 : 3 },
            zone: ZoneType.Ground, onBridge: !id, rules: { selectable: true, dieSound: 'GIDie' },
            isBuilding: () => false, isTechno: () => true, isInfantry: () => !!id,
            onDestroy(game: Game, killer: any, silent: boolean) {
                this.armedTrait?.[NotifyDestroy.onDestroy](this, game, killer);
                this.transportTrait?.[NotifyDestroy.onDestroy](this, game, killer, silent);
            },
            getHash() { return this.unitOrderTrait.getHash(); },
            dispose() {},
        };
        obj.unitOrderTrait = new UnitOrderTrait(obj);
        if (id) {
            obj.armedTrait = Object.create(ArmedTrait.prototype);
            obj.armedTrait.deathWeapon = { fire: () => shots.push(id) };
        }
        return obj;
    };
    const transport = unit(0), first = unit(1), second = unit(2);
    transport.transportTrait = new TransportTrait(transport);
    transport.transportTrait.units = [first, second];
    const selection = new UnitSelection();
    const game = Object.assign(Object.create(Game.prototype), {
        localPlayer: owner, unitSelection: selection, isCampaign: false,
        updatableObjects: new Set(), sellTrait: { computePurchaseValue: () => 10 },
        alliances: { areAllied: () => false, getHash: () => 0 },
        traits: { filter: () => [], getAll: () => [] },
        events: { dispatch(event: any) {
            if (event.type !== EventType.ObjectDestroy || event.target === transport) return;
            deaths.push(event.target.id);
            handler.handleObjectDestroySound(event);
        } },
        createTarget() {}, unspawnObject() { selection.cleanupUnit(transport); },
        unlimboObject(obj: any, tile: any) { obj.tile = tile; obj.isSpawned = true; obj.limboData = undefined; },
        map: { terrain: { getPassableSpeed: () => Number(passable) }, getTileZone: () => ZoneType.Ground,
            tileOccupation: { getBridgeOnTile: () => ({ tileElevation: 3 }) } },
        world: { getAllObjects: () => [first, second].filter(obj => obj.isSpawned) },
        playerList: { getAll: () => [] }, triggers: { getHash: () => 0 },
        nextObjectId: { value: 4 }, getFieldsHash: () => 0, prng: { getLastRandom: () => 1 },
    });
    return { game, transport, first, second, owner, attacker, selection, shots, sounds, deaths };
}

test('AC-1 AC-2 AC-3 AC-5 nested cargo dies first and silently with attacker credit', () => {
    for (const cause of ['air', 'explosion', 'parasite', 'plane', 'forced']) {
        const { game, transport, first, second, attacker, deaths, shots, sounds } = scene();
        transport.transportTrait.units = [first];
        first.transportTrait = new TransportTrait(first);
        first.transportTrait.units = [second];
        const killer: any = { player: attacker };
        if (cause === 'air') transport.zone = ZoneType.Air;
        if (cause === 'explosion') transport.armedTrait = { deathWeapon: {}, [NotifyDestroy.onDestroy]() {} };
        if (cause === 'parasite') killer.weapon = { warhead: { rules: { parasite: true } } };
        if (cause === 'plane') {
            transport.isAircraft = () => true;
            transport.name = 'PDPLANE';
            game.rules = { general: { paradrop: { paradropPlane: transport.name } } };
        }
        game.destroyObject(transport, killer, cause === 'forced');
        expect(shots).toEqual([]);
        expect(sounds).toEqual([]);
        expect(deaths).toEqual([2, 1]);
        expect(attacker.killed).toBe(3);
        for (const passenger of [first, second]) {
            expect(passenger.position.tile).toBe(transport.tile);
            expect(passenger.position.tileElevation).toBe(3);
            expect(passenger.zone).toBe(transport.zone);
            expect(passenger.onBridge).toBe(true);
        }
    }
});

test('AC-4 blocked passengers count as losses without a killer, shot or cry', () => {
    const { game, transport, owner, attacker, shots, sounds } = scene(false);
    game.destroyObject(transport, { player: attacker });
    expect(owner.killed).toBe(0);
    expect(attacker.killed).toBe(1);
    expect(owner.lost).toBe(3);
    expect(shots).toEqual([]);
    expect(sounds).toEqual([]);
});

test('AC-6 AC-7 AC-8 only a selected controlled transport adds survivors with identical simulation hashes', () => {
    const hashes = new Set<number>();
    for (const mode of ['selected', 'unselected', 'foreign', 'campaign']) {
        const { game, selection, transport, first, second } = scene();
        if (mode === 'foreign' || mode === 'campaign') game.localPlayer = { isAi: false };
        game.isCampaign = mode === 'campaign';
        if (mode !== 'unselected') selection.addToSelection(transport);
        game.destroyObject(transport);
        hashes.add(game.getHash());
        const expected = mode === 'selected' || mode === 'campaign' ? [1, 2] : [];
        expect(selection.getSelectedUnits().map(unit => unit.id)).toEqual(expected);
        for (const unit of [first, second]) {
            expect(unit.tile).toBe(transport.tile);
            expect(unit.onBridge).toBe(true);
            expect(unit.unitOrderTrait.hasTasks()).toBe(true);
        }
    }
    expect(hashes.size).toBe(1);
});

test('AC-6 a non-selectable survivor stays out of the selection', () => {
    const { game, selection, transport, first, second } = scene();
    selection.addToSelection(transport);
    second.rules.selectable = false;
    game.destroyObject(transport);
    expect(selection.isSelected(first)).toBe(true);
    expect(selection.isSelected(second)).toBe(false);
});

test('SPEC-OT-33 the Ivan bomb of a passenger removed with his transport goes away without a blast', () => {
    for (const cause of ['air', 'blocked']) {
        const { game, transport, first, second, attacker, deaths } = scene(cause !== 'blocked');
        if (cause === 'air') transport.zone = ZoneType.Air;
        const blasts: number[] = [];
        for (const unit of [first, second]) {
            unit.tntChargeTrait = new TntChargeTrait();
            unit.tntChargeTrait.setCharge(450, 0, { player: attacker });
            unit.tntChargeTrait.detonateIvanWarhead = () => blasts.push(unit.id);
            const onDestroy = unit.onDestroy;
            unit.onDestroy = function (world: any, killer: any, silent: boolean) {
                onDestroy.call(this, world, killer, silent);
                this.tntChargeTrait[NotifyDestroy.onDestroy](this, world, killer);
            };
        }
        Game.prototype.destroyObject.call(game, transport, { player: attacker } as any);
        expect(deaths.sort()).toEqual([1, 2]);
        expect(blasts).toEqual([]);
        expect(first.tntChargeTrait.hasCharge()).toBe(false);
    }
});
