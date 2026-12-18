import L from 'leaflet';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import MtbMapApplication from './MtbMapApplication';
import Terrain3D, {RESTORE_TIMEOUT} from './Terrain3D';
import type {AreaConfig, TrailConfig} from './types';
import {gpx, northwards, serveGpx, settle, type GpxServer, type Point} from '../test/gpx';
import {failNextMap, maps as maps3d, resetMapLibre} from '../test/fakeMapLibre';
import {loadPage} from '../test/page';

// Two areas with a few trails each, so that a test does not load 167 GPX files. The ids of the trails:
// nord 0 Grusvegen, 1 Første, 2 untitled road, 3 Andre - sør 4 Tredje - øde 5 Borte (no GPX file)
vi.mock('./Config', () => {
    const trail = (url: string, title: string | null, level: number, more: Partial<TrailConfig> = {}) => ({
        url, title, level, bidirectional: true, findStartText: null, infoText: null, images: {trailStart: null}, ...more
    });
    const areas = {
        nord: {
            title: 'Nordmarka',
            main: {mainHeader: 'Nord-kart', infoText: 'Om <b>nord</b>', center: {lat: 58.5, lng: 8.8}},
            markers: {p: {title: 'Parkering', icon: 'data/imgs/marker_parking.png', position: {lat: 58.505, lng: 8.805}}},
            routes: [
                {
                    url: 'tour1.gpx', title: 'Langtur', level: 3, description: 'En lang tur.',
                    segments: [
                        {text: 'Steg en', start: 0, stop: 3},
                        {text: 'Steg to', start: 3, stop: 6},
                        {text: 'Steg tre', start: 6, stop: 9}
                    ]
                },
                {url: 'tour2.gpx', title: 'Korttur', level: 1, description: 'En kort tur.', segments: [{text: 'Alt', start: 0, stop: 3}]},
                {url: 'missing.gpx', title: 'Borte-tur', level: 1, description: 'Finnes ikke.', segments: [{text: 'Alt', start: 0, stop: 3}]}
            ],
            trails: [
                trail('road.gpx', 'Grusvegen', 0),
                trail('first.gpx', 'Første', 2, {
                    bidirectional: false, infoText: 'Fin sti. Se [Andre].', findStartText: 'Ved bommen.',
                    images: {trailStart: 'nord/1.jpg'}
                }),
                trail('path.gpx', null, 0),
                trail('second.gpx', 'Andre', 3)
            ]
        },
        sor: {
            title: 'Sørmarka',
            main: {mainHeader: 'Sør-kart', infoText: 'Om sør', center: {lat: 58.4, lng: 8.7}},
            markers: {},
            trails: [trail('third.gpx', 'Tredje', 1)]
        },
        ode: {
            title: 'Ødemarka',
            main: {mainHeader: 'Øde-kart', infoText: 'Om øde', center: {lat: 58.45, lng: 8.75}},
            markers: {},
            trails: [trail('missing.gpx', 'Borte', 1)]
        }
    };
    return {default: areas as Record<string, AreaConfig>};
});

// Drawing the map on a canvas needs a real browser; the export gets a canvas with a one-byte picture.
vi.mock('leaflet-image', () => ({
    default: (_: L.Map, done: (err: unknown, canvas: unknown) => void) =>
        done(null, {toBlob: (give: (blob: Blob) => void) => give(new Blob(['x']))})
}));

// MapLibre needs WebGL.
vi.mock('maplibre-gl', () => import('../test/fakeMapLibre'));

/** Nine points straight north; the three steps of the tour have three points each. */
const TOUR1: Point[] = [58.5, 58.501, 58.502, 58.503, 58.504, 58.505, 58.506, 58.507, 58.508].map((lat) => [lat, 8.8]);
const tourPoints = (from: number, to: number) => TOUR1.slice(from, to).map(([lat, lng]) => L.latLng(lat, lng));
const FILES = {
    'road.gpx': gpx([[58.5, 8.8, 10], [58.501, 8.8, 11]]),
    'first.gpx': gpx([[58.51, 8.81, 40], [58.512, 8.812, 52.5]]),
    'path.gpx': gpx([[58.5, 8.79], [58.501, 8.79]]),
    'second.gpx': gpx([[58.49, 8.79, 5], [58.492, 8.792, 8]]),
    'third.gpx': gpx(northwards(58.401, 8.701, new Array(10).fill(3.4), [40, 44.3, 40, 40, 40, 40, 40, 40, 40, 40, 40])),
    'tour1.gpx': gpx(TOUR1),
    'tour2.gpx': gpx([[58.48, 8.78], [58.481, 8.781], [58.482, 8.782]])
};
/** Logged for each GPX file that does not load; missing.gpx never does. */
const LOAD_ERROR = /^Could not load trail info from /;
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';

/** Draws nothing: tiles belong in scripts/ui-check.sh. */
class FakeTiles extends L.Layer {
    constructor(readonly url: string) {
        super();
    }
    onAdd(): this { return this; }
    onRemove(): this { return this; }
    bringToFront(): this { return this; }
}

/** The elevation charts (the browser global vis) that were drawn, newest last. */
interface Chart { kind: '2d' | '3d'; points: {x: number; y: number; z?: number}[] }
let charts: Chart[];

function fakeVis() {
    class DataSet {
        readonly items: Chart['points'] = [];
        add(item: Chart['points'][number]): void { this.items.push(item); }
    }
    const graph = (kind: Chart['kind']) => class {
        constructor(container: HTMLElement, data: DataSet) {
            charts.push({kind, points: data.items});
            container.append(kind);
        }
    };
    return {DataSet, Graph2d: graph('2d'), Graph3d: graph('3d')};
}

let app: MtbMapApplication;
let server: GpxServer;
let errors: unknown[];

const $id = (id: string) => document.getElementById(id)!;
const isOpen = (id: string) => $id(id).classList.contains('is-open');
const toast = () => isOpen('infopopup') ? $id('infopopup').textContent : null;
const backdropOpen = () => !!document.querySelector('.drawer-backdrop.is-open');
const [AREA_MENU, TRAIL_MENU] = [0, 1];
const drawer = (n: number) => document.querySelectorAll<HTMLElement>('aside.drawer')[n];
const drawerOpen = (n: number) => drawer(n).classList.contains('is-open');
const rows = (n: number) => [...drawer(n).querySelectorAll<HTMLElement>('.menu-row')];
const row = (n: number, label: string) => rows(n).find((r) => r.textContent === label)!;
const control = (label: string) => document.querySelector<HTMLElement>(`.map-controls [aria-label="${label}"]`)!;
const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
const isShown = (id: string) => getComputedStyle($id(id)).display !== 'none';

const layers = () => {
    const found: L.Layer[] = [];
    app.lMap.eachLayer((layer) => { found.push(layer); });
    return found;
};
const tiles = () => layers().flatMap((l) => l instanceof FakeTiles ? [new URL(l.url.replace(/[{}]/g, '')).hostname] : []);
const lines = (color: string) => layers().filter((l): l is L.Polyline => l instanceof L.Polyline && l.options.color === color);
const centre = () => app.lMap.getCenter();

function usePhone(): void {
    vi.spyOn(Navigator.prototype, 'userAgent', 'get').mockReturnValue(IPHONE);
    vi.stubGlobal('matchMedia', () => ({matches: true}));
}

/** Makes the application as src/app.ts does, without waiting for the GPX files. */
function create(area: string | null = 'nord', startIn3d = false): void {
    app = new MtbMapApplication(area, startIn3d);
    vi.stubGlobal('application', app);
    app.initMap();
    // Fly without animation: jsdom draws no frames.
    vi.spyOn(app.lMap, 'flyToBounds').mockImplementation((bounds) => app.lMap.fitBounds(bounds, {animate: false}));
}

async function start(area: string | null = 'nord', startIn3d = false): Promise<void> {
    create(area, startIn3d);
    await settle();
}

beforeEach(() => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
    loadPage();
    localStorage.clear();
    history.replaceState(null, '', '/');
    vi.stubGlobal('printRender', false);
    vi.stubGlobal('matchMedia', () => ({matches: false}));
    charts = [];
    vi.stubGlobal('vis', fakeVis());
    errors = [];
    vi.spyOn(console, 'error').mockImplementation((e) => { errors.push(e); });
    vi.spyOn(L, 'tileLayer').mockImplementation(((url: string) => new FakeTiles(url)) as unknown as typeof L.tileLayer);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
    const noDrawing = new Proxy({}, {get: () => () => {}, set: () => true});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(noDrawing as never);
    server = serveGpx(FILES);
    resetMapLibre();
});

afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    expect(errors.filter((e) => !LOAD_ERROR.test(String(e)))).toEqual([]);
});

describe('starting', () => {
    it('loads the trails of all areas, then shows the menus and hides the loader', async () => {
        server.hold = true;
        create();
        await settle();
        expect(server.requests).toEqual(['road.gpx', 'first.gpx', 'path.gpx', 'second.gpx', 'third.gpx', 'missing.gpx']);
        expect(document.querySelectorAll('aside.drawer')).toHaveLength(0);
        expect($id('apploader').hidden).toBe(false);

        server.release();
        await settle();
        expect(document.querySelectorAll('aside.drawer')).toHaveLength(2);
        expect($id('apploader').hidden).toBe(true);
        expect(toast()).toBeNull();
    });

    it('shows the area, or all areas when none is selected', async () => {
        await start('nord');
        const nord = app.lMap.getBounds();
        expect(nord.contains([58.512, 8.812])).toBe(true); // trail 1
        expect(nord.contains([58.4, 8.7])).toBe(false); // sør
        expect(document.title).toBe('Nord-kart');
        expect($id('infotextcontent').innerHTML).toBe('Om <b>nord</b>');

        loadPage();
        await start(null);
        expect(app.lMap.getBounds().contains([58.5, 8.8])).toBe(true);
        expect(app.lMap.getBounds().contains([58.4, 8.7])).toBe(true);
        expect($id('infotextcontent').innerHTML).toBe('');
        expect($id('helptextcontent').textContent).toContain('Bruk');
    });

    it('marks each area with its title and number of trails, and selects it on a click', async () => {
        await start(null);
        app.lMap.setZoom(10, {animate: false});
        const titles = layers().filter((l): l is L.Marker =>
            l instanceof L.Marker && l.getTooltip()?.options.className === 'title-label');
        expect(titles.map((m) => m.getTooltip()!.getContent()))
            .toEqual(['Nordmarka<br>4 stier', 'Sørmarka<br>1 stier', 'Ødemarka<br>1 stier']);

        titles[1].fire('click');
        expect(location.search).toBe('?c=sor');
        expect(centre().distanceTo([58.401, 8.701])).toBeLessThan(200);
    });

    it('tells phone users to tap a trail', async () => {
        usePhone();
        await start();
        expect(toast()).toBe('Klikk på stiene for mer informasjon');
    });

    it('shows the centre of an area whose trails could not be loaded', async () => {
        await start('ode');
        expect(centre().distanceTo([58.45, 8.75])).toBeLessThan(50);
        expect(app.lMap.getZoom()).toBeGreaterThan(12);

        loadPage();
        await start(null);
        app.setConfiguration('ode');
        expect(centre().distanceTo([58.45, 8.75])).toBeLessThan(50);
        expect(document.title).toBe('Øde-kart');
    });
});

describe('the location hash', () => {
    it('opens the trail with that id at start', async () => {
        history.replaceState(null, '', '/#3');
        await start();
        expect(isOpen('trailwindow')).toBe(true);
        expect($id('trailinfoheader').textContent).toBe('Andre');
        expect(location.hash).toBe('#3');
    });

    it.each(['', '#', '#99', '#abc', '#-1'])('opens no trail for "%s"', async (hash) => {
        history.replaceState(null, '', '/' + hash);
        await start();
        expect(isOpen('trailwindow')).toBe(false);
    });

    it('is set when a trail is opened and cleared when the panel is closed', async () => {
        await start();
        app.openTrail(1);
        expect(location.hash).toBe('#1');
        app.openTrail(3);
        expect(location.hash).toBe('#3');
        $id('closetrailinfo').click();
        expect(location.hash).toBe('');
        expect(isOpen('trailwindow')).toBe(false);
        expect(document.body.classList.contains('has-trail-panel')).toBe(false);
    });
});

describe('getClosestTrailStart', () => {
    it('finds the nearest start of a trail', async () => {
        await start();
        expect(app.getClosestTrailStart(58.511, 8.811)!.getTitle()).toBe('Første');
        expect(app.getClosestTrailStart(58.4, 8.7)!.getTitle()).toBe('Tredje');
    });

    it('skips roads and paths (level 0), also when they are nearest', async () => {
        await start();
        // On top of Grusvegen and beside the untitled path
        expect(app.getClosestTrailStart(58.5, 8.8)!.getTitle()).toBe('Andre');
    });

    it('is null when no trail has loaded', async () => {
        serveGpx({});
        await start(null);
        expect(app.getClosestTrailStart(58.5, 8.8)).toBeNull();
    });
});

describe('the trail panel', () => {
    it('shows the facts, texts and picture of the trail', async () => {
        await start();
        app.openTrail(1);
        expect(document.body.classList.contains('has-trail-panel')).toBe(true);
        expect($id('trailinfoheader').textContent).toBe('Første');
        expect($id('traillevel').textContent).toBe('Middles');
        expect($id('traillevel').querySelector('.pill--level-2')).not.toBeNull();
        expect($id('trailinfotext').textContent).toBe('Fin sti. Se Andre.');
        expect($id('trailentrance').textContent).toBe('Ved bommen.');
        expect($id('entranceimg').getAttribute('src')).toBe('data/pics/nord/1.jpg');
        expect(document.querySelector<HTMLElement>('.trail-panel__photo')!.hidden).toBe(false);
        const facts = [...document.querySelectorAll('.stat-tile')].map((tile) => tile.textContent);
        expect(facts).toEqual(['251mLengde', '12.5mHøydeforskjell', 'JaEnveis']);
    });

    it('shows length and height difference without rounding errors', async () => {
        await start();
        app.openTrail(4);
        const facts = [...document.querySelectorAll('.stat-tile__value')].map((value) => value.textContent);
        expect(facts.slice(0, 2)).toEqual(['34m', '4.3m']);
    });

    it('hides the picture and the sections a trail does not have', async () => {
        await start();
        app.openTrail(1);
        app.openTrail(3);
        expect($id('entranceimg').hasAttribute('src')).toBe(false);
        expect(document.querySelector<HTMLElement>('.trail-panel__photo')!.hidden).toBe(true);
        expect($id('trailinfotext').closest<HTMLElement>('.trail-panel__section')!.hidden).toBe(true);
        expect($id('trailentrance').closest<HTMLElement>('.trail-panel__section')!.hidden).toBe(true);
        expect(document.querySelectorAll('.stat-tile')[2].textContent).toBe('NeiEnveis');
    });

    it('hides the picture when it cannot be loaded', async () => {
        await start();
        app.openTrail(1);
        $id('entranceimg').dispatchEvent(new Event('error'));
        expect(document.querySelector<HTMLElement>('.trail-panel__photo')!.hidden).toBe(true);
    });

    it('shows the trail, and only that trail, on the mini-map', async () => {
        await start();
        const shown = () => {
            const found: L.Polyline[] = [];
            app.getTrailMap().eachLayer((l) => { if (l instanceof L.Polyline) { found.push(l); } });
            return found;
        };
        app.openTrail(1);
        app.openTrail(3);
        expect(shown()).toHaveLength(1);
        expect(shown()[0].getLatLngs()[0]).toEqual(L.latLng(58.49, 8.79));
        expect(app.getTrailMap().getCenter().distanceTo([58.491, 8.791])).toBeLessThan(50);
        app.closeTrailInfo();
        expect(shown()).toHaveLength(0);
    });

    it('opens with a message when the GPX file has not loaded', async () => {
        await start();
        app.openTrail(5);
        expect($id('trailinfoheader').textContent).toBe('Borte');
        expect(toast()).toContain('Kunne ikke laste stien i kartet.');
        expect(charts).toEqual([]);
    });

    it('draws the heights in 3D, and in 2D by distance when asked to', async () => {
        await start();
        expect([isShown('trail3dBtn'), isShown('trail2dBtn')]).toEqual([false, true]);
        app.openTrail(1);
        expect(charts).toHaveLength(1);
        expect(charts[0]).toMatchObject({kind: '3d', points: [{x: 8.81, y: 58.51, z: 40}, {x: 8.812, y: 58.512, z: 52.5}]});

        $id('trail2dBtn').click();
        expect([isShown('trail3dBtn'), isShown('trail2dBtn')]).toEqual([true, false]);
        expect($id('trailchart').textContent).toBe('2d');
        expect(charts[1].points[0]).toEqual({x: 0, y: 40});
        expect(charts[1].points[1].x).toBeCloseTo(250.98, 0);

        app.openTrail(3); // stays in 2D
        expect(charts[2].kind).toBe('2d');
        $id('trail3dBtn').click();
        expect($id('trailchart').textContent).toBe('3d');
    });

    it('draws no chart when the kind is changed without an open trail', async () => {
        await start();
        $id('trail2dBtn').click();
        $id('trail3dBtn').click();
        app.refreshTrailPanelLayout();
        expect(charts).toEqual([]);
    });

    it('is laid out once, when the slide has finished', async () => {
        await start();
        const panel = $id('trailwindow');
        const end = (propertyName: string, target: HTMLElement = panel) =>
            target.dispatchEvent(new TransitionEvent('transitionend', {propertyName, bubbles: true}));
        panel.style.transitionDuration = '0.3s';
        app.openTrail(1);
        end('opacity');
        end('transform', $id('trailmap'));
        expect(charts).toHaveLength(0);
        end('transform');
        expect(charts).toHaveLength(1);
        end('transform');
        vi.advanceTimersByTime(1000);
        expect(charts).toHaveLength(1);
    });

    it('is laid out by a timer when the slide never reports its end', async () => {
        await start();
        $id('trailwindow').style.transitionDuration = '300ms';
        app.openTrail(1);
        vi.advanceTimersByTime(449);
        expect(charts).toHaveLength(0);
        vi.advanceTimersByTime(1);
        expect(charts).toHaveLength(1);
    });

    it('is a bottom sheet on phones, closed by dragging it down', async () => {
        usePhone();
        await start();
        const panel = $id('trailwindow');
        const handle = panel.querySelector<HTMLElement>('.sheet-handle')!;
        handle.setPointerCapture = () => {};
        const pointer = (type: string, clientY: number) =>
            handle.dispatchEvent(new PointerEvent(type, {pointerId: 1, clientY}));

        app.openTrail(1);
        expect(panel.classList.contains('is-sheet')).toBe(true);
        expect(panel.style.getPropertyValue('--sheet-height')).toBe(String(Math.round(0.6 * innerHeight)));
        handle.click(); // snaps to the full height and lays the panel out again
        expect(panel.style.getPropertyValue('--sheet-height')).toBe(String(innerHeight));
        expect(charts).toHaveLength(2);

        pointer('pointerdown', 0);
        pointer('pointermove', innerHeight);
        pointer('pointerup', innerHeight);
        expect(isOpen('trailwindow')).toBe(false);
        expect(location.hash).toBe('');

        app.openTrail(3);
        expect(isOpen('trailwindow')).toBe(true);
        app.closeTrailInfo();
    });

    it('is a side panel again when the window has become wide', async () => {
        await start();
        $id('trailwindow').classList.add('is-sheet');
        app.openTrail(1);
        expect($id('trailwindow').classList.contains('is-sheet')).toBe(false);
    });

    it('opens trails by name, ignoring case, and ignores unknown names', async () => {
        await start();
        app.openTrailByName('fØRSTE');
        expect($id('trailinfoheader').textContent).toBe('Første');
        app.openTrailByName('Andre');
        expect($id('trailinfoheader').textContent).toBe('Andre');
        app.openTrailByName('Finnes ikke');
        expect($id('trailinfoheader').textContent).toBe('Andre');
    });
});

describe('showInfo', () => {
    beforeEach(() => start());

    it('shows a message for four seconds', () => {
        app.showInfo('Hei <b>du</b>');
        expect($id('infopopup').innerHTML).toBe('Hei <b>du</b>');
        vi.advanceTimersByTime(3999);
        expect(toast()).toBe('Hei du');
        vi.advanceTimersByTime(1);
        expect(toast()).toBeNull();
    });

    it('shows a message for the given number of seconds', () => {
        app.showInfo('Hei', 10);
        vi.advanceTimersByTime(9999);
        expect(toast()).toBe('Hei');
        vi.advanceTimersByTime(1);
        expect(toast()).toBeNull();
    });

    it('starts the time again for a new message', () => {
        app.showInfo('En');
        vi.advanceTimersByTime(3000);
        app.showInfo('To');
        vi.advanceTimersByTime(3000);
        expect(toast()).toBe('To');
        vi.advanceTimersByTime(1000);
        expect(toast()).toBeNull();
    });

    it('is hidden by hideInfo, whose timer does not hide the next message', () => {
        app.showInfo('En');
        app.hideInfo();
        expect(toast()).toBeNull();
        vi.advanceTimersByTime(3000);
        app.showInfo('To');
        vi.advanceTimersByTime(3000);
        expect(toast()).toBe('To');
    });

    it('is hidden by a click, which opens the nearest trail if one was found', () => {
        app.showInfo('Hei');
        $id('infopopup').click();
        expect(toast()).toBeNull();
        expect(isOpen('trailwindow')).toBe(false);

        app.showInfo('Nærmeste sti');
        app.setClosestTrail(app.getClosestTrailStart(58.51, 8.81));
        $id('infopopup').click();
        expect(toast()).toBeNull();
        expect($id('trailinfoheader').textContent).toBe('Første');
    });

    it.each([
        ['timed out', () => vi.runAllTimers()],
        ['been replaced', () => {}],
        ['been hidden', () => app.hideInfo()]
    ])('opens no trail for a later message when the one about the nearest trail has %s', (_, pass) => {
        app.showInfo('Nærmeste sti');
        app.setClosestTrail(app.getClosestTrailStart(58.51, 8.81));
        pass();
        app.showInfo('Noe annet');
        $id('infopopup').click();
        expect(isOpen('trailwindow')).toBe(false);
    });
});

describe('hideLoader', () => {
    const loader = () => $id('apploader');
    beforeEach(() => {
        app = new MtbMapApplication(null);
    });

    it('hides the loader at once without a fade', () => {
        app.hideLoader();
        expect(loader().hidden).toBe(true);
    });

    it('hides it after the fade, and only starts the fade once', () => {
        loader().style.transitionDuration = '0.3s';
        app.hideLoader();
        expect(loader().classList.contains('is-done')).toBe(true);
        expect(loader().hidden).toBe(false);
        vi.advanceTimersByTime(200);
        app.hideLoader();
        expect(vi.getTimerCount()).toBe(1);
        vi.advanceTimersByTime(100);
        expect(loader().hidden).toBe(true);
    });

    it('leaves a loader alone that is already hidden, and does nothing without one', () => {
        loader().hidden = true;
        app.hideLoader();
        expect(loader().classList.contains('is-done')).toBe(false);
        loader().remove();
        expect(() => app.hideLoader()).not.toThrow();
    });

    it('is also called when the user interface cannot be set up', () => {
        expect(() => app.setUpUI(null)).toThrow(); // there is no map yet
        expect(loader().hidden).toBe(true);
    });
});

describe('drawers', () => {
    beforeEach(() => start());

    it('open from the map buttons and take the focus', () => {
        control('Meny').click();
        expect([drawerOpen(AREA_MENU), drawerOpen(TRAIL_MENU), backdropOpen()]).toEqual([true, false, true]);
        expect(drawer(AREA_MENU).hasAttribute('aria-hidden')).toBe(false);
        expect(drawer(AREA_MENU).contains(document.activeElement)).toBe(true);
    });

    it('replace each other', () => {
        app.openContextMenu();
        app.openTrailMenu();
        expect([drawerOpen(AREA_MENU), drawerOpen(TRAIL_MENU), backdropOpen()]).toEqual([false, true, true]);
        expect(drawer(AREA_MENU).getAttribute('aria-hidden')).toBe('true');
        app.openContextMenu();
        expect([drawerOpen(AREA_MENU), drawerOpen(TRAIL_MENU), backdropOpen()]).toEqual([true, false, true]);
    });

    it.each([
        ['the close button', (n: number) => drawer(n).querySelector<HTMLElement>('[aria-label="Lukk"]')!.click()],
        ['a click on the backdrop', () => document.querySelector<HTMLElement>('.drawer-backdrop')!.click()],
        ['Escape', escape]
    ])('close with %s', (_, close) => {
        app.openContextMenu();
        close(AREA_MENU);
        expect([drawerOpen(AREA_MENU), backdropOpen()]).toEqual([false, false]);
        app.openTrailMenu();
        close(TRAIL_MENU);
        expect([drawerOpen(TRAIL_MENU), backdropOpen()]).toEqual([false, false]);
    });

    it('stay open on other keys, and Escape does nothing when none is open', () => {
        app.openTrailMenu();
        document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'}));
        expect(drawerOpen(TRAIL_MENU)).toBe(true);
        escape();
        escape();
        document.querySelector<HTMLElement>('.drawer-backdrop')!.click();
        expect(backdropOpen()).toBe(false);
    });

    it('close on a click on the map', () => {
        app.openTrailMenu();
        app.lMap.fire('click', {originalEvent: new MouseEvent('click')});
        expect([drawerOpen(TRAIL_MENU), backdropOpen()]).toEqual([false, false]);
    });
});

describe('dialogs', () => {
    beforeEach(() => start());

    it('replace the area menu and share its backdrop', () => {
        app.openContextMenu();
        row(AREA_MENU, 'Om området').click();
        expect([drawerOpen(AREA_MENU), isOpen('infotext'), backdropOpen()]).toEqual([false, true, true]);
        expect($id('infotext').contains(document.activeElement)).toBe(true);
        $id('closeinfobtn').click();
        expect([isOpen('infotext'), backdropOpen()]).toEqual([false, false]);
    });

    it('replace each other', () => {
        app.openDialog($('#infotext'));
        app.openDialog($('#helptext'));
        expect([isOpen('infotext'), isOpen('helptext'), backdropOpen()]).toEqual([false, true, true]);
        $id('closehelpbtn').click();
        expect([isOpen('helptext'), backdropOpen()]).toEqual([false, false]);
    });

    it('close with Escape and with a click on the backdrop', () => {
        app.openContextMenu();
        row(AREA_MENU, 'Informasjon').click();
        escape();
        expect(isOpen('helptext')).toBe(false);
        app.openDialog($('#helptext'));
        document.querySelector<HTMLElement>('.drawer-backdrop')!.click();
        expect([isOpen('helptext'), backdropOpen()]).toEqual([false, false]);
    });

    it('closing without an open dialog leaves an open drawer alone', () => {
        app.openTrailMenu();
        app.closeDialog();
        expect([drawerOpen(TRAIL_MENU), backdropOpen()]).toEqual([true, true]);
    });
});

describe('the area menu', () => {
    it('has "Om området" when an area is selected', async () => {
        await start('nord');
        expect(row(AREA_MENU, 'Om området').hidden).toBe(false);
    });

    it('gets "Om området" when an area is selected later', async () => {
        await start(null);
        expect(row(AREA_MENU, 'Om området').hidden).toBe(true);
        expect(drawer(AREA_MENU).textContent).toContain('Alle områder');
        app.openContextMenu();
        row(AREA_MENU, 'Sørmarka').click();
        expect(row(AREA_MENU, 'Om området').hidden).toBe(false);
        expect(drawerOpen(AREA_MENU)).toBe(false);
        expect(drawer(AREA_MENU).querySelector('.section-label')!.textContent).toBe('Sørmarka');
        expect($id('infotextcontent').textContent).toBe('Om sør');
        expect(document.title).toBe('Sør-kart');
        expect(location.search).toBe('?c=sor');
        expect($id('trailList').textContent).toBe('Sørmarka');
    });

    it('moves the map back to the area with "Tilbakestill"', async () => {
        await start('nord');
        const home = centre();
        app.lMap.setView([58.3, 8.5], 12, {animate: false});
        row(AREA_MENU, 'Tilbakestill').click();
        expect(centre().distanceTo(home)).toBeLessThan(50);
    });

    it('switches between topographic map and satellite picture, and remembers it', async () => {
        await start();
        const satellite = row(AREA_MENU, 'Satellittkart');
        expect(tiles()).toEqual(['cache.kartverket.no']);
        satellite.click();
        expect(tiles()).toEqual(['server.arcgisonline.com']);
        expect(satellite.getAttribute('aria-checked')).toBe('true');

        loadPage();
        await start();
        expect(tiles()).toEqual(['server.arcgisonline.com']);
        expect(row(AREA_MENU, 'Satellittkart').getAttribute('aria-checked')).toBe('true');
        row(AREA_MENU, 'Satellittkart').click();
        expect(tiles()).toEqual(['cache.kartverket.no']);
        expect(localStorage['mtbmaps.settings.showSatellite']).toBe('false');
    });

    it('adds and removes the heatmap, and remembers it', async () => {
        await start();
        row(AREA_MENU, 'Strava heatmap').click();
        expect(tiles()).toHaveLength(2);
        expect(row(AREA_MENU, 'Strava heatmap').classList.contains('is-on')).toBe(true);

        loadPage();
        await start();
        expect(tiles()).toHaveLength(2);
        row(AREA_MENU, 'Strava heatmap').click();
        expect(tiles()).toEqual(['cache.kartverket.no']);
        expect(localStorage['mtbmaps.settings.showHeatmap']).toBe('false');
    });

    it('exports the map as a picture to download', async () => {
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:http://localhost/map');
        await start();
        app.openContextMenu();
        row(AREA_MENU, 'Eksporter bilde').click();
        expect(isOpen('exportpopup')).toBe(true);
        const link = $id('exportpopup').querySelector('a')!;
        expect(link.download).toBe('kart.png');
        expect(link.href).toBe('blob:http://localhost/map');

        link.addEventListener('click', (ev) => ev.preventDefault()); // jsdom cannot download
        link.click();
        expect([isOpen('exportpopup'), drawerOpen(AREA_MENU)]).toEqual([false, false]);
    });

    it('offers image export on desktops only', async () => {
        await start();
        expect(row(AREA_MENU, 'Eksporter bilde')).toBeDefined();
        loadPage();
        usePhone();
        await start();
        expect(row(AREA_MENU, 'Eksporter bilde')).toBeUndefined();
    });
});

describe('the trail menu', () => {
    it('lists the tours and the titled trails of the area above level 0', async () => {
        await start('nord');
        expect(rows(TRAIL_MENU).map((r) => r.textContent)).toEqual(['Langtur', 'Korttur', 'Borte-tur', 'Første', 'Andre']);
        expect(row(TRAIL_MENU, 'Andre').querySelector('.pill--level-3')).not.toBeNull();
    });

    it('opens the trail, also in an area that is not the first', async () => {
        await start('sor');
        app.openTrailMenu();
        expect(rows(TRAIL_MENU).map((r) => r.textContent)).toEqual(['Tredje']);
        row(TRAIL_MENU, 'Tredje').click();
        expect(drawerOpen(TRAIL_MENU)).toBe(false);
        expect($id('trailinfoheader').textContent).toBe('Tredje');
        expect(location.hash).toBe('#4');
        expect(centre().distanceTo([58.401, 8.701])).toBeLessThan(50);
    });

    it('opens a trail that did not load, without moving the map', async () => {
        await start('ode');
        const before = centre();
        row(TRAIL_MENU, 'Borte').click();
        expect($id('trailinfoheader').textContent).toBe('Borte');
        expect(centre()).toEqual(before);
    });

    it('lists the areas until one is selected', async () => {
        await start(null);
        expect(rows(TRAIL_MENU).map((r) => r.textContent)).toEqual(['Nordmarka', 'Sørmarka', 'Ødemarka']);
        row(TRAIL_MENU, 'Sørmarka').click();
        expect(rows(TRAIL_MENU).map((r) => r.textContent)).toEqual(['Tredje']);
    });
});

describe('a suggested tour', () => {
    const step = () => $id('routestep').textContent;
    const buttons = () => [!$id('prevroutebtn').hidden, !$id('nextroutebtn').hidden];
    const next = () => $id('nextroutebtn').click();
    const previous = () => $id('prevroutebtn').click();
    const open = async (title: string) => {
        row(TRAIL_MENU, title).click();
        await settle();
    };
    /** The track of the tour is black, the current segment red. */
    const tour = () => lines('black');
    const segment = () => lines('red');

    beforeEach(async () => {
        await start('nord');
        app.lMap.setZoom(15, {animate: false}); // tracks are shown from zoom 14
    });

    it('opens on its description, before the first step', async () => {
        app.openTrailMenu();
        await open('Langtur');
        expect(drawerOpen(TRAIL_MENU)).toBe(false);
        expect(isOpen('routewindow')).toBe(true);
        expect(document.body.classList.contains('has-route-card')).toBe(true);
        expect($id('routeinfo').textContent).toContain('En lang tur.');
        expect(step()).toBe('');
        expect(buttons()).toEqual([false, true]);
        expect(tour()).toHaveLength(1);
        expect(centre().distanceTo([58.504, 8.8])).toBeLessThan(50);
    });

    it('counts the steps forwards and backwards, and stops at both ends', async () => {
        await open('Langtur');
        const seen = [];
        for (const go of [next, next, next, next, previous, previous, previous]) {
            go();
            seen.push([step(), $id('routeinfo').textContent, ...buttons()]);
        }
        expect(seen).toEqual([
            ['1 / 3', 'Steg en', false, true],
            ['2 / 3', 'Steg to', true, true],
            ['3 / 3', 'Steg tre', true, false],
            ['3 / 3', 'Steg tre', true, false],
            ['2 / 3', 'Steg to', true, true],
            ['1 / 3', 'Steg en', false, true],
            ['1 / 3', 'Steg en', false, true]
        ]);
    });

    it('shows the current step on the map', async () => {
        await open('Langtur');
        next();
        next();
        expect(segment()).toHaveLength(1);
        expect(segment()[0].getLatLngs()).toEqual(tourPoints(3, 6));
        expect(centre().distanceTo([58.504, 8.8])).toBeLessThan(50);
        previous();
        expect(segment()[0].getLatLngs()).toEqual(tourPoints(0, 3));
    });

    it('has no next step when it has one step only', async () => {
        await open('Korttur');
        expect(buttons()).toEqual([false, true]);
        next();
        expect(step()).toBe('1 / 1');
        expect(buttons()).toEqual([false, false]);
    });

    it('is removed from the map when it is closed', async () => {
        await open('Langtur');
        next();
        $id('closeroutebtn').click();
        app.lMap.setZoom(15, {animate: false});
        expect([...tour(), ...segment()]).toHaveLength(0);
        expect(isOpen('routewindow')).toBe(false);
        expect(document.body.classList.contains('has-route-card')).toBe(false);
        expect(step()).toBe('');

        // The buttons do nothing without a tour
        next();
        previous();
        $id('closeroutebtn').click();
        expect(step()).toBe('');
    });

    it('is removed from the map when another tour is opened', async () => {
        await open('Langtur');
        next();
        await open('Korttur');
        app.lMap.setZoom(15, {animate: false});
        expect(segment()).toHaveLength(0);
        expect(tour().map((line) => line.getLatLngs()[0])).toEqual([L.latLng(58.48, 8.78)]);
        expect($id('routeinfo').textContent).toContain('En kort tur.');
        expect(step()).toBe('');
    });

    it('shows the step that was reached while it was loading', async () => {
        server.hold = true;
        await open('Langtur');
        next();
        next();
        expect(step()).toBe('2 / 3');
        server.release();
        await settle();
        app.lMap.setZoom(15, {animate: false});
        expect(segment()[0].getLatLngs()).toEqual(tourPoints(3, 6));
    });

    it('is not drawn when it was closed while it was loading', async () => {
        server.hold = true;
        await open('Langtur');
        $id('closeroutebtn').click();
        server.release();
        await settle();
        app.lMap.setZoom(15, {animate: false});
        expect(tour()).toHaveLength(0);
    });

    it('tells the user when it cannot be loaded, unless it was closed', async () => {
        await open('Borte-tur');
        expect(toast()).toBe('Kunne ikke laste turen i kartet. Prøv igjen senere.');
        app.hideInfo();

        server.hold = true;
        await open('Borte-tur');
        $id('closeroutebtn').click();
        server.release();
        await settle();
        expect(toast()).toBeNull();
    });
});

describe('zooming', () => {
    const names = () => document.querySelectorAll('.leaflet-tooltip:not(.title-label)').length;
    const shown = () => {
        const markers = layers().filter((l): l is L.Marker => l instanceof L.Marker);
        return {
            titles: markers.some((m) => m.getTooltip()?.options.className === 'title-label'),
            tracks: lines('#66f').length > 0,
            starts: markers.some((m) => m.getTooltip()?.getContent() === 'Start: Første')
        };
    };

    it('shows area titles up to zoom 13, tracks from 14 and start markers from 16', async () => {
        await start();
        const at = (zoom: number) => { app.lMap.setZoom(zoom, {animate: false}); return shown(); };
        expect(at(16)).toEqual({titles: false, tracks: true, starts: true});
        expect(at(15)).toEqual({titles: false, tracks: true, starts: false});
        expect(at(14)).toEqual({titles: false, tracks: true, starts: false});
        expect(at(13)).toEqual({titles: true, tracks: false, starts: false});
    });

    it('shows the trail names from zoom 15, after a short rest', async () => {
        await start();
        app.lMap.setView([58.5, 8.8], 13, {animate: false});
        vi.runAllTimers();
        expect(names()).toBe(0);
        app.lMap.setZoom(15, {animate: false});
        vi.advanceTimersByTime(199);
        expect(names()).toBe(0);
        vi.advanceTimersByTime(1);
        expect(names()).toBeGreaterThan(0);
        app.lMap.setZoom(14, {animate: false});
        vi.runAllTimers(); // Leaflet fades them out
        expect(names()).toBe(0);
    });

    it('does not show the names when the zoom is left again at once', async () => {
        await start();
        app.lMap.setView([58.5, 8.8], 13, {animate: false});
        vi.runAllTimers();
        app.lMap.setZoom(15, {animate: false});
        app.lMap.setZoom(13, {animate: false});
        vi.runAllTimers();
        expect(names()).toBe(0);
    });
});

describe('print', () => {
    it('shows black tracks at every zoom level, without a legend', async () => {
        vi.stubGlobal('printRender', true);
        await start();
        app.lMap.setZoom(10, {animate: false});
        expect(lines('black').length).toBeGreaterThan(0);
        expect(document.querySelector('.map-legend')).toBeNull();
    });
});

describe('the map controls', () => {
    it('have a legend that folds, folded from the start on phones', async () => {
        const legend = () => document.querySelector('.map-legend')!;
        const toggle = () => legend().querySelector<HTMLElement>('.map-legend__toggle')!;
        await start();
        expect(legend().classList.contains('is-collapsed')).toBe(false);
        toggle().click();
        expect(legend().classList.contains('is-collapsed')).toBe(true);
        expect(toggle().getAttribute('aria-expanded')).toBe('false');

        loadPage();
        usePhone();
        await start();
        expect(legend().classList.contains('is-collapsed')).toBe(true);
        toggle().click();
        expect(toggle().getAttribute('aria-expanded')).toBe('true');
    });

    it('have full screen on desktops and the location on phones', async () => {
        await start();
        expect(control('Fullskjerm')).not.toBeNull();
        expect(control('Min posisjon')).toBeNull();
        expect(() => app.updateLocationButton('following')).not.toThrow();
        loadPage();
        usePhone();
        await start();
        expect(control('Fullskjerm')).toBeNull();
        expect(control('Min posisjon')).not.toBeNull();
    });

    it('show the state of the location on its button', async () => {
        usePhone();
        await start();
        const button = control('Min posisjon');
        const state = () => [button.classList.contains('is-active'), button.classList.contains('is-tracking'), button.getAttribute('aria-pressed')];
        expect(state()).toEqual([false, false, 'false']);
        app.updateLocationButton('following');
        expect(state()).toEqual([true, false, 'true']);
        app.updateLocationButton('tracking');
        expect(state()).toEqual([false, true, 'true']);
        app.updateLocationButton('off');
        expect(state()).toEqual([false, false, 'false']);
    });

    it('find the nearest trail, which a click on the message opens', async () => {
        usePhone();
        await start();
        vi.spyOn(app.lMap, 'flyTo').mockReturnValue(app.lMap);
        const watchPosition = (fix: PositionCallback) => {
            fix({coords: {latitude: 58.51, longitude: 8.81}} as GeolocationPosition);
            return 1;
        };
        Object.defineProperty(navigator, 'geolocation', {value: {watchPosition, clearWatch: () => {}}, configurable: true});
        control('Min posisjon').click();
        Reflect.deleteProperty(navigator, 'geolocation');

        expect(toast()).toContain('Nærmeste sti: Første');
        $id('infopopup').click();
        expect($id('trailinfoheader').textContent).toBe('Første');
        expect(isOpen('trailwindow')).toBe(true);
        app.closeTrailInfo();
    });

    it('tell a phone without geolocation that there is no position', async () => {
        usePhone();
        await start();
        control('Min posisjon').click();
        expect(toast()).toBe('Posisjondata ikke tigjengelig!');
    });

    it.each(['requestFullscreen', 'mozRequestFullScreen', 'webkitRequestFullscreen', 'msRequestFullscreen'])(
        'use %s for full screen', async (method) => {
            await start();
            const body = document.body as unknown as Record<string, unknown>;
            let asked = 0;
            body[method] = () => { asked++; };
            control('Fullskjerm').click();
            delete body[method];
            expect(asked).toBe(1);
        });
});

describe('the 3D map', () => {
    const LOADING = 'Laster 3D-kart…';
    /** The import of MapLibre takes longer than settle() waits. */
    const loaded = async () => { await settle(); await vi.dynamicImportSettled(); await settle(); };
    const button = () => control('3D-kart');
    const isOn = () => [button().getAttribute('aria-pressed'), button().classList.contains('is-active'), isOpen('map3d'),
        document.body.classList.contains('is-3d')];
    const ON = ['true', true, true, true];
    const OFF = ['false', false, false, false];
    const click = async () => { button().click(); await loaded(); };

    it('is off until its button is clicked', async () => {
        await start();
        expect(button().title).not.toBe('');
        expect(isOn()).toEqual(OFF);
        expect(maps3d).toHaveLength(0);
    });

    it('opens where the 2D map was', async () => {
        await start();
        app.lMap.setView([58.47, 8.77], 15, {animate: false});
        await click();
        expect(isOn()).toEqual(ON);
        expect(maps3d[0].camera).toMatchObject({center: {lat: 58.47, lng: 8.77}, zoom: 14, pitch: 60});
    });

    it('gives its place and zoom back to the 2D map', async () => {
        await start();
        await click();
        maps3d[0].move({center: [8.75, 58.45], zoom: 13.2});
        await click();
        expect(isOn()).toEqual(OFF);
        expect(centre().lat).toBeCloseTo(58.45, 6);
        expect(centre().lng).toBeCloseTo(8.75, 6);
        expect(app.lMap.getZoom()).toBe(14);
    });

    it('tells that it is loading, the first time only', async () => {
        await start();
        button().click();
        expect(toast()).toBe(LOADING);
        await loaded();
        expect(toast()).toBeNull();
        await click();
        button().click();
        expect(toast()).toBeNull();
    });

    it('leaves a message alone that came while it was loading', async () => {
        await start();
        button().click();
        app.showInfo('Noe annet');
        await loaded();
        expect(toast()).toBe('Noe annet');
    });

    it('can be switched off while it is loading', async () => {
        await start();
        app.lMap.setView([58.47, 8.77], 15, {animate: false});
        button().click();
        button().click();
        expect(toast()).toBeNull();
        await loaded();
        expect(isOn()).toEqual(OFF);
        expect(centre().lat).toBeCloseTo(58.47, 6);
    });

    it('goes back to 2D with a message when it cannot be loaded', async () => {
        await start();
        failNextMap('no WebGL');
        await click();
        expect(isOn()).toEqual(OFF);
        expect(toast()).toBe('Kunne ikke laste 3D-kartet. Prøv igjen senere.');
        expect(errors.splice(0).filter((e) => !LOAD_ERROR.test(String(e)))).toEqual(['Could not show the 3D map: Error: no WebGL']);
    });

    it('moves to the area that is selected', async () => {
        await start();
        await click();
        row(AREA_MENU, 'Sørmarka').click();
        await loaded();
        expect(maps3d[0].camera.center.lat).toBeCloseTo(58.4, 1);
        expect(maps3d[0].camera.center.lng).toBeCloseTo(8.7, 1);
    });

    it('opens from the start when asked to, at the selected area and with the trail', async () => {
        history.replaceState(null, '', '/?view=3d#1');
        await start('nord', true);
        await loaded();
        expect(isOn()).toEqual(ON);
        expect($id('trailinfoheader').textContent).toBe('Første');
        expect(maps3d[0].camera.center.lat).toBeCloseTo(centre().lat, 6);
        expect(maps3d[0].camera.zoom).toBe(app.lMap.getZoom() - 1);
        app.closeTrailInfo();
    });

    it('is not offered without WebGL', async () => {
        vi.spyOn(Terrain3D, 'isSupported').mockReturnValue(false);
        await start('nord', true);
        await loaded();
        expect(button()).toBeNull();
        expect(maps3d).toHaveLength(0);
    });

    it('is not offered in print', async () => {
        vi.stubGlobal('printRender', true);
        await start('nord', true);
        await loaded();
        expect(button()).toBeNull();
        expect(maps3d).toHaveLength(0);
    });

    it('is left for the export of the map as a picture', async () => {
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:http://localhost/map');
        await start();
        await click();
        maps3d[0].move({center: [8.75, 58.45]});
        row(AREA_MENU, 'Eksporter bilde').click();
        expect(isOn()).toEqual(OFF);
        expect(centre().lat).toBeCloseTo(58.45, 6);
    });

    describe('with the trails', () => {
        type Data = {features: {id: number; properties: {color: string}}[]};
        /** Switches 3D on and lets its style load. */
        const on3d = async () => {
            await click();
            maps3d[0].load();
            await settle();
            return maps3d[0];
        };
        const drawn = () => (maps3d[0].data.trails as Data).features.map((f) => [f.id, f.properties.color]);
        const highlighted = () => maps3d[0].filters['trail-selected'];
        const last = <T>(list: T[]) => list[list.length - 1];
        const hitTrail = (id: number) => {
            maps3d[0].hits = [{layer: {id: 'trails'}, properties: {id, clickable: true}}];
            maps3d[0].fire('click', {x: 500, y: 500});
        };

        it('draws the trails that loaded, of every area, in the colours of 2D', async () => {
            await start();
            await on3d();
            // Borte (5) has no GPX file.
            expect(drawn()).toEqual([[0, 'gray'], [1, '#66f'], [2, 'gray'], [3, '#f00'], [4, '#090']]);
        });

        it('gives the stars of the areas and the points of interest', async () => {
            await start();
            const map = await on3d();
            map.zoomTo(12);
            expect(map.markers.map((m) => m.element.textContent)).toEqual(['Nordmarka4 stier', 'Sørmarka1 stier', 'Ødemarka1 stier']);
            map.zoomTo(14);
            expect(map.markers.map((m) => m.element.title)).toContain('Parkering');
        });

        it('opens the trail that is clicked as 2D does, highlights it, and clears that when the panel closes', async () => {
            await start();
            await on3d();
            hitTrail(3);
            expect($id('trailinfoheader').textContent).toBe('Andre');
            expect(window.location.hash).toBe('#3');
            expect(isOpen('trailwindow')).toBe(true);
            expect(highlighted()).toEqual(['==', ['get', 'id'], 3]);
            $id('closetrailinfo').click();
            expect(isOpen('trailwindow')).toBe(false);
            expect(highlighted()).toEqual(['==', ['get', 'id'], -1]);
        });

        it('opens an area when its star is clicked', async () => {
            await start(null);
            const map = await on3d();
            map.zoomTo(10);
            map.markers.find((m) => m.element.textContent?.startsWith('Sørmarka'))!.element.click();
            expect(document.title).toBe('Sør-kart');
            expect(last(map.moves)).toBe('fly');
            expect(map.camera.center.lat).toBeCloseTo(58.4, 1);
            // As in 2D, the area fills the map.
            expect(last(map.fits).options.padding).toEqual({top: 0, right: 0, bottom: 0, left: 0});
        });

        it('flies to a trail picked in the trail list, clear of the side panel', async () => {
            // common.css is not loaded here.
            document.body.style.setProperty('--panel-width', '440px');
            await start();
            const map = await on3d();
            control('Stier').click();
            row(TRAIL_MENU, 'Andre').click();
            const fit = last(map.fits);
            expect(fit.bounds).toEqual([[8.79, 58.49], [8.792, 58.492]]);
            expect(document.body.classList.contains('has-trail-panel')).toBe(true);
            expect(fit.options.padding).toMatchObject({right: 440 + 56});
            expect(highlighted()).toEqual(['==', ['get', 'id'], 3]);
        });

        it('keeps the trail clear of the bottom sheet on a phone', async () => {
            usePhone();
            await start();
            const map = await on3d();
            control('Stier').click();
            row(TRAIL_MENU, 'Andre').click();
            expect(last(map.fits).options.padding).toMatchObject({right: 56});
            expect((last(map.fits).options.padding as {bottom: number}).bottom).toBeGreaterThan(56);
        });

        it('keeps the selected trail from 2D to 3D and back', async () => {
            await start();
            app.openTrail(1);
            await on3d();
            expect(highlighted()).toEqual(['==', ['get', 'id'], 1]);
            await click();
            expect(window.location.hash).toBe('#1');
            expect(isOpen('trailwindow')).toBe(true);
            await click();
            expect(highlighted()).toEqual(['==', ['get', 'id'], 1]);
        });

        it('does not highlight a track the user uploaded, which it does not draw', async () => {
            await start();
            app.parseUserGPX('Min tur', FILES['tour2.gpx']);
            lines('#000000')[0].fire('click');
            expect($id('trailinfoheader').textContent).toBe('Min tur');
            await on3d();
            expect(highlighted()).toEqual(['==', ['get', 'id'], -1]);
            expect(drawn()).toHaveLength(5);
        });

        it('shows the satellite map, and gives the 2D map the same choice back', async () => {
            await start();
            const map = await on3d();
            row(AREA_MENU, 'Satellittkart').click();
            expect(map.visibility).toEqual({satellite: 'visible', topo: 'none'});
            await click();
            expect(tiles()).toEqual(['server.arcgisonline.com']);
            await click();
            row(AREA_MENU, 'Satellittkart').click();
            expect(map.visibility).toEqual({satellite: 'none', topo: 'visible'});
        });

        describe('a suggested tour', () => {
            type Line = {features: {geometry: {coordinates: [number, number][]}}[]};
            const route = (source: string) => (maps3d[0].data[source] as Line).features.map((f) => f.geometry.coordinates);
            /** The points of the tour from..to, as MapLibre has them. */
            const tourLine = (from: number, to: number) => TOUR1.slice(from, to).map(([lat, lng]) => [lng, lat]);
            const next = () => $id('nextroutebtn').click();
            const previous = () => $id('prevroutebtn').click();
            const openTour = async (title: string) => {
                row(TRAIL_MENU, title).click();
                await settle();
            };

            it('is drawn with its steps, and each step moves the camera to it as in 2D', async () => {
                await start();
                const map = await on3d();
                await openTour('Langtur');
                expect(route('route')).toEqual([tourLine(0, 9)]);
                expect(route('route-step')).toEqual([]);
                expect(last(map.fits).bounds).toEqual([[8.8, 58.5], [8.8, 58.508]]);

                next();
                expect(route('route-step')).toEqual([tourLine(0, 3)]);
                expect(last(map.fits).bounds).toEqual([[8.8, 58.5], [8.8, 58.502]]);
                next();
                expect(route('route-step')).toEqual([tourLine(3, 6)]);
                expect(last(map.fits).bounds).toEqual([[8.8, 58.503], [8.8, 58.505]]);
                expect(last(map.moves)).toBe('fly');
                expect(last(map.fits).options.padding).toEqual({top: 56, right: 56, bottom: 56, left: 56});
                previous();
                expect(route('route-step')).toEqual([tourLine(0, 3)]);
                expect(last(map.fits).bounds).toEqual([[8.8, 58.5], [8.8, 58.502]]);
                expect($id('routestep').textContent).toBe('1 / 3');
            });

            it('keeps the tour and its step from 2D to 3D and back', async () => {
                await start();
                await openTour('Langtur');
                next();
                next();
                await on3d();
                expect(route('route')).toEqual([tourLine(0, 9)]);
                expect(route('route-step')).toEqual([tourLine(3, 6)]);
                await click();
                app.lMap.setZoom(15, {animate: false});
                expect(lines('red')[0].getLatLngs()).toEqual(tourPoints(3, 6));
                next();
                await click();
                expect(route('route-step')).toEqual([tourLine(6, 9)]);
                expect($id('routestep').textContent).toBe('3 / 3');
            });

            it('is drawn with the step reached while it was loading', async () => {
                await start();
                await on3d();
                server.hold = true;
                await openTour('Langtur');
                next();
                server.release();
                await settle();
                expect(route('route-step')).toEqual([tourLine(0, 3)]);
                expect(last(maps3d[0].fits).bounds).toEqual([[8.8, 58.5], [8.8, 58.502]]);
            });

            it('is taken off when it is closed or another one is opened', async () => {
                await start();
                await on3d();
                await openTour('Langtur');
                next();
                await openTour('Korttur');
                expect(route('route-step')).toEqual([]);
                expect(route('route')).toEqual([[[8.78, 58.48], [8.781, 58.481], [8.782, 58.482]]]);
                $id('closeroutebtn').click();
                expect([route('route'), route('route-step'), route('route-start')]).toEqual([[], [], []]);
            });
        });

        describe('the location', () => {
            let fix: PositionCallback;
            const youIn3d = () => maps3d[0].markers.filter((m) => m.element.className === 'map3d-you');
            const youIn2d = () => layers().filter((l) => l instanceof L.Marker && (l.options.icon as L.Icon).options.iconUrl === 'data/imgs/marker_you.png');
            const tap = () => control('Min posisjon').click();
            const state = () => control('Min posisjon').getAttribute('aria-pressed') + (control('Min posisjon').classList.contains('is-tracking') ? ' tracking' : '');

            beforeEach(() => {
                usePhone();
                const watchPosition = (callback: PositionCallback) => { fix = callback; return 1; };
                Object.defineProperty(navigator, 'geolocation', {value: {watchPosition, clearWatch: () => {}}, configurable: true});
            });
            afterEach(() => {
                Reflect.deleteProperty(navigator, 'geolocation');
            });
            const at = (latitude: number, longitude: number) => fix({coords: {latitude, longitude}} as GeolocationPosition);

            it('follows in 3D, and goes along to 2D and back with its state and marker', async () => {
                await start();
                // Without animation: jsdom draws no frames.
                vi.spyOn(app.lMap, 'flyTo').mockImplementation((c) => app.lMap.setView(c, app.lMap.getZoom(), {animate: false}));
                vi.spyOn(app.lMap, 'panTo').mockImplementation((c) => app.lMap.setView(c, app.lMap.getZoom(), {animate: false}));
                const map = await on3d();
                tap();
                at(58.51, 8.81);
                expect(toast()).toContain('Nærmeste sti: Første');
                expect(map.camera.center).toEqual({lat: 58.51, lng: 8.81});
                expect(youIn3d()).toHaveLength(1);
                map.fire('dragstart', undefined, new MouseEvent('mousedown'));
                expect(state()).toBe('true tracking');

                await click(); // to 2D
                expect(state()).toBe('true tracking');
                expect(youIn3d()).toEqual([]);
                expect(youIn2d()).toHaveLength(1);
                tap();
                expect(state()).toBe('true');
                at(58.52, 8.82);
                expect(centre().lat).toBeCloseTo(58.52, 3); // Leaflet rounds to whole pixels

                await click(); // to 3D
                expect(youIn2d()).toEqual([]);
                expect(youIn3d()[0].lngLat).toEqual([8.82, 58.52]);
                at(58.53, 8.83);
                expect(map.camera.center).toEqual({lat: 58.53, lng: 8.83});
                expect(last(map.moves)).toBe('ease');
                tap();
                expect(state()).toBe('false');
            });

            it('moves to 2D when 3D cannot be loaded', async () => {
                await start();
                tap();
                at(58.51, 8.81);
                failNextMap('no WebGL');
                await click();
                errors.splice(0);
                expect(youIn2d()).toHaveLength(1);
            });
        });

        describe('when the browser takes the WebGL context away', () => {
            it('goes on when it comes back', async () => {
                await start();
                const map = await on3d();
                map.fire('webglcontextlost');
                vi.advanceTimersByTime(1000);
                map.fire('webglcontextrestored');
                vi.advanceTimersByTime(10000);
                expect(isOn()).toEqual(ON);
            });

            it('goes back to 2D at the same place with a message when it does not, and 3D can be switched on again', async () => {
                await start();
                const map = await on3d();
                map.move({center: [8.75, 58.45], zoom: 13.2});
                map.fire('webglcontextlost');
                vi.advanceTimersByTime(RESTORE_TIMEOUT);
                expect(isOn()).toEqual(OFF);
                expect(toast()).toBe('Kunne ikke laste 3D-kartet. Prøv igjen senere.');
                expect(map.removed).toBe(true);
                expect(centre().lat).toBeCloseTo(58.45, 6);

                await click();
                expect(isOn()).toEqual(ON);
                expect(maps3d).toHaveLength(2);
                maps3d[1].load();
                expect(drawn()).toHaveLength(5);
            });
        });

        it('disables the heatmap switch in 3D, where the heatmap cannot be shown', async () => {
            await start();
            const heatmap = () => row(AREA_MENU, 'Strava heatmap') as HTMLButtonElement;
            await on3d();
            expect(heatmap().disabled).toBe(true);
            expect(heatmap().title).toBe('Ikke tilgjengelig i 3D');
            await click();
            expect(heatmap().disabled).toBe(false);
            expect(heatmap().hasAttribute('title')).toBe(false);
        });
    });
});

describe('parseUserGPX', () => {
    it('adds the track to the map and widens the bounds of the area', async () => {
        await start('nord');
        app.parseUserGPX('Min tur', gpx([[58.55, 8.9], [58.56, 8.91]]));
        app.lMap.setZoom(15, {animate: false});
        expect(lines('#000000')).toHaveLength(1);
        expect(toast()).toContain('Brukerdefinert sti lagt til.');
        app.resetMainMap();
        expect(app.lMap.getBounds().contains([58.56, 8.91])).toBe(true);
    });
});
