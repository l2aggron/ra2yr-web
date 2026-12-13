import { atof, atoi, READ_DOUBLE_PERCENT, strtok } from '@/data/IniSection';
import { X87Chop } from '@/game/math/X87Chop';
import { UNSUPPORTED_POWERUP_TYPES } from '../trait/CrateGeneratorTrait';
import { PowerupType } from '../type/PowerupType';
interface PowerupEntry {
    type: PowerupType;
    probShares: number;
    animName?: string;
    waterAllowed: boolean;
    data: number;
}
export class PowerupsRules {
    private powerups: PowerupEntry[] = [];
    /**
     * Retail RulesClass::ReadPowerupsSection 0x673E80 (asm:1079408-1079540). The fields are the
     * strtok(",") tokens of the value. Shares: Trim + atoi. Anim: Trim, `<none>` in any case is
     * no anim. Water: Trim + _strcmpi with "yes" (anything else leaves the BSS false). Data: with
     * '%', atof(field) x the double 0.01 under chop (atof, not atoi); otherwise Trim + atof;
     * stored with fstp qword, and a missing field leaves the BSS 0.
     */
    readIni(entries: Map<string, string>): this {
        for (const [key, value] of entries) {
            const [probShares = '', animName = '', waterAllowed = '', data] = strtok(value, ',');
            const type = PowerupType[key as keyof typeof PowerupType];
            if (type !== undefined) {
                if (!UNSUPPORTED_POWERUP_TYPES.includes(type)) {
                    const anim = animName.trim();
                    this.powerups.push({
                        type,
                        probShares: atoi(probShares.trim()),
                        animName: anim && anim.toLowerCase() !== '<none>' ? anim : undefined,
                        waterAllowed: waterAllowed.trim().toLowerCase() === 'yes',
                        data: data === undefined
                            ? 0
                            : data.includes('%') ? X87Chop.mul(atof(data), READ_DOUBLE_PERCENT) : atof(data.trim()),
                    });
                }
            }
            else {
                console.warn(`Unknown powerup "${key}". Skipping.`);
            }
        }
        return this;
    }
}
