import type { VirtualFile } from "../../data/vfs/VirtualFile";
import { CsfFile } from "../../data/CsfFile";
import { Strings } from "../../data/Strings";
import { yurisRevengeOnlyStrings } from "../../data/yurisRevengeOnlyStrings";

export function mergeGameStrings(strings: Strings, csf: CsfFile | undefined, json: Record<string,string>) {
    if (csf) strings.fromCsf(csf);
    strings.fromJson(json);
    strings.fillMissing({"GUI:LoadingEx": "Loading...", "GUI:OK": "OK", "GUI:Cancel": "Cancel",
        "GUI:OKAY": "OK", "TXT_COPYRIGHT": "Westwood Studios", "GUI:WWBrand": "Command & Conquer"});
    strings.fillMissing(yurisRevengeOnlyStrings);
}

export function parseGameStrings(file: VirtualFile) {
    const bytes = file.getBytes();
    if (bytes.length < 24 || String.fromCharCode(...bytes.subarray(0, 4)) !== " FSC") throw Error("Invalid CSF header");
    const table = new CsfFile(file);
    if (!Object.keys(table.data).length) throw Error("Empty CSF");
    return table;
}

export function archiveStrings(vfs: {openFile(name: string): VirtualFile}, classic: boolean) {
    return parseGameStrings(vfs.openFile(classic ? "ra2.csf" : "ra2md.csf"));
}
