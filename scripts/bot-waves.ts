// Measures the attack waves of the built-in bot in headless bot-against-bot matches (task bot-allied-wave-strength).
//
// Usage, from redalert2/:  bun ../scripts/bot-waves.ts <country> <country> [seeds=3] [ticks=12000] [map=riverram.map] [first seed=0]
//
// One JSON line per launched wave (`kind: "wave"`): who, tick, personality, how long it assembled, the units it left
// with, and the roster it asked for. One line per finished attack (`kind: "end"`) with the reason. One line per match (`kind: "match"`): what each side owns at the end
// and who fell. With BOT_TRACE=<ticks> also one line per bot and period (`kind: "trace"`): credits, ore income, buildings, army, the unit
// queues, and what it lost since the last line, by victim and killer. Both bots are Brutal, 10000 credits, speed 6. It is a model: the live check is `bot-full-game`.
import '../redalert2/src/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { Engine } from '../redalert2/src/engine/Engine';
import { ActionQueue } from '../redalert2/src/game/action/ActionQueue';
import {
    AttackMission,
} from '../redalert2/src/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/attackMission';
import { AiDifficulty } from '../redalert2/src/game/gameopts/GameOpts';
import { EventType } from '../redalert2/src/game/event/EventType';
import { HarvesterStatus } from '../redalert2/src/game/gameobject/trait/HarvesterTrait';
import { ReturnOreTask } from '../redalert2/src/game/gameobject/task/harvester/ReturnOreTask';
import { NO_TEAM_ID } from '../redalert2/src/game/gameopts/constants';
import { Rules } from '../redalert2/src/game/rules/Rules';
import { SoloPlayTurnManager } from '../redalert2/src/network/gamestate/SoloPlayTurnManager';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '../redalert2/src/test/support/headlessGame';

const [sideA = 'Americans', sideB = 'Russians', seedsArg = '3', ticksArg = '12000', mapName = 'riverram.map', firstSeed = '0'] =
    process.argv.slice(2);
const OBSERVER = 'Observer';
const { dir, searched } = locateGameRes();
if (!dir) throw new Error(`gameres-export not found: ${searched.join(', ')}`);
const engine = await loadHeadlessEngine(dir);
const emit = (row: object) => console.log(JSON.stringify(row));

const tracePeriod = Number(process.env.BOT_TRACE ?? 0);

let game: any;
let seed = 0;
const proto = AttackMission.prototype as any;
const { launch, onFinish, handlePreparingState } = proto;
const names = (ids: number[]) => {
    const count: Record<string, number> = {};
    for (const id of ids) {
        const name = game.world.hasObjectId(id) ? game.getObjectById(id).name : 'gone';
        count[name] = (count[name] ?? 0) + 1;
    }
    return count;
};
const cost = (ids: number[]) => ids.reduce((sum, id) =>
    sum + (game.world.hasObjectId(id) ? game.getObjectById(id).rules.cost : 0), 0);
proto.handlePreparingState = function (context: any) {
    this.probeOwner ??= context.player.name;
    return handlePreparingState.call(this, context);
};
proto.launch = function (tick: number) {
    const ids = this.getUnitIds();
    emit({ kind: 'wave', seed, bot: this.probeOwner, tick, waited: tick - (this.preparingSinceTick ?? tick), size: ids.length,
        cost: cost(ids), units: names(ids), min: this.composition.minimumUnits, max: this.composition.maximumUnits,
        roster: this.composition.composition, personality: this.feedback?.factory.config?.personalityId });
    return launch.call(this, tick);
};
proto.onFinish = function (ids: number[], reason: string) {
    emit({ kind: 'end', seed, bot: this.probeOwner, tick: game.currentTick, launched: this.state !== 0, left: ids.length, reason });
    return onFinish.call(this, ids, reason);
};

const income = new Map<any, number>();
const dump = (ReturnOreTask as any).dumpOneOreType;
(ReturnOreTask as any).dumpOneOreType = function (theGame: any, owner: any, trait: any) {
    const before = owner.credits;
    const more = dump.call(this, theGame, owner, trait);
    income.set(owner, (income.get(owner) ?? 0) + owner.credits - before);
    return more;
};
const tally = (keys: string[]) => {
    const count: Record<string, number> = {};
    for (const key of keys.sort()) count[key] = (count[key] ?? 0) + 1;
    return count;
};
/** Emits the `trace` lines of the running game; returns the function to call after every tick. */
function trace(): () => void {
    const lost = new Map<any, string[]>();
    const idle = new Map<string, number>();
    game.events.subscribe((event: any) => {
        if (event.type !== EventType.ObjectDestroy || !event.target.isTechno?.() || !event.target.owner) return;
        const list = lost.get(event.target.owner) ?? [];
        list.push(`${event.target.name}<${event.attackerInfo?.obj?.name ?? event.attackerInfo?.weapon?.rules?.name ?? '?'}`);
        lost.set(event.target.owner, list);
    });
    return () => {
        for (const p of game.getCombatants()) {
            for (const queue of p.production.getAllQueues()) {
                const key = `${p.name}:${queue.type}`;
                if (queue.status === 0) idle.set(key, (idle.get(key) ?? 0) + 1);
            }
            if (game.currentTick % tracePeriod) continue;
            const owned = p.getOwnedObjects();
            emit({ kind: 'trace', seed, bot: p.name, tick: game.currentTick, credits: p.credits, income: income.get(p) ?? 0,
                buildings: tally(owned.filter((o: any) => o.isBuilding()).map((o: any) => o.name)),
                army: tally(owned.filter((o: any) => !o.isBuilding()).map((o: any) => o.name)),
                idlePercent: p.production.getAllQueues().map((queue: any) =>
                    Math.round(100 * (idle.get(`${p.name}:${queue.type}`) ?? 0) / tracePeriod)),
                queued: p.production.getAllQueues().map((queue: any) => queue.items.map((item: any) => item.rules.name).join('+')),
                miners: owned.filter((o: any) => o.rules.harvester).map((o: any) =>
                    `${o.name}@${o.tile.rx},${o.tile.ry} ${HarvesterStatus[o.harvesterTrait?.status]} ${o.harvesterTrait?.ore}/${o.harvesterTrait?.gems}`),
                lost: tally(lost.get(p) ?? []) });
            lost.delete(p);
            income.delete(p);
            for (const queue of p.production.getAllQueues()) idle.delete(`${p.name}:${queue.type}`);
        }
    };
}

for (seed = Number(firstSeed); seed < Number(firstSeed) + Number(seedsArg); seed++) {
    const mapFile = loadMapFile(engine, mapName);
    const countries = new Rules(Engine.rules!).getMultiplayerCountries().map((country) => country.name);
    const country = (name: string) => {
        const id = countries.indexOf(name);
        if (id < 0) throw new Error(`no country ${name}: ${countries.join(', ')}`);
        return id;
    };
    const bot = (name: string, slot: number) =>
        ({ difficulty: AiDifficulty.Custom, customBotId: 'supalosa-brutal', countryId: country(name), colorId: slot, startPos: slot - 1, teamId: NO_TEAM_ID });
    game = await createHeadlessGame({
        mapFile, gameId: `bot-waves-${seed}`, timestamp: 1_765_670_400_000 + seed * 1000, localPlayerName: OBSERVER,
        gameOpts: {
            gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false, buildOffAlly: false,
            mcvRepacks: true, cratesAppear: false, destroyableBridges: true, multiEngineer: false, noDogEngiKills: false,
            mapName, mapTitle: '', mapDigest: '', mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
            humanPlayers: [{ name: OBSERVER, countryId: -3, colorId: -2, startPos: -2, teamId: NO_TEAM_ID }],
            aiPlayers: [bot(sideA, 1), bot(sideB, 2)],
        } as any,
    });
    const turns = new SoloPlayTurnManager(game, game.getPlayerByName(OBSERVER), new ActionQueue());
    turns.init();
    game.start();
    const afterTick = tracePeriod ? trace() : undefined;
    let error: string | undefined;
    try {
        while (game.currentTick < Number(ticksArg) && game.getCombatants().filter((p: any) => !p.defeated).length > 1) {
            turns.doGameTurn(0);
            afterTick?.();
        }
    } catch (e) { error = String((e as Error).stack).slice(0, 400); }
    emit({ kind: 'match', seed, sideA, sideB, tick: game.currentTick, error,
        players: game.getAllPlayers().filter((p: any) => p.name !== OBSERVER && !p.isNeutral).map((p: any) => {
            const owned = p.getOwnedObjects();
            const army = owned.filter((o: any) => !o.isBuilding() && !o.rules.harvester && o.rules.cost > 0);
            return { name: p.name, country: p.country?.name, defeated: p.defeated, credits: p.credits,
                buildings: owned.filter((o: any) => o.isBuilding()).length, army: army.length,
                armyCost: army.reduce((sum: number, o: any) => sum + o.rules.cost, 0) };
        }) });
}
process.exit(0);
