import { Action } from './Action';
import { DataStream } from '@/data/DataStream';
import { ActionType } from './ActionType';
import { PingLocationEvent } from '../event/PingLocationEvent';
import { RadarEvent } from '../event/RadarEvent';
import { RadarTrait } from '../trait/RadarTrait';
import { RadarEventType } from '../rules/general/RadarRules';
import { Game } from '../Game';
export class PingLocationAction extends Action {
    private game: Game;
    private tile: {
        x: number;
        y: number;
    };
    constructor(game: Game) {
        super(ActionType.PingLocation);
        this.game = game;
    }
    unserialize(data: Uint8Array): void {
        const stream = new DataStream(data);
        this.tile = {
            x: stream.readUint16(),
            y: stream.readUint16()
        };
    }
    serialize(): Uint8Array {
        const stream = new DataStream(4);
        stream.writeUint16(this.tile.x);
        stream.writeUint16(this.tile.y);
        return stream.toUint8Array();
    }
    print(): string {
        return `Ping location at tile (${this.tile.x}, ${this.tile.y})`;
    }
    process(): void {
        const player = this.player;
        const tile = this.game.map.tiles.getByMapCoords(this.tile.x, this.tile.y);
        if (tile) {
            this.game.events.dispatch(new PingLocationEvent(tile, player));
            // Retail PlacePlayerBeacon (c:43271-43280): event 11 for the allies of the placer, none for the placer.
            // ceiling: the placer keeps the type 1 ping the port always gave it; retail shows it no radar event.
            const radar = this.game.traits.get(RadarTrait);
            this.game.events.dispatch(new RadarEvent(player, RadarEventType.GenericNonCombat, tile));
            // ceiling: retail creates type 11 only in network modes (c:43239, GameMode != 0 && != 5) and skips a
            // placer whose house byte +0x1F5 is set (c:43275); neither gate is ported, so a skirmish puts the event
            // in AI allies' hashed lists (nothing is heard). Upgrade path: read the game mode and that house flag here.
            for (const ally of this.game.alliances.getAllies(player)) {
                radar.addEventForPlayer(RadarEventType.BeaconPlaced, ally, tile, this.game, true);
            }
        }
        else {
            console.warn(`Tile ${this.tile.x},${this.tile.y} doesn't exist`);
        }
    }
}
