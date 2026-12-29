import { Task } from "@/game/gameobject/task/system/Task";
import { pushHashDouble } from "@/util/math";

const facing16 = (degrees: number) => Math.round(degrees / 360 * 65536);

export class TurnTask extends Task {
    public cancellable = false;
    private start16?: number;
    private step16 = 0;
    private left = 0;

    constructor(private readonly direction: number) {
        super();
    }

    getSimulationFields(): number[] {
        const fields = [this.start16 ?? -1, this.step16, this.left];
        pushHashDouble(fields, this.direction);
        return fields;
    }

    onTick(entity: { direction: number; spinVelocity: number; rules: { rot: number } }): boolean {
        const desired = facing16(this.direction);
        if (this.start16 === undefined) {
            // FacingClass::Set (0x4C9220). Keep the positive half-turn tie used by FacingUtil.
            this.start16 = facing16(entity.direction) & 0xffff;
            const signed = ((desired - this.start16) << 16) >> 16;
            const diff = signed === -32768 ? 32768 : signed;
            const rot = facing16(entity.rules.rot);
            this.left = rot > 0 ? Math.trunc(Math.abs(diff) / rot) : 0;
            if (this.left) this.step16 = Math.trunc(diff / this.left);
        }
        // ceiling: one retail deploy with a nonzero difference and zero ticks waited 15
        // frames. Proceed immediately until the deploy-specific delay is understood.
        if (!this.left) {
            entity.direction = this.direction;
            entity.spinVelocity = 0;
            return true;
        }
        // FacingClass::Current (0x4C93D0) includes the remainder on the first tick.
        const next = ((desired - this.left * this.step16) & 0xffff) * 360 / 65536;
        entity.spinVelocity = (next - entity.direction + 540) % 360 - 180;
        entity.direction = next;
        this.left--;
        return false;
    }
}
