import type { Strings } from '@/data/Strings';
import { MainMenuScreenType as Menu } from '../../ScreenType';
import { MainMenuScreen } from '../MainMenuScreen';

export function menuText(strings: Pick<Strings, 'get' | 'has'>, key: string, fallback: string): string {
    return strings.has(key) ? strings.get(key) : fallback;
}

export class SinglePlayerScreen extends MainMenuScreen {
    constructor(private strings: Strings) {
        super();
        this.title = menuText(strings, 'GUI:SinglePlayerMenu', 'Single Player');
    }

    onEnter(): void {
        const button = (name: string, label: string, target: Menu, tooltip: string) => ({
            label: menuText(this.strings, 'GUI:' + name, label),
            tooltip: menuText(this.strings, 'STT:SingleButton' + (target === Menu.Home ? 'Back' : name), tooltip),
            isBottom: target === Menu.Home,
            onClick: () => this.controller.goToScreen(target, target === Menu.LoadGame ? {} : undefined),
        });
        this.controller.toggleMainVideo(true);
        this.controller.setSidebarButtons([
            button('NewCampaign', 'New Campaign', Menu.CampaignSelect, 'Start a new campaign'),
            button('LoadSavedGame', 'Load Saved Game', Menu.LoadGame, 'Continue a saved game'),
            button('Skirmish', 'Skirmish', Menu.Skirmish, 'Play a skirmish against the AI'),
            button('MainMenu', 'Main Menu', Menu.Home, 'Return to the main menu'),
        ]);
        this.controller.showSidebarButtons();
    }

    async onLeave(): Promise<void> {
        await this.controller.hideSidebarButtons();
    }
}
