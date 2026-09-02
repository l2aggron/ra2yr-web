/**
 * The `[ColorAdd]` additive tint table. Retail keeps it in `RulesClass` as a
 * flat array of RGB triples indexed by the section's declaration order - the
 * "color#" column rulesmd.ini writes beside each entry - and
 * `[AudioVisual] LaserTargetColor` is one such index.
 *
 * The components are in the 5-6-5 domain the ini is written in (0-31, 0-63,
 * 0-31); they are not scaled here, because retail does not scale them either.
 */
export function parseColorAdd(section: {
    entries: Map<string, string | string[]>;
}): number[][] {
    const table: number[][] = [];
    section.entries.forEach((value) => {
        const [r, g, b] = String(value)
            .split(",")
            .map((part) => parseInt(part, 10));
        table.push([r, g, b]);
    });
    return table;
}
