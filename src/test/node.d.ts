/**
 * The parts of node:fs the tests use. @types/node is not added to the program on purpose: it
 * changes the return type of setTimeout, which the application code stores as a number.
 */
declare module 'node:fs' {
    export function readFileSync(path: string, encoding: 'utf8'): string;
    export function existsSync(path: string): boolean;
}
