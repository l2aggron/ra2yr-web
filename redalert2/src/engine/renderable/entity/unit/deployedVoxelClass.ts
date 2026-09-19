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
export function getUnloadingClassImageName(objectRules: { unloadingClass: string }, rules: RulesLookup): string | undefined {
    if (!objectRules.unloadingClass) {
        return undefined;
    }
    if (!rules.hasObject(objectRules.unloadingClass, ObjectType.ObjectType.Vehicle)) {
        return undefined;
    }
    return rules.getObject(objectRules.unloadingClass, ObjectType.ObjectType.Vehicle).imageName.toLowerCase();
}
