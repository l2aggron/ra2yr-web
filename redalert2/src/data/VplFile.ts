export class VplFile {
    readonly table: Uint8Array;

    constructor(bytes: Uint8Array) {
        const offset = 16 + 768;
        if (bytes.length !== offset + 32 * 256) {
            throw new Error(`Invalid voxels.vpl size: ${bytes.length} bytes`);
        }
        this.table = bytes.subarray(offset);
    }
}
