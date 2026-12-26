import { EventType } from "./EventType";

export class TriggerInputLockEvent {
    readonly type = EventType.TriggerInputLock;
    constructor(readonly locked: boolean) {}
}

export class TriggerCameraPanEvent {
    readonly type = EventType.TriggerCameraPan;
    constructor(readonly tile: { rx: number; ry: number; z: number }, readonly speed?: number) {}
}

export class TriggerThemeEvent {
    readonly type = EventType.TriggerTheme;
    constructor(readonly section: string) {}
}

export class TriggerSidebarTabEvent {
    readonly type = EventType.TriggerSidebarTab;
    constructor(readonly index: number) {}
}

export class TriggerCameoFlashEvent {
    readonly type = EventType.TriggerCameoFlash;
    constructor(readonly name: string, readonly duration: number) {}
}

export class TriggerRadarMovieEvent {
    readonly type = EventType.TriggerRadarMovie;
    constructor(readonly index: number, readonly pausesGame: boolean) {}
}

export class TriggerMovieEvent {
    readonly type = EventType.TriggerMovie;
    constructor(readonly index: number) {}
}
