import { NotifyWarpChange } from "@/game/trait/interface/NotifyWarpChange";
import { SuperWeaponEffect, EffectStatus } from "@/game/superweapon/SuperWeaponEffect";
import { NotifyPower } from "@/game/trait/interface/NotifyPower";
import { NotifyTick } from "@/game/trait/interface/NotifyTick";
import { SuperWeaponType } from "@/game/type/SuperWeaponType";
import { NotifySuperWeaponActivate } from "@/game/trait/interface/NotifySuperWeaponActivate";
import { SuperWeaponActivateEvent } from "@/game/event/SuperWeaponActivateEvent";
import { ParadropEffect } from "@/game/superweapon/ParadropEffect";
import { NukeEffect } from "@/game/superweapon/NukeEffect";
import { LightningStormEffect } from "@/game/superweapon/LightningStormEffect";
import { recordShieldEvents } from '../house/superWeaponTarget';
import { IronCurtainEffect } from "@/game/superweapon/IronCurtainEffect";
import { ChronoSphereEffect } from "@/game/superweapon/ChronoSphereEffect";
import { PsychicDominatorEffect } from "@/game/superweapon/PsychicDominatorEffect";
import { GeneticConverterEffect } from "@/game/superweapon/GeneticConverterEffect";
import { PsychicRevealEffect } from "@/game/superweapon/PsychicRevealEffect";
import { ForceShieldEffect } from "@/game/superweapon/ForceShieldEffect";
import { SpyPlaneEffect } from "@/game/superweapon/SpyPlaneEffect";
import { NotifySuperWeaponDeactivate } from "@/game/trait/interface/NotifySuperWeaponDeactivate";
import { ObjectType } from "@/engine/type/ObjectType";
import { fnv32a, pushHashString } from '@/util/math';
export class SuperWeaponsTrait {
    private effects: SuperWeaponEffect[] = [];
    [NotifyTick.onTick](t: any) {
        for (const e of t.getCombatants()) {
            for (const i of e.superWeaponsTrait.getAll()) {
                i.update(t);
            }
        }
        for (const r of this.effects) {
            if (r.status === EffectStatus.NotStarted) {
                r.onStart(t);
                r.status = EffectStatus.Running;
            }
            if (r.onTick(t)) {
                r.status = EffectStatus.Finished;
                t.traits
                    .filter(NotifySuperWeaponDeactivate)
                    .forEach((e) => {
                    e[NotifySuperWeaponDeactivate.onDeactivate](r.type, r.owner, t);
                });
            }
        }
        this.effects = this.effects.filter((e) => e.status !== EffectStatus.Finished);
    }
    [NotifyPower.onPowerLow](owner: any, game: any) {
        this.updatePower(owner, false);
    }
    [NotifyPower.onPowerRestore](owner: any, game: any) {
        this.updatePower(owner, true);
    }
    private updatePower(owner: any, powered: boolean) {
        for (const weapon of owner.superWeaponsTrait?.getAll() ?? []) {
            if (!weapon.oneTimeOnly) this.updateTimer(weapon, powered, true);
        }
    }
    [NotifyPower.onPowerChange](e: any, t: any) { }
    [NotifyWarpChange.onChange](e: any, t: any) {
        const i = e.superWeaponTrait?.getSuperWeapon(e);
        if (e.owner.powerTrait && e.isBuilding() && e.superWeaponTrait && i) {
            this.updateTimer(i, !e.owner.powerTrait.isLowPower());
        }
    }
    private updateTimer(weapon: any, powered: boolean, powerChanged = false) {
        const buildings = [...weapon.owner.buildings].filter(building =>
            building.superWeaponTrait?.getSuperWeapon(building) === weapon);
        // UpdateSuperWeaponsOwned calls Lose (0x6CB7B0). The sidebar reads this same list.
        // ceiling: no house-wide sweep on BuildingClass::Dtor (c:53011), sub_451690
        // (c:69136,69147) or HouseClass::Update_TogglePower (c:210789).
        if (powerChanged && !buildings.length) {
            weapon.owner.superWeaponsTrait.remove(weapon.name);
            return;
        }
        if (powerChanged && !weapon.rules.isPowered) return;
        if (powered && buildings.some(building => !weapon.rules.isPowered || !building.warpedOutTrait.isActive())) {
            weapon.resumeTimer();
        } else {
            weapon.pauseTimer();
        }
    }
    hasActiveEffect(type: SuperWeaponType): boolean {
        return this.effects.some(effect => effect.type === type && effect.status !== EffectStatus.Finished);
    }
    private addEffect(e: SuperWeaponEffect) {
        this.effects.push(e);
    }
    activateSuperWeapon(t: SuperWeaponType, e: any, i: any, r: any, s: any) {
        const a = e.superWeaponsTrait
            ?.getAll()
            .find((e: any) => e.rules.type === t);
        if (a?.canFire()) {
            if (a.oneTimeOnly) {
                e.superWeaponsTrait.remove(a.name);
                for (const n of e.buildings) {
                    if (n.rules.superWeapon === a.name && n.superWeaponTrait) {
                        n.superWeaponTrait.addSuperWeaponToPlayerIfNeeded(e, i);
                    }
                }
            }
            else {
                a.resetTimer();
            }
            this.activateEffect(a.rules, e, i, r, s);
            if (i.isCampaign && a.rules.aiDefendAgainst) recordShieldEvents(i, r);
        }
    }
    private activateEffect(e: any, i: any, r: any, s: any, a: any, n: boolean = false) {
        const o = e.type;
        if (o !== undefined) {
            const t: SuperWeaponEffect[] = [];
            switch (o) {
                case SuperWeaponType.AmerParaDrop:
                    for (const [l, c] of r.rules.general.paradrop.amerParaDrop.entries()) {
                        if (r.rules.hasObject(c.inf, ObjectType.Infantry)) {
                            t.push(new ParadropEffect(o, i, s, c, l));
                        }
                        else {
                            console.warn(`Can't paradrop unknown infantry type "${c.inf}"`);
                        }
                    }
                    break;
                case SuperWeaponType.ParaDrop: {
                    const e = r.rules.general.paradrop.getParadropSquads(i.country.side);
                    for (const [h, u] of e.entries()) {
                        if (r.rules.hasObject(u.inf, ObjectType.Infantry)) {
                            t.push(new ParadropEffect(o, i, s, u, h));
                        }
                        else {
                            console.warn(`Can't paradrop unknown infantry type "${u.inf}"`);
                        }
                    }
                    break;
                }
                case SuperWeaponType.MultiMissile:
                    if (!e.weaponType) {
                        throw new Error("Missing WeaponType in super weapon rules");
                    }
                    t.push(new NukeEffect(o, i, s, e.weaponType));
                    break;
                case SuperWeaponType.LightningStorm:
                    t.push(new LightningStormEffect(o, i, s));
                    break;
                case SuperWeaponType.IronCurtain:
                    t.push(new IronCurtainEffect(o, i, s));
                    break;
                case SuperWeaponType.ChronoSphere:
                    if (!a) {
                        throw new Error("Missing tile2 action param");
                    }
                    t.push(new ChronoSphereEffect(o, i, s, a));
                    break;
                case SuperWeaponType.PsychicDominator:
                    t.push(new PsychicDominatorEffect(o, i, s));
                    break;
                case SuperWeaponType.GeneticConverter:
                    t.push(new GeneticConverterEffect(o, i, s));
                    break;
                case SuperWeaponType.PsychicReveal:
                    t.push(new PsychicRevealEffect(o, i, s));
                    break;
                case SuperWeaponType.ForceShield:
                    t.push(new ForceShieldEffect(o, i, s, e));
                    break;
                case SuperWeaponType.SpyPlane:
                    t.push(new SpyPlaneEffect(o, i, s));
                    break;
            }
            for (const d of t) {
                this.addEffect(d);
            }
            r.traits.filter(NotifySuperWeaponActivate).forEach((e) => {
                e[NotifySuperWeaponActivate.onActivate](o, i, r, s, a);
            });
            r.events.dispatch(new SuperWeaponActivateEvent(o, i, s, a, n, e));
        }
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. An effect goes in as type, house name,
     * tile rx, ry, status and, for Force Shield, the fade tick.
     * ceiling: the internals of each effect class (a nuke's flight, a storm's bolts) are not
     * folded. Upgrade path: a getHash per SuperWeaponEffect class.
     */
    getHash(): number {
        const out = [this.effects.length];
        for (const effect of this.effects) {
            out.push(effect.type);
            pushHashString(out, effect.owner?.name);
            out.push(effect.tile?.rx ?? -1, effect.tile?.ry ?? -1, effect.status);
            if (effect instanceof ForceShieldEffect) out.push(effect.fadeTick);
        }
        return fnv32a(out);
    }
    debugGetState(): { effects: Array<{ type: number; owner: string | null; tileRx: number; tileRy: number; status: number; fadeTick?: number }> } {
        return {
            effects: this.effects.map((effect) => ({
                type: effect.type,
                owner: effect.owner?.name ?? null,
                tileRx: effect.tile?.rx ?? -1,
                tileRy: effect.tile?.ry ?? -1,
                status: effect.status,
                ...(effect instanceof ForceShieldEffect ? { fadeTick: effect.fadeTick } : {}),
            })),
        };
    }
}
