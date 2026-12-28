import { ObjectType } from "@/engine/type/ObjectType";
import { Building } from "@/game/gameobject/Building";
import { Terrain } from "@/game/gameobject/Terrain";
import { Overlay } from "@/game/gameobject/Overlay";
import { Smudge } from "@/game/gameobject/Smudge";
import { Infantry } from "@/game/gameobject/Infantry";
import { Vehicle } from "@/game/gameobject/Vehicle";
import { Aircraft } from "@/game/gameobject/Aircraft";
import { ObjectArt } from "@/game/art/ObjectArt";
import { IniSection } from "@/data/IniSection";
import { UnitOrderTrait } from "@/game/gameobject/trait/UnitOrderTrait";
import { ObjectPosition } from "@/game/gameobject/ObjectPosition";
import { AttackTrait } from "@/game/gameobject/trait/AttackTrait";
import { GattlingTrait } from "@/game/gameobject/trait/GattlingTrait";
import { AutoCrushTrait } from "@/game/gameobject/trait/AutoCrushTrait";
import { Projectile } from "@/game/gameobject/Projectile";
import { DeployerTrait } from "@/game/gameobject/trait/DeployerTrait";
import { HealthTrait } from "@/game/gameobject/trait/HealthTrait";
import { BridgeTrait } from "@/game/gameobject/trait/BridgeTrait";
import { BridgeOverlayTypes, OverlayBridgeType } from "@/game/map/BridgeOverlayTypes";
import { OreOverlayTypes } from "@/game/map/OreOverlayTypes";
import { OverlayTibType } from "@/engine/type/OverlayTibType";
import { TiberiumTrait } from "@/game/gameobject/trait/TiberiumTrait";
import { TiberiumTreeTrait } from "@/game/gameobject/trait/TiberiumTreeTrait";
import { AutoRepairTrait } from "@/game/gameobject/trait/AutoRepairTrait";
import { VeteranTrait } from "@/game/gameobject/trait/VeteranTrait";
import { ArmedTrait } from "@/game/gameobject/trait/ArmedTrait";
import { SelfHealingTrait } from "@/game/gameobject/trait/SelfHealingTrait";
import { AmmoTrait } from "@/game/gameobject/trait/AmmoTrait";
import { DisguiseTrait } from "@/game/gameobject/trait/DisguiseTrait";
import { InvulnerableTrait } from "@/game/gameobject/trait/InvulnerableTrait";
import { WarpedOutTrait } from "@/game/gameobject/trait/WarpedOutTrait";
import { TntChargeTrait } from "@/game/gameobject/trait/TntChargeTrait";
import { MindControllableTrait } from "@/game/gameobject/trait/MindControllableTrait";
import { MagnetizedTrait } from "@/game/gameobject/trait/MagnetizedTrait";
import { MindControllerTrait } from "@/game/gameobject/trait/MindControllerTrait";
import { BerserkTrait } from "@/game/gameobject/trait/BerserkTrait";
import { RobotControlTrait } from "@/game/gameobject/trait/RobotControlTrait";
import { TemporalTrait } from "@/game/gameobject/trait/TemporalTrait";
import { DrainTrait } from "@/game/gameobject/trait/DrainTrait";
import { DrainableTrait } from "@/game/gameobject/trait/DrainableTrait";
import { CloakableTrait } from "@/game/gameobject/trait/CloakableTrait";
import { AirSpawnTrait } from "@/game/gameobject/trait/AirSpawnTrait";
import { AirstrikeTrait } from "@/game/gameobject/trait/AirstrikeTrait";
import { SpawnDebrisTrait } from "@/game/gameobject/trait/SpawnDebrisTrait";
import { Debris } from "@/game/gameobject/Debris";
import { DebrisRules } from "@/game/rules/DebrisRules";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { SensorsTrait } from "@/game/gameobject/trait/SensorsTrait";
import { resolveDeployingAnimArt } from "@/game/art/animDuration";
export class ObjectFactory {
    private tiles: any;
    private tileOccupation: any;
    private bridges: any;
    private nextObjectId: any;
    constructor(tiles: any, tileOccupation: any, bridges: any, nextObjectId: any) {
        this.tiles = tiles;
        this.tileOccupation = tileOccupation;
        this.bridges = bridges;
        this.nextObjectId = nextObjectId;
    }
    create(objectType: any, name: string, rulesIni: any, artIni: any): any {
        let rules: any;
        let art: any;
        if (objectType === ObjectType.Debris) {
            if (rulesIni.hasObject(name, ObjectType.VoxelAnim)) {
                art = artIni.getObject(name, ObjectType.VoxelAnim);
                rules = rulesIni.getObject(name, ObjectType.VoxelAnim);
            }
            else {
                art = artIni.getAnimation(name);
                rules = new DebrisRules(ObjectType.Debris, artIni.getIni().getOrCreateSection(name));
            }
        }
        else {
            if (objectType === ObjectType.Projectile) {
                rules = rulesIni.getProjectile(name);
                if (rules.inviso) {
                    art = new ObjectArt(ObjectType.Projectile, rules, new IniSection(name));
                }
                else {
                    art = artIni.getProjectile(name);
                }
            }
            else {
                rules = rulesIni.getObject(name, objectType);
                art = artIni.getObject(name, objectType);
            }
        }
        let gameObject: any;
        switch (objectType) {
            case ObjectType.Building:
                gameObject = Building.factory(name, rules, rulesIni, art, this.tiles, this.bridges);
                break;
            case ObjectType.Infantry:
                gameObject = Infantry.factory(name, rules, art, this.tileOccupation);
                break;
            case ObjectType.Vehicle:
                gameObject = Vehicle.factory(name, rules, art, rulesIni, this.tileOccupation);
                break;
            case ObjectType.Aircraft:
                gameObject = Aircraft.factory(name, rules, art, rulesIni, this.tileOccupation);
                break;
            case ObjectType.Terrain:
                gameObject = Terrain.factory(name, rules, art);
                break;
            case ObjectType.Overlay:
                gameObject = Overlay.factory(name, rules, art);
                break;
            case ObjectType.Smudge:
                gameObject = Smudge.factory(name, rules, art);
                break;
            case ObjectType.Projectile:
                gameObject = Projectile.factory(name, rules, art, this.tileOccupation);
                break;
            case ObjectType.Debris:
                gameObject = Debris.factory(name, rules, art, this.tileOccupation);
                break;
            default:
                throw new Error("Not implemented");
        }
        gameObject.id = this.nextObjectId.value++;
        gameObject.position = new ObjectPosition(this.tiles, this.tileOccupation);
        if (gameObject.isUnit()) {
            gameObject.position.subCell = 0;
        }
        else if (gameObject.isBuilding()) {
            gameObject.position.setCenterOffset(gameObject.getFoundationCenterOffset());
        }
        if (gameObject.isTechno()) {
            if (gameObject.rules.primary ||
                gameObject.rules.secondary ||
                gameObject.rules.weaponCount ||
                gameObject.rules.explodes) {
                gameObject.armedTrait = new ArmedTrait(gameObject, rulesIni);
                gameObject.traits.add(gameObject.armedTrait);
            }
            if (gameObject.rules.ammo !== -1) {
                const initialAmmo = gameObject.rules.initialAmmo;
                gameObject.ammoTrait = new AmmoTrait(gameObject.rules.ammo, initialAmmo !== -1 ? initialAmmo : undefined);
                gameObject.traits.add(gameObject.ammoTrait);
            }
            // Check power after orders move the unit, before the hover spring.
            if (gameObject.rules.poweredUnit && gameObject.isUnit()) {
                gameObject.robotControlTrait = new RobotControlTrait(gameObject);
                gameObject.traits.addToFront(gameObject.robotControlTrait);
            }
            gameObject.unitOrderTrait = new UnitOrderTrait(gameObject);
            gameObject.traits.addToFront(gameObject.unitOrderTrait);
            if (gameObject.primaryWeapon || gameObject.secondaryWeapon) {
                gameObject.attackTrait = new AttackTrait(this.tiles, this.tileOccupation);
                gameObject.traits.add(gameObject.attackTrait);
                if (gameObject.rules.isGattling) {
                    gameObject.traits.add(new GattlingTrait());
                }
            }
            // Retail's auto-crush lives in UnitClass::ReceiveDamage (0x737C90),
            // so every vehicle carries it: the CRUSHER veteran ability can make
            // a Crusher=no type a crusher later. AttackTrait, added above,
            // hears the hit first and shoots the attacker on the move.
            if (gameObject.isVehicle()) {
                gameObject.traits.add(new AutoCrushTrait());
            }
            if ((gameObject.isInfantry() || gameObject.isVehicle()) &&
                (gameObject.rules.deployer || gameObject.rules.isSimpleDeployer)) {
                gameObject.art.deployingAnim = resolveDeployingAnimArt(gameObject.rules.deployingAnim, artIni);
                gameObject.deployerTrait = new DeployerTrait(gameObject);
                gameObject.traits.add(gameObject.deployerTrait);
            }
            if ((gameObject.isInfantry() || gameObject.isVehicle()) && gameObject.rules.canDisguise) {
                gameObject.disguiseTrait = new DisguiseTrait();
                gameObject.traits.add(gameObject.disguiseTrait);
            }
            if (gameObject.rules.cloakable) {
                gameObject.cloakableTrait = new CloakableTrait(gameObject, rulesIni.general.cloakDelay, rulesIni.general.cloakingStages, true);
                gameObject.traits.add(gameObject.cloakableTrait);
            }
            if (gameObject.rules.sensors) {
                gameObject.sensorsTrait = new SensorsTrait();
                gameObject.traits.add(gameObject.sensorsTrait);
            }
            gameObject.autoRepairTrait = new AutoRepairTrait(!gameObject.isBuilding());
            gameObject.traits.add(gameObject.autoRepairTrait);
            if (gameObject.rules.trainable) {
                gameObject.veteranTrait = new VeteranTrait(gameObject, rulesIni.general.veteran);
                gameObject.traits.add(gameObject.veteranTrait);
            }
            if (gameObject.rules.selfHealing) {
                gameObject.traits.add(new SelfHealingTrait());
            }
            gameObject.invulnerableTrait = new InvulnerableTrait();
            gameObject.traits.add(gameObject.invulnerableTrait);
            gameObject.warpedOutTrait = new WarpedOutTrait(gameObject);
            gameObject.traits.add(gameObject.warpedOutTrait);
            gameObject.temporalTrait = new TemporalTrait(gameObject);
            gameObject.traits.add(gameObject.temporalTrait);
            if (gameObject.rules.bombable) {
                gameObject.tntChargeTrait = new TntChargeTrait();
                gameObject.traits.add(gameObject.tntChargeTrait);
            }
            // Retail has no class gate here: CaptureManager::CanCapture
            // 0x471C90 reads ImmuneToPsionics and nothing about WhatAmI, and
            // BuildingTypeClass::ConstructFull 0x45E4AC just defaults the flag
            // to yes for buildings. The 40 structures that write
            // ImmuneToPsionics=no - every side's ConYard, power plant, refinery,
            // barracks, war factory, lab, depot, shipyard, radar and base
            // defences - are takeable, and the warhead's Verses decides who can
            // take them (Projectile's mind-control branch).
            if (!gameObject.rules.immuneToPsionics) {
                gameObject.mindControllableTrait = new MindControllableTrait(gameObject);
                gameObject.traits.add(gameObject.mindControllableTrait);
            }
            // Retail's IsLocomotor capture is WhatAmI() == Unit or Aircraft
            // (BulletClass::Detonate 0x4690B0). Vehicles already had the trait;
            // aircraft were the missing half (SPEC-MAG-54).
            if (gameObject.isVehicle() || gameObject.isAircraft()) {
                gameObject.magnetizedTrait = new MagnetizedTrait();
                gameObject.traits.add(gameObject.magnetizedTrait);
            }
            // The Psychedelic branch of TechnoClass::ReceiveDamage 0x701900
            // excludes exactly one class - Building - so aircraft go berserk
            // too. Allies and ImmuneToPsionics targets are exempted at the
            // detonation site, not here, because both are per-shot decisions.
            if (!gameObject.isBuilding()) {
                gameObject.berserkTrait = new BerserkTrait(gameObject);
                gameObject.traits.add(gameObject.berserkTrait);
            }
            const weapons = [gameObject.primaryWeapon, gameObject.secondaryWeapon];
            const mindControlWeapon = weapons.find(weapon => weapon?.warhead.rules.mindControl);
            if (mindControlWeapon) {
                // Retail TechnoClass type init @0x6F3F40 builds the manager from
                // the weapon itself: capacity = the weapon's Damage, and
                // InfiniteMindControl decides whether that capacity binds at all.
                // Stock: MultipleMindControlTank 3 + infinite (Mastermind, no
                // limit, overloads), MultipleMindControlTower 3 finite (Psychic
                // Tower, refuses a fourth and never overloads), MindControl and
                // SuperMindControl 1 (Yuri clones swap their victim).
                const capacity = Math.max(1, mindControlWeapon.rules.damage);
                gameObject.mindControllerTrait = new MindControllerTrait(gameObject, capacity, mindControlWeapon.rules.infiniteMindControl);
                gameObject.traits.add(gameObject.mindControllerTrait);
            }
            if (weapons.some(weapon => weapon?.rules.drainWeapon)) {
                gameObject.drainTrait = new DrainTrait(gameObject);
                gameObject.traits.add(gameObject.drainTrait);
            }
            if (gameObject.rules.drainable && gameObject.isBuilding()) {
                gameObject.drainableTrait = new DrainableTrait(gameObject);
                gameObject.traits.add(gameObject.drainableTrait);
            }
            if (gameObject.rules.airstrikeTeamType &&
                weapons.some(weapon => weapon?.warhead.rules.airstrike)) {
                gameObject.airstrikeTrait = new AirstrikeTrait();
                gameObject.traits.add(gameObject.airstrikeTrait);
            }
            if (gameObject.rules.spawns) {
                gameObject.airSpawnTrait = new AirSpawnTrait();
                gameObject.traits.add(gameObject.airSpawnTrait);
            }
            if (gameObject.rules.maxDebris) {
                gameObject.traits.add(new SpawnDebrisTrait());
            }
        }
        if (gameObject.isTechno() || gameObject.isOverlay() || gameObject.isTerrain()) {
            const isBridgeOverlay = gameObject.isOverlay() &&
                BridgeOverlayTypes.isBridge(rulesIni.getOverlayId(gameObject.name));
            let strength = gameObject.rules.strength;
            if (!strength && gameObject.isTerrain()) {
                strength = rulesIni.general.treeStrength;
            }
            if (isBridgeOverlay) {
                strength = rulesIni.combatDamage.bridgeStrength;
            }
            const hitPointsRaw = strength;
            let hitPoints = typeof hitPointsRaw === "number" && Number.isFinite(hitPointsRaw)
                ? Math.floor(hitPointsRaw)
                : 0;
            if (hitPoints <= 0) {
                hitPoints = 1;
            }
            if (hitPoints || gameObject.isTechno()) {
                gameObject.healthTrait = new HealthTrait(hitPoints, gameObject, rulesIni.audioVisual.conditionYellow, rulesIni.audioVisual.conditionRed);
                gameObject.traits.add(gameObject.healthTrait);
            }
            if (gameObject.isOverlay() && isBridgeOverlay) {
                gameObject.bridgeTrait = new BridgeTrait(this.bridges);
                gameObject.traits.add(gameObject.bridgeTrait);
                if (BridgeOverlayTypes.getOverlayBridgeType(rulesIni.getOverlayId(gameObject.name)) === OverlayBridgeType.Concrete) {
                    gameObject.traits.add(new SpawnDebrisTrait());
                }
            }
        }
        if (gameObject.isOverlay() &&
            OreOverlayTypes.getOverlayTibType(rulesIni.getOverlayId(gameObject.name)) !== OverlayTibType.NotSpecial) {
            gameObject.traits.add(new TiberiumTrait(gameObject));
        }
        if (gameObject.isTerrain() && gameObject.rules.spawnsTiberium) {
            gameObject.traits.add(new TiberiumTreeTrait(gameObject.rules));
        }
        gameObject.cachedTraits.tick.push(...gameObject.traits.filter(NotifyTick));
        return gameObject;
    }
}
