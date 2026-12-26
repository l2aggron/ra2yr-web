import React from 'react';
import { SideType } from '@/game/SideType';
import { MusicType } from '@/engine/sound/Music';
import type { Sound } from '@/engine/sound/Sound';
import { SoundKey } from '@/engine/sound/SoundKey';
import { ChannelType } from '@/engine/sound/ChannelType';
import { jsx, createRef } from '@/gui/jsx/jsx';
import { HtmlView } from '@/gui/jsx/HtmlView';
import type { HtmlReactElement } from '@/gui/HtmlReactElement';
import type { UiObjectSprite } from '@/gui/UiObjectSprite';
import { MainMenuScreenType } from '../../ScreenType';
import { MainMenuScreen } from '../MainMenuScreen';
import { animation, missionScore, scoreArt } from './MissionScore';

interface Params {
    side: SideType;
    score: ReturnType<typeof missionScore>;
    /** Campaigns also supply this callback for the final PostScore movie. */
    allowLoad?: boolean;
    onContinue?: () => void;
}

interface Line {
    id: string;
    text: string;
    tooltip?: string;
}

function ScoreText({ lines }: { lines: Line[] }) {
    return <div className="mission-score">
        {lines.map(line => <div key={line.id} className={line.id}
            data-r-tooltip={line.tooltip}>{line.text}</div>)}
    </div>;
}

function schedule(update: () => void) {
    const timer = setInterval(update, 15);
    return () => clearInterval(timer);
}

export class MissionScoreScreen extends MainMenuScreen {
    private params!: Params;
    private opened = 0;
    private closed = false;
    private cancel?: () => void;
    private loop?: ReturnType<Sound['play']>;

    constructor(private strings: { get(key: string): string },
        private renderer: { render(node: any): any[] }, private sound?: Sound,
        private now = () => performance.now(), private repeat = schedule) {
        super();
        this.musicType = MusicType.Score;
    }

    async onEnter(params?: Params) {
        // Viewport changes leave and enter the same instance without route parameters.
        if (params) {
            this.params = params;
            this.opened = this.now();
            this.closed = false;
        }
        // A resize during the slide-out after Continue must not start the sound and the timer again.
        if (this.closed) return;
        const { side, score, onContinue } = this.params;
        const get = (key: string) => this.strings.get(key);
        this.title = get('GUI:StandaloneScore');
        this.controller.toggleMainVideo(false);
        this.controller.setSidebarButtons([{
            label: get('GUI:Continue'), tooltip: get('STT:StandScoreButtonReturn'),
            isBottom: true,
            onClick: () => {
                this.closed = true;
                if (onContinue) onContinue();
                else this.controller.goToScreen(MainMenuScreenType.Home);
            },
        }, ...(this.params.allowLoad ? [{
            label: get('GUI:LoadGame'),
            onClick: () => this.controller.goToScreen(MainMenuScreenType.LoadGame, { result: this.params }),
        }] : [])]);
        this.controller.showSidebarButtons();

        const lines: Line[] = [
            { id: 'rank', text: get(score.title), tooltip: get('STT:StandScoreTitle') },
            { id: 'message', text: get(score.message), tooltip: get('STT:StandScoreMessage') },
            { id: 'heads', text: get('GUI:HeadsTaken') },
            { id: 'kills', text: String(score.kills), tooltip: get('STT:StandScoreKills') },
            { id: 'par-label', text: get('GUI:ParTime') },
            { id: 'your-label', text: get('GUI:YourTime') },
            { id: 'par-time', text: score.parTime, tooltip: get('STT:StandScoreParTime') },
            { id: 'your-time', text: score.yourTime, tooltip: get('STT:StandScoreYourTime') },
        ];
        // ceiling: no brightness trail, transition SHP or 640-wide art.
        const typed = (state: ReturnType<typeof animation>) => lines.map(line => ({
            ...line, text: line.text.slice(0, line.id === 'message' ? state.message : state.letters),
        }));
        const [image, palette, emblem] = scoreArt(side);
        const sprite = createRef<UiObjectSprite>();
        let view: HtmlReactElement<{ lines: Line[] }>;
        let state = animation(this.now() - this.opened);
        const allied = side === SideType.GDI;
        const [component] = this.renderer.render(jsx('container', { width: '100%', height: '100%' },
            jsx('sprite', { image, palette }),
            jsx('sprite', { image: emblem, palette, x: allied ? 104 : 103, y: allied ? 142 : 130,
                frame: state.frame, ref: sprite }),
            jsx(HtmlView, { width: '100%', height: '100%', component: ScoreText,
                innerRef: (ref: typeof view) => view = ref, props: { lines: typed(state) } })));
        this.controller.setMainComponent(component);
        this.loop = this.sound?.play(SoundKey.ScoreAnimSound, ChannelType.Ui);
        const longest = Math.max(...lines.filter(line => line.id !== 'message').map(line => line.text.length));
        this.cancel = this.repeat(() => {
            const next = animation(this.now() - this.opened);
            if (next.frame !== state.frame) sprite.current?.setFrame(next.frame);
            const messageChanged = state.message < lines[1].text.length && next.message !== state.message;
            if (messageChanged) this.sound?.play(SoundKey.MessageCharTyped, ChannelType.Ui);
            if (messageChanged || (state.letters < longest && next.letters !== state.letters)) {
                view.applyOptions(options => options.lines = typed(next));
            }
            state = next;
        });
    }

    async onLeave() {
        this.cancel?.();
        this.loop?.stop();
        await this.controller.hideSidebarButtons();
    }
}
