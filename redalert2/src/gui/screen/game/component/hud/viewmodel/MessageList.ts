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
/** Retail's per-piece character cap, the third argument of 0x433F50 (AddMessage c:391245). */
export const MESSAGE_MAX_CHARS = 111;
/** Retail subtracts 8 px from the line width before it cuts (AddMessage c:391120-391124). */
export const MESSAGE_PADDING_PX = 8;
/**
 * How many leading characters of `text` fit `maxWidth`: a port of retail
 * 0x433F50 (c:46200-46279). Each glyph adds its width; CR and LF add none. At
 * the first character that pushes the width past `maxWidth` the count is the
 * characters that fit; with `wordWrap` and an overflowing character above
 * 0x20 the cut walks back to just after the last character <= 0x20 in the
 * fitting part (none: a hard cut). An overflowing character <= 0x20 is cut
 * just before it. Once `maxChars` fit, the count is `maxChars` (hard, no
 * walk-back). With `wordWrap` a CR or LF ends the piece and is included.
 * ceiling: a tab counts as charWidth('\t'), not as a tab stop.
 * ceiling: the walk is by UTF-16 code unit, as retail's UCS-2 cut, so a cut can
 * fall between the two halves of a surrogate pair (an emoji in chat) and both
 * slots show U+FFFD; step by code point if chat emoji ever matter.
 */
export function countCharsInWidth(text: string, maxWidth: number, charWidth: (ch: string) => number, maxChars: number, wordWrap: boolean): number {
    let width = 0;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code === 10 || code === 13) {
            if (wordWrap) {
                return i + 1;
            }
        }
        else {
            width += charWidth(text[i]);
            if (width > maxWidth) {
                if (!wordWrap || code <= 0x20) {
                    return i;
                }
                for (let j = i - 1; j >= 0; j--) {
                    if (text.charCodeAt(j) <= 0x20) {
                        return j + 1;
                    }
                }
                return i;
            }
        }
        if (i + 1 >= maxChars) {
            return maxChars;
        }
    }
    return text.length;
}
/**
 * Cut `text` into pieces of at most `budget` px, as AddMessage does by
 * calling 0x433F50 and re-adding the remainder (c:391245-391255). The
 * remainder skips leading characters below 0x20; a space stays.
 * ceiling: retail recurses forever when not even one character fits; each
 * piece takes at least one character here, which is the guard.
 */
export function splitMessageText(text: string, budget: number, charWidth: (ch: string) => number): string[] {
    if (text.length === 0) {
        return [text];
    }
    const pieces: string[] = [];
    let rest = text;
    while (rest.length > 0) {
        const count = Math.max(1, countCharsInWidth(rest, budget, charWidth, MESSAGE_MAX_CHARS, true));
        pieces.push(rest.slice(0, count));
        rest = rest.slice(count);
        let skip = 0;
        while (skip < rest.length && rest.charCodeAt(skip) < 0x20) {
            skip++;
        }
        rest = rest.slice(skip);
    }
    return pieces;
}
/**
 * The in-game message list. Retail MessageListClass::AddMessage 0x5D3BA0 sets
 * the expiry to timeout + the global 16 ms timer (c:391194-391204); the main
 * loop pass 0x5D4430 drops a message once that timer passes it
 * (c:391547-391552). The port keeps the same wall-clock model in ms.
 * AddMessage plays IncomingMessage for a message that is not silent
 * (c:391223-391224) and cuts a text wider than the list into consecutive
 * silent slots that repeat the prefix (c:391245-391255).
 */
export class MessageList {
    defaultTimeoutTicks: number;
    maxMessages: number;
    localPlayer: any;
    private editLineOpen = false;
    messages: Message[];
    private now: () => number;
    private playIncomingMessage: () => void;
    private lineWidth?: number;
    private charWidth?: (ch: string) => number;
    private _onNewMessage: EventDispatcher<[
        MessageList,
        Message
    ]>;
    constructor(defaultTimeoutTicks: number, maxMessages: number, localPlayer: any, now: () => number = Date.now, playIncomingMessage: () => void = () => { }) {
        this.defaultTimeoutTicks = defaultTimeoutTicks;
        this.maxMessages = maxMessages;
        this.localPlayer = localPlayer;
        this.now = now;
        this.playIncomingMessage = playIncomingMessage;
        this.messages = [];
        this._onNewMessage = new EventDispatcher();
    }
    /** True while the chat edit line is open; retail MessageListClass+0x19. */
    get isComposing(): boolean {
        return this.editLineOpen;
    }
    /**
     * Retail 0x5D4210 (c:391380-391412): an open line only redraws; otherwise the
     * line takes a slot, so the oldest message goes once when the list is full.
     */
    openEditLine() {
        if (this.editLineOpen) {
            return;
        }
        if (this.messages.length + 1 > this.maxMessages) {
            this.messages.shift();
        }
        this.editLineOpen = true;
    }
    /** Retail 0x5D4390 (c:391485-391515): the slot returns and nothing is dropped. */
    closeEditLine() {
        this.editLineOpen = false;
    }
    get onNewMessage() {
        return this._onNewMessage.asEvent();
    }
    /** Retail Set_Width: the renderer gives the list width and its glyph measure. */
    setLineWidth(widthPx: number, charWidth: (ch: string) => number) {
        this.lineWidth = widthPx;
        this.charWidth = charWidth;
    }
    addUiFeedbackMessage(text: string) {
        this.add(undefined, text, this.localPlayer?.color.asHexString() ?? "grey", true, UI_FEEDBACK_TIMEOUT_TICKS);
    }
    addSystemMessage(text: string, colorOrPlayer: string | {
        color: {
            asHexString: () => string;
        };
    }, timeoutTicks?: number, silent = false) {
        const color = typeof colorOrPlayer === "string"
            ? colorOrPlayer
            : colorOrPlayer.color.asHexString();
        this.add(undefined, text, color, silent, timeoutTicks);
    }
    addChatMessage(prefix: string, text: string, color: string) {
        this.add(prefix, text, color, false);
    }
    private add(prefix: string | undefined, text: string, color: string, silent: boolean, timeoutTicks: number = this.defaultTimeoutTicks) {
        const prefixPart = prefix === undefined ? "" : prefix + " ";
        let pieces: string[];
        if (this.lineWidth === undefined || !this.charWidth) {
            // No renderer has set a width (a unit test, a tool without a HUD):
            // nothing can measure, so the text takes one slot.
            pieces = [text];
        }
        else {
            const charWidth = this.charWidth;
            let prefixWidth = 0;
            for (const ch of prefixPart) {
                prefixWidth += charWidth(ch);
            }
            const budget = this.lineWidth - prefixWidth - MESSAGE_PADDING_PX;
            if (budget <= 0) {
                return;
            }
            pieces = splitMessageText(text, budget, charWidth);
        }
        const time = this.now();
        pieces.forEach((piece, i) => {
            const msg: Message = {
                text: prefixPart + piece,
                color,
                time,
                // Retail AddMessage 0x5D3BA0 c:391170-391192 types only when [MultiPlayer] LANScrollText/WOLScrollText is set (LAN/internet); both default to 1 (Session ctor 0x6970A0 c:549972-549973), so typed = !silent in every mode.
                animate: !silent && i === 0,
                expiresAt: time + timeoutTicks * RETAIL_MESSAGE_TICK_MS,
            };
            // Retail AddMessage drops the oldest message once, before it lists a new
            // one past the cap (c:391132-391158). An open edit line counts as a listed
            // message and takes one slot off the cap (max 6 -> 5, c:391468).
            const e = this.editLineOpen ? 1 : 0;
            if (this.messages.length + e + 1 > this.maxMessages - e) {
                this.messages.shift();
            }
            this.messages.push(msg);
            this._onNewMessage.dispatch(this as any, msg);
            if (i === 0 && !silent) {
                this.playIncomingMessage();
            }
        });
    }
    prune() {
        const now = this.now();
        this.messages = this.messages.filter((msg) => msg.expiresAt > now);
    }
    getAll(): Message[] {
        return this.messages;
    }
}
