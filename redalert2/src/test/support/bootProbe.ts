// Child process of AppBootImports.test.ts: evaluates the modules in the browser's order, in a fresh module cache.
const g = globalThis as any;
// Enough of a DOM for code that runs while a module loads.
const stub: any = new Proxy(function () { }, {
    get: (_target, key) => key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : stub,
    apply: () => stub,
    construct: () => stub,
    set: () => true,
});
g.window ??= g;
g.self ??= g;
for (const key of ['document', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Image', 'AudioContext', 'addEventListener',
    'location', 'matchMedia', 'requestAnimationFrame']) {
    g[key] ??= stub;
}
// The imports of src/main.tsx. The file itself renders the page.
await import('../../setupThreeGlobal');
await import('../../App');
console.log('boot: loaded');
process.exit(0);
