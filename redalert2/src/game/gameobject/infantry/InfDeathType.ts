/**
 * Retail WarheadTypeClass+0x120, switched on in InfantryClass::ReceiveDamage
 * @0x517FA0. Values 8-10 are Yuri's Revenge additions: the Virus's kill
 * presentation, the Genetic Mutator's transformation, and the Brute's crush.
 */
export enum InfDeathType {
    None = 0,
    Gunfire = 1,
    Explode = 2,
    ExplodeAlt = 3,
    Fire = 4,
    Electro = 5,
    HeadExplode = 6,
    Nuke = 7,
    Virus = 8,
    Mutate = 9,
    Brute = 10
}
