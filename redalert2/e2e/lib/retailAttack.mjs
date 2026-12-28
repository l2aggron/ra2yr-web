export function attackSides(side) {
    const sides = ['Americans', 'Russians', 'YuriCountry'];
    if (!side) return sides;
    if (!sides.includes(side)) throw new Error('Unknown E2E_AI_ATTACK_BOT ' + side);
    return [side];
}

// Passed directly to page.evaluate. Only plain observations leave the page.
export function observeAttack({ debug = window.__ra2debug, record, vehicle, damage }) {
    const { game, localPlayer: me, worldScene } = debug;
    const bot = game.getCombatants().find(p => p.isAi);
    const seen = new WeakSet();
    // TeamData.read marks aimd.ini entries global and map entries local.
    const globals = new Set(game.teamData.teamTypes.filter(t => t.isGlobal).map(t => t.name));
    const rec = record ?? (window.__e2eAttack = {});
    rec.teams = [];
    game.events.subscribe(damage, e => {
        if (!rec.contact || rec.vehicleDamage || game.currentTick > rec.contact.tick + 900) return;
        const source = e.attacker;
        const obj = source?.obj;
        if ((source?.player ?? obj?.owner ?? source?.owner) !== bot ||
            e.target?.owner !== me || !(e.damageHitPoints > 0)) return;
        const row = { tick: game.currentTick, attacker: obj?.name ?? source?.name ?? null,
            target: e.target.name, hp: e.damageHitPoints };
        rec.damage ??= row;
        if (obj?.type === vehicle) rec.vehicleDamage = row;
    });
    // A yard's `tile` is its north corner. A Floating Disc shoots from beyond 6 cells of that corner, so the
    // distance goes to the nearest cell the object stands on.
    const gap = (v, from, size = 1) => v - Math.max(from, Math.min(v, from + size - 1));
    const distanceTo = (rx, ry, o) => {
        const size = o.getFoundation?.();
        return Math.hypot(gap(rx, o.tile.rx, size?.width), gap(ry, o.tile.ry, size?.height));
    };
    const alive = o => o.isSpawned && !o.isDestroyed && o.tile;
    const sample = () => {
        const tick = game.currentTick;
        for (const t of game.teams) {
            if (t.owner !== bot) continue;
            const team = t.type.name;
            if (!seen.has(t)) {
                seen.add(t);
                rec.teams.push({ tick, team, members: t.members.map(m => m.name) });
            }
            if (rec.contact) continue;
            for (const u of t.members) {
                if (u.owner !== bot || u.type !== vehicle || !alive(u)) continue;
                const { rx, ry, z = 0 } = u.tile;
                const distance = Math.min(...me.getOwnedObjects().filter(o => o.owner === me && alive(o))
                    .map(o => distanceTo(rx, ry, o)));
                if (distance > 6) continue;
                const { width, height } = worldScene.viewport;
                rec.contact = {
                    tick, team, unit: u.name, distance, tile: [rx, ry, z], global: globals.has(team),
                    clear: !game.mapShroudTrait.getPlayerShroud(me).isShrouded(u.tile, u.tileElevation ?? 0),
                    camera: { pan: worldScene.cameraPan.getPan(), zoom: worldScene.cameraZoom.getZoom(),
                        viewport: { width, height } },
                };
                break;
            }
        }
    };
    if (record) return sample;
    window.__e2eSampleAttack = sample;
    sample();
}
