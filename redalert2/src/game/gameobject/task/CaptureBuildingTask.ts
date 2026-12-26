import { Mission } from "@/game/type/Mission";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { BuildingCaptureEvent } from "@/game/event/BuildingCaptureEvent";
import { Warhead } from "@/game/Warhead";
import { EnterBuildingTask } from "@/game/gameobject/task/EnterBuildingTask";
import { retailEngineerHit } from "@/game/rules/engineerCapture";
import { RadarTrait } from "@/game/trait/RadarTrait";
import { RadarEventType } from "@/game/rules/general/RadarRules";
export class CaptureBuildingTask extends EnterBuildingTask {
    /** Retail Capture: engineer entry logic. */
    getMission(): Mission {
        return Mission.Capture;
    }
    isAllowed(e: any): boolean {
        return (e.rules.engineer &&
            !this.target.isDestroyed &&
            this.target.buildStatus !== BuildStatus.BuildDown &&
            !this.game.areFriendly(e, this.target));
    }
    onEnter(t: any): void {
        this.game.unspawnObject(t);
        // Retail InfantryClass::Mission_Enter 0x519630 (gamemd.exe.c:237604-237635):
        // the damage branch needs MultiEngineer and a health ratio above
        // ConditionRed (Rules+0x1708); no NeedsEngineer exemption.
        if (this.game.gameOpts.multiEngineer) {
            const health = this.target.healthTrait;
            const conditionRed = this.game.rules.audioVisual.conditionRed;
            if (health.health > 100 * conditionRed) {
                const damage = retailEngineerHit(health.getHitPoints(), health.getMaxHitPoints(), conditionRed);
                // Retail ReceiveDamage with IgnoreDefenses=1: the raw amount goes
                // to the target building only, with no splash, Verses or anim.
                const warhead = new Warhead(this.game.rules.getWarhead(this.game.rules.combatDamage.c4Warhead));
                warhead.inflictDamage(damage, this.target, { player: t.owner, obj: t, weapon: undefined } as any, this.game, true);
                return;
            }
        }
        // Scripted entry consumes the engineer even when ownership cannot change.
        if (!this.target.rules.capturable) return;
        t.owner.buildingsCaptured++;
        const oldOwner = this.target.owner;
        this.game.changeObjectOwner(this.target, t.owner);
        // Retail SetOwningHouse 0x448260 with announce (c:62404-62430): event 10 at the building cell for the new
        // owner and for the old one, never for NeedsEngineer or a passive new owner. Event 10 is not suppressible.
        // ceiling: only the engineer capture announces; the other announce=1 callers of retail are not ported.
        if (!this.target.rules.needsEngineer && !t.owner.isNeutral) {
            const radar = this.game.traits.get(RadarTrait);
            radar.addEventForPlayer(RadarEventType.BuildingCaptured, t.owner, this.target.tile, this.game, true);
            if (oldOwner !== t.owner) {
                radar.addEventForPlayer(RadarEventType.BuildingCaptured, oldOwner, this.target.tile, this.game, true);
            }
        }
        this.game.events.dispatch(new BuildingCaptureEvent(this.target));
    }
}
