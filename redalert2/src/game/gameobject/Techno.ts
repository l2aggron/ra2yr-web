import { GameObject } from '@/game/gameobject/GameObject';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { AirstrikeTargetMark } from '@/game/gameobject/trait/AirstrikeTargetMark';
import { pushHashDouble } from '@/util/math';
import type { Team, TeamTile } from '@/game/team/Team';
export class Techno extends GameObject {
    // Techno +0x3D5. Only reinforcements outside the usable area start with it clear.
    inPlayfield = true;
    // Techno +0xF0, written by Flash Team (0x6EF5F0).
    flashTicks = 0;
    explodes: boolean;
    radarInvisible: boolean;
    c4: boolean;
    crusher: boolean;
    defaultToGuardArea: boolean;
    guardMode: boolean;
    purchaseValue: number;
    /**
     * The tick the last bullet left this techno's weapon - retail
     * TechnoClass+0x120 LastFireBulletFrame, -100 from the constructor
     * (gamemd.exe.asm:1304056). Weapon.fire writes it; folded by
     * `getHashFields` (SPEC-NET-HASHCOV-7).
     */
    lastFireTick: number;
    /**
     * A parasite's SuppressionTimer - retail ParasiteClass+0x2C Start /
     * +0x34 TimeLeft, armed by FootClass::ReceiveDamage 0x4D7330:19-29 on the
     * host. It lives on the parasite, so a new infestation keeps it
     * (TryInfect 0x62A980 resets only +0x38..+0x40). Unset = never armed.
     */
    suppressionTimer?: { startTick: number; timeLeft: number };
    guardArea?: any;
    declare baseDefenseUntil?: number;
    declare awaitingHouseExit?: boolean;
    /** Set while a laser designator's airstrike has this building painted. */
    airstrikeMark?: AirstrikeTargetMark;
    /*
     * The team fields of FootClass (yr-port 1.6b-1, SPEC-TEAM-45, -47). The constructor gives
     * group -1 (c:625433) and marks A and B on (c:625541-625542); a map line may set all three
     * (MapFile readers). They are not in `getHashFields`: the game's team term
     * (`pushTeamsHash`, SPEC-TEAM-50) folds team, group, mark B and initiated of every member.
     * During the game only AddMember writes them, on a tick when that term folds the object as a
     * member; UpdateMembers (0x6EBAD0, c:619556) and LiberateMember (the new head) also set
     * the initiated mark of a member. LiberateMember leaves group and mark B as they were
     * (c:618672-618677), so a former member keeps the values the hash folded while it was a
     * member. Mark A and the group of an object that never joined come only from the map reader,
     * before tick 0.
     */
    /** FootClass+0x5D4: the team the object is a member of. */
    team?: Team;
    /** +0x214: Group. */
    teamGroup = -1;
    /** +0x421: Recruitable mark A (a map line's AutocreateNo field). */
    recruitableA = true;
    /** +0x422: Recruitable mark B (a map line's AutocreateYes field; AddMember writes it). */
    recruitableB = true;
    /** +0x689: the member has reached its team (SPEC-TEAM-45). */
    teamInitiated = false;
    /** Techno +0x218, SetFocus at the end of action 14, consumed by action 8. */
    transportReturnCell?: TeamTile;
    [key: string]: any;
    get primaryWeapon() {
        return this.armedTrait?.primaryWeapon;
    }
    get secondaryWeapon() {
        return this.armedTrait?.secondaryWeapon;
    }
    get ammo() {
        return this.ammoTrait?.ammo;
    }
    get sight() {
        return Math.min(TechnoRules.MAX_SIGHT, this.rules.sight * (this.veteranTrait?.getVeteranSightMultiplier() ?? 1));
    }
    get veteranLevel() {
        return this.veteranTrait?.veteranLevel ?? VeteranLevel.None;
    }
    constructor(id: string, rules: any, owner: any, general: any) {
        super(id as any, rules, owner, general);
        this.explodes = this.rules.explodes;
        this.radarInvisible = this.rules.radarInvisible;
        this.c4 = this.rules.c4;
        this.crusher = this.rules.crusher;
        this.defaultToGuardArea = this.rules.defaultToGuardArea;
        this.guardMode = this.rules.defaultToGuardArea;
        this.purchaseValue = this.rules.cost;
        this.lastFireTick = -100;
    }
    resetGuardModeToIdle() {
        this.guardMode = this.defaultToGuardArea;
        this.guardArea = undefined;
    }
    update(delta: number) {
        if (this.flashTicks !== 0) {
            this.flashTicks--;
        }
        if (this.warpedOutTrait.isActive()) {
            for (const trait of this.cachedTraits.tick) {
                if (trait.ticksWhenWarpedOut) {
                    trait[NotifyTick.onTick](this, delta);
                }
            }
        }
        else {
            super.update(delta);
        }
    }
    isTechno(): boolean {
        return true;
    }
    /**
     * SPEC-NET-HASHCOV-7, in debugGetFields key order: 0x3D5 only before entry; guardMode; guardArea as 1, tile rx, ry and
     * onBridge, or 0; purchaseValue; lastFireTick; suppressionTimer as 1, startTick and a double
     * timeLeft (`2 * damage - threshold` can hold a fraction), or 0; airstrikeMark as 1, tintStage,
     * tintTicks and timerTicks, or 0 (the tint pulse draws a synced random number on a stage).
     * Skipped: flashTicks (draw only, no random draws), explodes, radarInvisible, c4, crusher and defaultToGuardArea (the rules value,
     * which VeteranTrait sets again on a promotion: they follow the promotion history, and each
     * promotion changed the veteran level and xp that VeteranTrait folds on that tick; a
     * poisoning resets the level but keeps the flags); airstrikeMark.source (AirstrikeTrait owns it) and .color (rules).
     */
    getHashFields(out: number[]): void {
        super.getHashFields(out);
        if (!this.inPlayfield) out.push(0x3D5);
        out.push(this.guardMode ? 1 : 0);
        const guardArea = this.guardArea;
        out.push(guardArea ? 1 : 0);
        if (guardArea) {
            out.push(guardArea.tile?.rx ?? -1, guardArea.tile?.ry ?? -1, guardArea.onBridge ? 1 : 0);
        }
        // Campaign only. Ordinary Area Guard keeps the existing hash stream.
        if (guardArea?.housePost) out.push(0x500200);
        if (this.transportReturnCell) out.push(0x218, this.transportReturnCell.rx, this.transportReturnCell.ry);
        if (this.baseDefenseUntil !== undefined) out.push(0x708080, this.baseDefenseUntil);
        if (this.awaitingHouseExit) out.push(0x73aaa1);
        out.push(this.purchaseValue, this.lastFireTick);
        const suppression = this.suppressionTimer;
        out.push(suppression ? 1 : 0);
        if (suppression) {
            out.push(suppression.startTick);
            pushHashDouble(out, suppression.timeLeft);
        }
        const mark = this.airstrikeMark;
        out.push(mark ? 1 : 0);
        if (mark) {
            out.push(mark.tintStage, mark.tintTicks, mark.timerTicks);
        }
    }
    debugGetFields(): Record<string, unknown> {
        const guardArea = this.guardArea;
        const mark = this.airstrikeMark;
        return {
            ...super.debugGetFields(),
            inPlayfield: this.inPlayfield,
            guardMode: this.guardMode,
            guardArea: guardArea ? [guardArea.tile?.rx ?? -1, guardArea.tile?.ry ?? -1, !!guardArea.onBridge] : null,
            ...(guardArea?.housePost ? { housePost: true } : {}),
            ...(this.transportReturnCell ? { transportReturnCell: [this.transportReturnCell.rx, this.transportReturnCell.ry] } : {}),
            ...(this.baseDefenseUntil !== undefined ? { baseDefenseUntil: this.baseDefenseUntil } : {}),
            ...(this.awaitingHouseExit ? { awaitingHouseExit: true } : {}),
            purchaseValue: this.purchaseValue,
            lastFireTick: this.lastFireTick,
            suppressionTimer: this.suppressionTimer ? [this.suppressionTimer.startTick, this.suppressionTimer.timeLeft] : null,
            airstrikeMark: mark ? [mark.tintStage, mark.tintTicks, mark.timerTicks] : null,
        };
    }
}
