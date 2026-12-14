// The real Game.destroyObject on stand-in objects, as HousePathScore.test.ts drives it: the per-house loss counters
// (Player.getUnitsLost) that events 15 and 16 read since row 1.4b-2c-1 (DestroyedBuildingsHouse.test.ts,
// DestroyedUnitsHouse.test.ts). Game.destroyObject picks the counter path by the retail fork 0x5F5390
// (c:418993-419000, DestroyCounterPath.ts).
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { Game, GameStatus } from '@/game/Game';
import { Alliances } from '@/game/Alliances';
import { Player } from '@/game/Player';
import { PlayerList } from '@/game/PlayerList';
import { Traits } from '@/game/Traits';
import { ObjectType } from '@/engine/type/ObjectType';
import { EventDispatcher } from '@/util/event';
import { IniFile } from '@/data/IniFile';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { GameObject } from '@/game/gameobject/GameObject';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { InvulnerableTrait } from '@/game/gameobject/trait/InvulnerableTrait';
import { SellTrait } from '@/game/trait/SellTrait';

/** Stand-in types: GAPOWR, GAWALL, MTNK, V3ROCKET and E1 as rulesmd.ini sets the read keys; the DS* types are test types. */
const RULES_INI = `
[GAPOWR]
Strength=750
Cost=800

[GAWALL]
Strength=300
Cost=100
Insignificant=yes

[DSBLDG]
Strength=300
Cost=100
DontScore=yes

[DSWALL]
Strength=300
Cost=100
Insignificant=yes
DontScore=yes

[MTNK]
Strength=300
Cost=700

[V3ROCKET]
Strength=100
Cost=800
DontScore=yes

[E1]
Strength=125
Cost=200

[DSINF]
Strength=125
Cost=200
DontScore=yes

[ORCA]
Strength=150
Cost=1200
`;
const INI = new IniFile(RULES_INI);
const TYPES: Record<string, ObjectType> = {
    GAPOWR: ObjectType.Building, GAWALL: ObjectType.Building, DSBLDG: ObjectType.Building, DSWALL: ObjectType.Building,
    MTNK: ObjectType.Vehicle, V3ROCKET: ObjectType.Vehicle, E1: ObjectType.Infantry, DSINF: ObjectType.Infantry,
    ORCA: ObjectType.Aircraft,
};
export type StandIn = keyof typeof TYPES;

class Stand extends GameObject {
    isTechno() { return true; }
    isBuilding() { return this.type === ObjectType.Building; }
    isInfantry() { return this.type === ObjectType.Infantry; }
    isVehicle() { return this.type === ObjectType.Vehicle; }
    isAircraft() { return this.type === ObjectType.Aircraft; }
    isUnit() { return !this.isBuilding(); }
    getFoundation() { return this.art.foundation; }
    get veteranLevel() { return VeteranLevel.None; }
}

const TILE: any = { rx: 10, ry: 10, z: 0 };

/** A house of HouseType `id`: the real Player with a stub country. */
function newPlayer(name: string, id: number): Player {
    const player = new Player(name, { id, name, isPassive: () => false } as any, id);
    player.isAi = true;
    player.powerTrait = { getBlackoutDuration: () => 0, power: 0, drain: 0 } as any;
    return player;
}

export interface LossGame {
    game: any;
    /** HouseType 3, the trigger house of the tests. */
    soviet: Player;
    /** HouseType 4. */
    allied: Player;
    /** A stand-in of type `name` for `owner`, on the map. */
    spawn(name: StandIn, owner: Player): any;
}

let nextId = 1;

export function lossGame(): LossGame {
    const playerList = new PlayerList();
    const soviet = newPlayer('Soviet', 3);
    const allied = newPlayer('Americans', 4);
    for (const player of [allied, soviet]) {
        playerList.addPlayer(player);
    }
    const game: any = Object.create(Game.prototype);
    game.updatableObjects = new Set();
    game.playerList = playerList;
    game.alliances = new Alliances(playerList);
    game.status = GameStatus.Started;
    game._onEnd = new EventDispatcher();
    game._onResultFlagged = new EventDispatcher();
    game.currentTick = 0;
    game.traits = new Traits();
    game.events = { dispatch: () => undefined };
    game.unitSelection = { removeFromSelection: () => undefined, removeUnitsFromGroup: () => undefined };
    game.world = { removeObject: () => undefined };
    game.rules = { general: {} };
    game.map = { getTileZone: () => ZoneType.Ground };
    game.generateRandomInt = (min: number) => min;
    game.sellTrait = new SellTrait(game, { refundPercent: 0.5 });
    game.doSpawnObject = (obj: any, tile: any) => {
        obj.position.tile = tile;
        obj.onSpawn(game);
    };
    game.doUnspawnObject = (obj: any) => obj.onUnspawn(game);
    const spawn = (name: StandIn, owner: Player): any => {
        const rules: any = new TechnoRules(TYPES[name], INI.getSection(name) as any, 0, {} as any);
        const obj: any = new Stand(TYPES[name], name, rules, { foundation: { width: 1, height: 1 } });
        obj.id = nextId++;
        obj.position = { tile: TILE, tileElevation: 0, subCell: 0, worldPosition: { x: 0, y: 0, z: 0 } };
        obj.zone = ZoneType.Ground;
        obj.purchaseValue = rules.cost;
        obj.healthTrait = new HealthTrait(rules.strength, obj, 0.5, 0.25);
        obj.addTrait(obj.healthTrait);
        obj.invulnerableTrait = new InvulnerableTrait();
        obj.addTrait(obj.invulnerableTrait);
        game.changeObjectOwner(obj, owner);
        game.spawnObject(obj, TILE);
        return obj;
    };
    return { game, soviet, allied, spawn };
}
