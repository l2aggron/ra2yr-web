import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyUnspawn } from './interface/NotifyUnspawn';
import { RadialTileFinder } from '@/game/map/tileFinder/RadialTileFinder';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { ArmedTrait } from '@/game/gameobject/trait/ArmedTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { fnv32a } from '@/util/math';

/**
 * Yuri's Tank Bunker (Bunker=yes): holds one ground vehicle. While manned,
 * the bunker itself carries the occupant's weapons — the dug-in tank fires
 * out, enemies target the bunker, and the tank emerges unharmed when the
 * bunker is undeployed, sold, or destroyed.
 */
export class TankBunkerTrait {
    private building: any;
    private unit: any;

    constructor(building: any) {
        this.building = building;
    }

    isOccupied(): boolean {
        return !!this.unit;
    }

    getUnit(): any {
        return this.unit;
    }

    store(unit: any, game: any): void {
        this.unit = unit;
        const building = this.building;
        // The occupant stays rendered (limboData.keepRendered); park it on the
        // footprint centre so it is drawn inside the bunker, not on the tile it
        // walked in from.
        unit.position.tile = building.tile;
        unit.position.setTileOffset(building.getFoundationCenterOffset());
        if (!building.armedTrait) {
            building.armedTrait = new ArmedTrait(building, game.rules);
            building.addTrait(building.armedTrait);
        }
        if (!building.attackTrait) {
            building.attackTrait = new AttackTrait(game.map.tiles, game.map.tileOccupation);
            building.addTrait(building.attackTrait);
        }
        const rules = unit.rules;
        building.armedTrait.primaryWeapon = rules.primary
            ? Weapon.factory(rules.primary, WeaponType.Primary, building, game.rules)
            : undefined;
        building.armedTrait.secondaryWeapon = rules.secondary
            ? Weapon.factory(rules.secondary, WeaponType.Secondary, building, game.rules)
            : undefined;
        // Retail applies all three [CombatDamage] Bunker* modifiers to the
        // dug-in vehicle. Here the bunker holds the weapons, so they ride on the
        // weapon instances: +BunkerWeaponRangeBonus whole cells on the in-range
        // test (@0x6F72A2) and the ROF divide (@0x6FD1B1). The damage multiplier
        // is applied per shot in Weapon.fire, where retail applies it.
        const combatDamage = game.rules.combatDamage;
        for (const weapon of [building.armedTrait.primaryWeapon, building.armedTrait.secondaryWeapon]) {
            if (weapon) {
                weapon.rangeBonus = combatDamage.bunkerWeaponRangeBonus;
                weapon.bunkerRofMultiplier = combatDamage.bunkerROFMultiplier;
            }
        }
        building.attackTrait.setDisabled(false);
    }

    release(game: any): void {
        const unit = this.unit;
        if (!unit) {
            return;
        }
        this.unit = undefined;
        this.disarm();
        const building = this.building;
        const finder = new RadialTileFinder(game.map.tiles, game.map.mapBounds, building.tile, building.art.foundation, 1, 2, (tile: any) => {
            return game.map.terrain.getPassableSpeed(tile, unit.rules.speedType, false, false) > 0 &&
                Math.abs(tile.z - building.tile.z) < 2 &&
                !game.map.terrain.findObstacles({ tile, onBridge: undefined }, unit).length;
        });
        // Retail UnloadBunker @0x4593A0 force-tracks the tank out to
        // {x - 0x80, y + 0x80, z} - half a cell south-west of the building
        // centre - without consulting passability, so a bunker walled in on
        // every side still puts its tank back on its own footprint. No ending
        // kills the occupant: the bunker's death, its sale and its chrono-erase
        // all release it alive.
        const exitTile = finder.getNextTile() ?? building.tile;
        game.unlimboObject(unit, exitTile);
        // Undo the footprint-centre offset store() applied.
        unit.position.subCell = 0;
        unit.unitOrderTrait.addTask(new ScatterTask(game));
    }

    private disarm(): void {
        const building = this.building;
        if (building.armedTrait) {
            building.armedTrait.primaryWeapon = undefined;
            building.armedTrait.secondaryWeapon = undefined;
        }
        if (building.attackTrait) {
            building.attackTrait.setDisabled(true);
        }
        building.unitOrderTrait?.getTasks?.().forEach((task: any) => task.cancel?.());
    }

    [NotifyDestroy.onDestroy](building: any, context: any): void {
        // Retail BuildingClass::ReceiveDamage @0x4424EA and CompleteSell
        // @0x44AAB0 both call UnloadBunker: the bunker dying or being sold
        // hands the tank back alive. Only the tank's own death (ClearBunker
        // @0x459470) ends with a dead occupant, and that path never comes
        // through here.
        this.release(context);
    }

    [NotifyUnspawn.onUnspawn](building: any, context: any): void {
        // Selling or undeploying an occupied bunker frees the tank first.
        if (this.unit && !building.isDestroyed) {
            this.release(context);
        }
    }

    getHash(): number {
        return fnv32a([this.unit ? this.unit.getHash() : 0]);
    }

    debugGetState() {
        return { unit: this.unit ? this.unit.name + '#' + this.unit.id : null };
    }

    dispose(): void {
        this.building = undefined;
        this.unit = undefined;
    }
}
