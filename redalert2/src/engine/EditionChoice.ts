export type Edition = 'ra2' | 'yr';

export function decideEdition(query: string, stored: string | undefined, hadGame: boolean, config: string) {
    const requested = new URLSearchParams(query).get('edition');
    if (requested === 'yr' || requested === 'ra2') return { edition: requested, save: false } as const;
    if (stored === 'ra2' || stored === 'yr') return { edition: stored, save: false } as const;
    return { edition: hadGame ? (config === 'yr' ? 'yr' : 'ra2') : undefined, save: true } as const;
}

export const games = { ra2: 'Red Alert 2', yr: "Yuri's Revenge" };

export function editionButton(classic: boolean) {
    const edition: Edition = classic ? 'yr' : 'ra2';
    const label = games[edition];
    return { edition, label, tooltip: 'Switch to ' + label };
}

export function chooserTitle(language: string) {
    return language.startsWith('zh') ? '选择游戏' : 'Choose a game';
}

export function switchUrl(href: string) {
    const url = new URL(href);
    // A mission or a campaign belongs to one edition.
    for (const name of ['edition', 'mission', 'campaign']) url.searchParams.delete(name);
    // The previous menu route belongs to the old engine.
    url.hash = '';
    return url.href;
}
