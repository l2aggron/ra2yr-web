import { Crc32 } from '@/data/Crc32';
import type { IniFile } from '@/data/IniFile';

export function digestParts(parts: (Uint8Array | string)[]) {
    const crc = new Crc32();
    const size = new DataView(new ArrayBuffer(4));
    const encoder = new TextEncoder();
    for (const part of parts) {
        const bytes = typeof part === 'string' ? encoder.encode(part) : part;
        size.setUint32(0, bytes.length, true);
        crc.append(new Uint8Array(size.buffer));
        crc.append(bytes);
    }
    return crc.get().toString(16).padStart(8, '0');
}

// Engine has already merged the base and custom INIs. Keep the sources intact
// when the factory or a lazy lookup creates a section for this game.
export function campaignData(map: Uint8Array, rules: IniFile, art: IniFile, ai: IniFile,
    mode: IniFile, mixins: IniFile[], theater: IniFile) {
    const sources = [rules, art, ai, mode, ...mixins, theater];
    const dataDigest = digestParts([map, ...sources.map(ini => ini.toString())]);
    return { dataDigest, rules: rules.clone(), art: art.clone(), ai: ai.clone() };
}
