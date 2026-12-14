import { TriggerCondition } from '../TriggerCondition';
import { pushHashDouble } from '@/util/math';
export class AmbientLightCondition extends TriggerCondition {
    private type: string;
    private threshold: number;
    private previousAmbient?: number;
    constructor(trigger: any, owner: any, type: string) {
        super(trigger, owner);
        this.type = type;
        this.threshold = Number(trigger.params[1]) / 100;
    }
    check(context: any): boolean {
        const previousAmbient = this.previousAmbient;
        const currentAmbient = context.mapLightingTrait.getAmbient().ambient;
        this.previousAmbient = currentAmbient;
        return (previousAmbient !== undefined &&
            previousAmbient !== currentAmbient &&
            (this.type === 'above'
                ? currentAmbient >= this.threshold && previousAmbient < this.threshold
                : currentAmbient <= this.threshold && previousAmbient > this.threshold));
    }
    /** SPEC-NET-HASHCOV-8: the ambient light of the last check, a double; before the first check it folds as NaN. */
    getHashFields(out: number[]): void {
        pushHashDouble(out, this.previousAmbient);
    }
    debugGetFields(): Record<string, unknown> {
        return { previousAmbient: this.previousAmbient ?? null };
    }
}
