export class RootRoute {
    public screenType: number;
    public params: any;
    constructor(screenType: number, params?: any) {
        this.screenType = screenType;
        this.params = params;
    }
}
