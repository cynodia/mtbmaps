import L from 'leaflet';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import GeoLocator, {type GeoLocatorState} from './GeoLocator';
import {LeafletLocationMap} from './LocationMap';
import Terrain3D from './Terrain3D';
import type Trail from './Trail';
import FakeMap from '../test/FakeMap';
import {maps as maps3d, Marker as Marker3d, resetMapLibre} from '../test/fakeMapLibre';

// MapLibre needs WebGL.
vi.mock('maplibre-gl', () => import('../test/fakeMapLibre'));

const DENIED = 1, UNAVAILABLE = 2, TIMEOUT = 3;

/** The browser's geolocation: live watches get every fix and error that is sent. */
class FakeGeolocation {
    readonly watches = new Map<number, {fix: PositionCallback; error: PositionErrorCallback}>();
    options: PositionOptions | undefined;
    started = 0;

    watchPosition(fix: PositionCallback, error: PositionErrorCallback, options?: PositionOptions): number {
        this.watches.set(++this.started, {fix, error});
        this.options = options;
        return this.started;
    }

    clearWatch(id: number): void {
        this.watches.delete(id);
    }

    fix(latitude: number, longitude: number): void {
        this.watches.forEach((w) => w.fix(position(latitude, longitude)));
    }

    fail(code: number): void {
        this.watches.forEach((w) => w.error(failure(code)));
    }
}

function position(latitude: number, longitude: number): GeolocationPosition {
    return {coords: {latitude, longitude}} as GeolocationPosition;
}

function failure(code: number): GeolocationPositionError {
    return {code, message: '', PERMISSION_DENIED: DENIED, POSITION_UNAVAILABLE: UNAVAILABLE, TIMEOUT};
}

/** The parts of the application the locator uses. */
class FakeApp {
    readonly map = new FakeMap();
    readonly messages: string[] = [];
    nearest: Trail | null = {getTitle: () => 'Flatan'} as Trail;
    closestTrail: Trail | null | undefined;
    askedFor: [number, number] | undefined;

    showInfo(message: string): void {
        this.messages.push(message);
    }

    getClosestTrailStart(lat: number, lng: number): Trail | null {
        this.askedFor = [lat, lng];
        return this.nearest;
    }

    setClosestTrail(trail: Trail | null): void {
        this.closestTrail = trail;
    }
}

let app: FakeApp;
let geo: FakeGeolocation;
let states: GeoLocatorState[];
let locator: GeoLocator;

/** jsdom has no geolocation of its own. */
function setGeolocation(value: FakeGeolocation | undefined): void {
    Object.defineProperty(navigator, 'geolocation', {value, configurable: true});
}

function setHidden(hidden: boolean): void {
    vi.spyOn(Document.prototype, 'hidden', 'get').mockReturnValue(hidden);
    document.dispatchEvent(new Event('visibilitychange'));
}

const dragMap = () => app.map.fire('dragstart');
const marker = () => [...app.map.layers][0] as L.Marker | undefined;

beforeEach(() => {
    app = new FakeApp();
    geo = new FakeGeolocation();
    setGeolocation(geo);
    states = [];
    locator = new GeoLocator(app, (state) => states.push(state));
    locator.setMap(new LeafletLocationMap(app.map.asMap()));
});

afterEach(() => {
    // The visibility listener stays on the document; it does nothing while the locator is off.
    while (locator.state !== 'off') {
        locator.toggle();
    }
});

describe('taps on the location button', () => {
    it('starts in off, without a watch', () => {
        expect(locator.state).toBe('off');
        expect(geo.started).toBe(0);
    });

    it('off -> following: starts one watch with high accuracy and tells the user', () => {
        locator.toggle();
        expect(locator.state).toBe('following');
        expect(geo.watches.size).toBe(1);
        expect(geo.options?.enableHighAccuracy).toBe(true);
        expect(app.messages).toEqual(['Henter din posisjon...']);
    });

    it('following -> off: ends the watch', () => {
        locator.toggle();
        locator.toggle();
        expect(locator.state).toBe('off');
        expect(geo.watches.size).toBe(0);
    });

    it('tracking -> following: moves the map to the last position, with the same watch', () => {
        locator.toggle();
        geo.fix(58.1, 8.1);
        dragMap();
        geo.fix(58.2, 8.2);
        locator.toggle();
        expect(locator.state).toBe('following');
        expect(app.map.center).toEqual(L.latLng(58.2, 8.2));
        expect(geo.started).toBe(1);
        expect(geo.watches.size).toBe(1);
    });

    it('tracking -> following before the first fix leaves the map where it is', () => {
        locator.toggle();
        dragMap();
        locator.toggle();
        expect(locator.state).toBe('following');
        expect(app.map.center).toBeNull();
    });

    it('reports each change of state once', () => {
        locator.toggle();
        dragMap();
        dragMap();
        locator.toggle();
        locator.toggle();
        expect(states).toEqual(['following', 'tracking', 'following', 'off']);
    });

    it('works without a state callback', () => {
        const silent = new GeoLocator(app);
        silent.toggle();
        expect(silent.state).toBe('following');
        silent.toggle();
        expect(silent.state).toBe('off');
    });

    it('stays off with a message when the browser has no geolocation', () => {
        setGeolocation(undefined);
        locator.toggle();
        expect(locator.state).toBe('off');
        expect(app.messages).toEqual(['Posisjondata ikke tigjengelig!']);
    });
});

describe('dragging the map', () => {
    it('following -> tracking: the marker moves, the map does not', () => {
        locator.toggle();
        geo.fix(58.1, 8.1);
        dragMap();
        expect(locator.state).toBe('tracking');
        geo.fix(58.2, 8.2);
        expect(marker()!.getLatLng()).toEqual(L.latLng(58.2, 8.2));
        expect(app.map.center).toEqual(L.latLng(58.1, 8.1));
    });

    it('does nothing in off', () => {
        locator.toggle();
        locator.toggle();
        dragMap();
        expect(locator.state).toBe('off');
    });
});

describe('position fixes', () => {
    it('flies to the first fix and pans to the next ones, moving one marker', () => {
        locator.toggle();
        geo.fix(58.1, 8.1);
        expect(app.map.lastMove).toBe('fly');
        expect(app.map.center).toEqual(L.latLng(58.1, 8.1));
        const first = marker();

        geo.fix(58.2, 8.2);
        expect(app.map.lastMove).toBe('pan');
        expect(app.map.center).toEqual(L.latLng(58.2, 8.2));
        expect(app.map.layers.size).toBe(1);
        expect(marker()).toBe(first);
        expect(first!.getLatLng()).toEqual(L.latLng(58.2, 8.2));
    });

    it('puts the marker back if it was removed from the map', () => {
        locator.toggle();
        geo.fix(58.1, 8.1);
        app.map.removeLayer(marker()!);
        geo.fix(58.2, 8.2);
        expect(app.map.layers.size).toBe(1);
    });

    it('names the trail nearest to the first fix, and hands it to the application', () => {
        locator.toggle();
        geo.fix(58.1, 8.1);
        expect(app.askedFor).toEqual([58.1, 8.1]);
        expect(app.closestTrail).toBe(app.nearest);
        expect(app.messages[1]).toContain('Posisjon funnet');
        expect(app.messages[1]).toContain('Nærmeste sti: <b>Flatan</b>');
    });

    it('says "ukjent" when there is no nearest trail', () => {
        app.nearest = null;
        locator.toggle();
        geo.fix(58.1, 8.1);
        expect(app.closestTrail).toBeNull();
        expect(app.messages[1]).toContain('<b>ukjent</b>');
    });

    it('shows the first-fix message once each time it is switched on', () => {
        const found = () => app.messages.filter((m) => m.includes('Posisjon funnet')).length;
        locator.toggle();
        geo.fix(58.1, 8.1);
        geo.fix(58.2, 8.2);
        dragMap();
        locator.toggle();
        geo.fix(58.3, 8.3);
        expect(found()).toBe(1);

        locator.toggle();
        locator.toggle();
        geo.fix(58.4, 8.4);
        geo.fix(58.5, 8.5);
        expect(found()).toBe(2);
    });

    it('ignores a fix and an error that arrive after switching off', () => {
        locator.toggle();
        const late = [...geo.watches.values()][0];
        locator.toggle();
        app.messages.length = 0;

        late.fix(position(58.1, 8.1));
        late.error(failure(TIMEOUT));
        late.error(failure(DENIED));
        expect(app.map.layers.size).toBe(0);
        expect(app.map.center).toBeNull();
        expect(app.messages).toEqual([]);
        expect(states).toEqual(['following', 'off']);
    });
});

describe('while the page is hidden', () => {
    it('pauses the watch and starts one again when the page is visible', () => {
        locator.toggle();
        geo.fix(58.1, 8.1);
        setHidden(true);
        expect(geo.watches.size).toBe(0);
        expect(locator.state).toBe('following');

        setHidden(false);
        expect(geo.watches.size).toBe(1);
        geo.fix(58.2, 8.2);
        expect(app.map.center).toEqual(L.latLng(58.2, 8.2));
        expect(app.messages.filter((m) => m.includes('Posisjon funnet'))).toHaveLength(1);
    });

    it('does not start a watch when it is off', () => {
        locator.toggle();
        locator.toggle();
        setHidden(true);
        setHidden(false);
        expect(geo.watches.size).toBe(0);
    });

    it('never has more than one live watch', () => {
        const live: number[] = [];
        const step = (action: () => void) => { action(); live.push(geo.watches.size); };
        const tap = () => locator.toggle();
        step(tap); // following
        step(() => setHidden(false)); // visible without having been hidden
        step(dragMap);
        step(() => setHidden(true));
        step(() => setHidden(true));
        step(() => setHidden(false));
        step(tap); // tracking -> following
        step(tap); // off
        step(tap); // following
        expect(live).toEqual([1, 1, 1, 0, 0, 1, 1, 0, 1]);
    });
});

describe('errors', () => {
    it('goes to off when the user denies access, from following and from tracking', () => {
        locator.toggle();
        geo.fail(DENIED);
        expect(locator.state).toBe('off');
        expect(geo.watches.size).toBe(0);
        expect(app.messages).toEqual(['Henter din posisjon...', 'Brukeren avslo forespørsel om posisjon.']);

        locator.toggle();
        dragMap();
        geo.fail(DENIED);
        expect(locator.state).toBe('off');
        expect(geo.watches.size).toBe(0);
    });

    it.each([
        [TIMEOUT, 'Tidsavbrudd i forspørsel om posisjon.'],
        [UNAVAILABLE, 'Posisjonsinformasjon ikke tilgjengelig.'],
        [99, 'Posisjonsforespørsel: ukjent feil.']
    ])('error %i keeps the watch and shows its message', (code, message) => {
        locator.toggle();
        geo.fail(code);
        expect(locator.state).toBe('following');
        expect(geo.watches.size).toBe(1);
        expect(app.messages).toEqual(['Henter din posisjon...', message]);
    });

    it('shows at most one error message each time it is switched on', () => {
        locator.toggle();
        geo.fail(TIMEOUT);
        geo.fail(UNAVAILABLE);
        geo.fail(TIMEOUT);
        expect(app.messages).toHaveLength(2);

        locator.toggle();
        locator.toggle();
        geo.fail(TIMEOUT);
        expect(app.messages).toHaveLength(4);
    });

    it('still follows after a temporary error', () => {
        locator.toggle();
        geo.fail(TIMEOUT);
        geo.fix(58.1, 8.1);
        expect(app.map.center).toEqual(L.latLng(58.1, 8.1));
    });
});

describe('on the 3D map', () => {
    const ARENDAL = {lat: 58.48, lng: 8.79};
    let terrain: Terrain3D;
    let map3d: (typeof maps3d)[number];
    const you = () => map3d.markers.filter((m) => (m as unknown as Marker3d).element.className === 'map3d-you') as unknown as Marker3d[];
    const drag3d = (fingers = 1) => map3d.fire('dragstart', undefined,
        new TouchEvent('touchstart', {touches: new Array(fingers).fill({}) as Touch[]}));

    beforeEach(async () => {
        resetMapLibre();
        terrain = new Terrain3D(document.createElement('div'), {onTrailClick() {}, onAreaClick() {}, onFailure() {}});
        await terrain.show(ARENDAL, 15);
        map3d = maps3d[0];
        map3d.load();
        map3d.move({pitch: 45, bearing: 30, zoom: 15.5});
        locator.setMap(terrain);
    });

    it('goes through the tap cycle, with one watch, as in 2D', () => {
        locator.toggle();
        expect(locator.state).toBe('following');
        geo.fix(58.1, 8.1);
        drag3d();
        expect(locator.state).toBe('tracking');
        locator.toggle();
        expect(locator.state).toBe('following');
        locator.toggle();
        expect(locator.state).toBe('off');
        expect(states).toEqual(['following', 'tracking', 'following', 'off']);
        expect(geo.started).toBe(1);
        expect(geo.watches.size).toBe(0);
    });

    it('flies to the first fix and eases to the next, keeping the pitch, the direction and the zoom of the user', () => {
        locator.toggle();
        geo.fix(58.1, 8.1);
        geo.fix(58.2, 8.2);
        expect(map3d.moves).toEqual(['fly', 'ease']);
        expect(map3d.camera).toEqual({center: {lat: 58.2, lng: 8.2}, zoom: 15.5, pitch: 45, bearing: 30});
        expect(you()).toHaveLength(1);
        expect(you()[0].lngLat).toEqual([8.2, 58.2]);
        expect(app.map.layers.size).toBe(0);
    });

    it('stops following on a drag with one finger, not on a tilt or turn with two', () => {
        locator.toggle();
        geo.fix(58.1, 8.1);
        drag3d(2);
        expect(locator.state).toBe('following');
        drag3d(1);
        expect(locator.state).toBe('tracking');
        geo.fix(58.2, 8.2);
        expect(you()[0].lngLat).toEqual([8.2, 58.2]);
        expect(map3d.camera.center).toEqual({lat: 58.1, lng: 8.1});
    });

    it('eases back to the last position on a tap in tracking', () => {
        locator.toggle();
        geo.fix(58.1, 8.1);
        drag3d();
        geo.fix(58.2, 8.2);
        locator.toggle();
        expect(map3d.moves).toEqual(['fly', 'ease']);
        expect(map3d.camera.center).toEqual({lat: 58.2, lng: 8.2});
    });

    it('names the nearest trail on the first fix', () => {
        locator.toggle();
        geo.fix(58.1, 8.1);
        expect(app.closestTrail).toBe(app.nearest);
        expect(app.messages[1]).toContain('Nærmeste sti: <b>Flatan</b>');
    });

    it('pauses while the page is hidden', () => {
        locator.toggle();
        setHidden(true);
        expect(geo.watches.size).toBe(0);
        setHidden(false);
        expect(geo.watches.size).toBe(1);
        expect(locator.state).toBe('following');
    });

    it('goes to off when the user denies access', () => {
        locator.toggle();
        drag3d();
        geo.fail(DENIED);
        expect(locator.state).toBe('off');
        expect(geo.watches.size).toBe(0);
    });

    it('ignores drags of the 2D map, which is not shown', () => {
        locator.toggle();
        dragMap();
        expect(locator.state).toBe('following');
    });
});

describe('switching between 2D and 3D', () => {
    let terrain: Terrain3D;
    let map3d: (typeof maps3d)[number];
    let map2d: LeafletLocationMap;
    const you3d = () => map3d.markers.filter((m) => (m as unknown as Marker3d).element.className === 'map3d-you') as unknown as Marker3d[];

    beforeEach(async () => {
        resetMapLibre();
        map2d = new LeafletLocationMap(app.map.asMap());
        locator.setMap(map2d);
        terrain = new Terrain3D(document.createElement('div'), {onTrailClick() {}, onAreaClick() {}, onFailure() {}});
        await terrain.show({lat: 58.48, lng: 8.79}, 15);
        map3d = maps3d[0];
    });

    it('keeps the state and moves the marker to the other map, and back', () => {
        locator.toggle();
        geo.fix(58.1, 8.1);
        dragMap();
        locator.setMap(terrain);
        expect(locator.state).toBe('tracking');
        expect(app.map.layers.size).toBe(0);
        expect(you3d()[0].lngLat).toEqual([8.1, 58.1]);

        locator.toggle();
        expect(locator.state).toBe('following');
        geo.fix(58.2, 8.2);
        expect(map3d.camera.center).toEqual({lat: 58.2, lng: 8.2});

        locator.setMap(map2d);
        expect(locator.state).toBe('following');
        expect(you3d()).toEqual([]);
        expect(marker()!.getLatLng()).toEqual(L.latLng(58.2, 8.2));
        geo.fix(58.3, 8.3);
        expect(app.map.center).toEqual(L.latLng(58.3, 8.3));
        expect(map3d.camera.center).toEqual({lat: 58.2, lng: 8.2});
        expect(geo.started).toBe(1);
    });

    it('listens to drags of the map that is shown only', () => {
        locator.toggle();
        locator.setMap(terrain);
        dragMap();
        expect(locator.state).toBe('following');
        locator.setMap(map2d);
        map3d.fire('dragstart');
        expect(locator.state).toBe('following');
        dragMap();
        expect(locator.state).toBe('tracking');
    });

    it('takes the marker along after switching off, as it stays on the map', () => {
        locator.toggle();
        geo.fix(58.1, 8.1);
        locator.toggle();
        locator.setMap(terrain);
        expect(you3d()).toHaveLength(1);
    });

    it('puts no marker on the other map before the first fix', () => {
        locator.toggle();
        locator.setMap(terrain);
        expect(you3d()).toEqual([]);
        locator.setMap(terrain);
        expect(locator.state).toBe('following');
    });
});
