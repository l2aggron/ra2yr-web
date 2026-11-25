import { EventDispatcher, EventListener } from './event';
export class BoxedVar<T> {
    private _value: T;
    private readonly _onChange: EventDispatcher<BoxedVar<T>, T>;
    constructor(initialValue: T) {
        this._onChange = new EventDispatcher<BoxedVar<T>, T>();
        this._value = initialValue;
    }
    get value(): T {
        return this._value;
    }
    set value(newValue: T) {
        const hasChanged = newValue !== this._value;
        this._value = newValue;
        if (hasChanged) {
            this._onChange.dispatch(this, newValue);
        }
    }
    get onChange(): {
        subscribe: (listener: EventListener<BoxedVar<T>, T>) => void;
        subscribeOnce: (listener: EventListener<BoxedVar<T>, T>) => void;
        unsubscribe: (listener: EventListener<BoxedVar<T>, T>) => void;
    } {
        return this._onChange.asEvent();
    }
}

/**
 * Reads a value that callers pass either boxed or bare. WorldView hands the
 * render plugins a bare Player, other call sites (and tests) a BoxedVar or a
 * `{ value }` stub; an `undefined` viewer is a replay.
 * ceiling: duck typing on `'value' in v` — a Player class that ever grows a
 * `value` field would be read as a box; switch to an instanceof BoxedVar check
 * then, and give the `{ value }` stubs a real BoxedVar.
 */
export function unbox<T extends object>(v: T | { value: T | undefined } | undefined): T | undefined {
    if (v === undefined || v === null) return undefined;
    return 'value' in v ? (v as { value: T | undefined }).value : (v as T);
}
