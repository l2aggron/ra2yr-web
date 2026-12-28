import { Task } from "@/game/gameobject/task/system/Task";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { WaitTicksTask } from "@/game/gameobject/task/system/WaitTicksTask";
export class PackBuildingTask extends Task {
    private game: any;
    constructor(game: any) {
        super();
        this.game = game;
    }
    onTick(unit: any): boolean {
        if (unit.buildStatus !== BuildStatus.BuildDown && !unit.rules.wall) {
            unit.setBuildStatus(BuildStatus.BuildDown, this.game);
            // Retail pays a sale 2 frames after the strip ends (oracle scene ai-sell: 52 for 50).
            this.children.push(new WaitTicksTask(unit.getBuildupTicks(this.game.rules.general.buildupTime) + 1));
            return false;
        }
        return true;
    }
}
