import type { Strings } from '@/data/Strings';
import { menuText } from '../mainMenu/main/SinglePlayerScreen';

export interface GameSpeedControl {
    readonly value: number;
    onChange(position: number): void;
}

const names = ['Slowest', 'Slower', 'Slow', 'Medium', 'Fast', 'Faster', 'Fastest'];

export function speedLabel(strings: Pick<Strings, 'get' | 'has'>, position: number, classic = true) {
    const name = names[position];
    if (!name) return ''; // A legacy scroll preference can lie outside the slider range.
    return menuText(strings, 'TXT_' + name.toUpperCase(), name) + (classic && position === 4 ? ' (classic)' : '');
}
