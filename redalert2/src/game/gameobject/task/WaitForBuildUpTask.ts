import { Building, BuildStatus } from "@/game/gameobject/Building";
import { CallbackTask } from "@/game/gameobject/task/system/CallbackTask";
import { TaskGroup } from "@/game/gameobject/task/system/TaskGroup";
import { WaitTicksTask } from "@/game/gameobject/task/system/WaitTicksTask";
export class WaitForBuildUpTask extends TaskGroup {
    public cancellable: boolean = false;
    constructor(ticks: number, game: any) {
        super(new WaitTicksTask(ticks), CallbackTask.from(new FinishBuildUp(game)));
    }
}

export class FinishBuildUp {
    constructor(private readonly game: any) {}
    run(building: any): void {
        const { game } = this;
        building.setBuildStatus(BuildStatus.Ready, game);
    }
}
