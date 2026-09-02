/**
 * The build-up state of a building. Its own module because the morph tasks and
 * the slave miner need it without pulling in `Building` itself: `Building`
 * imports the traits, and a trait that queues a morph task would otherwise
 * close an import cycle that breaks `UndeployIntoTask extends MorphIntoTask` at
 * module-evaluation time. `Building` re-exports it, so existing importers are
 * unaffected.
 */
export enum BuildStatus {
    BuildUp = 0,
    Ready = 1,
    BuildDown = 2
}
