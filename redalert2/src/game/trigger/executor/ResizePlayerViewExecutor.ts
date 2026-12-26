import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
export class ResizePlayerViewExecutor extends TriggerExecutor {
    execute(context: any): void {
        const [x, y, width, height] = this.action.params.slice(2, 6).map(Number);
        context.map.mapBounds.updateRawLocalSize({
            x,
            y,
            width,
            height,
        });
        // SPEC-TRIG-151, c:299263-299274. See(0, 0) uses the usual sight recipients.
        for (const obj of [...context.world.getAllObjects(), ...context.getLimboObjects()]) {
            if (!obj.isTechno()) continue;
            const wasInside = obj.inPlayfield;
            obj.inPlayfield = !!obj.tile && context.map.isWithinBounds(obj.tile);
            if (!wasInside && obj.inPlayfield && obj.isSpawned && !obj.limboData && !obj.isDestroyed && !obj.isBuilding() &&
                (!obj.owner.isAi || (context.isCampaign && obj.owner.isInPlayerControl))) {
                context.mapShroudTrait.revealSight(obj);
            }
        }
        // Terrain drops its graphs on resize. WorldView rebuilds the radar, including
        // buildings (+0x4A0). ceiling: no per-cell AnnounceUpgrade(-1) cache in the port.
    }
}
