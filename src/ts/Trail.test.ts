import L from 'leaflet';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import Trail from './Trail';
import type {TrailConfig} from './types';
import FakeMap from '../test/FakeMap';
import {gpx, northwards, serveGpx} from '../test/gpx';

const COLORS = {1: '#090', 2: '#66f', 3: '#f00'};
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';

/** 300 m straight north from 58.5, 8.8, with 12.5 m between the lowest and the highest point. */
const TRACK = gpx(northwards(58.5, 8.8, [100.5, 200.6], [40, 52.5, 45]));
const START = L.latLng(58.5, 8.8);

function config(overrides: Partial<TrailConfig> = {}): TrailConfig {
    return {
        url: 'data/trails/test.gpx',
        title: 'Testløypa',
        level: 2,
        bidirectional: true,
        findStartText: null,
        infoText: null,
        images: {trailStart: null},
        ...overrides
    };
}

const popup = L.popup();
const newTrail = (overrides?: Partial<TrailConfig>) => new Trail(config(overrides), COLORS, 7, popup);

function loadedTrail(overrides?: Partial<TrailConfig>): Trail {
    const trail = newTrail(overrides);
    trail.parseGpx(TRACK);
    return trail;
}

beforeEach(() => {
    vi.stubGlobal('printRender', false);
});

describe('construction', () => {
    it('exposes the configuration', () => {
        const trail = newTrail({level: 3, bidirectional: false, images: {trailStart: 'tungvekter/trails/1.jpg'}});
        expect(trail.getId()).toBe(7);
        expect(trail.getTitle()).toBe('Testløypa');
        expect(trail.getLevel()).toBe(3);
        expect(trail.isBidirectional()).toBe(false);
        expect(trail.getStartImage()).toBe('data/pics/tungvekter/trails/1.jpg');
    });

    it('has no start image when there is none in the configuration', () => {
        expect(newTrail().getStartImage()).toBeNull();
    });

    it('makes links of the trail names in its texts, and leaves missing texts alone', () => {
        const trail = newTrail({infoText: 'Se [Flatan].', findStartText: 'Fra [Kun To].'});
        expect(trail.getInfoText()).toContain('>Flatan</a>.');
        expect(trail.getFindStartText()).toContain('>Kun To</a>.');
        expect(newTrail().getInfoText()).toBeNull();
        expect(newTrail().getFindStartText()).toBeNull();
    });

    it('has no track before the GPX file has loaded', () => {
        const trail = newTrail();
        expect(trail.getCoords()).toEqual([]);
        expect(trail.getLength()).toBe(0);
        expect(trail.getHeightDiff()).toBe(0);
        expect(trail.getBounds().isValid()).toBe(false);
    });
});

describe('level text and colour', () => {
    it.each([[0, 'Lav'], [1, 'Lav'], [2, 'Middles'], [3, 'Høy']] as const)('level %i is called %s', (level, text) => {
        expect(newTrail({level}).getLevelAsText()).toBe(text);
    });

    it.each([[0, 'gray'], [1, '#090'], [2, '#66f'], [3, '#f00']] as const)('level %i is drawn in %s', (level, color) => {
        expect(newTrail({level}).getTrailColor()).toBe(color);
    });

    it('is gray when the level has no colour', () => {
        expect(new Trail(config({level: 2}), {1: '#000'}, 0, popup).getTrailColor()).toBe('gray');
    });

    it('is black in print, except for roads and paths', () => {
        vi.stubGlobal('printRender', true);
        expect(newTrail({level: 3}).getTrailColor()).toBe('black');
        expect(newTrail({level: 0}).getTrailColor()).toBe('gray');
    });
});

describe('loading', () => {
    it('reads length, height difference, altitudes and bounds from its GPX file', async () => {
        const server = serveGpx({'data/trails/test.gpx': TRACK});
        const trail = newTrail();
        await expect(trail.loadTrail()).resolves.toBe(trail);

        expect(server.requests).toEqual(['data/trails/test.gpx']);
        expect(trail.getLength()).toBeCloseTo(0.3, 6);
        expect(trail.getHeightDiff()).toBe(12.5);
        expect(trail.getAltitudes()).toEqual([40, 52.5, 45]);
        expect(trail.getDistances().map(Math.round)).toEqual([0, 101, 201]);
        expect(trail.getCoords()).toHaveLength(3);
        expect(trail.getBounds().contains(START)).toBe(true);
    });

    it('rejects with the trail and logs the URL when the file cannot be loaded', async () => {
        serveGpx({});
        const logged: unknown[] = [];
        vi.spyOn(console, 'error').mockImplementation((message) => { logged.push(message); });
        const trail = newTrail();
        await expect(trail.loadTrail()).rejects.toBe(trail);
        expect(logged).toEqual(['Could not load trail info from data/trails/test.gpx']);
        expect(trail.getCoords()).toEqual([]);
    });
});

describe('distanceTo', () => {
    const [, , end] = northwards(58.5, 8.8, [100.5, 200.6]);

    it('is the distance to the start of a one-way trail', () => {
        const trail = loadedTrail({bidirectional: false});
        expect(trail.distanceTo(58.5, 8.8)).toBe(0);
        expect(trail.distanceTo(end[0], end[1])).toBeCloseTo(301.1, 3);
    });

    it('is the distance to the nearest end of a two-way trail', () => {
        const trail = loadedTrail({bidirectional: true});
        expect(trail.distanceTo(58.5, 8.8)).toBe(0);
        expect(trail.distanceTo(end[0], end[1])).toBe(0);
        const [, middle] = northwards(58.5, 8.8, [100.5]);
        expect(trail.distanceTo(middle[0], middle[1])).toBeCloseTo(100.5, 3);
    });

    it('is infinite while the GPX file has not loaded', () => {
        expect(newTrail().distanceTo(58.5, 8.8)).toBe(Infinity);
    });
});

describe('on the main map', () => {
    let tracks: L.LayerGroup;
    let markers: L.LayerGroup;
    let clicked: Trail[];
    const render = (trail: Trail, userUpload?: boolean) =>
        trail.renderToMap(tracks, markers, (t) => clicked.push(t), userUpload);
    const line = () => tracks.getLayers()[0] as L.Polyline;
    const startMarker = () => markers.getLayers()[0] as L.Marker;

    beforeEach(() => {
        tracks = L.layerGroup();
        markers = L.layerGroup();
        clicked = [];
    });

    it('draws a dashed line in the colour of the level', () => {
        render(loadedTrail({level: 3}));
        expect(line().getLatLngs()).toHaveLength(3);
        expect(line().options).toMatchObject({color: '#f00', weight: 5, dashArray: '14 8'});
    });

    it('draws a heavy, solid, black line in print, without a start marker', () => {
        vi.stubGlobal('printRender', true);
        render(loadedTrail({bidirectional: false}));
        expect(line().options).toMatchObject({color: 'black', weight: 7});
        expect(line().options.dashArray).toBeFalsy();
        expect(markers.getLayers()).toEqual([]);
    });

    it('draws a thin, solid line for a track uploaded by the user', () => {
        render(loadedTrail(), true);
        expect(line().options.weight).toBe(4);
        expect(line().options.dashArray).toBeFalsy();
    });

    it('marks the start of one-way trails only', () => {
        render(loadedTrail({bidirectional: true}));
        expect(markers.getLayers()).toEqual([]);
        render(loadedTrail({bidirectional: false}));
        expect(startMarker().getLatLng()).toEqual(START);
        expect(startMarker().getTooltip()!.getContent()).toBe('Start: Testløypa');
    });

    it('passes itself to the callback when its line or its start marker is clicked', () => {
        const trail = loadedTrail({bidirectional: false});
        render(trail);
        line().fire('click');
        startMarker().fire('click');
        expect(clicked).toEqual([trail, trail]);
    });

    it('cannot be clicked without a title', () => {
        render(loadedTrail({title: null}));
        line().fire('click');
        expect(clicked).toEqual([]);
    });

    it('reuses its layers when drawn again', () => {
        const trail = loadedTrail({bidirectional: false});
        render(trail);
        const before = [line(), startMarker()];
        render(trail);
        expect([...tracks.getLayers(), ...markers.getLayers()]).toEqual(before);
    });

    it('removes its line and its start marker, each from its own layer', () => {
        const trail = loadedTrail({bidirectional: false});
        render(trail);
        trail.removeFrom(tracks, markers);
        expect([...tracks.getLayers(), ...markers.getLayers()]).toEqual([]);
    });

    it('removes both from one layer when there is no marker layer', () => {
        const trail = loadedTrail({bidirectional: false});
        trail.renderToMap(tracks, tracks, () => {});
        trail.removeFrom(tracks);
        expect(tracks.getLayers()).toEqual([]);
        expect(() => newTrail().removeFrom(tracks)).not.toThrow();
    });

    it('shows and hides its name on the line', () => {
        const trail = loadedTrail();
        trail.displayToolTip(); // not drawn yet
        render(trail);
        trail.displayToolTip();
        trail.displayToolTip();
        expect(line().getTooltip()!.getContent()).toBe('Testløypa');
        expect(line().getTooltip()!.options.permanent).toBe(true);
        trail.removeToolTip();
        expect(line().getTooltip()).toBeFalsy();
    });

    it('has no name to show without a title', () => {
        const trail = loadedTrail({title: null});
        render(trail);
        trail.displayToolTip();
        expect(line().getTooltip()).toBeFalsy();
        trail.removeToolTip();
    });

    describe('the information window', () => {
        let map: FakeMap;
        const hover = () => line().fire('mouseover', {latlng: START});

        beforeEach(() => {
            vi.useFakeTimers();
            map = new FakeMap();
            vi.stubGlobal('application', {lMap: map});
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        it('opens where the pointer has rested on the line for 600 ms', () => {
            render(loadedTrail({bidirectional: false, infoText: 'Fin sti'}));
            hover();
            vi.advanceTimersByTime(599);
            expect(map.hasLayer(popup)).toBe(false);
            vi.advanceTimersByTime(1);
            expect(map.hasLayer(popup)).toBe(true);
            expect(popup.getLatLng()).toEqual(START);

            const div = document.createElement('div');
            div.innerHTML = popup.getContent() as string;
            expect(div.textContent).toBe('TestløypaLengde: 300mHøydeforskjell: 12.5mVanskelighetsgrad: Middles' +
                'Enveis: JaFin stiKlikk på stien for mer informasjon');
        });

        // BUG: lengths and heights are rounded down after a multiplication, so 30 m is shown as 29.9 m and 4.3 m as 4.2 m.
        it.fails('shows length and height difference without rounding errors', () => {
            const trail = newTrail();
            trail.parseGpx(gpx(northwards(58.5, 8.8, new Array(10).fill(3.4), [40, 44.3, 40, 40, 40, 40, 40, 40, 40, 40, 40])));
            render(trail);
            hover();
            vi.runAllTimers();
            expect(popup.getContent()).toContain('Lengde: <b>30m</b>');
            expect(popup.getContent()).toContain('Høydeforskjell: <b>4.3m</b>');
        });

        // BUG: the description may be null, which is shown as the text "null". No trail with a title has null today.
        it.fails('shows nothing for a missing description', () => {
            render(loadedTrail({infoText: null}));
            hover();
            vi.runAllTimers();
            expect(popup.getContent()).not.toContain('null');
        });

        it('does not open when the pointer leaves in time', () => {
            render(loadedTrail());
            hover();
            vi.advanceTimersByTime(500);
            line().fire('mouseout');
            vi.runAllTimers();
            expect(map.hasLayer(popup)).toBe(false);
        });

        it('is not used on phones', () => {
            vi.spyOn(Navigator.prototype, 'userAgent', 'get').mockReturnValue(IPHONE);
            render(loadedTrail());
            hover();
            vi.runAllTimers();
            expect(map.hasLayer(popup)).toBe(false);
        });
    });
});

describe('on the mini-map of the trail panel', () => {
    it('draws its line once and removes it again', () => {
        const map = new FakeMap();
        const trail = loadedTrail({level: 1});
        trail.removeFromTrackInfo(map.asMap()); // not drawn yet
        trail.renderToTrackInfo(map.asMap());
        trail.renderToTrackInfo(map.asMap());
        expect(map.layers.size).toBe(1);
        const line = [...map.layers][0] as L.Polyline;
        expect(line.options).toMatchObject({color: '#090', weight: 5});
        expect(line.getLatLngs()).toHaveLength(3);

        trail.removeFromTrackInfo(map.asMap());
        expect(map.layers.size).toBe(0);
    });

    it.each([[true, false, 4], [false, true, 7]])('upload %s, print %s: line weight %i', (upload, print, weight) => {
        vi.stubGlobal('printRender', print);
        const map = new FakeMap();
        loadedTrail().renderToTrackInfo(map.asMap(), upload);
        expect(([...map.layers][0] as L.Polyline).options.weight).toBe(weight);
    });
});
