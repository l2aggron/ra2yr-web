import { atof, atoi, iniReadBool, strtok } from "@/data/IniSection";
import { X87Chop as fp } from "@/game/math/X87Chop";
import type { GeneralRules } from "@/game/rules/GeneralRules";
import type { Rules } from "@/game/rules/Rules";
import type { TechnoRules } from "@/game/rules/TechnoRules";
import type { TeamData, TeamIni } from "./TeamData";
import { asciiLower, isNoneId, type TeamType } from "./TeamTypes";

export class AiTriggerType {
    name = "";
    isGlobal = false;
    isEnabled = false;
    team1?: TeamType;
    team2?: TeamType;
    owner?: string;
    techLevel = 0;
    condition = -1;
    objectName?: string;
    operand = 0;
    operator = 0;
    weight = 1;
    minWeight = 1;
    maxWeight = 1;
    isForSkirmish = false;
    side = 0;
    isBaseDefense = false;
    enabled = [true, true, true];
    successes = 0;
    attempts = 0;
    private warned = false;

    constructor(readonly id: string) {}

    /** 0x41F580 updates an existing line up to the first missing field. */
    read(line: string, data: TeamData, rules: Rules, campaign = true): boolean {
        const fields = strtok(line, ",");
        const lookupId = (text: string) => text.slice(0, 23).trim();
        const team = (text: string) => {
            const id = lookupId(text);
            if (isNoneId(id)) return undefined;
            // ceiling: FindByName allocation for a missing id was not traced.
            const type = data.findTeamType(id);
            if (!type && !this.warned) {
                console.warn(`[AITriggerTypes] ${this.id}: unknown TeamType ${id}`);
                this.warned = true;
            }
            return type;
        };
        if (!fields.length) return false;
        this.name = fields[0].slice(0, 47);
        if (!fields[1]) return false;
        this.team1 = team(fields[1]);
        if (!fields[2]) return false;
        const owner = lookupId(fields[2]);
        this.owner = asciiLower(owner) === "<all>" ? "<all>" : rules.findCountryByName(owner);
        if (!fields[3]) return false;
        this.techLevel = 0; // c:27975-27977 discards the token.
        if (!fields[4]) return false;
        this.condition = atoi(fields[4]);
        if (!fields[5]) return false;
        const object = asciiLower(lookupId(fields[5]));
        this.objectName = undefined;
        for (const table of [rules.buildingRules, rules.vehicleRules, rules.infantryRules, rules.aircraftRules]) {
            this.objectName = Array.from(table.keys()).find(name => asciiLower(name) === object);
            if (this.objectName) break;
        }
        if (!fields[6]) return false;
        const bytes = new DataView(new ArrayBuffer(32));
        for (let i = 0; i < 32 && i * 2 < fields[6].length; i++) {
            bytes.setUint8(i, parseInt(fields[6].slice(i * 2, i * 2 + 2), 16));
        }
        this.operand = bytes.getInt32(0, true);
        this.operator = bytes.getInt32(4, true);
        if (fields[7]) this.weight = Math.trunc(atof(fields[7])) >>> 0;
        if (fields[8]) this.minWeight = Math.trunc(atof(fields[8])) >>> 0;
        if (fields[9]) this.maxWeight = Math.trunc(atof(fields[9])) >>> 0;
        if (fields[10]) this.isForSkirmish = atoi(fields[10]) !== 0;
        if (fields[12]) this.side = atoi(fields[12]);
        if (fields[13]) this.isBaseDefense = atoi(fields[13]) !== 0;
        if (fields[14]) this.team2 = team(fields[14]);
        for (let i = 0; i < 3; i++) {
            if (fields[15+i]) this.enabled[i] = atoi(fields[15+i]) !== 0;
        }
        for (const type of [this.team1, this.team2]) {
            for (const entry of type?.taskForce?.entries ?? []) {
                const member = rules.getObject(entry.typeName, entry.type) as TechnoRules;
                this.techLevel = Math.max(this.techLevel, !campaign && member.techLevel === -1 ? 11 : member.techLevel);
            }
        }
        return true;
    }

    registerSuccess(rules: GeneralRules): void {
        this.adjust(rules.aiTriggerSuccessWeightDelta, 1, true);
    }

    registerFailure(rules: GeneralRules): void {
        this.adjust(rules.aiTriggerFailureWeightDelta, rules.aiTriggerTrackRecordCoefficient, false);
    }

    /** 0x41FD60 / 0x41FE20. A fraction lost before the store can change the next draw. */
    private adjust(delta: number, coefficient: number, success: boolean): void {
        const e = this.attempts;
        const track = e ? fp.mul(e, fp.mul(fp.sub(fp.div(this.successes, e), 0.5), coefficient)) : 0;
        const bonus = success ? Math.max(0, track) : Math.min(0, track);
        const value = fp.add(bonus, fp.add(delta, this.weight));
        this.weight = Math.min(this.maxWeight, Math.max(this.minWeight, value));
        if (success) this.successes++;
        this.attempts++;
    }
}

export function readAiTriggers(ai: TeamIni | undefined, map: TeamIni, data: TeamData, rules: Rules, campaign = true): AiTriggerType[] {
    const lines = new Map<string, AiTriggerType>();
    function read(ini: TeamIni | undefined, global: boolean) {
        for (const [id, value] of ini?.getSection?.("AITriggerTypes")?.entries ?? []) {
            if (isNoneId(id) || typeof value !== "string") continue;
            const key = asciiLower(id);
            const line = lines.get(key) ?? new AiTriggerType(id);
            lines.set(key, line);
            line.isGlobal = global;
            if (global) line.isEnabled = true;
            line.read(value, data, rules, campaign);
        }
    }
    read(ai, true);
    read(map, false);
    const enable = map.getSection?.("AITriggerTypesEnable");
    for (const id of enable?.entries.keys() ?? []) {
        const line = lines.get(asciiLower(id));
        if (line) line.isEnabled = !campaign || iniReadBool(enable, id, false);
    }
    return [...lines.values()];
}
