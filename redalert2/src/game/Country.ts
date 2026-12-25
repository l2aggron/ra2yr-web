import { ObjectType } from '@/engine/type/ObjectType';
interface CountryRules {
    id: string;
    parentCountry: string;
    side: string;
    name: string;
    multiplay: boolean;
    multiplayPassive: boolean;
    veteranAircraft: string[];
    veteranInfantry: string[];
    veteranUnits: string[];
    firepowerMult: number;
    rofMult: number;
    getCountry(id: string): CountryRules;
}
export class Country {
    private rules: CountryRules;
    static factory(id: string, rules: CountryRules): Country {
        return new this(rules.getCountry(id));
    }
    constructor(rules: CountryRules) {
        this.rules = rules;
    }
    get id(): string {
        return this.rules.id;
    }
    get parentCountry(): string {
        return this.rules.parentCountry;
    }
    get side(): string {
        return this.rules.side;
    }
    get name(): string {
        return this.rules.name;
    }
    /** HouseTypeClass `Firepower=`, float32, default 1.0. */
    get firepowerMult(): number {
        return this.rules.firepowerMult;
    }
    /** HouseTypeClass `ROF=`, float32, default 1.0. */
    get rofMult(): number {
        return this.rules.rofMult;
    }
    /**
     * HouseTypeClass `MultiplayPassive=` (+0x1A6, read at 0x511A7E): a passive
     * house is a neutral one. `Multiplay=` (+0x1A5) only gates the lobby
     * and the MP house lists (taunts, chat recipients, diplomacy), so it does not enter here (ModEnc Multiplay, MultiplayPassive).
     */
    isPassive(): boolean {
        return this.rules.multiplayPassive;
    }
    hasVeteranUnit(type: ObjectType, name: string): boolean {
        let veteranUnits: string[];
        switch (type) {
            case ObjectType.Aircraft:
                veteranUnits = this.rules.veteranAircraft;
                break;
            case ObjectType.Infantry:
                veteranUnits = this.rules.veteranInfantry;
                break;
            case ObjectType.Vehicle:
                veteranUnits = this.rules.veteranUnits;
                break;
            default:
                throw new Error(`Unsupported object type "${ObjectType[type]}"`);
        }
        return veteranUnits.includes(name);
    }
}
