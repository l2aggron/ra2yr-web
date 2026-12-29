import { speedLabel } from '../../options/speedLabel';
import React from 'react';
import type { Strings } from '@/data/Strings';
import type { CampaignDifficulty } from '@/game/gameopts/GameOpts';
import { Slider } from '@/gui/component/Slider';
import { menuText } from './SinglePlayerScreen';

// Dialog 148 uses the full 800 x 600 screen as its coordinate system.
const px = (x: number) => Math.round(x * 800 / 533);
const py = (y: number) => Math.round(y * 600 / 369);
export type CampaignId = 'ALL1' | 'SOV1' | 'TUT1';
interface Emblem {
    id: CampaignId;
    side: string;
    image: string;
    x: number;
    y: number;
    width: number;
    height: number;
    caption?: number;
}

const classicEmblems: Emblem[] = [
    { id: 'ALL1', side: 'Allied', image: 'fsalg', x: 30, y: 26, width: 570, height: 135 },
    { id: 'TUT1', side: 'Tutorial', image: 'fsbclg', x: 82, y: 187, width: 468, height: 108 },
    { id: 'SOV1', side: 'Soviet', image: 'fsslg', x: 98, y: 298, width: 444, height: 149 },
];
const expansionEmblems: Emblem[] = [
    { id: 'ALL1', side: 'Allied', image: 'fsalg', width: 260, height: 136, x: px(125), y: py(34), caption: py(123) },
    { id: 'SOV1', side: 'Soviet', image: 'fsslg', width: 260, height: 136, x: px(125), y: py(216), caption: py(304) },
];

export function campaignLayout(classic: boolean) {
    return classic ? {
        classic, emblems: classicEmblems, palette: 'fsscrn.pal',
        difficulty: { left: 60, top: 490 }, speed: { left: 360, top: 490 },
    } : {
        classic, emblems: expansionEmblems, palette: undefined,
        difficulty: { left: px(137), top: py(140) }, speed: { left: px(137), top: py(178) },
    };
}
export interface CampaignProps {
    layout: ReturnType<typeof campaignLayout>;
    strings: Strings;
    speed: number;
    onSpeed: (value: number) => void;
    difficulty: CampaignDifficulty;
    getLabel: (value: number | string) => string;
    onDifficulty: (difficulty: CampaignDifficulty) => void;
    onHover: (id?: CampaignId) => void;
    onSelect: (id: CampaignId) => void;
}

export function CampaignView({ layout, strings, speed, onSpeed, difficulty, getLabel, onDifficulty, onHover, onSelect }: CampaignProps) {
    const { classic } = layout;
    const speedCaption = menuText(strings, 'GUI:GameSpeed', 'Game Speed');
    const label = menuText(strings, 'GUI:Difficulty', 'Difficulty');
    return <div style={{ position: 'relative', color: 'yellow', textAlign: 'center' }}>
        {layout.emblems.map(({ id, side, x, y, width, height, caption }) => {
            const name = classic ? menuText(strings, 'STT:CampaignAnim' + side, side) : menuText(strings, 'STT:' + side + 'CampaignIcon', side + ' Campaign');
            return <React.Fragment key={id}>
                <button type="button" data-campaign={id} aria-label={name}
                    data-r-tooltip={menuText(strings, 'STT:CampaignAnim' + side, name)}
                    style={{ position: 'absolute', left: x, top: y, width, height,
                        border: 0, background: 'transparent', pointerEvents: 'auto' }}
                    onPointerEnter={() => onHover(id)} onPointerLeave={() => onHover()}
                    onPointerCancel={() => onHover()} onClick={() => onSelect(id)} />
                {caption !== undefined && <div style={{ position: 'absolute', top: caption, width: 632 }}>{name}</div>}
            </React.Fragment>;
        })}
        <style>{`
            #ra2web-root :is(.campaign-slider, .campaign-speed) input[type=range] { width: 100%; margin: 0; pointer-events: auto; }
            #ra2web-root :is(.campaign-slider, .campaign-speed) input[type=text] { position: absolute; top: ${classic ? 48 : py(27)}px; left: ${classic ? 0 : px(66)}px;
                width: ${classic ? 210 : px(75)}px; height: 16px; margin: 0; padding: 0; line-height: 16px;
                background: transparent; border: none; color: inherit; text-align: center; }
            #ra2web-root .campaign-speed input[type=text] { width: ${classic ? 210 : 170}px; }
        `}</style>
        <div className="campaign-slider" style={{ position: 'absolute', ...layout.difficulty, width: px(140) }}>
            <Slider min={0} max={2} step={1} value={difficulty} getLabel={getLabel} aria-label={label}
                data-r-tooltip={menuText(strings, 'STT:CampaignSliderDifficulty', 'Choose campaign difficulty')}
                style={{ width: px(140), height: py(14) }}
                onChange={e => onDifficulty(e.target.valueAsNumber as CampaignDifficulty)} />
            <div style={{ position: 'absolute', top: classic ? 28 : py(27), width: classic ? 210 : px(75), lineHeight: '16px' }}>{label}</div>
        </div>
        <div className="campaign-speed" style={{ position: 'absolute', ...layout.speed, width: px(140) }}>
            <Slider min={0} max={6} step={1} value={speed} getLabel={value => speedLabel(strings, Number(value))}
                aria-label={speedCaption} style={{ width: px(140), height: py(14) }}
                onChange={e => onSpeed(e.target.valueAsNumber)} />
            <div style={{ position: 'absolute', top: classic ? 28 : py(27), width: classic ? 210 : px(75), lineHeight: '16px' }}>{speedCaption}</div>
        </div>
    </div>;
}
