import { test, expect as bunExpect, beforeEach, afterEach } from 'bun:test';
import { config } from './config.mjs';
import { expect, ExpectationFailed, takeFailures, scenarioVerdict } from './report.mjs';

const realLog = console.log;
beforeEach(() => { console.log = () => {}; takeFailures(); });
afterEach(() => { console.log = realLog; config.keepGoing = false; takeFailures(); });

test('AC-3: without keep-going the first failed expectation throws', () => {
    config.keepGoing = false;
    bunExpect(() => expect(false, 'shadow long enough', 12)).toThrow(ExpectationFailed);
    bunExpect(takeFailures()).toEqual([]);
});

test('AC-1: with keep-going a failed expectation returns and is recorded', () => {
    config.keepGoing = true;
    bunExpect(() => expect(false, 'a', 1)).not.toThrow();
    expect(true, 'b');
    expect(false, 'c');
    bunExpect(takeFailures()).toEqual([{ label: 'a', detail: '1' }, { label: 'c', detail: '' }]);
    bunExpect(takeFailures()).toEqual([]);
});

test('AC-2/2a: verdict lists every failed label and fails the scenario', () => {
    const v = scenarioVerdict('s', null, [{ label: 'a', detail: '1' }, { label: 'c', detail: '' }]);
    bunExpect(v.ok).toBe(false);
    bunExpect(v.line).toBe('=== s: FAIL — 2 expectation(s) failed: a; c');
});

test('verdict: clean run passes; thrown error still fails and keeps earlier failures', () => {
    bunExpect(scenarioVerdict('s', null, [])).toEqual({ ok: true, line: '=== s: PASS' });
    const v = scenarioVerdict('s', new ExpectationFailed('x', 'y'), []);
    bunExpect(v.ok).toBe(false);
    bunExpect(v.line).toBe('=== s: FAIL — expectation failed: x -- y');
    const w = scenarioVerdict('s', new Error('boom'), [{ label: 'a', detail: '' }]);
    bunExpect(w.ok).toBe(false);
    bunExpect(w.line).toContain('=== s: FAIL — error: ');
    bunExpect(w.line).toContain('1 earlier expectation(s) failed: a');
});

test('a stack without the message still reports the message', () => {
    const error = new Error('no WebGL here');
    error.stack = 'Error\n    at somewhere';
    bunExpect(scenarioVerdict('name', error, []).line).toContain('no WebGL here\nError\n    at somewhere');
    bunExpect(scenarioVerdict('name', 'a plain string', []).line).toContain('error: a plain string');
});
