import { FacingUtil } from '@/game/gameobject/unit/FacingUtil';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';
import { GameObject } from '@/game/gameobject/GameObject';
export class FootLocomotor {
    private currentMoveDirection: Vector2;
    private distanceToWaypoint: Vector2;
    private endPauseFrames: number;
    constructor() {
        this.currentMoveDirection = new Vector2();
        this.distanceToWaypoint = new Vector2();
        this.endPauseFrames = 0;
    }
    onNewWaypoint(obj: GameObject, target: Vector2): void {
        this.currentMoveDirection
            .copy(target)
            .sub(obj.position.getMapPosition());
        const facing = FacingUtil.fromMapCoords(this.currentMoveDirection);
        if (facing !== obj.direction) {
            obj.direction = facing;
        }
        this.endPauseFrames = 1;
    }
    onWaypointUpdate(obj: GameObject, target: Vector2): void {
        this.onNewWaypoint(obj, target);
    }
    tick(obj: GameObject, target: Vector2, currentPos: Vector2): {
        distance: Vector3;
        done: boolean;
    } {
        let speed = obj.moveTrait.baseSpeed;
        speed = Math.floor(speed);
        // Retail InfantryClass speed factor, vtable entry .rdata:007EB590 (ReSource
        // name ComputeDeploySpeedFactor, gamemd.exe.asm:514078-514113),
        // gated on the prone flag +0x6DB: a Crawls type keeps
        // speed - trunc(speed / 3) (GI 4 -> 3), a Crawls=no type moves at
        // speed + trunc(speed / 2). Integer arithmetic on the integer speed
        // (SPEC-CRUSH-42f).
        if (obj.stance === StanceType.Prone) {
            speed = obj.art.crawls ? speed - Math.trunc(speed / 3) : speed + Math.trunc(speed / 2);
        }
        // No retail source (crush.md Known gaps, D11): kept on Fraidycat
        // infantry only, its reach before the panic counter ran on every
        // infantryman. A non-Fraidycat at >= 200 plays Panic at base speed.
        if (obj.rules.fraidycat && obj.isPanicked) {
            speed *= 2;
        }
        // No land speed percent here: retail WalkLocomotionClass (gamemd.exe
        // 0x75AEC0) calls SetSpeedPercentage(1.0) and never reads the
        // [<Land>] table, so infantry keeps full speed on ore, weeds and ice.
        speed = Math.floor(speed);
        this.distanceToWaypoint
            .copy(target)
            .sub(obj.position.getMapPosition());
        const moveVector = this.distanceToWaypoint.clone().setLength(speed);
        if (moveVector.length() || target.equals(currentPos)) {
            obj.moveTrait.velocity.set(moveVector.x, 0, moveVector.y);
        }
        const distance = Math.min(this.distanceToWaypoint.length(), speed);
        const isPaused = !distance && this.endPauseFrames > 0;
        if (isPaused) {
            this.endPauseFrames--;
        }
        this.distanceToWaypoint.setLength(distance);
        return {
            distance: new Vector3(this.distanceToWaypoint.x, 0, this.distanceToWaypoint.y),
            done: !this.distanceToWaypoint.length() && !isPaused
        };
    }
}
