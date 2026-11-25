export enum NavalTargeting {
    UnderwaterNever = 0,
    UnderwaterSecondary = 1,
    UnderwaterOnly = 2,
    OrganicSecondary = 3,
    SealSpecial = 4,
    NavalAll = 5,
    NavalNone = 6,
    /**
     * Stock [BSUB] only. TechnoClass::SelectNavalTargeting 0x6F3820 has no case
     * for it, so it takes the default branch with 5: the Primary, never refused.
     */
    NavalSeven = 7
}
