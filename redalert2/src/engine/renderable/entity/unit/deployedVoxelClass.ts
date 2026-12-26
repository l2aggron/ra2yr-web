import * as ObjectType from "@/engine/type/ObjectType";

interface RulesLookup {
    hasObject(name: string, type: ObjectType.ObjectType): boolean;
    getObject(name: string, type: ObjectType.ObjectType): { imageName: string };
}

/**
 * Retail draws a deployed simple deployer (e.g. the Siege Chopper [SCHP] ->
 * [SCHD]) using its UnloadingClass entry's body and turret voxels instead of
 * its own — the same UnloadingClass key harvesters use for their "full"
 * model. Returns the lowercased image name to build the alternate ("deployed")
 * voxel filenames from, or undefined if the object has no usable
 * UnloadingClass. Vehicle builds this alongside the object's own voxels and
 * toggles visibility every tick, since a deploy can start or end mid-game.
 */
interface ArtLookup {
    getObject(name: string, type: ObjectType.ObjectType): { turretOffset?: number; shadowIndex?: number };
}

export interface DeployedVoxelClass {
    /** Lowercased image name to build the deployed body/turret/barrel filenames from. */
    imageName: string;
    /** The DEPLOYED art entry's own TurretOffset, not the deployer's. */
    turretOffset?: number;
    shadowIndex?: number;
}

/**
 * The single predicate deciding whether an object draws a deployed voxel set,
 * shared by Vehicle (which builds it) and GameLoader (which preloads it) so
 * the two cannot drift apart. Retail only ever swaps art for an
 * `IsSimpleDeployer` vehicle: `Deployer=yes` on a vehicle is inert code
 * (UnitClass::Deploy @0x739AC0 reads IsSimpleDeployer alone), so such a
 * vehicle gets no deployed set even if it declares an UnloadingClass.
 */
export function getDeployedVoxelClass(objectRules: { unloadingClass: string; isSimpleDeployer?: boolean }, rules: RulesLookup, art?: ArtLookup): DeployedVoxelClass | undefined {
    if (!objectRules.isSimpleDeployer) {
        return undefined;
    }
    const imageName = getUnloadingClassImageName(objectRules, rules);
    if (!imageName) {
        return undefined;
    }
    const entry = art?.getObject(objectRules.unloadingClass, ObjectType.ObjectType.Vehicle);
    return {
        imageName,
        turretOffset: entry?.turretOffset,
        shadowIndex: entry?.shadowIndex,
    };
}

export function getUnloadingClassImageName(objectRules: { unloadingClass: string }, rules: RulesLookup): string | undefined {
    if (!objectRules.unloadingClass) {
        return undefined;
    }
    if (!rules.hasObject(objectRules.unloadingClass, ObjectType.ObjectType.Vehicle)) {
        return undefined;
    }
    return rules.getObject(objectRules.unloadingClass, ObjectType.ObjectType.Vehicle).imageName.toLowerCase();
}
