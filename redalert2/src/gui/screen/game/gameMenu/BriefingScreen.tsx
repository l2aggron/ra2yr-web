import React from 'react';
import type { Strings } from '@/data/Strings';
import { Engine } from '@/engine/Engine';
import { readMissionInfo } from '@/game/campaign/MissionInfo';
import { HtmlView } from '@/gui/jsx/HtmlView';
import { jsx, type JsxElement } from '@/gui/jsx/jsx';
import { GameMenuScreen } from '../GameMenuScreen';

function Briefing({ strings, text }: { strings: Strings; text: string }) {
    return <div className="campaign-briefing">
        <div>{strings.get('GUI:Briefing')}</div>
        <div data-r-tooltip={strings.get('STT:BriefingLabelContent')}>{text}</div>
    </div>;
}

export class BriefingScreen extends GameMenuScreen {
    constructor(private strings: Strings, private renderer: { render(node: JsxElement): any[] }) {
        super();
    }

    onEnter({ scenario, onCancel }: { scenario: string; onCancel(): void }) {
        const strings = this.strings;
        const key = readMissionInfo(Engine.getIni(Engine.getFileNameVariant('mission.ini')), scenario)?.briefing;
        const text = strings.get(key && strings.has(key) ? key : 'Brief:Error');
        this.controller.setSidebarButtons([{
            label: strings.get('GUI:Return'), tooltip: strings.get('STT:BriefingButtonReturn'),
            isBottom: true, onClick: onCancel,
        }]);
        this.controller.showSidebarButtons();
        this.controller.toggleContentAreaVisibility(true);
        const [component] = this.renderer.render(jsx(HtmlView, {
            width: '100%', height: '100%', component: Briefing, props: { strings, text },
        }));
        this.controller.setMainComponent(component);
    }

    async onLeave() {
        this.controller.hideSidebarButtons();
        this.controller.toggleContentAreaVisibility(false);
    }
}
