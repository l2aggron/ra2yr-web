export enum ScreenType {
    Home = 0,
    Diplo = 1,
    ConnectionInfo = 2,
    QuitConfirm = 3,
    Options = 4,
    OptionsSound = 5,
    OptionsKeyboard = 6,
    Briefing = 7,
    Saves = 8
}

export function needsOsCursor(screen: number): boolean {
    return screen !== ScreenType.Home && screen !== ScreenType.QuitConfirm;
}
