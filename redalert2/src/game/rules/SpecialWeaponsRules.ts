/**
 * Retail `[SpecialWeapons]` - the warheads and projectiles the exe reaches for
 * by name rather than through a WeaponType. Only the two the Genetic Mutator
 * uses are read so far; the nuke and EM pulse entries are still resolved
 * elsewhere.
 */
export class SpecialWeaponsRules {
    /** [SpecialWeapons] MutateWarhead=Mutate - the 3x3 branch's point warhead. */
    public mutateWarhead!: string;
    /** [SpecialWeapons] MutateExplosionWarhead=MutateExplosion - the blast branch's. */
    public mutateExplosionWarhead!: string;

    readIni(ini: any): this {
        this.mutateWarhead = ini.getString("MutateWarhead");
        this.mutateExplosionWarhead = ini.getString("MutateExplosionWarhead");
        return this;
    }
}
