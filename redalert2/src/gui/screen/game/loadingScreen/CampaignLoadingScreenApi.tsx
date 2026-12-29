import React from 'react';
import { Object3D } from 'three';
import { Engine } from '@/engine/Engine';
import { ImageUtils } from '@/engine/gfx/ImageUtils';
import { readCampaigns } from '@/game/campaign/CampaignList';
import { missionLoadColor, readMissionInfo } from '@/game/campaign/MissionInfo';
import type { CampaignOpts } from '@/game/gameopts/GameOpts';
import { HtmlContainer } from '@/gui/HtmlContainer';
import type { HtmlReactElement } from '@/gui/HtmlReactElement';
import { UiObject } from '@/gui/UiObject';
import { HtmlView } from '@/gui/jsx/HtmlView';
import { jsx } from '@/gui/jsx/jsx';
import { UiComponent } from '@/gui/jsx/UiComponent';
import type { LoadingScreenApi } from './LoadingScreenApi';

type Point = { x: number; y: number };
type Props = {
    viewport: Point;
    info: NonNullable<ReturnType<typeof readMissionInfo>>;
    strings: { get(key: string): string };
    color: string;
    progressSrc: string;
};

function Overlay({ viewport, info, strings, color, progressSrc, percent }: Props & { percent: number }) {
    return <div className="campaign-loading" style={{ left: viewport.x, top: viewport.y, color }}>
        <div className="mission-title" style={{ left: 10, top: 10 }}>{info.message && strings.get(info.message)}</div>
        <div className="mission-objectives" style={{ left: info.x, top: 40 + info.y, width: 400 }}>
            {info.objectives && strings.get(info.objectives)}
        </div>
        <div style={{ left: 169, top: 567, width: Math.floor(456 * percent / 100), overflow: 'hidden' }}>
            <img src={progressSrc} width={456} height={25} alt="" />
        </div>
    </div>;
}

// ceiling: the menu viewport is 800x600. A 640-wide menu needs the LS640 set.
export class CampaignLoadingScreen extends UiComponent<Props> {
    private sprites: { sprite: UiObject; offset: number }[] = [];
    private overlay?: HtmlReactElement<Props & { percent: number }>;
    private lastPercent = 0;
    private lastRender = -Infinity;

    createUiObject() {
        return new UiObject(new Object3D(), new HtmlContainer());
    }

    defineChildren() {
        const { viewport, info } = this.props;
        const strip = (image: string, palette: string, offset: number) => jsx('sprite', {
            image, palette, x: viewport.x, y: viewport.y + offset,
            ref: (sprite: UiObject) => this.sprites.push({ sprite, offset }),
        });
        return jsx('fragment', null,
            strip('ttlbr800.shp', 'ldscrn.pal', 0),
            strip(info.background.toLowerCase(), info.palette.toLowerCase(), 40),
            strip('spldbrl.shp', 'spldbr.pal', 560),
            jsx(HtmlView, {
                innerRef: (el: HtmlReactElement) => this.overlay = el,
                component: Overlay, props: { ...this.props, percent: 0 },
            }));
    }

    updateViewport(viewport: Point) {
        this.overlay?.applyOptions(options => options.viewport = viewport);
        for (const { sprite, offset } of this.sprites) sprite.setPosition(viewport.x, viewport.y + offset);
    }

    onLoadProgress(value: number) {
        const percent = Math.min(100, Math.floor(value));
        if (percent <= this.lastPercent) return;
        const now = performance.now();
        if (percent < 100 && now - this.lastRender < 1000 / 15) return;
        this.lastRender = now;
        this.lastPercent = percent;
        this.overlay?.applyOptions(options => options.percent = percent);
    }
}

export class CampaignLoadingScreenApi implements LoadingScreenApi {
    private screen?: CampaignLoadingScreen;
    private object?: UiObject;

    constructor(
        private campaign: CampaignOpts,
        private rules: { colors: Map<string, { asHexString(): string }> },
        private strings: Props['strings'],
        private scene: { menuViewport: Point; add(obj: UiObject): void; remove(obj: UiObject): void },
        private renderer: { render(element: any): UiObject[] },
    ) {}

    async start() {
        const id = this.campaign.campaignId?.toUpperCase();
        const entry = id ? readCampaigns(Engine.getIni(Engine.getFileNameVariant('battle.ini'))).find(c => c.id.toUpperCase() === id) : undefined;
        const info = readMissionInfo(Engine.getIni(Engine.getFileNameVariant('mission.ini')), this.campaign.scenario, entry);
        if (!info?.background) return;
        for (const file of [info.background, info.palette, 'ttlbr800.shp', 'ldscrn.pal',
            'spldbrl.shp', 'spldbr.shp', 'spldbr.pal']) {
            if (!file || !Engine.vfs?.fileExists(file.toLowerCase())) {
                console.warn('[CampaignLoadingScreen] Missing file', file);
                return;
            }
        }
        const bar = ImageUtils.convertShpToCanvas(Engine.getImages().get('spldbr.shp')!,
            Engine.getPalettes().get('spldbr.pal')!);
        const [object] = this.renderer.render(jsx(CampaignLoadingScreen, {
            ref: (screen: CampaignLoadingScreen) => this.screen = screen,
            viewport: this.scene.menuViewport, info, strings: this.strings,
            color: this.rules.colors.get(missionLoadColor(entry))?.asHexString(),
            progressSrc: bar.toDataURL(),
        }));
        this.object = object;
        this.scene.add(object);
    }

    onLoadProgress(percent: number) { this.screen?.onLoadProgress(percent); }
    updateViewport() { this.screen?.updateViewport(this.scene.menuViewport); }

    dispose() {
        if (this.object) {
            this.scene.remove(this.object);
            this.object.destroy();
            this.object = undefined;
            this.screen = undefined;
        }
    }
}
