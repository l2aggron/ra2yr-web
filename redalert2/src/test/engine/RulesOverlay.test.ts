import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { IniFile } from "@/data/IniFile";
import { MixFile } from "@/data/MixFile";
import { VirtualFile } from "@/data/vfs/VirtualFile";

// Task classic-rules-overlay. rulescd.ini and artcd.ini in ra2cd.mix are merged over the retail rules of
// both editions (Engine.loadRules), so a gameplay number in them changes the original game.
const mix = new MixFile(VirtualFile.fromBytes(readFileSync(path.resolve(import.meta.dir, "../../../public/res/ra2cd.mix")), "ra2cd.mix").stream);
const overlay = (name: string) => new IniFile(mix.openFile(name).readAsString());
const keys = (ini: IniFile) => ini.getOrderedSections()
    .flatMap((section) => [...section.entries.keys()].map((key) => `${section.name}.${key}`)).sort();

test("AC-1 rulescd.ini holds only what the client cannot run without", () => {
    expect(keys(overlay("rulescd.ini"))).toEqual([
        "Animations.10000", "Animations.10001", "Animations.10002", "Animations.10003", "Animations.10004",
        "Animations.10005", "Animations.10006", "Animations.10007", "Animations.10008",
        "AudioVisual.FlyerHelper", "AudioVisual.QuickMatchTimer",
        "BLUELAMP.LightGreenTint", "BuildingTypes.10000",
        "CAEURO05.LeaveRubble", "CASTL01.LeaveRubble",
        "CRNUKEWH.AnimList", "General.ParadropPlane", "INBLULMP.LightGreenTint",
    ]);
});

test("AC-2 the retail numbers of each edition survive the merge", () => {
    // Verbatim lines of rules.ini and rulesmd.ini.
    const merge = (text: string) => new IniFile(text).mergeWith(overlay("rulescd.ini"));
    const classic = merge("[TANY]\nSoylent=1000;1500\n[E1]\nSoylent=150\n[CAHOSP]\nLegalTarget=no\n[FlakGuyAAGunE]\nDamage=8\n[MultiplayerDialogSettings]\nUnitCount=10\nCrates=yes\n");
    const yuri = merge("[TANY]\nSoylent=750\n[FlakGuyAAGunE]\nDamage=8\n");
    expect(classic.getSection("TANY")!.getNumber("Soylent")).toBe(1000);
    expect(classic.getSection("E1")!.getNumber("Soylent")).toBe(150);
    expect(classic.getSection("CAHOSP")!.getBool("LegalTarget", true)).toBe(false);
    expect(classic.getSection("FlakGuyAAGunE")!.getNumber("Damage")).toBe(8);
    expect(classic.getSection("MultiplayerDialogSettings")!.getNumber("UnitCount")).toBe(10);
    expect(classic.getSection("MultiplayerDialogSettings")!.getBool("Crates")).toBe(true);
    expect(yuri.getSection("TANY")!.getNumber("Soylent")).toBe(750);
    expect(yuri.getSection("FlakGuyAAGunE")!.getNumber("Damage")).toBe(8);
});

test("AC-3 a retail value with a typo is read as retail reads it", () => {
    const merged = new IniFile("[BLUELAMP]\nLightGreenTint=0,01\n[CRNUKEWH]\nAnimList=MININUKE - added 11/30\n")
        .mergeWith(overlay("rulescd.ini"));
    expect(merged.getSection("BLUELAMP")!.getDouble("LightGreenTint", 1)).toBe(0);
    expect(merged.getSection("CRNUKEWH")!.getArray("AnimList")).toEqual([]);
});

test("AC-4 artcd.ini changes no muzzle position, death sequence or veteran icon", () => {
    expect(keys(overlay("artcd.ini")).filter((key) => /FLH$|Sequence\.|\.AltCameo$/.test(key))).toEqual([]);
});
