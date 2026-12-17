import {defineConfig} from 'vitest/config';

export default defineConfig({
    test: {
        environment: 'jsdom',
        environmentOptions: {
            jsdom: {url: 'http://localhost/'}
        },
        include: ['src/**/*.test.ts'],
        setupFiles: ['src/test/setup.ts'],
        restoreMocks: true,
        unstubGlobals: true,
        coverage: {
            provider: 'v8',
            include: ['src/**/*.ts'],
            // types.ts and src/types/ hold no code.
            exclude: ['src/**/*.test.ts', 'src/test/**', 'src/types/**', 'src/ts/types.ts'],
            reporter: [['text', {skipFull: false, maxCols: 120}]],
        },
    },
});
