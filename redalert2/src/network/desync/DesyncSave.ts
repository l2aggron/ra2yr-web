import { desyncReportFileName, type DesyncReport } from '@/network/desync/DesyncReport';

/** How long the game screen waits for the report to be written before it ends the match without it. */
export const DESYNC_SAVE_TIMEOUT_MS = 3000;

export interface DesyncNotice {
    tick: number;
    report?: DesyncReport;
}

/**
 * Saves the report through `write(fileName, text)`, which returns the path it wrote, and returns the
 * message that ends the match (SPEC-NET-DESYNC-10..11). It never rejects and never waits longer than
 * `timeoutMs`: a failed or stuck write is logged and named in the message.
 */
export async function saveDesyncReport(
    desync: DesyncNotice,
    write: (fileName: string, text: string) => Promise<string>,
    timeoutMs = DESYNC_SAVE_TIMEOUT_MS,
): Promise<string> {
    const base = `Desync at tick ${desync.tick}`;
    if (!desync.report) {
        return base;
    }
    const timedOut = Symbol('timeout');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const fileName = desyncReportFileName(desync.report);
        const writing = write(fileName, JSON.stringify(desync.report));
        const timeout = new Promise<typeof timedOut>((resolve) => {
            timer = setTimeout(() => resolve(timedOut), timeoutMs);
        });
        const saved = await Promise.race([writing, timeout]);
        if (saved === timedOut) {
            console.error(`[GameScreen.desync] the report write did not finish in ${timeoutMs} ms; ending the match without it`);
            writing.catch((error) => console.error('[desync] the report write failed after the timeout', error));
            return `${base}. Report not saved`;
        }
        return `${base}. Report: ${saved}`;
    } catch (error) {
        console.error('[desync] could not save the report', error);
        return `${base}. Report not saved`;
    } finally {
        clearTimeout(timer);
    }
}
