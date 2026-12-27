import { GameMath } from "@/game/math/GameMath";
import { Prng } from "@/game/Prng";
import { mpAllowedColors } from "@/game/rules/mpAllowedColors";
import { isNotNullOrUndefined } from "@/util/typeGuard";
import { RANDOM_COLOR_ID, RANDOM_COUNTRY_ID, RANDOM_START_POS, OBS_COUNTRY_ID } from "@/game/gameopts/constants";
export class GameOptRandomGen {
    private prng: Prng;
    static factory(seed: string | number, sequence: number): GameOptRandomGen {
        return new GameOptRandomGen(Prng.factory(seed, sequence));
    }
    constructor(prng: Prng) {
        this.prng = prng;
    }
    generateColors(players: {
        humanPlayers: any[];
        aiPlayers: any[];
    }): Map<any, number> {
        const allPlayers = [...players.humanPlayers, ...players.aiPlayers].filter(isNotNullOrUndefined);
        const usedColors = allPlayers
            .map(player => player.colorId)
            .filter(colorId => colorId !== RANDOM_COLOR_ID);
        const totalColors = mpAllowedColors.length;
        const availableColors = new Array(totalColors)
            .fill(0)
            .map((_, index) => index)
            .filter(colorId => !usedColors.includes(colorId));
        const colorMap = new Map();
        allPlayers.forEach(player => {
            if (player.countryId !== OBS_COUNTRY_ID && player.colorId === RANDOM_COLOR_ID) {
                if (availableColors.length < 1) {
                    throw new Error("Out of available colors to choose from");
                }
                const randomIndex = this.prng.generateRandomInt(0, availableColors.length - 1);
                colorMap.set(player, availableColors[randomIndex]);
                availableColors.splice(randomIndex, 1);
            }
        });
        return colorMap;
    }
    generateCountries(players: {
        humanPlayers: any[];
        aiPlayers: any[];
    }, rules: any): Map<any, number> {
        const countryCount = rules.getMultiplayerCountries().length;
        const allPlayers = [...players.humanPlayers, ...players.aiPlayers].filter(isNotNullOrUndefined);
        const countryMap = new Map();
        allPlayers.forEach(player => {
            if (player.countryId === RANDOM_COUNTRY_ID) {
                countryMap.set(player, this.prng.generateRandomInt(0, countryCount - 1));
            }
        });
        return countryMap;
    }
    generateStartLocations(players: {
        humanPlayers: any[];
        aiPlayers: any[];
    }, locations: Map<number, Start> | Start[]): Map<any, number> {
        const houses = [...players.humanPlayers, ...players.aiPlayers]
            .filter(player => player && player.countryId !== OBS_COUNTRY_ID);
        const starts = new Map(locations.entries());
        if (starts.size < houses.length) {
            throw new RangeError("Map has fewer starting locations than players");
        }
        const taken = new Set<number>(houses.filter(h => h.startPos !== RANDOM_START_POS).map(h => h.startPos));
        const free = [...starts.keys()].filter(pos => !taken.has(pos)).sort((a, b) => a - b);
        const result = new Map();
        for (const house of houses) {
            if (house.startPos !== RANDOM_START_POS)
                continue;
            let index = 0;
            if (!taken.size) {
                index = this.prng.generateRandomInt(0, free.length - 1);
            } else {
                let best = -1;
                for (const [i, pos] of free.entries()) {
                    const point = starts.get(pos)!;
                    let sum = 0;
                    for (const occupied of taken) {
                        const other = starts.get(occupied)!;
                        const dx = point.x - other.x;
                        const dy = point.y - other.y;
                        sum += Math.trunc(GameMath.sqrt(dx * dx + dy * dy));
                    }
                    if (sum > best) {
                        best = sum;
                        index = i;
                    }
                }
            }
            const [pos] = free.splice(index, 1);
            taken.add(pos);
            result.set(house, pos);
        }
        return result;
    }
}

interface Start {
    x: number;
    y: number;
}
