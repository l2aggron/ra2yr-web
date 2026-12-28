import type { Game } from "@/game/Game";
import type { Player } from "@/game/Player";
import { pushHashDouble } from "@/util/math";
import type { AiTriggerType } from "./AiTriggerType";
import { conditionMet } from "./aiTriggerConditions";
import { createTeam, type Team, type TeamHouse } from "./Team";
import type { TeamType } from "./TeamTypes";

interface HouseState {
    start: number;
    left: number;
    ratio: number;
    defenceTeams: number;
}

export class AiTriggerSelection {
    private readonly houses = new Map<TeamHouse, HouseState>();
    private readonly changed = new Set<TeamType>();

    constructor(private readonly game: Game, readonly lines: AiTriggerType[], private readonly difficulty: number,
        readonly ignoreGlobal: boolean, ratios: number[] = []) {
        game.getAllPlayers().forEach((house: Player, index: number) => {
            const delay = game.rules.general.teamDelays[house.difficultyIndex];
            // ceiling: action 76 can change the ratio in retail. Row 3.2 owns that writer.
            // 0x500B40 (asm 457040-457059) runs for the houses of every mode. A run of the
            // retail code shows 2175 for a Brutal house 1 in a skirmish.
            this.houses.set(house, { start: 0,
                left: delay + 175 * index,
                ratio: game.isCampaign ? ratios[index] ?? 100 : 100, defenceTeams: 0 });
        });
    }

    state(house: TeamHouse): HouseState {
        return this.houses.get(house)!;
    }

    teamMade(team: Team): void {
        if (team.type.isBaseDefense) this.state(team.owner).defenceTeams++;
    }

    teamEnded(team: Team): void {
        for (const line of this.lines) {
            if (line.team1 !== team.type) continue;
            if (team.isSuccess) line.registerSuccess(this.game.rules.general);
            else line.registerFailure(this.game.rules.general);
        }
        if (team.type.isBaseDefense) this.state(team.owner).defenceTeams--;
    }

    update(house: Player): void {
        const state = this.state(house);
        if (this.game.currentTick - state.start < state.left) return;
        for (const type of this.select(house)) createTeam(this.game, type, house);
        state.start = this.game.currentTick;
        state.left = this.game.rules.general.teamDelays[house.difficultyIndex];
    }

    /** 0x6F0AB0. The scenario RNG advances even on an inactive pass. */
    select(house: Player): TeamType[] {
        const game = this.game;
        const state = this.state(house);
        // ceiling: HouseAngerTrait runs for all houses earlier in the frame. Retail interleaves anger and selection.
        if (game.generateRandomInt(1, 100) > state.ratio || !house.aiTriggersActive) return [];
        const general = game.rules.general;
        const cap = general.totalAITeamCap[house.difficultyIndex];
        let count = 0;
        let oldest: Team | undefined;
        for (const team of game.teams) {
            if (team.owner !== house) continue;
            count++;
            if (team.type.isBaseDefense && (!oldest || team.creationTick < oldest.creationTick)) oldest = team;
        }
        let enough = state.defenceTeams > general.maximumAIDefensiveTeams[house.difficultyIndex];
        if (count >= cap && state.defenceTeams >= Math.trunc(count / 2) && oldest) {
            oldest.destroy();
            count--;
            enough = true;
        }
        if (count >= cap) return [];

        const candidates: { line: AiTriggerType; cumulative: number }[] = [];
        const ctx = { game, difficulty: game.isCampaign ? this.difficulty : 2 - house.difficultyIndex, ignoreGlobal: this.ignoreGlobal, defenceTeams: state.defenceTeams };
        let total = 0;
        let priority = false;
        for (const line of this.lines) {
            if (!conditionMet(line, house, house.enemyHouse, enough, ctx)) continue;
            const weight = Math.trunc(line.weight);
            if (weight === 5000 && !priority) {
                candidates.length = total = 0;
                priority = true;
            }
            if (priority && weight !== 5000) continue;
            total += weight;
            candidates.push({ line, cumulative: total });
        }
        if (!total) return [];
        const roll = game.generateRandomInt(1, total);
        const pick = candidates.find(c => c.cumulative >= roll)?.line;
        if (!pick) return [];
        const types = [pick.team1!];
        if (pick.team2) types.push(pick.team2);
        if (game.teams.some(team => team.owner === house && types.includes(team.type)
            && (team.isReforming || !team.isRunning))) return [];
        for (const type of types) {
            if (!type.autocreate) this.changed.add(type);
            type.autocreate = true;
        }
        return types;
    }

    private changedIndexes(): number[] {
        const result: number[] = [];
        this.game.teamData!.teamTypes.forEach((type, i) => {
            if (this.changed.has(type)) result.push(i);
        });
        return result;
    }

    pushHash(out: number[]): void {
        for (const s of this.houses.values()) out.push(s.start, s.left, s.ratio, s.defenceTeams);
        for (const line of this.lines) {
            pushHashDouble(out, line.weight);
            out.push(line.successes, line.attempts, Number(line.isEnabled));
        }
        const indexes = this.changedIndexes();
        out.push(indexes.length, ...indexes);
    }

    debugState() {
        return {
            houses: Array.from(this.houses.values(), s => ({ ...s })),
            lines: this.lines.map(({ id, weight, successes, attempts, isEnabled }) =>
                ({ id, weight, successes, attempts, isEnabled })),
            autocreate: this.changedIndexes(),
        };
    }
}
