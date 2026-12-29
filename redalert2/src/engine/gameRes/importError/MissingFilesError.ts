export class MissingFilesError extends Error {
    constructor(public folder: string, public files: string[]) {
        super(folder + ": " + files.join(", "));
        this.name = "MissingFilesError";
    }
}
