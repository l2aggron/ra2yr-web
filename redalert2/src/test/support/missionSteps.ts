type Targets = { house: string; names: string[]; at?: [number, number] };
type Destroy = Targets & { kind: 'destroy' };
export type Attack = Targets & { kind: 'attack'; unit: string; distance?: number; count?: number };
export type Action = { kind: 'sacrifice'; enemy: string } | Destroy | Attack;
export type Step = { id: string; within: number; action?: Action; prepare?: Destroy };

export const paths: Record<string, { win: Step[]; lose: Step[] }> = {
    all03umd: {
        win: [
            { id: '0C61D62C', within: 500,
                action: { kind: 'attack', house: 'YuriCountry', names: ['NAMISL'], at: [48, 89], unit: 'SREF', distance: 4, count: 32 } },
            { id: '0C61D87C', within: 165 },
        ],
        lose: [{ id: '0BE20ACC', within: 100, action: { kind: 'sacrifice', enemy: 'YuriCountry' } }],
    },
    sov06lmd: {
        win: [
            { id: '08B8E03C', within: 32,
                action: { kind: 'destroy', house: 'Americans', names: ['YABRCK', 'YACNST', 'YAWEAP', 'YAPOWR'] } },
            { id: '08BE205C', within: 32,
                action: { kind: 'destroy', house: 'Alliance', names: ['YABRCK', 'YAWEAP', 'YAPOWR'] } },
            { id: '08BEB06C', within: 500,
                prepare: { kind: 'destroy', house: 'YuriCountry', names: ['YABRCK', 'YACNST', 'YAWEAP', 'YAPOWR'] },
                action: { kind: 'attack', house: 'YuriCountry', names: ['YACOMD'], unit: 'APOC' } },
            { id: '0907E1DC', within: 2 },
            { id: '09078A2C', within: 905 },
            { id: '0B1EE03C', within: 2 },
            { id: '068847BC', within: 125 },
        ],
        lose: [{ id: '0B1E809C', within: 100, action: { kind: 'sacrifice', enemy: 'YuriCountry' } }],
    },
};
