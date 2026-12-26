import { expect, test } from 'bun:test';
import type { Team, TeamMember } from '@/game/team/Team';

// AC-13 runs on the helper laptop. Track passengers before boarding removes
// them from the active member list. A line with no boarding cannot pass.
test('AC-13 retail line 14 boards the team twice with the same hash', async () => {
    const { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } = await import('@/test/support/headlessGame');
    const { createCampaignGameOpts } = await import('@/game/gameopts/CampaignGameOpts');
    const { GameStatus } = await import('@/game/Game');
    const engine = await loadHeadlessEngine(locateGameRes().dir!);
    async function replay(name: string) {
        const mapFile = loadMapFile(engine, name);
        const game = await createHeadlessGame({
            mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'campaign-transport',
            timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
        });
        const boarding = new Map<Team, Set<TeamMember>>();
        try {
            game.start();
            for (let tick = 1; tick <= 9000 && game.status !== GameStatus.Ended; tick++) {
                game.update();
                for (const team of game.teams as Team[]) {
                    if (!team.isRunning || team.type.script?.lines[team.cursor]?.action !== 14) {
                        boarding.delete(team);
                        continue;
                    }
                    const passengers = boarding.get(team) ?? new Set<TeamMember>();
                    boarding.set(team, passengers);
                    for (const member of team.members) {
                        if (!member.transportTrait && member.teamInitiated && team.memberView(member).live) {
                            passengers.add(member);
                        }
                    }
                    if (!team.stepCompleted || !passengers.size) continue;
                    const cargo = team.members.flatMap(member => member.transportTrait?.units ?? []);
                    for (const passenger of passengers) expect(cargo.includes(passenger)).toBe(true);
                    return { tick, passengers: passengers.size, hash: game.getHash() };
                }
            }
        } finally {
            game.dispose();
        }
    }
    for (const name of ['all04dmd.map', 'sov07tmd.map']) {
        const first = await replay(name);
        if (!first) continue;
        expect(await replay(name)).toEqual(first);
        return;
    }
    throw new Error('No boarding completed within 9000 ticks on either map');
}, 300_000);
