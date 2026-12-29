import { Engine } from '@/engine/Engine';
import type { IniFile } from '@/data/IniFile';
import type { Strings } from '@/data/Strings';
import { ChannelType } from '@/engine/sound/ChannelType';
import type { Sound } from '@/engine/sound/Sound';
import { campaignEntry, CAMPAIGN_DEFAULT_SPEED, startMission } from '@/game/gameopts/CampaignGameOpts';
import type { CampaignDifficulty } from '@/game/gameopts/GameOpts';
import type { MessageBoxApi } from '@/gui/component/MessageBoxApi';
import { HtmlView } from '@/gui/jsx/HtmlView';
import { jsx } from '@/gui/jsx/jsx';
import type { JsxRenderer } from '@/gui/jsx/JsxRenderer';
import type { UiObjectSprite } from '@/gui/UiObjectSprite';
import { StorageKey, type LocalPrefs } from '@/LocalPrefs';
import type { RootController } from '../../RootController';
import { MainMenuScreenType as Menu } from '../../ScreenType';
import { MainMenuScreen } from '../MainMenuScreen';
import { menuText } from './SinglePlayerScreen';
import { CampaignView, campaignLayout, type CampaignId, type CampaignProps } from './CampaignView';

function repeat(callback: () => void, ms: number): () => void {
    const timer = setInterval(callback, ms);
    return () => clearInterval(timer);
}

export class CampaignSelectScreen extends MainMenuScreen {
    private speed: number = CAMPAIGN_DEFAULT_SPEED;
    private difficulty: CampaignDifficulty = 1;
    private sprites = new Map<CampaignId, UiObjectSprite>();
    private stopHover?: () => void;

    constructor(private strings: Strings, private renderer: JsxRenderer, private root: RootController,
        private prefs: Pick<LocalPrefs, 'getItem' | 'setItem'>, private messages: MessageBoxApi,
        private sound: Sound | undefined, private battles: () => IniFile, private schedule = repeat) {
        super();
        this.title = menuText(strings, 'GUI:CampaignMenu', 'Campaign');
    }

    onEnter(): void {
        const speed = this.prefs.getItem(StorageKey.CampSpeed);
        this.speed = speed !== undefined && /^[0-6]$/.test(speed) ? Number(speed) : CAMPAIGN_DEFAULT_SPEED;
        const saved = this.prefs.getItem(StorageKey.CampDifficulty);
        if (saved === '0' || saved === '1' || saved === '2') this.difficulty = Number(saved) as CampaignDifficulty;
        const labels = ['Easy', 'Normal', 'Hard'].map(name => menuText(this.strings, 'TXT_' + name.toUpperCase(), name));
        const layout = campaignLayout(Engine.isRedAlert2());
        const props: CampaignProps = {
            layout,
            strings: this.strings,
            speed: this.speed,
            onSpeed: value => {
                this.speed = value;
                this.prefs.setItem(StorageKey.CampSpeed, String(value));
            },
            difficulty: this.difficulty,
            getLabel: value => labels[Number(value)],
            onDifficulty: value => {
                this.difficulty = value;
                this.prefs.setItem(StorageKey.CampDifficulty, String(value));
            },
            onSelect: id => this.select(id),
            onHover: id => this.hover(id),
        };
        this.controller.toggleMainVideo(false);
        this.controller.setMainComponent(this.renderer.render(jsx('container', { width: 632, height: 568 },
            jsx('sprite', { image: 'fsbkgdlg.shp', palette: layout.palette ?? 'fsbkgdlg.pal' }),
            ...layout.emblems.map(({ id, image, x, y }) => jsx('sprite', {
                image: image + '.shp', palette: layout.palette ?? image + '.pal', x, y,
                ref: (sprite: UiObjectSprite) => this.sprites.set(id, sprite),
            })),
            jsx(HtmlView, { width: 632, height: 568, component: CampaignView, props }),
        ))[0]);
        this.controller.setSidebarButtons([{
            label: menuText(this.strings, 'GUI:Back', 'Back'),
            tooltip: menuText(this.strings, 'STT:CampaignButtonBack', 'Return to Single Player'),
            isBottom: true,
            onClick: () => this.controller.goToScreen(Menu.SinglePlayer),
        }]);
        this.controller.showSidebarButtons();
    }

    private select(id: CampaignId): void {
        this.hover();
        const entry = campaignEntry(this.battles(), id, this.difficulty, this.speed);
        if (!entry) {
            void this.messages.alert(`Campaign ${id} is unavailable.`, menuText(this.strings, 'GUI:OK', 'OK'));
            return;
        }
        startMission(this.root, entry);
    }

    private hover(id?: CampaignId): void {
        this.stopHover?.();
        this.stopHover = undefined;
        if (!id) return;
        const sprite = this.sprites.get(id)!;
        let ticks = 0;
        // gamemd.c:442443-442469 draws, increments and wraps the frame at the SHP count.
        const cancel = this.schedule(() => {
            sprite.setFrame(++ticks % 5);
            if (ticks === 5) {
                this.sound?.play(id === 'TUT1' ? 'BootCampSelect' :
                    id === 'ALL1' ? 'AlliedCampaignSelect' : 'SovietCampaignSelect', ChannelType.Ui);
            }
        }, 100);
        this.stopHover = () => {
            cancel();
            sprite.setFrame(0);
        };
    }

    async onLeave(): Promise<void> {
        this.hover();
        // Remove the emblems first: a hover during the slide-out has no sprite to animate.
        this.controller.setMainComponent();
        this.sprites.clear();
        await this.controller.hideSidebarButtons();
    }

    destroy(): void {
        this.hover();
    }
}
