// Snapshot paths can alias these objects across matches. Only expose immutable data.
export function freezeTable(value: unknown): void {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
    Object.freeze(value);
    for (const child of Object.values(value)) freezeTable(child);
}
