import { ScreenType, MainMenuScreenType } from '@/gui/screen/ScreenType';
import { SaveScreen } from '../../game/gameMenu/SaveScreen';
import { MainMenuScreen } from '../MainMenuScreen';

export class LoadGameScreen extends MainMenuScreen {
    private dialog: SaveScreen;

    constructor(private rootController: any, strings: any, renderer: any, boxes: any, replays: any) {
        super();
        this.title = strings.get('GUI:LoadGame');
        this.dialog = new SaveScreen(strings, renderer, boxes, replays);
    }

    private result?: unknown;

    async onEnter(params?: { result?: unknown }) {
        if (params) this.result = params.result;
        this.controller.toggleMainVideo(false);
        this.dialog.setController(this.controller);
        await this.dialog.onEnter({
            load: slot => this.rootController.goToScreen(ScreenType.Game, { slot }),
            back: () => this.result
                ? this.controller.goToScreen(MainMenuScreenType.MissionScore, this.result)
                : this.controller.goToScreen(MainMenuScreenType.SinglePlayer),
        });
    }

    async onLeave() {
        await this.dialog.onLeave();
    }
}
