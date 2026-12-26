import type { IniFile } from '@/data/IniFile';
import type { Player } from '@/game/Player';
import { SideType } from '@/game/SideType';

export function readRanking(map: IniFile) {
    const section = map.getSection('Ranking');
    const par = ['Easy', 'Medium', 'Hard'].map(level => {
        const value = section?.getString('ParTime' + level);
        if (!value) return 60;
        const [hours, minutes, seconds] = value.split(':').map(Number);
        return hours * 3600 + minutes * 60 + seconds;
    });
    const text = (prefix: string) => ({
        title: section?.getString(prefix + 'Title') || 'GUI:No' + prefix + 'Title',
        message: section?.getString(prefix + 'Message') || 'GUI:No' + prefix + 'Message',
    });
    return { par, under: text('UnderPar'), over: text('OverPar') };
}

function format(seconds: number) {
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
        .map(value => String(value).padStart(2, '0')).join(':');
}

export function missionScore(ranking: ReturnType<typeof readRanking>, difficulty: number, ms: number,
    houses: Pick<Player, 'isInPlayerControl' | 'getMissionKills'>[]) {
    // Retail counts sixty 16 ms ticks per displayed second (asm:1230667).
    const seconds = Math.floor(ms / (16 * 60));
    const par = ranking.par[difficulty];
    const kills = houses.reduce((n, house) => n + (house.isInPlayerControl ? house.getMissionKills() : 0), 0);
    return { ...(seconds <= par ? ranking.under : ranking.over), kills, parTime: format(par), yourTime: format(seconds) };
}

export class MissionTimer {
    private start?: number;
    private total = 0;
    /** The menu, chrono screen and movies can hold the clock at the same time. */
    private holds = new Set<string>();

    constructor(private now = () => performance.now()) {
        this.start = this.now();
    }
    resume(reason: 'menu' | 'chrono' | 'movie') {
        if (this.holds.delete(reason) && !this.holds.size) this.start = this.now();
    }
    pause(reason: 'menu' | 'chrono' | 'movie' | 'end') {
        this.total = this.elapsed();
        this.start = undefined;
        this.holds.add(reason);
    }
    stop() {
        this.pause('end');
    }
    elapsed() {
        return this.total + (this.start === undefined ? 0 : this.now() - this.start);
    }
}

export function scoreArt(side: SideType) {
    if (side === SideType.GDI) return ['ascrbkmd.shp', 'ascore.pal', 'ascramd.shp'];
    if (side === SideType.Nod) return ['sscrbkmd.shp', 'sscore.pal', 'sscramd.shp'];
    return ['sycrbkmd.shp', 'yscore.pal', 'sycramd.shp'];
}

export function animation(ms: number) {
    const step = Math.floor(ms / 100);
    return {
        frame: step < 44 ? step : 29 + (step - 44) % 15,
        letters: Math.floor(ms / 30),
        message: 3 * Math.floor(ms / 15),
    };
}
