/**
 * Raised on an object's traits when its attack target is assigned, replaced
 * or dropped - retail's `TechnoClass::SetTarget` (@0x6FCDB0). The third
 * argument is the new target object, or undefined for a cell or no target.
 */
export const NotifyTargetChange = {
    onTargetChange: Symbol('onTargetChange')
};
export interface NotifyTargetChange {
    [key: symbol]: (...args: any[]) => void;
}
