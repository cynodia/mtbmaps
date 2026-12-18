import {readFileSync} from 'node:fs';
import L from 'leaflet';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import Trail from './Trail';
import mmConfigurations from './Config';
import {
    allInside,
    cameraPadding,
    distanceToLine,
    isInZoomRange,
    LEAFLET_ZOOM_RULES,
    linesToGeoJSON,
    mapLibreZoomRange,
    midpoint,
    startsToGeoJSON,
    trailLine,
    trailLines,
    type MapLayout
} from './Terrain3DData';
import type {TrailConfig, TrailLevel} from './types';

/** The colours MtbMapApplication gives the trails. */
const COLORS = {1: '#090', 2: '#66f', 3: '#f00'};
const popup = L.popup();

/** A trail of the real configuration, by title. */
function configOf(title: string): TrailConfig {
    const found = Object.values(mmConfigurations).flatMap((area) => area.trails).find((t) => t.title === title);
    if(!found) {
        throw new Error('No trail ' + title);
    }
    return found;
}

function realTrail(title: string, id = 4): Trail {
    const config = configOf(title);
    const trail = new Trail(config, COLORS, id, popup);
    trail.parseGpx(readFileSync(config.url, 'utf8'));
    return trail;
}

function trailOfLevel(level: TrailLevel): Trail {
    const trail = new Trail({...configOf('Halv Fire'), level}, COLORS, level, popup);
    trail.parseGpx(readFileSync('data/trails/tungvekter/halvfire.gpx', 'utf8'));
    return trail;
}

beforeEach(() => {
    vi.stubGlobal('printRender', false);
});

describe('trailLine and linesToGeoJSON', () => {
    it('make a line of the points of a real GPX file, in GeoJSON order', () => {
        const trail = realTrail('Halv Fire', 4);
        const line = trailLine(trail)!;
        expect(line).toMatchObject({id: 4, title: 'Halv Fire', level: 2, color: '#66f', oneWay: true});
        expect(line.coordinates).toBe(trail.getCoords());

        const {features: [feature]} = linesToGeoJSON([line]);
        expect(feature.id).toBe(4);
        expect(feature.properties).toEqual({id: 4, title: 'Halv Fire', level: 2, color: '#66f', clickable: true});
        expect(feature.geometry.type).toBe('LineString');
        expect(feature.geometry.coordinates).toHaveLength(156);
        expect(feature.geometry.coordinates[0]).toEqual([8.792906105, 58.48527699]);
        expect(feature.geometry.coordinates[155]).toEqual([8.792589604, 58.48522091]);
    });

    it.each([[0, 'gray'], [1, '#090'], [2, '#66f'], [3, '#f00']] as const)('colour level %i %s, as in 2D', (level, color) => {
        const trail = trailOfLevel(level);
        expect(trailLine(trail)!.color).toBe(color);
        expect(trailLine(trail)!.color).toBe(trail.getTrailColor());
    });

    it('is null for a trail whose GPX file has not loaded, which trailLines leaves out', () => {
        const unloaded = new Trail(configOf('Halv Fire'), COLORS, 9, popup);
        expect(trailLine(unloaded)).toBeNull();
        expect(trailLines([unloaded, realTrail('Halv Fire', 4)]).map((l) => l.id)).toEqual([4]);
    });

    it('makes a road without a title not clickable', () => {
        const road = new Trail({...configOf('Halv Fire'), title: null, level: 0}, COLORS, 2, popup);
        road.parseGpx(readFileSync('data/trails/tungvekter/halvfire.gpx', 'utf8'));
        expect(linesToGeoJSON(trailLines([road])).features[0].properties).toMatchObject({title: null, clickable: false});
    });
});

describe('startsToGeoJSON', () => {
    it('puts a point at the start of each one-way trail', () => {
        const oneWay = trailLine(realTrail('Halv Fire', 4))!;
        const both = {...oneWay, id: 5, oneWay: false};
        const {features} = startsToGeoJSON([oneWay, both]);
        expect(features).toEqual([{
            type: 'Feature', id: 4,
            geometry: {type: 'Point', coordinates: [8.792906105, 58.48527699]},
            properties: {id: 4, title: 'Halv Fire', clickable: true}
        }]);
    });
});

describe('midpoint', () => {
    it('is halfway along the line, not at the middle point', () => {
        const at = midpoint([{lat: 58, lng: 8}, {lat: 58.001, lng: 8}, {lat: 58.004, lng: 8}]);
        expect(at.lat).toBeCloseTo(58.002, 9);
        expect(at.lng).toBe(8);
    });

    it('is the point itself for a single point, and skips repeated points', () => {
        expect(midpoint([{lat: 58, lng: 8}])).toEqual({lat: 58, lng: 8});
        expect(midpoint([{lat: 58, lng: 8}, {lat: 58, lng: 8}, {lat: 58.002, lng: 8}]).lat).toBeCloseTo(58.001, 9);
    });
});

describe('zoom rules', () => {
    it('are those of the 2D map in Leaflet zoom levels', () => {
        expect(LEAFLET_ZOOM_RULES).toEqual({
            areaTitles: {maxZoom: 14},
            trails: {minZoom: 14},
            pois: {minZoom: 14},
            trailNames: {minZoom: 15},
            starts: {minZoom: 16}
        });
    });

    it('are one lower in MapLibre zoom levels', () => {
        expect(mapLibreZoomRange('areaTitles')).toEqual({maxZoom: 13});
        expect(mapLibreZoomRange('trails')).toEqual({minZoom: 13});
        expect(mapLibreZoomRange('starts')).toEqual({minZoom: 15});
    });

    it.each([
        // MapLibre zoom: areas, trails, names, starts
        [12, [true, false, false, false]],
        [12.99, [true, false, false, false]],
        [13, [false, true, false, false]],
        [14, [false, true, true, false]],
        [15, [false, true, true, true]]
    ])('at MapLibre zoom %s show areas, trails, names, starts: %j', (zoom, shown) => {
        const rules = ['areaTitles', 'trails', 'trailNames', 'starts'] as const;
        expect(rules.map((rule) => isInZoomRange(mapLibreZoomRange(rule), zoom))).toEqual(shown);
    });
});

describe('cameraPadding', () => {
    const DESKTOP: MapLayout = {width: 1400, height: 900, panelOpen: false, phone: false, panelWidth: 440, sheetFraction: 0.6};
    const PHONE: MapLayout = {width: 390, height: 844, panelOpen: false, phone: true, panelWidth: 440, sheetFraction: 0.6};

    it('keeps a margin on every side', () => {
        expect(cameraPadding(DESKTOP, 50)).toEqual({top: 50, right: 50, bottom: 50, left: 50});
    });

    it('leaves the side panel out on desktop', () => {
        expect(cameraPadding({...DESKTOP, panelOpen: true}, 50)).toEqual({top: 50, right: 490, bottom: 50, left: 50});
    });

    it('leaves the bottom sheet at its lower snap out on a phone', () => {
        expect(cameraPadding({...PHONE, panelOpen: true}, 50)).toEqual({top: 50, right: 50, bottom: 50 + 506, left: 50});
    });

    it('keeps a quarter of a small screen free', () => {
        const padding = cameraPadding({...PHONE, height: 300, panelOpen: true, sheetFraction: 1}, 50);
        expect(300 - padding.top - padding.bottom).toBeCloseTo(75, 9);
        expect(padding.bottom).toBeGreaterThan(padding.top);
    });
});

describe('allInside', () => {
    const PADDING = {top: 10, right: 20, bottom: 30, left: 40};

    it('is true when every point is in the free part', () => {
        expect(allInside([{x: 40, y: 10}, {x: 80, y: 70}], 100, 100, PADDING)).toBe(true);
    });

    it.each([[{x: 39, y: 50}], [{x: 81, y: 50}], [{x: 50, y: 9}], [{x: 50, y: 71}]])('is false for %j', (point) => {
        expect(allInside([{x: 50, y: 50}, point], 100, 100, PADDING)).toBe(false);
    });
});

describe('distanceToLine', () => {
    const LINE = [{x: 0, y: 0}, {x: 100, y: 0}, {x: 100, y: 100}];

    it('is the distance to the nearest segment', () => {
        expect(distanceToLine({x: 50, y: 10}, LINE)).toBe(10);
        expect(distanceToLine({x: 120, y: 50}, LINE)).toBe(20);
    });

    it('is the distance to an end beyond the line', () => {
        expect(distanceToLine({x: -3, y: -4}, LINE)).toBe(5);
    });

    it('works for a single point and for repeated points', () => {
        expect(distanceToLine({x: 3, y: 4}, [{x: 0, y: 0}])).toBe(5);
        expect(distanceToLine({x: 3, y: 4}, [{x: 0, y: 0}, {x: 0, y: 0}])).toBe(5);
    });
});
