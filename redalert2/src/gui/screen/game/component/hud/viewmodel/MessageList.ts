import { EventDispatcher } from "@/util/event";
/**
 * Length of one tick of retail's global message timer, in ms of wall time.
 * Timer::GetTicks is timeGetTime() >> 4 (asm:1230666-1230671), so neither the
 * game speed nor a pause moves it.
 */
export const RETAIL_MESSAGE_TICK_MS = 16;
/** Order feedback (0x730A90 c:672907-672912): a fixed, silent 240 ticks. */
export const UI_FEEDBACK_TIMEOUT_TICKS = 240;
/**
 * The default timeout of a message: RoundToInt([AudioVisual] MessageDelay x 900)
 * ticks (asm:1266618-1266622). MessageDelay=.6 gives 540 ticks = 8640 ms.
 */
export function retailMessageTimeoutTicks(messageDelay: number): number {
    return Math.round(messageDelay * 900);
}
export interface Message {
    text: string;
    color: string;
    /** Wall-clock ms at which the message was added. */
    time: number;
    /** A typed (and not silent) message; retail MessageClass+0x41. */
    animate: boolean;
    /** Wall-clock ms at which the message leaves the list. */
    expiresAt: number;
}
type TypedMessage = Pick<Message, "text" | "animate" | "time">;
/**
 * Characters shown at wall time `now`. Retail Draw 0x72A4A0 (c:668232-668248)
 * starts a typed message at 1 char on its first draw, then adds one char per
 * 16 ms of timeGetTime with no upper bound; the text shows at most its length.
 * A silent message is not typed and shows in full.
 */
export function typedCharCount(msg: TypedMessage, now: number): number {
    if (!msg.animate) {
        return msg.text.length;
    }
    return Math.min(msg.text.length, typedCount(msg, now));
}
/**
 * Whether a redraw at `now` still plays MessageCharTyped: retail plays it on
 * each draw while the unbounded typed count is <= the length (c:668248-668249).
 */
export function isTyping(msg: TypedMessage, now: number): boolean {
    return msg.animate && typedCount(msg, now) <= msg.text.length;
}
function typedCount(msg: TypedMessage, now: number): number {
    return 1 + Math.floor(Math.max(0, now - msg.time) / RETAIL_MESSAGE_TICK_MS);
}
/**
 * The in-game message list. Retail MessageListClass::AddMessage 0x5D3BA0 sets
 * the expiry to timeout + the global 16 ms timer (c:391194-391204); the main
 * loop pass 0x5D4430 drops a message once that timer passes it
 * (c:391547-391552). The port keeps the same wall-clock model in ms.
 */
export class MessageList {
    defaultTimeoutTicks: number;
    maxMessages: number;
    localPlayer: any;
    isComposing: boolean;
    messages: Message[];
    private now: () => number;
    private _onNewMessage: EventDispatcher<[
        MessageList,
        Message
    ]>;
    constructor(defaultTimeoutTicks: number, maxMessages: number, localPlayer: any, now: () => number = Date.now) {
        this.defaultTimeoutTicks = defaultTimeoutTicks;
        this.maxMessages = maxMessages;
        this.localPlayer = localPlayer;
        this.now = now;
        this.isComposing = false;
        this.messages = [];
        this._onNewMessage = new EventDispatcher();
    }
    get onNewMessage() {
        return this._onNewMessage.asEvent();
    }
    addUiFeedbackMessage(text: string) {
        this.add(text, this.localPlayer?.color.asHexString() ?? "grey", false, UI_FEEDBACK_TIMEOUT_TICKS);
    }
    addSystemMessage(text: string, colorOrPlayer: string | {
        color: {
            asHexString: () => string;
        };
    }, timeoutTicks?: number) {
        const color = typeof colorOrPlayer === "string"
            ? colorOrPlayer
            : colorOrPlayer.color.asHexString();
        this.add(text, color, true, timeoutTicks);
    }
    addChatMessage(text: string, color: string) {
        this.add(text, color, true);
    }
    private add(text: string, color: string, animate: boolean, timeoutTicks: number = this.defaultTimeoutTicks) {
        const time = this.now();
        const msg: Message = {
            text,
            color,
            time,
            animate,
            expiresAt: time + timeoutTicks * RETAIL_MESSAGE_TICK_MS,
        };
        this.messages.push(msg);
        // Retail removes the oldest message before it lists a new one past the
        // cap (c:391139-391157).
        this.messages.splice(0, this.messages.length - this.maxMessages);
        this._onNewMessage.dispatch(this as any, msg);
    }
    prune() {
        const now = this.now();
        this.messages = this.messages.filter((msg) => msg.expiresAt > now);
    }
    getAll(): Message[] {
        return this.messages;
    }
}
