/**
 * Under pointer lock the browser sends every mouse event to the canvas, so an HTML
 * panel over the world gets none. This hit-tests the drawn cursor against the panel,
 * clicks the button under it and keeps the whole press away from the world.
 * A press that began in the world ends in the world, wherever it is released.
 */
export function forwardLockedClicks(
    document: Document,
    canvas: HTMLCanvasElement,
    cursor: { x: number; y: number },
    getPanel: () => Element | null | undefined,
): () => void {
    const pressed = new Map<number, Element | undefined>();
    const isUnderCursor = (element: Element): boolean => {
        const box = canvas.getBoundingClientRect();
        const x = box.left + cursor.x * box.width / canvas.clientWidth;
        const y = box.top + cursor.y * box.height / canvas.clientHeight;
        const rect = element.getBoundingClientRect();
        return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
    };
    const handle = (event: MouseEvent): void => {
        const down = event.type === 'mousedown';
        // A press taken here is finished here, even if the lock or the panel is gone by then.
        const owned = event.type === 'mouseup' && pressed.has(event.button);
        const panel = document.pointerLockElement === canvas ? getPanel() : undefined;
        const over = !!panel && isUnderCursor(panel);
        if (!owned && (!over || event.type === 'mouseup')) return;
        event.stopImmediatePropagation();
        const button = over
            ? [...panel!.querySelectorAll('button')].find(candidate => !candidate.disabled && isUnderCursor(candidate))
            : undefined;
        if (down) {
            pressed.set(event.button, button);
        }
        else if (owned) {
            const start = pressed.get(event.button);
            pressed.delete(event.button);
            if (event.button === 0 && button && button === start) button.click();
        }
    };
    const types = ['mousedown', 'mouseup', 'dblclick'] as const;
    for (const type of types) document.addEventListener(type, handle, true);
    return () => {
        for (const type of types) document.removeEventListener(type, handle, true);
    };
}
