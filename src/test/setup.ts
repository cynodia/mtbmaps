import $ from 'jquery';
import {afterEach, beforeEach, expect, vi} from 'vitest';

// webpack's ProvidePlugin injects these into the bundle.
Object.assign(globalThis, {$, jQuery: $});

/**
 * A test fails when the code under test logs a warning or an error that the test does not expect.
 * A test that expects one replaces the implementation: vi.spyOn(console, 'error').mockImplementation(...).
 */
let unexpected: unknown[][] = [];

beforeEach(() => {
    unexpected = [];
    vi.spyOn(console, 'error').mockImplementation((...args) => { unexpected.push(args); });
    vi.spyOn(console, 'warn').mockImplementation((...args) => { unexpected.push(args); });
});

afterEach(() => {
    expect(unexpected).toEqual([]);
});
