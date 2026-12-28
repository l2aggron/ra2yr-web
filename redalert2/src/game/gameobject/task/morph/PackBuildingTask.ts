import { Task } from "@/game/gameobject/task/system/Task";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { WaitTicksTask } from "@/game/gameobject/task/system/WaitTicksTask";
export class PackBuildingTask extends Task {
    private game: any;
    constructor(game: any, private forSale = false) {
        super();
        this.game = game;
    }
    onTick(unit: any): boolean {
        if (unit.buildStatus !== BuildStatus.BuildDown && !unit.rules.wall) {
            unit.setBuildStatus(BuildStatus.BuildDown, this.game);
            const { buildupTime } = this.game.rules.general;
            const strip = this.forSale ? unit.getSaleTicks(buildupTime) : unit.getBuildupTicks(buildupTime);
            // Retail pays a sale 2 frames after the strip ends (oracle scenes ai-sell and yard-sell: 52 for 50, 25 for 23).
            this.children.push(new WaitTicksTask(strip + 1));
            return false;
        }
        return true;
    }
}
