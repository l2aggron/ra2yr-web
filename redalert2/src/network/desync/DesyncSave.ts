import { desyncReportFileName, type DesyncReport } from '@/network/desync/DesyncReport';

/** The folder of the app storage that holds the reports (`Engine.getDesyncDir`). */
export const DESYNC_DIR_NAME = 'desync';

export interface DesyncNotice {
    tick: number;
    report?: DesyncReport;
}

/**
 * Saves the report through `write(fileName, text)` and returns the message that ends the match
 * (SPEC-NET-DESYNC-10..11). It never rejects: a failed write is logged and named in the message.
 */
export async function saveDesyncReport(desync: DesyncNotice, write: (fileName: string, text: string) => Promise<void>): Promise<string> {
    const base = `Desync at tick ${desync.tick}`;
    if (!desync.report) {
        return base;
    }
    const fileName = desyncReportFileName(desync.report);
    try {
        await write(fileName, JSON.stringify(desync.report));
        return `${base}. Report: ${DESYNC_DIR_NAME}/${fileName}`;
    } catch (error) {
        console.error('[desync] could not save the report', error);
        return `${base}. Report not saved`;
    }
}
