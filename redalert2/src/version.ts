// The version a player sees, taken from the one place that already carries it.
// A hand-written literal here fell five releases behind package.json before
// anyone looked at the bottom-right of the main menu. Named import, so the rest
// of package.json is tree-shaken out of the bundle.
import { version as packageVersion } from "../package.json";

export const version: string = packageVersion;
