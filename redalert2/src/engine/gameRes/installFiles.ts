const base = ["ra2.mix", "language.mix", "multi.mix"];
const expansion = [...base, "ra2md.mix", "langmd.mix", "multimd.mix"];
export const requiredFiles = (classic: boolean): readonly string[] => classic ? base : expansion;
export const witnesses = new Map([
    ["ra2.mix", "local.mix"], ["language.mix", "ra2.csf"],
    ["ra2md.mix", "localmd.mix"], ["langmd.mix", "ra2md.csf"],
]);
export const checksums = new Map([
    ["ra2.mix", ["E7BA3BE", "5DC70844"]],
    ["multi.mix", ["984EFDB6", "3CDB648F"]],
]);

export function missingFiles(names: string[], classic: boolean) {
    const found = new Set(names.map(name => name.toLowerCase()));
    return requiredFiles(classic).filter(name => !found.has(name));
}

export function optionalFile(name: string, classic: boolean) {
    return /^(?:maps\d\d\.mix|[^/\\]+\.mmx|theme\.mix)$/i.test(name)
        || (!classic && /^(?:expandmd01\.mix|mapsmd\d\d\.mix|[^/\\]+\.yro|thememd\.mix)$/i.test(name));
}

export const tauntsDir = "taunts";
export function mediaNames(classic: boolean) {
    return classic
        ? {splashImgFileName: "glsl-ra2.png", menuVideoFileName: "ra2ts_l-ra2.webm"}
        : {splashImgFileName: "glsl.png", menuVideoFileName: "ra2ts_l.webm"};
}
