// Paste into a skirmish console, then await RA2Liveness.run() at game speed 6.
// The house timer, team list and factories are simulation state, also on a zero-bot map.
(() => {
    let attached;
    const attach = () => {
        const game = window.__ra2debug?.game;
        if (!game?.houseProduction || !game.aiTriggers || game.isCampaign) throw Error('Start a skirmish first');
        attached = game;
        return game;
    };
    const detach = () => { attached = undefined; };
    function snapshot() {
        const game = attached ?? attach();
        const { houses, items } = game.houseProduction.debugState();
        return game.getAllPlayers().flatMap((p, i) => {
            if (!p.isAi || p.isNeutral || p.isObserver || game.botManager.bots.has(p)) return [];
            const timer = game.aiTriggers.state(p);
            return [{
                name: p.name, difficulty: p.aiDifficulty, tick: game.currentTick, defeated: p.defeated,
                active: p.aiTriggersActive, lastPass: timer.start, credits: p.credits,
                buildings: p.buildings.size, choices: houses[i].choices,
                teams: game.teams.filter(t => t.owner === p).map(t => t.type.name),
                factories: items.filter(item => game.getObjectById(item.building)?.owner === p),
            }];
        });
    }
    async function run({ ticks = 25000 } = {}) {
        const game = attach();
        const start = game.currentTick;
        const progress = new Map(snapshot().map(row => [row.name, {
            name: row.name, initial: row.lastPass, selected: false, built: false, teamed: false,
        }]));
        try {
            if (!progress.size) throw Error('No retail AI houses');
            let last = start, advanced = performance.now();
            while (true) {
                for (const row of snapshot()) {
                    const p = progress.get(row.name);
                    p.selected ||= row.lastPass > p.initial && row.active;
                    p.built ||= row.factories.length > 0;
                    p.teamed ||= row.teams.length > 0;
                }
                if (game.currentTick - start >= ticks || window.__ra2debug.game !== game) break;
                if (game.currentTick !== last) advanced = performance.now();
                if (performance.now() - advanced > 30000) throw Error('Simulation stalled at tick ' + last);
                last = game.currentTick;
                await new Promise(resolve => setTimeout(resolve, 250));
            }
            const rows = [...progress.values()].map(p => ({ ...p, pass: p.selected && p.built && p.teamed }));
            console.table(rows);
            const pass = rows.every(row => row.pass);
            console.log(pass ? 'PASS' : 'FAIL', game.currentTick - start, 'ticks');
            return { pass, rows };
        } finally {
            detach();
        }
    }
    window.RA2Liveness = { run, snapshot, attach, detach, help: () => console.log('await RA2Liveness.run({ ticks: 25000 })') };
})();
