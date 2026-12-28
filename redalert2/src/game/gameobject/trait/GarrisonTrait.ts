import { DisableReason } from '@/game/gameobject/trait/DisableReason';
import { NotifyUnspawn } from './interface/NotifyUnspawn';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyTick } from './interface/NotifyTick';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import type { Tile } from '@/game/map/TileCollection';
import { NotifyDamage } from './interface/NotifyDamage';
import { fnv32a } from '@/util/math';
import { RadarTrait } from '@/game/trait/RadarTrait';
import { RadarEventType } from '@/game/rules/general/RadarRules';
import { BuildingEvacuateEvent } from '@/game/event/BuildingEvacuateEvent';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { ArmedTrait } from '@/game/gameobject/trait/ArmedTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
interface OccupyRules {
    occupyDamageMultiplier: number;
    occupyRofMultiplier: number;
    occupyWeaponRange: number;
}
export class GarrisonTrait {
    private building: Building;
    private evacThreshold: number;
    private maxOccupants: number;
    private combatDamage: OccupyRules;
    private units: Unit[] = [];
    private firingOccupantIndex: number = 0;
    constructor(building: Building, evacThreshold: number, maxOccupants: number, combatDamage: OccupyRules) {
        this.building = building;
        this.evacThreshold = evacThreshold;
        this.maxOccupants = maxOccupants;
        this.combatDamage = combatDamage;
    }
    /** Remove one occupant in limbo without running the evacuation mission. */
    drop(unit: Unit, game: any): boolean {
        const index = this.units.indexOf(unit);
        if (index === -1) return false;
        this.units.splice(index, 1);
        if (!this.units.length) this.firingOccupantIndex = 0;
        this.updateOccupantWeapons(game);
        return true;
    }
    isOccupied(): boolean {
        return this.units.length > 0;
    }
    canBeOccupied(): boolean {
        return this.building.healthTrait.health > 100 * this.evacThreshold;
    }
    /**
     * Retail BuildingClass::CanOccupyFire @0x458DD0 - the master switch of the
     * whole urban-combat model. The weapon choice, both rate-of-fire divisions,
     * the damage multiplier and the range replacement all hang off it, and
     * BuildingClass::GetFireError @0x447F10 turns a failure into
     * FireError::ILLEGAL. CanBeOccupied gates entry; this gates firing only.
     */
    canOccupyFire(): boolean {
        const rules: any = this.building.rules;
        return !!rules.canBeOccupied && !!rules.canOccupyFire && this.units.length > 0;
    }
    /**
     * Retail TechnoClass::GetROF @0x6FD150: two truncating divisions, in this
     * order - by the occupant count (signed idiv), then by
     * [CombatDamage]OccupyROFMultiplier, the second only while it is > 0. Five
     * men in a Battle Bunker therefore fire five times as often as one, off one
     * shared cooldown.
     */
    applyOccupyRof(rof: number): number {
        let result = Math.trunc(rof / this.units.length);
        const multiplier = Math.fround(this.combatDamage.occupyRofMultiplier);
        if (multiplier > 0) {
            result = Math.trunc(result / multiplier);
        }
        return result;
    }
    /**
     * Retail TechnoClass::Fire @0x6FE3E3: damage = F2I(damage x
     * OccupyDamageMultiplier), one truncation and no zero-guard.
     */
    applyOccupyDamage(damage: number): number {
        return Math.trunc(damage * Math.fround(this.combatDamage.occupyDamageMultiplier));
    }
    /**
     * Retail @0x6F727A assigns, it does not add: an occupied building's range is
     * BuildingClass::GetOccupyRangeBonus @0x458E00
     * (min(foundationWidth, foundationHeight) / 2 in whole cells) plus
     * [CombatDamage]OccupyWeaponRange, and the weapon's own Range never reaches
     * the in-range test. Retail's comment says why: with two different men
     * inside, the short-ranged one's turn would otherwise stop the building
     * shooting.
     */
    getOccupyWeaponRange(): number {
        const foundation = this.building.getFoundation();
        return Math.trunc(Math.min(foundation.width, foundation.height) / 2) +
            this.combatDamage.occupyWeaponRange;
    }
    /**
     * Retail TechnoClass::Fire @0x6FF074: a firing building increments
     * FiringOccupantIndex and wraps it modulo GetOccupantCount(), so the
     * occupants take turns at the trigger.
     */
    advanceFiringOccupant(): void {
        this.firingOccupantIndex = this.units.length
            ? (this.firingOccupantIndex + 1) % this.units.length
            : 0;
    }
    /**
     * The occupant the last shot belongs to - the one RegisterDestruction
     * @0x702D40 scores a kill for (Occupants[FiringOccupantIndex]). The wrap
     * happens here so an occupant leaving mid-cycle cannot leave the index
     * pointing past the end of the list. Retail has no such case (it only ever
     * empties the whole garrison, which resets the index to 0 - SPEC-GAR-17);
     * this modulo guards the engine's own single-occupant removal.
     */
    getFiringOccupant(): Unit | undefined {
        return this.units.length
            ? this.units[this.firingOccupantIndex % this.units.length]
            : undefined;
    }
    /**
     * Retail BuildingClass::GetWeapon @0x4526F0, the occupy branch: the shot is
     * resolved from Occupants[FiringOccupantIndex] — that man's OccupyWeapon,
     * his EliteOccupyWeapon when HE is elite (IsElite @0x750010 is called on the
     * occupant, never on the building), and his own Primary (index 0) when he
     * declares no OccupyWeapon at all. The idx argument is ignored there, so a
     * garrisoned building carries exactly one weapon.
     */
    getOccupantWeaponName(): string | undefined {
        const occupant: any = this.getFiringOccupant();
        if (!occupant) {
            return undefined;
        }
        // The fallback is GetWeapon(0) as the occupant sees it @0x70E140: an
        // elite man's ElitePrimary when his type declares one, else Primary.
        const rules = occupant.rules;
        if (occupant.veteranLevel === VeteranLevel.Elite) {
            return rules.eliteOccupyWeapon || rules.elitePrimary || rules.primary;
        }
        return rules.occupyWeapon || rules.primary;
    }
    /**
     * Urban combat: an occupied building fires the occupants' OccupyWeapon
     * (retail behavior — garrisonable civilian structures carry no weapons of
     * their own). CanOccupyFire decides whether it is armed at all: retail's
     * BuildingClass::IsArmed @0x458DB0 answers yes for an occupy-firing
     * building with no Primary of its own, and no for a garrisonable that
     * cannot occupy-fire ([CALA05], which declares no CanOccupyFire).
     */
    updateOccupantWeapons(game: any): void {
        const building: any = this.building;
        if (!this.installOccupantWeapon(game) && building.armedTrait && !building.rules.primary) {
            building.armedTrait.primaryWeapon = undefined;
            building.armedTrait.secondaryWeapon = undefined;
            building.attackTrait?.setDisabled(true, DisableReason.Occupancy);
            building.unitOrderTrait?.getTasks?.().forEach((task: any) => task.cancel?.());
        }
    }
    /**
     * Installs the firing occupant's weapon, building the armed and attack
     * traits on first use. Answers false WHILE the building is not
     * occupy-firing, which is the caller's cue to disarm it.
     */
    private installOccupantWeapon(game: any): boolean {
        const building: any = this.building;
        const weaponName = this.canOccupyFire() ? this.getOccupantWeaponName() : undefined;
        if (!weaponName) {
            return false;
        }
        if (!building.armedTrait) {
            building.armedTrait = new ArmedTrait(building, game.rules);
            building.addTrait(building.armedTrait);
        }
        if (!building.attackTrait) {
            building.attackTrait = new AttackTrait(game.map.tiles, game.map.tileOccupation);
            building.addTrait(building.attackTrait);
        }
        building.attackTrait.setDisabled(false, DisableReason.Occupancy);
        const installed = building.armedTrait.primaryWeapon;
        if (installed?.rules.name !== weaponName) {
            const weapon = Weapon.factory(weaponName, WeaponType.Primary, building, game.rules);
            // Retail keeps the rate-of-fire timer on the techno (ROFTimer), not
            // on the weapon, so handing the trigger to the next occupant must
            // not reset the garrison's one shared cooldown.
            weapon.setCooldownTicks(installed?.getCooldownTicks() ?? 0);
            building.armedTrait.primaryWeapon = weapon;
            building.armedTrait.secondaryWeapon = undefined;
        }
        return true;
    }
    /**
     * Weapon.fire advances FiringOccupantIndex as the shot leaves, so the next
     * man's gun has to be in place before the shared cooldown runs out. Retail
     * re-resolves GetWeapon per shot; here the swap is a new Weapon instance.
     * AttackTask asks AttackTrait.selectWeaponVersus again on every pass with a
     * valid target, gets the new instance from the garrison's one-weapon list,
     * and takes it with setWeapon because it is not the held weapon.
     */
    [NotifyTick.onTick](building: any, context: GameContext): void {
        if (this.canOccupyFire() &&
            building.armedTrait?.primaryWeapon?.rules.name !== this.getOccupantWeaponName()) {
            this.installOccupantWeapon(context);
        }
    }
    [NotifyDamage.onDamage](building: Building, context: GameContext): void {
        if (building.healthTrait.health <= 100 * this.evacThreshold) {
            this.evacuate(context);
        }
    }
    [NotifyUnspawn.onUnspawn](building: Building, context: GameContext): void {
        // Mission_Selling 0x44A5C4 forces the exit after the foundation is free.
        if (!building.isDestroyed) this.evacuate(context, true);
    }
    [NotifyDestroy.onDestroy](building: Building, context: GameContext, reason: any, isImmediate: boolean): void {
        if (isImmediate) {
            for (const unit of this.units) {
                context.destroyObject(unit, reason, true);
            }
            this.units = [];
            this.firingOccupantIndex = 0;
        }
        else {
            this.evacuate(context);
        }
    }
    getHash(): number {
        // The firing index decides who is promoted for a kill, so it is part
        // of the simulation state, not a rendering detail.
        return fnv32a([...this.units.map(unit => unit.getHash()), this.firingOccupantIndex]);
    }
    /** The state `getHash` folds, in its order. */
    debugGetState(): {
        units: any[];
        firingOccupantIndex: number;
    } {
        return { units: this.units.map(unit => unit.debugGetState()), firingOccupantIndex: this.firingOccupantIndex };
    }
    dispose(): void {
        this.building = undefined;
    }
    /**
     * Retail BuildingClass::UnloadUnits @0x457DE0: the exit cell is the first
     * cell on the ring one cell outside the foundation that occupant 0 may
     * enter (Occupants[0]->IsCellOccupied, vtable +0x1AC, returns 0 over
     * MapClass::operator[]). With (x0, y0) the top-left foundation cell
     * (vtable +0x1B8) and W x H the foundation (0x45EC90 / 0x45ECA0), the
     * four loops test, in this order:
     *   1. the right column x0+W, from y0+H up to y0-1;
     *   2. the bottom row y0+H, from x0+W-1 left to x0-1;
     *   3. the top row y0-1, from x0 right to x0+W;
     *   4. the left column x0-1, from y0 down to y0+H.
     * Loop 1 tests its first cell (the bottom-right corner) before it moves;
     * loops 2-4 move before they test, so the top-left corner (x0-1, y0-1)
     * is never tested (asm:152366-152382).
     * ceiling: IsCellOccupied is approximated by passable speed, no
     * obstacle, and the port's own height filter (|dz| < 2, which retail's
     * loop does not apply). Port IsCellOccupied to drop the approximation.
     */
    private findExitTile(context: GameContext, pathfinder: Unit): Tile | undefined {
        const building = this.building;
        const { width, height } = building.art.foundation;
        const x0 = building.tile.rx;
        const y0 = building.tile.ry;
        const speedType = pathfinder.rules.speedType;
        const accepts = (x: number, y: number): Tile | undefined => {
            const tile = context.map.tiles.getByMapCoords(x, y);
            if (tile &&
                context.map.mapBounds.isWithinBounds(tile) &&
                context.map.terrain.getPassableSpeed(tile, speedType, true, false) > 0 &&
                Math.abs(tile.z - building.tile.z) < 2 &&
                !context.map.terrain.findObstacles({ tile, onBridge: undefined }, pathfinder).length) {
                return tile;
            }
            return undefined;
        };
        for (let y = y0 + height; y >= y0 - 1; y--) {
            const tile = accepts(x0 + width, y);
            if (tile) {
                return tile;
            }
        }
        for (let x = x0 + width - 1; x >= x0 - 1; x--) {
            const tile = accepts(x, y0 + height);
            if (tile) {
                return tile;
            }
        }
        for (let x = x0; x <= x0 + width; x++) {
            const tile = accepts(x, y0 - 1);
            if (tile) {
                return tile;
            }
        }
        for (let y = y0; y <= y0 + height; y++) {
            const tile = accepts(x0 - 1, y);
            if (tile) {
                return tile;
            }
        }
        return undefined;
    }
    evacuate(context: GameContext, force = false): void {
        const building = this.building;
        const units = this.units;
        if (units.length) {
            // Retail BuildingClass::UnloadUnits @0x457DE0 (called from
            // Mission_Unload @0x44D880) picks ONE exit cell, tested against
            // occupant 0 only, and unlimbos every occupant onto it. There is
            // no per-SpeedType cell and no per-slot exit table: the +0x1588
            // point table is read only by AnimateUnloadUnits(killer)
            // @0x4585C0, which kills the men.
            // ceiling: an occupant whose SpeedType cannot stand on occupant 0's
            // cell is still placed there. Retail raises IKnowWhatImDoing around
            // the Unlimbo loop (asm:152564-152567, 152672-152676), which forces
            // placement; only if Unlimbo (vtable +0xD8) still refuses does it
            // delete him (vtable +0xF8). Stock Occupier=yes infantry (E1, E2,
            // INIT) are all foot units, so stock rules cannot reach this.
            let exitTile = this.findExitTile(context, units[0]);
            if (!exitTile && force) {
                const { width, height } = building.art.foundation;
                exitTile = context.map.tiles.getByMapCoords(building.tile.rx + width - 1, building.tile.ry + height - 1);
            }
            // Retail @0x457DE0 walks Occupants (+0x688) from Count-1 (+0x694)
            // down to 0, so the last man in is the first man out (SPEC-GAR-16).
            while (units.length) {
                const unit = units.pop()!;
                if (exitTile) {
                    context.unlimboObject(unit, exitTile);
                    unit.unitOrderTrait.addTask(new ScatterTask(context));
                }
                else {
                    context.destroyObject(unit, { player: unit.owner });
                }
            }
            this.firingOccupantIndex = 0;
            if (building.isSpawned === false) return;
            const oldOwner = building.owner;
            // Only captured civilian structures revert to neutral when
            // emptied; player-built garrisonables (Bio Reactor, bunkers)
            // stay owned.
            if (!building.isDestroyed && building.rules.techLevel === -1) {
                const civilian = context.getCivilianPlayer();
                if (civilian) {
                    // Retail ProcessStructureAbandoned 0x458200 (c:75056-75066): an emptied garrison whose owner is not
                    // Civilian raises event 15 at its cell for that owner, before the house reverts.
                    if (oldOwner !== civilian) {
                        context.traits.get(RadarTrait).addEventForPlayer(RadarEventType.GarrisonAbandoned, oldOwner, building.tile, context, true);
                    }
                    context.changeObjectOwner(building, civilian);
                }
            }
            if (!building.isDestroyed) {
                this.updateOccupantWeapons(context);
            }
            context.events.dispatch(new BuildingEvacuateEvent(building, oldOwner));
        }
    }
}
