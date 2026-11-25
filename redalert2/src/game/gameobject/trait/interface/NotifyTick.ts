export const NotifyTick = {
    onTick: Symbol('onTick')
};
export interface NotifyTick {
    [key: symbol]: (...args: any[]) => void;
}
