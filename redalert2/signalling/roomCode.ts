// Room codes: 6 symbols from 31, no 0/1/I/L/O (SPEC-NET-SIG-2).

export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 6;
export const CODE_PATTERN = /^[2-9A-HJKMNP-Z]{6}$/;

/** 31 * 8: a byte at or above this would favour the low symbols, so it is skipped. */
const REJECT_FROM = 248;

export type ByteSource = (count: number) => Uint8Array;

const cryptoBytes: ByteSource = (count) => crypto.getRandomValues(new Uint8Array(count));

export function generateRoomCode(bytes: ByteSource = cryptoBytes): string {
    let code = '';
    while (code.length < CODE_LENGTH) {
        for (const byte of bytes(16)) {
            if (byte >= REJECT_FROM) {
                continue;
            }
            code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
            if (code.length === CODE_LENGTH) {
                break;
            }
        }
    }
    return code;
}

export function normalizeCode(text: string): string {
    return text.toUpperCase().replace(/[-\s]/g, '');
}
