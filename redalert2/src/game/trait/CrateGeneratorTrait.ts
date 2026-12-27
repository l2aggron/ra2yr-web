import { ObjectType } from "@/engine/type/ObjectType";
import { Coords } from "@/game/Coords";
import { CratePickupEvent } from "@/game/event/CratePickupEvent";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { OBS_COUNTRY_ID } from "@/game/gameopts/constants";
import { GameSpeed } from "@/game/GameSpeed";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { cratePowerups, cratePowerupType, PowerupType } from "@/game/type/PowerupType";
import { SpeedType } from "@/game/type/SpeedType";
import { NotifyTick } from "@/game/trait/interface/NotifyTick";
import { SuperWeaponType } from "@/game/type/SuperWeaponType";
import { CloakableTrait } from "@/game/gameobject/trait/CloakableTrait";
import { Warhead } from "@/game/Warhead";
import { CollisionType } from "@/game/gameobject/unit/CollisionType";
import { countsAsShortGameBuilding } from "@/game/houseTracking";
import { LandType } from "@/game/type/LandType";
import { GameMath } from "@/game/math/GameMath";
import { OreOverlayTypes } from "@/game/map/OreOverlayTypes";
import { OreSpread } from "@/game/map/OreSpread";
import { OverlayTibType } from "@/engine/type/OverlayTibType";
import { TiberiumTrait } from "@/game/gameobject/trait/TiberiumTrait";
import { Vector2 } from "@/game/math/Vector2";
import { Box2 } from "@/game/math/Box2";
import { fnv32a, pushHashDouble } from '@/util/math';
import { ADJACENT_CELLS } from "@/game/gameobject/unit/ScatterPositionHelper";
interface CrateInfo {
    obj: any;
    powerup: any;
    ticksLeft: number;
}
export class CrateGeneratorTrait implements NotifyTick {
    private randomCrateSpawn: boolean;
    private crates: CrateInfo[] = [];
    private availEdgeTiles: any[] = [];
    private allTiles: any[] = [];
    private mapEdgeIsWater: boolean = false;
    private minCrates: number = 0;
    constructor(randomCrateSpawn: boolean) {
        this.randomCrateSpawn = randomCrateSpawn;
        this.crates = [];
        this.availEdgeTiles = [];
        this.allTiles = [];
    }
    init(gameState: any): void {
        const mapSize = gameState.map.tiles.getMapSize();
        const tiles = gameState.map.tiles;
        const edgeTiles: any[] = [];
        let landEdgeCount = 0;
        for (let x = 0; x < mapSize.width; ++x) {
            let firstTile: any = null;
            let lastTile: any = null;
            let hasWaterStart = false;
            let hasWaterEnd = false;
            for (let y = 0; y < mapSize.height; ++y) {
                const tile = tiles.getByMapCoords(x, y);
                if (tile && this.canPlaceCrateOnTile(gameState, tile)) {
                    const isWater = gameState.map.getTileZone(tile) === ZoneType.Water;
                    if (!firstTile) {
                        if (isWater) {
                            hasWaterStart = hasWaterEnd = true;
                        }
                        else {
                            firstTile = lastTile = tile;
                        }
                    }
                    else {
                        if (!isWater) {
                            lastTile = tile;
                        }
                        hasWaterEnd = isWater;
                    }
                }
                else if (firstTile && !tile)
                    break;
            }
            if (firstTile) {
                edgeTiles.push(firstTile);
                if (lastTile && lastTile !== firstTile) {
                    edgeTiles.push(lastTile);
                }
                if (!hasWaterStart && !hasWaterEnd) {
                    landEdgeCount++;
                }
            }
        }
        this.availEdgeTiles = edgeTiles;
        this.allTiles = tiles.getAll();
        this.mapEdgeIsWater = landEdgeCount === 0;
        this.minCrates = gameState.rules.crateRules.crateMinimum *
            gameState.gameOpts.humanPlayers.filter((player: any) => player.countryId !== OBS_COUNTRY_ID).length;
    }
    [NotifyTick.onTick](gameState: any): void {
        if (!this.randomCrateSpawn || gameState.isCampaign) return;
        const expired = this.crates.filter(crate => --crate.ticksLeft <= 0);
        if (expired.length) {
            this.crates = this.crates.filter(crate => crate.ticksLeft > 0);
            for (const crate of expired) {
                gameState.unspawnObject(crate.obj);
                crate.obj.dispose();
                this.spawnCrateAtRandom(this.allTiles, gameState);
            }
        }
        while (this.crates.length < this.minCrates) {
            if (!this.spawnCrateAtRandom(this.allTiles, gameState)) break;
        }
    }
    spawnCrateAtRandom(tiles: any[], gameState: any): boolean {
        const spawnTile = this.chooseSpawnTile(tiles, gameState);
        if (spawnTile) {
            return this.spawnRandomCrateAt(spawnTile, gameState);
        }
        return false;
    }
    spawnRandomCrateAt(tile: any, gameState: any): boolean {
        if (this.canPlaceCrateOnTile(gameState, tile)) {
            const isWater = gameState.map.getTileZone(tile, true) === ZoneType.Water;
            const powerup = this.choosePowerup(isWater, gameState.rules.powerups.powerups, gameState);
            if (powerup) {
                return !!this.spawnCrateAt(tile, powerup, gameState);
            }
        }
        return false;
    }
    spawnCrateAt(tile: any, powerup: any, gameState: any): any {
        if (this.canPlaceCrateOnTile(gameState, tile)) {
            const isWater = gameState.map.getTileZone(tile, true) === ZoneType.Water;
            const crateRules = gameState.rules.crateRules;
            const crateImage = isWater ? crateRules.waterCrateImg : crateRules.crateImg;
            const crateObject = gameState.createObject(ObjectType.Overlay, crateImage);
            crateObject.overlayId = gameState.rules.getOverlayId(crateImage);
            crateObject.value = 0;
            gameState.spawnObject(crateObject, tile);
            const ticksLeft = 60 * crateRules.crateRegen * GameSpeed.BASE_TICKS_PER_SECOND *
                (0.5 + 1.5 * gameState.generateRandom());
            this.crates.push({
                obj: crateObject,
                powerup: powerup,
                ticksLeft: ticksLeft
            });
            return crateObject;
        }
        return null;
    }
    chooseSpawnTile(tiles: any[], gameState: any): any {
        let tilesToUse = tiles;
        if (gameState.generateRandom() < (this.mapEdgeIsWater ? 1 / 3 : 2 / 3) && this.availEdgeTiles.length) {
            tilesToUse = this.availEdgeTiles;
        }
        for (let attempt = 0; attempt < 1000 && tilesToUse.length; attempt++) {
            const origin = tilesToUse[gameState.generateRandomInt(0, tilesToUse.length - 1)];
            const tile = this.findCrateTile(gameState, origin);
            if (tile && this.canPlaceCrateOnTile(gameState, tile)) return tile;
            tilesToUse = tiles;
        }
        return null;
    }
    canPlaceCrateOnTile(gameState: any, tile: any): boolean {
        return gameState.map.mapBounds.isWithinBounds(tile) &&
            !gameState.map.getGroundObjectsOnTile(tile).some((obj: any) => obj.isOverlay());
    }
    findCrateTile(gameState: any, origin: any): any {
        const map = gameState.map;
        const speed = map.getTileZone(origin, true) === ZoneType.Water ? SpeedType.Float : SpeedType.Track;
        // ceiling: use MagnetizedTrait and ParasiteableTrait's 32 rings until NearByLocation's limit is read.
        return new RadialTileFinder(map.tiles, map.mapBounds, origin, { width: 1, height: 1 }, 0, 32,
            tile => map.getGroundObjectsOnTile(tile).every((obj: any) => obj.isSmudge() || obj.isOverlay()) &&
                map.terrain.getPassableSpeed(tile, speed, false, false) > 0).getNextTile();
    }
    choosePowerup(isWater: boolean, powerups: any[], gameState: any): any {
        const availablePowerups = isWater ?
            powerups.filter(p => p.waterAllowed) :
            powerups;
        if (!availablePowerups.length) {
            return null;
        }
        const totalShares = availablePowerups.reduce((sum, powerup) => sum + powerup.probShares, 0);
        if (totalShares <= 0) return null;
        const randomValue = gameState.generateRandomInt(0, totalShares - 1);
        let currentSum = 0;
        for (const powerup of availablePowerups) {
            currentSum += powerup.probShares;
            if (randomValue < currentSum) {
                return powerup;
            }
        }
        return null;
    }
    private mapCrateType(crate: any, gameState: any): PowerupType | undefined {
        let type = cratePowerups[crate.value];
        if (gameState?.isCampaign && crate.value === 0) {
            const rules = gameState.rules.crateRules;
            // Retail checks all three images in order, including when they coincide.
            if (crate.name === rules.crateImg) type = rules.silverCrate;
            if (crate.name === rules.woodCrateImg) type = rules.woodCrate;
            if (crate.name === rules.waterCrateImg) type = rules.waterCrate;
        }
        return type === undefined ? undefined : cratePowerupType(type);
    }
    private drawMapCrate(gameState: any): PowerupType | undefined {
        const rules = gameState.rules;
        let total = 0;
        const limits = cratePowerups.map(type => {
            const entry = rules.powerups.powerups.find((p: any) => p.type === type);
            total += entry?.probShares ?? 0;
            return total;
        });
        if (total <= 0) return undefined;
        const draw = gameState.generateRandomInt(1, total);
        return cratePowerupType(cratePowerups[limits.findIndex(limit => limit >= draw)]);
    }
    private usesCampaignImage(crate: any, slot: CrateInfo | undefined, gameState: any): boolean {
        // ceiling: old action 108 saves store data: 5000 without solo. Only a save migration could identify them.
        return gameState?.isCampaign && (slot ? slot.powerup.solo : crate.value === 0);
    }
    peekInsideCrate(crateObject: any, gameState?: any): PowerupType | undefined {
        const slot = this.crates.find(crate => crate.obj === crateObject);
        const type = slot && !this.usesCampaignImage(crateObject, slot, gameState)
            ? cratePowerupType(slot.powerup.type) : this.mapCrateType(crateObject, gameState);
        return this.isBarredOnWater(type, crateObject.tile, gameState) ? PowerupType.Money : type;
    }
    /** Retail c:104035: outside a campaign a power-up without the water flag is Money on a water cell. */
    private isBarredOnWater(type: PowerupType | undefined, tile: any, gameState: any): boolean {
        const entry = gameState?.rules.powerups.powerups.find((p: any) => p.type === type);
        return !!entry && !entry.waterAllowed && !gameState.isCampaign &&
            gameState.map.getTileZone(tile, true) === ZoneType.Water;
    }
    pickupCrate(unit: any, crateObject: any, gameState: any): PowerupType | undefined {
        if (!gameState.isCampaign && unit.owner.country?.isPassive()) return undefined;
        if (crateObject.rules.crateTrigger) {
            gameState.triggers.raiseCratePickup(unit);
            // The trigger can also move the picker onto this crate, which takes it in a nested call.
            if (unit.isDestroyed) return undefined;
            if (!crateObject.isSpawned) {
                this.crates = this.crates.filter(crate => crate.obj !== crateObject);
                return undefined;
            }
        }
        const slot = this.crates.find(crate => crate.obj === crateObject);
        const solo = this.usesCampaignImage(crateObject, slot, gameState);
        if (slot) this.crates.splice(this.crates.indexOf(slot), 1);
        let powerup = slot?.powerup;
        if (powerup?.type === PowerupType.Squad && !solo) {
            powerup = gameState.rules.powerups.powerups.find((p: any) => p.type === PowerupType.Money);
        }
        else if (!slot || solo) {
            const type = crateObject.value >= cratePowerups.length
                ? this.drawMapCrate(gameState)
                : this.mapCrateType(crateObject, gameState);
            powerup = gameState.rules.powerups.powerups.find((p: any) => p.type === type);
        }
        const tile = crateObject.tile;
        gameState.unspawnObject(crateObject);
        crateObject.dispose();
        const soloMoney = solo ? gameState.rules.crateRules.soloCrateMoney : undefined;
        const powerupType = this.grantPowerup(unit, powerup, tile, gameState, soloMoney);
        if (powerupType !== undefined) {
            unit.owner.cratesPickedUp++;
            const powerupRule = gameState.rules.powerups.powerups.find((p: any) => p.type === powerupType);
            gameState.events.dispatch(new CratePickupEvent(powerupRule, unit.owner, unit, tile));
        }
        if (this.randomCrateSpawn && !gameState.isCampaign) {
            this.spawnCrateAtRandom(this.allTiles, gameState);
        }
        return powerupType;
    }
    grantPowerup(unit: any, powerup: any, tile: any, gameState: any, soloMoney?: number): PowerupType | undefined {
        const player = unit.owner;
        let success = false;
        if (!player.isCombatant() || !powerup) {
            return undefined;
        }
        // 0x481A00 chooses the replacement before loading the reward data.
        const rules = gameState.rules;
        const entry = (type: PowerupType) => rules.powerups.powerups.find((p: any) => p.type === type);
        let forced = false;
        let vehicles: any[] = [];
        let buildings: any[] = [];
        if (powerup.type === PowerupType.Unit || (!gameState.isCampaign && player.credits > 1500)) {
            vehicles = player.getOwnedObjectsByType(ObjectType.Vehicle, true);
            buildings = [...player.buildings];
            if (!gameState.isCampaign) {
                let count = vehicles.length;
                let hasBuilding = false;
                for (const building of buildings) {
                    if (building.rules.insignificant || building.rules.dontScore) continue;
                    if (countsAsShortGameBuilding(building, rules)) hasBuilding = true;
                    else count++;
                }
                forced = !hasBuilding && player.credits > 1500 &&
                    !vehicles.some(v => rules.general.baseUnit.includes(v.name));
                if (forced) powerup = entry(PowerupType.Unit);
                if (powerup?.type === PowerupType.Unit &&
                    (count > 50 || tile.landType === LandType.Water || tile.landType === LandType.Beach)) {
                    powerup = entry(PowerupType.Money);
                }
            }
        }
        if (this.isBarredOnWater(powerup?.type, tile, gameState)) powerup = entry(PowerupType.Money);
        if (!powerup) return undefined;
        switch (powerup.type) {
            case PowerupType.Unit:
                success = this.grantUnitPowerup(player, tile, gameState, forced, vehicles, buildings);
                break;
            case PowerupType.Money:
                success = this.grantMoneyPowerup(powerup, player, gameState, soloMoney);
                break;
            case PowerupType.HealBase:
                success = this.grantHealBasePowerup(player, gameState);
                break;
            case PowerupType.Reveal:
                gameState.mapShroudTrait.revealMap(player, gameState);
                success = true;
                break;
            case PowerupType.Darkness:
                gameState.mapShroudTrait.resetShroud(player, gameState);
                success = true;
                break;
            case PowerupType.Veteran:
                success = this.grantVeteranPowerup(unit, powerup, tile, gameState);
                break;
            case PowerupType.Armor:
                success = this.grantArmorPowerup(unit, powerup, tile, gameState);
                break;
            case PowerupType.Firepower:
                success = this.grantFirepowerPowerup(unit, powerup, tile, gameState);
                break;
            case PowerupType.Speed:
                success = this.grantSpeedPowerup(unit, powerup, tile, gameState);
                break;
            case PowerupType.Cloak:
                success = this.grantCloakPowerup(unit, tile, gameState);
                break;
            case PowerupType.ICBM:
                success = this.grantICBMPowerup(player, gameState);
                break;
            case PowerupType.Invulnerability:
            case PowerupType.IonStorm:
            case PowerupType.Pod:
                success = true;
                break;
            case PowerupType.Gas:
                this.grantGasPowerup(powerup.data, tile, gameState);
                success = true;
                break;
            case PowerupType.Explosion:
            case PowerupType.Napalm:
                success = this.grantExplosionPowerup(unit, powerup, tile, gameState);
                break;
            case PowerupType.Tiberium:
                success = this.grantTiberiumPowerup(tile, gameState);
                break;
            default:
                console.warn(`Unhandled powerup type "${PowerupType[powerup.type]}"`);
                return undefined;
        }
        if (success) {
            return powerup.type;
        }
        if (gameState.isCampaign && powerup.type !== PowerupType.Unit) return undefined;
        const moneyPowerup = gameState.rules.powerups.powerups.find((p: any) => p.type === PowerupType.Money && p.probShares > 0);
        if (moneyPowerup) {
            // Retail loads the data once, before the switch, so a failed Unit crate draws over the Unit entry's
            // own data (asm:220912-220915, 221458-221491). Stock gives none: 0 to 900.
            const money = powerup.type === PowerupType.Unit ? { ...moneyPowerup, data: powerup.data || 0 } : moneyPowerup;
            this.grantMoneyPowerup(money, player, gameState, soloMoney);
            return PowerupType.Money;
        }
        return undefined;
    }
    private grantUnitPowerup(player: any, tile: any, gameState: any, forced: boolean,
        vehicles: any[], buildings: any[]): boolean {
        const rules = gameState.rules;
        const { baseUnit, harvesterUnit } = rules.general;
        const firstOwned = (names: string[]) => {
            for (const name of names) {
                if (!rules.hasObject(name, ObjectType.Vehicle)) continue;
                const rule = rules.getObject(name, ObjectType.Vehicle);
                if (rule.hasOwner(player.country)) return rule;
            }
        };
        const override = rules.crateRules.unitCrateType;
        let unitRule;
        if (override) {
            if (!rules.hasObject(override, ObjectType.Vehicle)) return false;
            unitRule = rules.getObject(override, ObjectType.Vehicle);
        }
        if (!unitRule && forced) unitRule = firstOwned(baseUnit);
        if (!unitRule && buildings.some(b => rules.ai.buildRefinery.slice(0, 2).includes(b.name)) &&
            !vehicles.some(v => harvesterUnit.slice(0, 2).includes(v.name))) {
            unitRule = firstOwned(harvesterUnit);
        }
        if (!unitRule) {
            const pool = [...rules.vehicleRules.values()].filter(rule =>
                rule.crateGoodie && !(player.isAi && baseUnit.includes(rule.name)));
            if (!pool.length) return false;
            unitRule = pool[gameState.generateRandomInt(0, pool.length - 1)];
        }
        const newUnit = gameState.createUnitForPlayer(unitRule, player);
        const tileFinder = new RadialTileFinder(gameState.map.tiles, gameState.map.mapBounds, tile, { width: 1, height: 1 }, 0, 3, (testTile: any) => gameState.map.terrain.getPassableSpeed(testTile, newUnit.rules.speedType, newUnit.isInfantry(), false) > 0 &&
            !gameState.map.terrain.findObstacles({ tile: testTile, onBridge: undefined }, newUnit).length);
        const spawnTile = tileFinder.getNextTile();
        if (spawnTile) {
            gameState.spawnObject(newUnit, spawnTile);
            return true;
        }
        else {
            player.removeOwnedObject(newUnit);
            newUnit.dispose();
            return false;
        }
    }
    private grantMoneyPowerup(powerup: any, player: any, gameState: any, soloMoney?: number): boolean {
        const amount = soloMoney || gameState.generateRandomInt(Math.trunc(powerup.data), Math.trunc(powerup.data) + 900);
        player.credits = Math.max(0, player.credits + amount);
        return true;
    }
    private grantHealBasePowerup(player: any, gameState: any): boolean {
        for (const obj of player.getOwnedObjects(true)) {
            if (!obj.isDestroyed) {
                obj.healthTrait.healToFull(undefined, gameState);
            }
        }
        return true;
    }
    private grantVeteranPowerup(unit: any, powerup: any, tile: any, gameState: any): boolean {
        if (unit.veteranTrait && !unit.veteranTrait.isMaxLevel()) {
            const promotionLevel = powerup.data;
            for (const target of this.getTechnosInCrateRadius(gameState, tile)) {
                target.veteranTrait?.promote(promotionLevel, gameState);
            }
            return true;
        }
        return false;
    }
    private grantArmorPowerup(unit: any, powerup: any, tile: any, gameState: any): boolean {
        if (unit.crateBonuses.armor === 1) {
            const armorBonus = powerup.data;
            for (const target of this.getTechnosInCrateRadius(gameState, tile)) {
                if (target.crateBonuses.armor === 1) {
                    target.crateBonuses.armor = armorBonus;
                }
            }
            return true;
        }
        return false;
    }
    private grantFirepowerPowerup(unit: any, powerup: any, tile: any, gameState: any): boolean {
        if (unit.crateBonuses.firepower === 1 && (gameState.isCampaign || unit.armedTrait?.getWeapons().length)) {
            const firepowerBonus = powerup.data;
            for (const target of this.getTechnosInCrateRadius(gameState, tile)) {
                if (target.crateBonuses.firepower === 1) {
                    target.crateBonuses.firepower = firepowerBonus;
                }
            }
            return true;
        }
        return false;
    }
    private grantSpeedPowerup(unit: any, powerup: any, tile: any, gameState: any): boolean {
        if (unit.crateBonuses.speed === 1 && (gameState.isCampaign || !unit.isAircraft())) {
            const speedBonus = powerup.data;
            for (const target of this.getTechnosInCrateRadius(gameState, tile)) {
                if (target.isUnit() && !target.isAircraft() && target.crateBonuses.speed === 1) {
                    target.crateBonuses.speed = speedBonus;
                }
            }
            return true;
        }
        return false;
    }
    private grantCloakPowerup(unit: any, tile: any, gameState: any): boolean {
        if (!unit.cloakableTrait) {
            for (const target of this.getTechnosInCrateRadius(gameState, tile)) {
                if (!target.cloakableTrait) {
                    target.cloakableTrait = new CloakableTrait(target, gameState.rules.general.cloakDelay, gameState.rules.general.cloakingStages, true);
                    gameState.addObjectTrait(target, target.cloakableTrait);
                }
            }
            return true;
        }
        return false;
    }
    private grantICBMPowerup(player: any, gameState: any): boolean {
        const icbmRule = [...gameState.rules.superWeaponRules.values()].find((rule: any) => rule.type === SuperWeaponType.MultiMissile);
        if (icbmRule && player.superWeaponsTrait && !player.superWeaponsTrait.has(icbmRule.name)) {
            const superWeapon = gameState.createSuperWeapon(icbmRule.name, player, true);
            superWeapon.isGift = true;
            player.superWeaponsTrait.add(superWeapon);
            return true;
        }
        return false;
    }
    private grantGasPowerup(damage: number, tile: any, gameState: any): void {
        const { rules, map } = gameState;
        if (!rules.getIni().getSection("Gas")) return;
        const warhead = new Warhead(rules.getWarhead("Gas"));
        const detonate = (cell: any) => {
            const center = Coords.tile3dToWorld(cell.rx + 0.5, cell.ry + 0.5, cell.z);
            warhead.detonate(gameState, damage, cell, 0, center, map.getTileZone(cell, true),
                CollisionType.None, gameState.createTarget(undefined, cell), undefined, false, undefined, 0, false, false);
        };
        detonate(tile);
        for (const [dx, dy] of ADJACENT_CELLS) {
            const neighbor = map.tiles.getByMapCoords(tile.rx + dx, tile.ry + dy);
            if (neighbor) detonate(neighbor);
        }
    }
    private crateCenter(tile: any) {
        return Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z);
    }
    private scatter(tile: any, gameState: any, radius: number, snap: boolean) {
        const point = this.crateCenter(tile);
        const distance = gameState.generateRandomInt(0, radius);
        const angle = gameState.generateRandom() * 2 * Math.PI;
        point.x = Math.trunc(point.x + GameMath.cos(angle) * distance);
        point.z = Math.trunc(point.z - GameMath.sin(angle) * distance);
        const cell = gameState.map.tiles.getByMapCoords(Math.floor(point.x / Coords.LEPTONS_PER_TILE),
            Math.floor(point.z / Coords.LEPTONS_PER_TILE));
        if (!cell || !gameState.map.mapBounds.isWithinBounds(cell)) return { cell: tile, point: this.crateCenter(tile) };
        return { cell, point: snap ? this.crateCenter(cell) : point };
    }
    private grantExplosionPowerup(unit: any, powerup: any, tile: any, gameState: any): boolean {
        const napalm = powerup.type === PowerupType.Napalm;
        const { flameDamage, c4Warhead } = gameState.rules.combatDamage;
        const warhead = new Warhead(gameState.rules.getWarhead(napalm ? flameDamage : c4Warhead));
        const midpoint = napalm ? this.crateCenter(tile).add(unit.position.worldPosition).multiplyScalar(0.5) : undefined;
        // Raw ReceiveDamage bypasses the armour calculation. Capture the position before a fatal hit.
        warhead.inflictDamage(powerup.data, unit, undefined, gameState, true);
        for (let i = 0; i < (napalm ? 1 : 5); i++) {
            const { cell, point } = midpoint ? {
                cell: gameState.map.tiles.getByMapCoords(Math.floor(midpoint.x / Coords.LEPTONS_PER_TILE),
                    Math.floor(midpoint.z / Coords.LEPTONS_PER_TILE)) ?? tile, point: midpoint,
            } : this.scatter(tile, gameState, 512, false);
            warhead.detonate(gameState, powerup.data, cell, 0, point, gameState.map.getTileZone(cell, true),
                CollisionType.None, gameState.createTarget(undefined, cell), undefined, false, undefined, 0, false, false);
        }
        return true;
    }
    private grantTiberiumPowerup(tile: any, gameState: any): boolean {
        const kinds = gameState.rules.tiberiumTypes.size;
        if (!kinds) return true;
        const kind = gameState.generateRandomInt(0, kinds - 1);
        // ceiling: OreSpread has four overlay families. Custom kinds beyond them use Riparius.
        const type = [OverlayTibType.Riparius, OverlayTibType.Riparius, OverlayTibType.Vinifera,
            OverlayTibType.Aboreus][kind] ?? OverlayTibType.Riparius;
        const grow = (cell: any) => {
            const existing = gameState.map.getGroundObjectsOnTile(cell)
                .find((obj: any) => obj.isOverlay() && obj.isTiberium());
            if (existing) {
                if (OreOverlayTypes.getOverlayTibType(existing.overlayId) === type) {
                    existing.traits.get(TiberiumTrait).spawnBails(1);
                }
                return;
            }
            if (!TiberiumTrait.canBePlacedOn(cell, gameState.map)) return;
            const id = OreSpread.calculateOverlayId(type, cell);
            if (id === undefined) return;
            const overlay = gameState.createObject(ObjectType.Overlay, gameState.rules.getOverlayName(id));
            overlay.overlayId = id;
            overlay.value = 0; // one bail
            gameState.spawnObject(overlay, cell);
        };
        grow(tile);
        const count = gameState.generateRandomInt(10, 20);
        for (let i = 0; i < count; i++) grow(this.scatter(tile, gameState, 768, true).cell);
        return true;
    }
    private getTechnosInCrateRadius(gameState: any, tile: any): any[] {
        const radius = gameState.rules.crateRules.crateRadius;
        const scale = Coords.LEPTONS_PER_TILE;
        const center = Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z);
        // The tree indexes the foundation corner. Include the largest footprint on either axis.
        let margin = 1;
        for (const name of gameState.rules.buildingRules.keys()) {
            const foundation = gameState.art.getObject(name, ObjectType.Building).foundation;
            margin = Math.max(margin, foundation.width, foundation.height);
        }
        const size = 2 * (radius + margin);
        const box = new Box2().setFromCenterAndSize(new Vector2(tile.rx, tile.ry), new Vector2(size, size));
        return gameState.map.technosByTile.queryRange(box).filter((obj: any) => {
            if (!obj.isSpawned || obj.zone === ZoneType.Air) return false;
            let pos = obj.position.worldPosition;
            if (obj.isBuilding()) {
                const offset = obj.getFoundationCenterOffset();
                pos = { x: obj.tile.rx * scale + offset.x, y: pos.y, z: obj.tile.ry * scale + offset.y };
            }
            // Retail's RoundToInt truncates (control word 0xE7F).
            return Math.trunc(center.distanceTo(pos)) < radius * scale;
        }).sort((a: any, b: any) => a.id - b.id);
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. ticksLeft is 900 x CrateRegen x
     * (0.5 + 1.5 x Random), a fraction, and the powerup data can be one: both go in as doubles.
     * Skipped: availEdgeTiles, allTiles, mapEdgeIsWater and minCrates (worked out from the
     * map and the rules at game start); randomCrateSpawn (a game option).
     */
    getHash(): number {
        const out = [this.crates.length];
        for (const crate of this.crates) {
            out.push(crate.obj?.id ?? -1, crate.powerup?.type ?? -1, crate.powerup?.solo ? 1 : 0);
            pushHashDouble(out, crate.powerup?.data);
            pushHashDouble(out, crate.ticksLeft);
        }
        return fnv32a(out);
    }
    debugGetState(): { crates: Array<{ obj: number; powerupType: number; solo: boolean; powerupData: number | null; ticksLeft: number }> } {
        return {
            crates: this.crates.map((crate) => ({
                obj: crate.obj?.id ?? -1,
                powerupType: crate.powerup?.type ?? -1,
                solo: !!crate.powerup?.solo,
                powerupData: crate.powerup?.data ?? null,
                ticksLeft: crate.ticksLeft,
            })),
        };
    }
}
