import L from 'leaflet';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import Route from './Route';
import type {RouteConfig} from './types';
import {gpx, northwards, serveGpx} from '../test/gpx';

/** Ten points, 10.5 m apart, straight north from 58.5, 8.8; the height climbs from 20 to 29 m. */
const POINTS = northwards(58.5, 8.8, new Array(9).fill(10.5), [20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
const TRACK = gpx(POINTS);
const latLngs = (from: number, to: number) => POINTS.slice(from, to).map(([lat, lng]) => L.latLng(lat, lng));

function config(overrides: Partial<RouteConfig> = {}): RouteConfig {
    return {
        url: 'data/routes/test.gpx',
        title: 'Testturen',
        level: 2,
        description: 'Start i [Flatan].',
        segments: [
            {text: 'Følg [Kun To].', start: 0, stop: 4},
            {text: 'Så [Flatan].', start: 4, stop: 7},
            {text: 'Hjem.', start: 7, stop: 10}
        ],
        ...overrides
    };
}

function loadedRoute(overrides?: Partial<RouteConfig>): Route {
    const route = new Route(config(overrides));
    route.parseGpx(TRACK);
    return route;
}

beforeEach(() => {
    vi.stubGlobal('printRender', false);
});

describe('construction', () => {
    it('exposes the configuration, with links for the trail names', () => {
        const route = new Route(config());
        expect(route.getTitle()).toBe('Testturen');
        expect(route.getLevel()).toBe(2);
        expect(route.getDescription()).toContain('>Flatan</a>.');
        expect(route.getSegment(0)!.text).toContain('>Kun To</a>.');
        expect(route.getSegment(2)!.text).toBe('Hjem.');
    });

    it('gives the same texts when a route is made again from the same configuration', () => {
        const shared = config();
        const first = new Route(shared).getDescription();
        expect(new Route(shared).getDescription()).toBe(first);
    });

    it('accepts an empty description', () => {
        expect(new Route(config({description: ''})).getDescription()).toBe('');
    });

    it.each([[0, 'Lav'], [1, 'Lav'], [2, 'Middles'], [3, 'Høy']] as const)('level %i is called %s', (level, text) => {
        expect(new Route(config({level})).getLevelAsText()).toBe(text);
    });

    it('is gray, and black in print unless it is level 0', () => {
        expect(new Route(config()).getTrailColor()).toBe('gray');
        vi.stubGlobal('printRender', true);
        expect(new Route(config()).getTrailColor()).toBe('black');
        expect(new Route(config({level: 0})).getTrailColor()).toBe('gray');
    });
});

describe('segments', () => {
    it('are found by index, and are null outside the route', () => {
        const route = new Route(config());
        expect(route.getSegmentCount()).toBe(3);
        expect(route.getSegment(1)).toMatchObject({start: 4, stop: 7});
        expect(route.getSegment(-1)).toBeNull();
        expect(route.getSegment(3)).toBeNull();
    });
});

describe('loading', () => {
    it('reads length, height difference, altitudes and bounds from its GPX file', async () => {
        serveGpx({'data/routes/test.gpx': TRACK});
        const route = new Route(config());
        await expect(route.loadTrail()).resolves.toBe(route);
        expect(route.getLength()).toBeCloseTo(0.09, 6);
        expect(route.getHeightDiff()).toBe(9);
        expect(route.getAltitudes()).toHaveLength(10);
        expect(route.getDistances()[1]).toBeCloseTo(10.5, 3);
        expect(route.getCoords()).toHaveLength(10);
        expect(route.getBounds().getNorth()).toBeCloseTo(POINTS[9][0], 10);
    });

    it('rejects with the route and logs the URL when the file cannot be loaded', async () => {
        serveGpx({});
        const logged: unknown[] = [];
        vi.spyOn(console, 'error').mockImplementation((message) => { logged.push(message); });
        const route = new Route(config());
        await expect(route.loadTrail()).rejects.toBe(route);
        expect(logged).toEqual(['Could not load trail info from data/routes/test.gpx']);
    });
});

describe('distanceTo', () => {
    const [endLat, endLng] = POINTS[9];

    it('is the distance to the start', () => {
        expect(loadedRoute().distanceTo(58.5, 8.8)).toBe(0);
        expect(loadedRoute().distanceTo(endLat, endLng)).toBeCloseTo(94.5, 3);
    });

    it('is the distance to the nearest end of a two-way route', () => {
        expect(loadedRoute({bidirectional: true}).distanceTo(endLat, endLng)).toBe(0);
    });
});

describe('on the map', () => {
    let tracks: L.LayerGroup;
    let markers: L.LayerGroup;
    const lines = () => tracks.getLayers() as L.Polyline[];

    beforeEach(() => {
        tracks = L.layerGroup();
        markers = L.layerGroup();
    });

    it('draws the whole track and a marker at the start, once', () => {
        const route = loadedRoute();
        route.renderToMap(tracks, markers);
        route.renderToMap(tracks, markers);
        expect(lines()).toHaveLength(1);
        expect(lines()[0].getLatLngs()).toEqual(latLngs(0, 10));
        expect(lines()[0].options).toMatchObject({color: 'black', weight: 7});

        const marker = markers.getLayers()[0] as L.Marker;
        expect(marker.getLatLng()).toEqual(L.latLng(58.5, 8.8));
        expect(marker.getTooltip()!.getContent()).toBe('Start: Testturen');
        expect(() => marker.fire('click')).not.toThrow();
    });

    it('removes the track and the marker, also when both are in one layer', () => {
        const route = loadedRoute();
        route.renderToMap(tracks, markers);
        route.removeFrom(tracks, markers);
        expect([...tracks.getLayers(), ...markers.getLayers()]).toEqual([]);

        const other = loadedRoute();
        other.renderToMap(tracks, tracks);
        other.removeFrom(tracks);
        expect(tracks.getLayers()).toEqual([]);
        expect(() => new Route(config()).removeFrom(tracks)).not.toThrow();
    });

    it('shows and hides its name on the line', () => {
        const route = loadedRoute();
        route.displayToolTip(); // not drawn yet
        route.removeToolTip();
        route.renderToMap(tracks, markers);
        route.displayToolTip();
        expect(lines()[0].getTooltip()!.getContent()).toBe('Testturen');
        route.removeToolTip();
        expect(lines()[0].getTooltip()).toBeFalsy();
    });

    it('draws one segment at a time, in red, and knows its bounds', () => {
        const route = loadedRoute();
        expect(route.getCurrSegmentBounds()).toBeNull();

        route.renderSegmentMap(0, tracks, markers);
        expect(lines()).toHaveLength(1);
        expect(lines()[0].getLatLngs()).toEqual(latLngs(0, 4));
        expect(lines()[0].options.color).toBe('red');

        route.renderSegmentMap(1, tracks, markers);
        expect(lines()).toHaveLength(1);
        expect(lines()[0].getLatLngs()).toEqual(latLngs(4, 7));
        expect(route.getCurrSegmentBounds()).toEqual(L.latLngBounds(latLngs(4, 7)));

        route.removeCurrentSegment(tracks, markers);
        expect(lines()).toEqual([]);
        expect(route.getCurrSegmentBounds()!.isValid()).toBe(false);
    });

    // BUG: the end of a segment is limited to the index of the last point, but the end is exclusive.
    it.fails('draws the last segment to the end of the track', () => {
        const route = loadedRoute();
        route.renderSegmentMap(2, tracks, markers);
        expect(lines()[0].getLatLngs()).toEqual(latLngs(7, 10));
    });

    it('draws an empty segment while the GPX file has not loaded', () => {
        const route = new Route(config());
        route.renderSegmentMap(0, tracks, markers);
        expect(lines()[0].getLatLngs()).toEqual([]);
        expect(route.getCurrSegmentBounds()!.isValid()).toBe(false);
    });
});
