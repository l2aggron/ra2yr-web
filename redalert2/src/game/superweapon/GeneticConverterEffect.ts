import { RadarTrait } from "@/game/trait/RadarTrait";
import { Coords } from "@/game/Coords";
import { CollisionType } from "@/game/gameobject/unit/CollisionType";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { deckBridgeOnTile } from "@/game/map/bridgeLevel";
import { TriggerAnimEvent } from "@/game/event/TriggerAnimEvent";
import { Warhead } from "@/game/Warhead";
import { SuperWeaponEffect, TileCoord } from "@/game/superweapon/SuperWeaponEffect";
import { Game } from "@/game/Game";
import { Player } from "@/game/Player";

// The literal 0x2710 in SuperClass::Launch @0x6CD7E7 - not an ini value. The
// footprint comes from [MutateExplosion] CellSpread, not from this number.
const MUTATE_DAMAGE = 10000;
// The manual sweep of the MutateExplosion=no branch: the 3x3 block at
// 0xB0C038..0xB0C05C, i.e. the target cell and its eight neighbours.
const MANUAL_SWEEP_RADIUS = 1;

/**
 * Yuri's Genetic Mutator, retail SuperClass::Launch @0x6CC390 case 9.
 *
 * The Mutator does not pick a product: it detonates a warhead whose
 * `InfDeath=9` runs the mutation, and the Brute arrives through the death
 * animation's `MakeInfantry` -> `[General] AnimToInfantry` hook
 * (AnimToInfantryTrait). Which branch fires is `[General] MutateExplosion`;
 * retail sets it to `yes`, so the blast branch is the live one and the 3x3
 * sweep is reachable only from a mod.
 */
export class GeneticConverterEffect extends SuperWeaponEffect {
    onStart(game: Game): void {
        // Retail SuperClass::Launch raises SuperweaponActivated at the target (0x6CC390).
        game.traits.get(RadarTrait).addSuperweaponActivatedEvent(this.tile, game);
        const tile = this.tile;
        const bridge = game.map.tileOccupation.getBridgeOnTile(tile);
        const elevation = bridge?.tileElevation ?? 0;
        const ionBlast = game.rules.general.ionBlast;
        if (ionBlast) {
            game.events.dispatch(new TriggerAnimEvent(ionBlast, tile));
        }
        if (game.rules.general.mutateExplosion) {
            this.detonate(game, tile, elevation, bridge);
        }
        else {
            this.sweepCells(game);
        }
    }

    /** MutateExplosion=yes: 10000 damage over MutateExplosionWarhead's own CellSpread. */
    private detonate(game: Game, tile: TileCoord, elevation: number, bridge: any): void {
        const warhead = this.getWarhead(game, game.rules.specialWeapons.mutateExplosionWarhead);
        if (!warhead) {
            return;
        }
        warhead.detonate(game as any, MUTATE_DAMAGE, tile, elevation, Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z + elevation), game.map.getTileZone(tile), bridge ? CollisionType.OnBridge : CollisionType.None, game.createTarget(bridge, tile), { player: this.owner, weapon: undefined } as any, false, undefined, undefined);
    }

    /**
     * MutateExplosion=no: every infantryman in the 3x3 block takes its own
     * Strength as damage from MutateWarhead - a guaranteed kill at exactly full
     * health. Unreachable in stock rules, and so never checked against retail.
     *
     * The damage call passes IgnoreDefenses (`.text:006CDA19-006CDA29`:
     * `push 0; push 1; push 0; push WH; push 0; push &dmg` = IgnoreDefenses=1,
     * attacker null, house from [ebx+2Ch]), so no Verses, veteran armour,
     * prone factor or Iron Curtain scales it (TechnoClass_ReceiveDamage_0x701900.c:59,89,101,
     * InfantryClass_ReceiveDamage_0x517FA0.c:58). The InfDeath=9 height test
     * (:66-69) is not under that flag and still applies. On a cell that carries
     * a bridge deck (`Flags & 0x100`) retail walks the deck's object chain
     * (`cell+0xE8`) instead of the ground's (`+0xE4`)
     * (SuperClass_Launch_0x6CC390.c:806-819), so only one layer is swept. A cell WITHOUT a raised deck always walks the
     * ground chain, and the engine marks low-bridge walkers `onBridge`, so there
     * the layer is not filtered (a low-bridge man dies like any ground man).
     */
    private sweepCells(game: Game): void {
        const warhead = this.getWarhead(game, game.rules.specialWeapons.mutateWarhead);
        if (!warhead) {
            return;
        }
        const weaponInfo = { player: this.owner, weapon: undefined } as any;
        const victims: any[] = [];
        const tileFinder = new RadialTileFinder(game.map.tiles, game.map.mapBounds, this.tile, { width: 1, height: 1 }, 0, MANUAL_SWEEP_RADIUS, () => true);
        let tile;
        while ((tile = tileFinder.getNextTile())) {
            const deckLayer = !!deckBridgeOnTile(game.map.tileOccupation, tile);
            for (const object of game.map.getGroundObjectsOnTile(tile)) {
                if (object.isInfantry() && object.tile === tile && !object.isDestroyed && (!deckLayer || !!object.onBridge)) {
                    victims.push(object);
                }
            }
        }
        for (const victim of victims) {
            if (!warhead.isOutOfMutateReach(victim)) {
                warhead.inflictDamage(victim.rules.strength, victim, weaponInfo, game as any);
            }
        }
    }

    private getWarhead(game: Game, name: string): Warhead | undefined {
        if (!name) {
            console.warn("[GeneticConverterEffect] [SpecialWeapons] names no mutate warhead; the Mutator does nothing.");
            return undefined;
        }
        return new Warhead(game.rules.getWarhead(name) as any);
    }
}
