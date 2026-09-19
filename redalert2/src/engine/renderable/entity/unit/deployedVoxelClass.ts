import * as ObjectType from "@/engine/type/ObjectType";

interface DeployableGameObject {
    deployerTrait?: {
        isDeployed(): boolean;
    };
}

interface RulesLookup {
    hasObject(name: string, type: ObjectType.ObjectType): boolean;
    getObject(name: string, type: ObjectType.ObjectType): { imageName: string };
}

/**
 * Retail draws a deployed simple deployer (e.g. the Siege Chopper [SCHP] ->
 * [SCHD]) using its UnloadingClass entry's body and turret voxels instead of
 * its own — the same UnloadingClass key harvesters use for their "full"
 * model. Returns the lowercased image name to build voxel filenames from, or
 * undefined if the vehicle's own image should be used.
 */
export function getDeployedVoxelImageName(gameObject: DeployableGameObject, objectRules: { unloadingClass: string }, rules: RulesLookup): string | undefined {
    if (!gameObject.deployerTrait?.isDeployed() || !objectRules.unloadingClass) {
        return undefined;
    }
    if (!rules.hasObject(objectRules.unloadingClass, ObjectType.ObjectType.Vehicle)) {
        return undefined;
    }
    return rules.getObject(objectRules.unloadingClass, ObjectType.ObjectType.Vehicle).imageName.toLowerCase();
}
