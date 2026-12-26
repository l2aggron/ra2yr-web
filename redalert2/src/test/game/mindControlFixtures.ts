// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { Warhead } from '@/game/Warhead';
import { Projectile } from '@/game/gameobject/Projectile';
import { WeaponType } from '@/game/WeaponType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { LandType } from '@/game/type/LandType';

// rulesmd.ini:27116 - [Controller] is 0 % against Wood, Steel and Concrete (the
// three building armours); [ControllerBuilding] is 100 % across all eleven.
// [Controller] is the warhead of [MindControl] (Yuri clone) and
// [MultipleMindControlTower] (Psychic Tower); [ControllerBuilding] is used by
// exactly one weapon, [SuperMindControl], on exactly one object, YURIPR.
const WARHEADS = `[Controller];Mind control warhead.  Will skip normal damage like EMP did
Verses=100%,100%,100%,100%,100%,100%,0%,0%,0%,100%,100%
MindControl=yes
AnimList=YURICNTL

[ControllerBuilding];Mind control warhead.  Will skip normal damage like EMP did
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
MindControl=yes
AnimList=YURICNTL
`;

export function technoRules(type: ObjectType, ini: string, name: string): TechnoRules {
    return new TechnoRules(type, new IniFile(ini).getSection(name) as any, 0, {} as any);
}

export function warhead(name: string): Warhead {
    return new Warhead(new WarheadRules(new IniFile(WARHEADS).getSection(name) as any));
}

const fakeTile = { rx: 0, ry: 0, z: 0, rampType: 0, landType: LandType.Clear, onBridgeLandType: undefined };

/**
 * A building stand-in carrying the traits ObjectFactory would attach for these
 * rules: MindControllableTrait exactly when the type is not ImmuneToPsionics.
 */
export function fakeBuilding(rules: TechnoRules, owner: any, buildStatus = BuildStatus.Ready) {
    const building: any = {
        name: rules.name,
        rules,
        owner,
        buildStatus,
        limboData: undefined,
        isSpawned: true,
        isDisposed: false,
        isDestroyed: false,
        isCrashing: false,
        tile: fakeTile,
        healthTrait: { health: 100 },
        warpedOutTrait: { isInvulnerable: () => false, isActive: () => false },
        invulnerableTrait: { isActive: () => false },
        moveTrait: { reservedPathNodes: [] },
        crateBonuses: { armor: 1 },
        zone: ZoneType.Ground,
        onBridge: false,
        isTechno: () => true,
        isBuilding: () => true,
        isInfantry: () => false,
        isVehicle: () => false,
        isAircraft: () => false,
        isUnit: () => false,
        isOverlay: () => false,
        isTerrain: () => false,
        isSmudge: () => false,
    };
    if (!rules.immuneToPsionics) {
        building.mindControllableTrait = new MindControllableTrait(building);
    }
    return building;
}

export function fakeController(owner: any) {
    const controller: any = { name: 'YURIPR', owner, isDestroyed: false, isVehicle: () => false };
    controller.mindControllerTrait = new MindControllerTrait(controller, 1, false);
    return controller;
}

/** A world stand-in whose changeObjectOwner really moves the object. */
export function fakeWorld() {
    return {
        events: { dispatch: (_event: any): void => {} },
        changeObjectOwner: (obj: any, newOwner: any) => { obj.owner = newOwner; },
        destroyObject: () => undefined,
        rules: { general: { prism: { type: 'GAPRIS' } } },
        map: { tileOccupation: { getBridgeOnTile: () => undefined }, tiles: {}, mapBounds: {} },
        alliances: { areAllied: () => false },
    };
}

/**
 * Fire a mind-control warhead at a target through the real
 * Projectile.detonate, so the retail CanCapture / GetFireError gate is what
 * decides, not the test.
 */
export function fireAt(target: any, warheadName: 'Controller' | 'ControllerBuilding', controller: any, game: any) {
    const projectile: any = Object.create(Projectile.prototype);
    projectile.rules = { shrapnelCount: 0, shrapnelWeapon: undefined };
    projectile.fromObject = controller;
    projectile.fromPlayer = controller.owner;
    projectile.fromWeapon = {
        type: WeaponType.Primary,
        // Weapon.damage is the per-shot base the projectile reads (garrison multiplier site).
        get damage() { return this.rules.damage; },
        rules: { rof: 200, damage: 1, limboLaunch: false },
        warhead: warhead(warheadName),
    };
    projectile.baseDamageMultiplier = 1;
    projectile.veteranDamageMult = 1;
    projectile.position = { worldPosition: { x: 0, y: 0, z: 0 }, tileElevation: 0, tile: fakeTile };
    Object.defineProperty(projectile, 'tile', { get: () => fakeTile });
    Object.defineProperty(projectile, 'tileElevation', { get: () => 0 });
    projectile.collisionHelper = { computeDetonationZone: () => ZoneType.Ground };
    projectile.target = { obj: target, tile: fakeTile };
    projectile.detonate(game);
}
