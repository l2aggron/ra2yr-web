import { Coords } from '../../src/game/Coords.ts';

export const clearCastLabels = page => page.evaluate(() => window.__castLabels?.clear());

export const setCastLabels = (page, labels) => page.evaluate(([items, tileHeight]) => {
    window.__castLabels?.clear();
    const { game, worldScene: scene, renderableManager } = window.__ra2debug;
    const canvas = document.querySelector('#ra2web-root canvas');
    const plates = new Map();
    for (const { objectId, text } of items) {
        const plate = document.createElement('div');
        plate.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;white-space:pre;'
            + 'background:rgba(0,0,0,.8);color:white;font:bold 12px/14px sans-serif;'
            + 'padding:2px 4px;text-align:center;border-radius:3px;';
        plate.textContent = text;
        document.body.appendChild(plate);
        plates.set(objectId, plate);
    }

    let frame;
    function draw() {
        const rect = canvas.getBoundingClientRect();
        const sx = rect.width / canvas.clientWidth;
        const sy = rect.height / canvas.clientHeight;
        const vp = scene.viewport;
        const zoom = scene.cameraZoom.getZoom();
        const boxes = [];
        for (const [id, plate] of plates) {
            const obj = game.getWorld().hasObjectId(id) && game.getObjectById(id);
            if (!obj || obj.isDestroyed || !obj.isSpawned) {
                plate.remove();
                plates.delete(id);
                continue;
            }
            // Buildings render from the origin tile. Their game position is the foundation centre.
            const foundation = obj.getFoundation?.() ?? { width: 1, height: 1 };
            const renderable = renderableManager?.getRenderableByGameObject(obj);
            const position = obj.isBuilding?.() ? obj.position.worldPosition
                : renderable?.getPosition?.() ?? obj.position.worldPosition;
            const point = position.clone().project(scene.camera);
            const below = (foundation.width + foundation.height) * tileHeight * zoom / 4;
            const x = rect.left + (vp.x + (1 + point.x) * vp.width / 2) * sx;
            const y = rect.top + (vp.y + (1 - point.y) * vp.height / 2 + below) * sy;
            const width = plate.offsetWidth;
            const left = Math.round(x - width / 2);
            boxes.push({ id, plate, left, right: left + width, top: Math.ceil(y) + 3, height: plate.offsetHeight });
        }
        boxes.sort((a, b) => a.top - b.top || a.id - b.id);
        const placed = [];
        for (const box of boxes) {
            for (const prev of placed) {
                if (box.left < prev.right && box.right > prev.left && box.top + box.height > prev.top) {
                    box.top = Math.max(box.top, prev.top + prev.height + 2);
                }
            }
            placed.push(box);
            placed.sort((a, b) => a.top - b.top);
            box.plate.style.left = box.left + 'px';
            box.plate.style.top = box.top + 'px';
        }
        if (plates.size) frame = requestAnimationFrame(draw);
    }
    window.__castLabels = {
        plates,
        clear() {
            cancelAnimationFrame(frame);
            for (const plate of plates.values()) plate.remove();
            delete window.__castLabels;
        },
    };
    draw();
}, [labels, Coords.ISO_TILE_SIZE]);
