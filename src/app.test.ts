import {beforeEach, describe, expect, it, vi} from 'vitest';
import {loadPage} from './test/page';

/** What src/app.ts made of the URL. */
interface Started { area: string | null; startIn3d: boolean; printRender: boolean; mapStarted: boolean }
const started: Started[] = [];

vi.mock('./ts/MtbMapApplication', () => ({
    default: class {
        private readonly entry: Started;
        constructor(area: string | null, startIn3d: boolean) {
            this.entry = {area, startIn3d, printRender: window.printRender, mapStarted: false};
            started.push(this.entry);
        }
        initMap(): void {
            this.entry.mapStarted = true;
        }
    }
}));

/** Runs src/app.ts as a page load with the given query string would. */
async function open(search: string): Promise<Started> {
    history.replaceState(null, '', '/' + search);
    vi.resetModules();
    await import('./app');
    await vi.waitFor(() => expect(started).toHaveLength(1));
    return started[0];
}

let fragments: unknown[];

beforeEach(() => {
    loadPage();
    started.length = 0;
    fragments = [];
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const load = (url: string, loaded: () => void) => { fragments.push(url); loaded(); };
    vi.spyOn($.fn, 'load').mockImplementation(load as unknown as typeof $.fn.load);
});

describe('?c=', () => {
    it.each(['tungvekter', 'asbie', 'hisoy', 'brastad', 'myra'])('selects the area %s', async (area) => {
        expect((await open('?c=' + area)).area).toBe(area);
    });

    it.each(['', '?c', '?c=', '?c=finnesikke', '?C=tungvekter', '?x=tungvekter'])('selects no area for "%s"', async (search) => {
        expect((await open(search)).area).toBeNull();
    });

    it.each(['constructor', 'toString', '__proto__'])('selects no area for the object property "%s"', async (name) => {
        expect((await open('?c=' + name)).area).toBeNull();
    });
});

describe('?printRender=', () => {
    it.each([
        ['?printRender=true', true],
        ['?c=asbie&printRender=true', true],
        ['?printRender=false', false],
        ['?printRender=1', false],
        ['?printRender', false],
        ['', false]
    ])('"%s" gives %s before the application is made', async (search, print) => {
        expect((await open(search)).printRender).toBe(print);
    });

    it('can be combined with an area', async () => {
        expect(await open('?printRender=true&c=asbie')).toEqual({area: 'asbie', startIn3d: false, printRender: true, mapStarted: true});
    });
});

describe('?view=', () => {
    it.each([
        ['?view=3d', true],
        ['?c=asbie&view=3d', true],
        ['?view=3d#12', true],
        ['?view=3D', false],
        ['?view=2d', false],
        ['?view', false],
        ['', false]
    ])('"%s" gives 3D from the start: %s', async (search, startIn3d) => {
        expect((await open(search)).startIn3d).toBe(startIn3d);
    });

    it('can be combined with an area', async () => {
        expect(await open('?view=3d&c=asbie')).toMatchObject({area: 'asbie', startIn3d: true});
    });
});

it('starts the application when the content of the trail panel has loaded', async () => {
    expect((await open('')).mapStarted).toBe(true);
    expect(window.application).toBeDefined();
    expect(fragments).toEqual(['html/trailcontent.html']);
});

it('queues the page view for Google Analytics without dropping what is already queued', async () => {
    vi.stubGlobal('dataLayer', ['earlier']);
    await open('');
    const commands = dataLayer.slice(1).map((args) => Array.from(args as IArguments)[0]);
    expect(dataLayer[0]).toBe('earlier');
    expect(commands).toEqual(['js', 'config']);
});
