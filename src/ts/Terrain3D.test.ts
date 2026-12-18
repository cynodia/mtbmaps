import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import Terrain3D, {RESTORE_TIMEOUT, toLeafletZoom, toMapLibreZoom} from './Terrain3D';
import {failImages, failNextMap, maps, Marker, NavigationControl, resetMapLibre, SCREEN} from '../test/fakeMapLibre';
import type {TrailLine} from './Terrain3DData';

vi.mock('maplibre-gl', () => import('../test/fakeMapLibre'));

const ARENDAL = {lat: 58.48, lng: 8.79};
const MYRA = {lat: 58.5, lng: 8.7};

let container: HTMLElement;
let terrain: Terrain3D;
let clicked: (number | string)[];
const handlers = {
    onTrailClick: (id: number) => { clicked.push(id); },
    onAreaClick: (key: string) => { clicked.push(key); },
    onFailure: () => { clicked.push('failure'); }
};
const isShown = () => container.classList.contains('is-open');

beforeEach(() => {
    resetMapLibre();
    clicked = [];
    container = document.createElement('div');
    terrain = new Terrain3D(container, handlers);
});

describe('zoom levels', () => {
    it.each([[1, 0], [14, 13], [16.5, 15.5]])('Leaflet %s is MapLibre %s, and back', (leaflet, mapLibre) => {
        expect(toMapLibreZoom(leaflet)).toBe(mapLibre);
        expect(toLeafletZoom(mapLibre)).toBe(leaflet);
    });
});

describe('isSupported', () => {
    const getContext = () => vi.spyOn(HTMLCanvasElement.prototype, 'getContext');

    it('is false when the browser gives no WebGL 2 context', () => {
        getContext().mockReturnValue(null);
        expect(Terrain3D.isSupported()).toBe(false);
    });

    it('is false when asking for a context throws', () => {
        getContext().mockImplementation(() => { throw new Error('blocked'); });
        expect(Terrain3D.isSupported()).toBe(false);
    });

    it('is true with WebGL 2, and gives the context of the test back', () => {
        let lost = false;
        const context = {getExtension: () => ({loseContext: () => { lost = true; }})};
        getContext().mockImplementation(((kind: string) => kind === 'webgl2' ? context : null) as never);
        expect(Terrain3D.isSupported()).toBe(true);
        expect(lost).toBe(true);
    });
});

describe('show', () => {
    it('makes a tilted map of the same place', async () => {
        expect(await terrain.show(ARENDAL, 14)).toBe(true);
        expect(isShown()).toBe(true);
        expect(maps).toHaveLength(1);
        expect(maps[0].options.container).toBe(container);
        expect(maps[0].camera).toEqual({center: {lng: 8.79, lat: 58.48}, zoom: 13, pitch: 60, bearing: 0});
        expect(maps[0].options.maxPitch).toBe(75);
    });

    it('drapes the topographic map over the terrain, and names the sources of both', async () => {
        await terrain.show(ARENDAL, 14);
        const style = maps[0].options.style;
        if(!style || typeof style === 'string') {
            throw new Error('no style');
        }
        expect(style.terrain).toEqual({source: 'terrain', exaggeration: 1.3});
        expect(style.sky).toBeDefined();
        expect(style.layers.filter((l) => l.type === 'raster').map((l) => l.id)).toEqual(['topo', 'satellite']);
        expect(style.sources.topo).toMatchObject({tileSize: 256, attribution: expect.stringContaining('Kartverket')});
        expect(style.sources.terrain).toMatchObject({
            type: 'raster-dem', encoding: 'terrarium', maxzoom: 15, attribution: expect.stringContaining('Terrain Tiles')
        });
    });

    it('has a compass that shows the tilt, without zoom buttons', async () => {
        await terrain.show(ARENDAL, 14);
        expect(maps[0].controls).toEqual([{control: expect.any(NavigationControl), position: 'top-right'}]);
        expect((maps[0].controls[0].control as NavigationControl).options).toEqual({showZoom: false, visualizePitch: true});
    });

    it('uses the same map again, tilted and north up as the first time', async () => {
        await terrain.show(ARENDAL, 14);
        maps[0].move({pitch: 10, bearing: 90});
        terrain.hide();
        await terrain.show(MYRA, 16);
        expect(maps).toHaveLength(1);
        expect(maps[0].moves).toEqual(['jump']);
        expect(maps[0].camera).toEqual({center: {lng: 8.7, lat: 58.5}, zoom: 15, pitch: 60, bearing: 0});
        expect(isShown()).toBe(true);
    });

    it('flies to another place when it is shown already, and keeps tilt and direction', async () => {
        await terrain.show(ARENDAL, 14);
        maps[0].move({pitch: 10, bearing: 90});
        await terrain.show(MYRA, 16);
        expect(maps[0].moves).toEqual(['fly']);
        expect(maps[0].camera).toEqual({center: {lng: 8.7, lat: 58.5}, zoom: 15, pitch: 10, bearing: 90});
    });

    it('shows the newest place when asked twice while loading', async () => {
        const first = terrain.show(ARENDAL, 14);
        const second = terrain.show(MYRA, 16);
        expect(await Promise.all([first, second])).toEqual([false, true]);
        expect(maps).toHaveLength(1);
        expect(maps[0].camera.center).toEqual({lng: 8.7, lat: 58.5});
    });

    it('rejects and stays hidden when the map cannot be made, and can be tried again', async () => {
        failNextMap('no WebGL');
        await expect(terrain.show(ARENDAL, 14)).rejects.toThrow('no WebGL');
        expect(isShown()).toBe(false);
        expect(await terrain.show(ARENDAL, 14)).toBe(true);
    });
});

describe('errors', () => {
    it('of tiles are left out quietly, as in 2D', async () => {
        const map = await shown();
        map.fireError(new Error('Failed to fetch'), 'topo');
    });

    it('of anything else are logged', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        const map = await shown();
        map.fireError(new Error('bad style'));
        expect(error).toHaveBeenCalledWith('3D map: Error: bad style');
    });
});

describe('hide', () => {
    it('hides the map', async () => {
        await terrain.show(ARENDAL, 14);
        terrain.hide();
        expect(isShown()).toBe(false);
    });

    it('while loading leaves the map hidden', async () => {
        const shown = terrain.show(ARENDAL, 14);
        terrain.hide();
        expect(await shown).toBe(false);
        expect(isShown()).toBe(false);
        expect(maps).toHaveLength(0);
    });
});

describe('getView', () => {
    it('is null before the map is made', () => {
        expect(terrain.getView()).toBeNull();
    });

    it('is the centre and the Leaflet zoom of the camera', async () => {
        await terrain.show(ARENDAL, 14);
        maps[0].move({center: [8.8, 58.49], zoom: 14.25});
        expect(terrain.getView()).toEqual({center: {lat: 58.49, lng: 8.8}, zoom: 15.25});
    });
});

/** Two trails north of Arendal: a one-way trail and an untitled road. */
const LINES: TrailLine[] = [
    {id: 3, title: 'Første', level: 2, color: '#66f', oneWay: true, coordinates: [{lat: 58.48, lng: 8.79}, {lat: 58.49, lng: 8.79}]},
    {id: 7, title: null, level: 0, color: 'gray', oneWay: false, coordinates: [{lat: 58.48, lng: 8.8}, {lat: 58.48, lng: 8.81}]}
];
const PADDING = {top: 10, right: 10, bottom: 10, left: 10};

/** Shows the map at a Leaflet zoom and lets its style load. */
async function shown(zoom = 16): Promise<(typeof maps)[number]> {
    await terrain.show(ARENDAL, zoom);
    maps[0].load();
    await Promise.resolve();
    return maps[0];
}

const features = (data: unknown) => (data as {features: {id: number; properties: Record<string, unknown>}[]}).features;
const shownMarkers = () => maps[0].markers.map((m) => (m as unknown as Marker).element);

describe('setTrails', () => {
    it('keeps the trails until the style has loaded, then draws them', async () => {
        terrain.setTrails(LINES);
        await terrain.show(ARENDAL, 16);
        expect(maps[0].data).toEqual({});
        maps[0].load();
        expect(features(maps[0].data.trails).map((f) => f.properties)).toEqual([
            {id: 3, title: 'Første', level: 2, color: '#66f', clickable: true},
            {id: 7, title: null, level: 0, color: 'gray', clickable: false}
        ]);
        expect(features(maps[0].data.starts).map((f) => f.id)).toEqual([3]);
    });

    it('draws trails that load later', async () => {
        const map = await shown();
        terrain.setTrails(LINES.slice(0, 1));
        terrain.setTrails(LINES);
        expect(features(map.data.trails)).toHaveLength(2);
    });

    it('draws the lines dashed and coloured by level, in the zoom levels of 2D', async () => {
        const map = await shown();
        expect(map.getLayer('trails')).toMatchObject({
            type: 'line', minzoom: 13,
            paint: {'line-color': ['get', 'color'], 'line-width': 5, 'line-dasharray': [2.8, 1.6]}
        });
    });

    it('draws the start markers from Leaflet zoom 16, 20 pixels wide like 2D', async () => {
        const map = await shown();
        await Promise.resolve();
        expect(map.getLayer('trail-starts')).toMatchObject({
            type: 'symbol', source: 'starts', minzoom: 15, layout: {'icon-image': 'trail-start', 'icon-size': 20 / 128}
        });
        expect(map.images['trail-start']).toMatchObject({url: 'data/imgs/marker_start2.png'});
    });

    it('goes on without start markers when their picture does not load', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        failImages('404');
        const map = await shown();
        await Promise.resolve();
        expect(map.getLayer('trail-starts')).toBeUndefined();
        expect(error).toHaveBeenCalledWith('Could not load the start marker of the 3D map: Error: 404');
    });
});

describe('clicks', () => {
    const hit = (layer: string, id: number, clickable = true) => ({layer: {id: layer}, properties: {id, clickable}});

    it('open the trail that was hit, with a wider margin on a touch screen', async () => {
        const map = await shown();
        terrain.setTrails(LINES);
        map.hits = [hit('trails', 3)];
        map.fire('click', {x: 500, y: 400});
        expect(clicked).toEqual([3]);
        expect(map.queries[0].box).toEqual([[488, 388], [512, 412]]);

        vi.stubGlobal('matchMedia', (query: string) => ({matches: query === '(pointer: coarse)'}));
        map.fire('click', {x: 500, y: 400});
        expect(map.queries[1].box).toEqual([[478, 378], [522, 422]]);
    });

    it('do nothing on a road without a title, or beside the trails', async () => {
        const map = await shown();
        terrain.setTrails(LINES);
        map.hits = [hit('trails', 7, false)];
        map.fire('click', {x: 500, y: 500});
        map.hits = [];
        map.fire('click', {x: 500, y: 500});
        expect(clicked).toEqual([]);
    });

    it('take the start marker before a line', async () => {
        const map = await shown();
        await Promise.resolve();
        terrain.setTrails([...LINES, {...LINES[0], id: 4, oneWay: false}]);
        map.hits = [hit('trails', 4), hit('trail-starts', 3)];
        map.fire('click', {x: 500, y: 500});
        expect(clicked).toEqual([3]);
        expect(map.queries[0].layers).toEqual(['trail-starts', 'trails']);
    });

    it('take the nearest of two lines', async () => {
        const map = await shown();
        // Trail 3 runs north at x = 500, trail 5 at x = 600.
        terrain.setTrails([LINES[0], {...LINES[0], id: 5, coordinates: [{lat: 58.48, lng: 8.8}, {lat: 58.49, lng: 8.8}]}]);
        map.hits = [hit('trails', 3), hit('trails', 5)];
        map.fire('click', {x: 590, y: 450});
        map.fire('click', {x: 510, y: 450});
        expect(clicked).toEqual([5, 3]);
    });

    it('show a pointer over a trail', async () => {
        const map = await shown();
        terrain.setTrails(LINES);
        map.hits = [hit('trails', 3)];
        map.fire('mousemove', {x: 500, y: 500});
        expect(map.getCanvas().style.cursor).toBe('pointer');
        map.hits = [];
        map.fire('mousemove', {x: 500, y: 500});
        expect(map.getCanvas().style.cursor).toBe('');
    });
});

describe('selectTrail', () => {
    const filters = () => [maps[0].filters['trail-selected'], maps[0].filters['trail-selected-casing']];

    beforeEach(() => {
        Object.defineProperties(container, {clientWidth: {value: SCREEN}, clientHeight: {value: SCREEN}});
    });

    it('highlights the trail, and nothing again', async () => {
        await shown();
        terrain.setTrails(LINES);
        terrain.selectTrail(3);
        expect(filters()).toEqual([['==', ['get', 'id'], 3], ['==', ['get', 'id'], 3]]);
        terrain.selectTrail(null);
        expect(filters()).toEqual([['==', ['get', 'id'], -1], ['==', ['get', 'id'], -1]]);
    });

    it('is kept until the map is there', async () => {
        terrain.selectTrail(3);
        await shown();
        expect(filters()[0]).toEqual(['==', ['get', 'id'], 3]);
    });

    it('leaves the camera alone when the trail is in sight', async () => {
        const map = await shown();
        terrain.setTrails(LINES);
        map.move({center: [8.79, 58.485]}); // the trail runs from y = 550 to y = 450
        terrain.selectTrail(3, PADDING);
        expect(map.moves).toEqual([]);
    });

    it('flies to the trail, keeping tilt and direction, when the padding covers part of it', async () => {
        const map = await shown();
        terrain.setTrails(LINES);
        map.move({center: [8.79, 58.485], pitch: 50, bearing: 20});
        terrain.selectTrail(3, {...PADDING, bottom: 460});
        expect(map.fits).toEqual([{
            bounds: [[8.79, 58.48], [8.79, 58.49]],
            options: {padding: {...PADDING, bottom: 460}, absolutePadding: true, bearing: 20, maxZoom: 16}
        }]);
        // The padding goes with the camera, which MapLibre then draws in the middle of the free part, tilted or not.
        expect(map.flights).toEqual([{center: [8.79, 58.485], zoom: 15, bearing: 20, pitch: 50, padding: {...PADDING, bottom: 460}}]);
    });

    it('does not move a hidden map, or to a trail that has not loaded', async () => {
        const map = await shown();
        terrain.setTrails(LINES);
        terrain.selectTrail(99, PADDING);
        terrain.hide();
        terrain.selectTrail(3, PADDING);
        expect(map.moves).toEqual([]);
    });
});

describe('flyToBounds', () => {
    const BOUNDS = {south: 58.4, west: 8.7, north: 58.5, east: 8.8};

    it('fits the bounds in the free part of the map', async () => {
        const map = await shown();
        expect(terrain.flyToBounds(BOUNDS, PADDING)).toBe(true);
        expect(map.fits[0].bounds).toEqual([[8.7, 58.4], [8.8, 58.5]]);
        expect(map.fits[0].options.padding).toEqual(PADDING);
        expect(map.flights[0]).toMatchObject({center: [8.75, 58.45], padding: PADDING});
    });

    it('is false before the map is shown, and while it is hidden', async () => {
        expect(terrain.flyToBounds(BOUNDS, PADDING)).toBe(false);
        await shown();
        terrain.hide();
        expect(terrain.flyToBounds(BOUNDS, PADDING)).toBe(false);
    });
});

describe('setOverlay', () => {
    it('shows the satellite map instead of the topographic map, and back', async () => {
        const map = await shown();
        terrain.setOverlay('satellite', true);
        expect(map.visibility).toEqual({satellite: 'visible', topo: 'none'});
        terrain.setOverlay('satellite', false);
        expect(map.visibility).toEqual({satellite: 'none', topo: 'visible'});
    });

    it('is kept until the map is there', async () => {
        terrain.setOverlay('satellite', true);
        const map = await shown();
        expect(map.visibility.satellite).toBe('visible');
    });

    it('supports the satellite map, not the heatmap, whose tiles WebGL may not read', () => {
        expect(Terrain3D.supportsOverlay('satellite')).toBe(true);
        expect(Terrain3D.supportsOverlay('heatmap')).toBe(false);
    });
});

describe('markers', () => {
    const AREAS = [{key: 'myra', title: 'Myra', trailCount: 12, position: MYRA}];
    const POIS = [{title: 'Parkering', icon: 'data/imgs/marker_parking.png', position: ARENDAL}];

    it('shows the stars of the areas below Leaflet zoom 14, and opens an area', async () => {
        const map = await shown(13);
        terrain.setMarkers(AREAS, POIS);
        expect(shownMarkers().map((e) => e.className)).toEqual(['map3d-area']);
        const star = shownMarkers()[0];
        expect(star.textContent).toBe('Myra12 stier');
        expect(star.querySelector('img')!.getAttribute('src')).toBe('data/imgs/marker_star.png');
        star.click();
        expect(clicked).toEqual(['myra']);
        map.zoomTo(13);
        expect(shownMarkers().map((e) => e.className)).toEqual(['map3d-poi']);
    });

    it('shows the points of interest from Leaflet zoom 14, with their icons and names', async () => {
        const map = await shown(13);
        terrain.setMarkers(AREAS, POIS);
        map.zoomTo(12.9);
        expect(shownMarkers().map((e) => e.className)).toEqual(['map3d-area']);
        map.zoomTo(15);
        const poi = shownMarkers()[0] as HTMLImageElement;
        expect([poi.className, poi.getAttribute('src'), poi.title]).toEqual(['map3d-poi', 'data/imgs/marker_parking.png', 'Parkering']);
    });

    it('shows the names of the trails in sight from Leaflet zoom 15, and opens a trail', async () => {
        Object.defineProperties(container, {clientWidth: {value: SCREEN}, clientHeight: {value: SCREEN}});
        const map = await shown(14);
        terrain.setTrails([...LINES, {...LINES[0], id: 8, title: 'Langt unna', coordinates: [{lat: 59, lng: 9}, {lat: 59.1, lng: 9}]}]);
        expect(shownMarkers()).toEqual([]);
        map.zoomTo(14);
        expect(shownMarkers().map((e) => e.textContent)).toEqual(['Første']);
        expect(map.markers[0] && (map.markers[0] as unknown as Marker).lngLat).toEqual([8.79, 58.485]);
        shownMarkers()[0].click();
        expect(clicked).toEqual([3]);
        map.zoomTo(13.5);
        expect(shownMarkers()).toEqual([]);
    });
});

describe('setRoute', () => {
    const TOUR = [{lat: 58.48, lng: 8.79}, {lat: 58.481, lng: 8.79}, {lat: 58.482, lng: 8.79}, {lat: 58.483, lng: 8.79}];
    const lines = (data: unknown) => features(data).map((f) => (f as unknown as {geometry: {coordinates: unknown}}).geometry.coordinates);

    it('draws the tour black and its step red, as 2D does, in the zoom levels of the trails', async () => {
        const map = await shown();
        terrain.setRoute(TOUR, TOUR.slice(1, 3));
        expect(lines(map.data.route)).toEqual([TOUR.map(({lat, lng}) => [lng, lat])]);
        expect(lines(map.data['route-step'])).toEqual([[[8.79, 58.481], [8.79, 58.482]]]);
        expect(lines(map.data['route-start'])).toEqual([[8.79, 58.48]]);
        expect(map.getLayer('route')).toMatchObject({type: 'line', minzoom: 13, paint: {'line-color': '#000', 'line-width': 7}});
        expect(map.getLayer('route-step')).toMatchObject({type: 'line', minzoom: 13, paint: {'line-color': '#f00', 'line-width': 4}});
    });

    it('draws the tour above the trails and below the selected trail', async () => {
        const map = await shown();
        const order = map.layers.map((l) => l.id);
        expect(order.indexOf('trails')).toBeLessThan(order.indexOf('route'));
        expect(order.indexOf('route')).toBeLessThan(order.indexOf('route-step'));
        expect(order.indexOf('route-step')).toBeLessThan(order.indexOf('trail-selected-casing'));
    });

    it('marks the start of the tour like the start of a trail, from Leaflet zoom 16', async () => {
        const map = await shown();
        await Promise.resolve();
        expect(map.getLayer('route-start')).toMatchObject({
            type: 'symbol', source: 'route-start', minzoom: 15, layout: {'icon-image': 'trail-start'}
        });
    });

    it('is kept until the map is there, and cleared with empty lists', async () => {
        terrain.setRoute(TOUR, TOUR.slice(0, 2));
        const map = await shown();
        expect(features(map.data.route)).toHaveLength(1);
        terrain.setRoute([], []);
        expect([map.data.route, map.data['route-step'], map.data['route-start']].map(features)).toEqual([[], [], []]);
    });

    it('draws no step before the tour has started', async () => {
        const map = await shown();
        terrain.setRoute(TOUR, []);
        expect(features(map.data['route-step'])).toEqual([]);
    });
});

describe('as the map of GeoLocator', () => {
    const you = () => maps[0].markers.filter((m) => (m as unknown as Marker).element.className === 'map3d-you') as unknown as Marker[];

    it('shows the position with the marker of 2D, at every zoom, and moves it', async () => {
        const map = await shown(10);
        terrain.showPosition(MYRA);
        expect(you()).toHaveLength(1);
        expect(you()[0].element.getAttribute('src')).toBe('data/imgs/marker_you.png');
        expect(you()[0].options.anchor).toBe('bottom');
        expect(you()[0].lngLat).toEqual([8.7, 58.5]);
        map.zoomTo(17);
        terrain.showPosition(ARENDAL);
        expect(you()).toHaveLength(1);
        expect(you()[0].lngLat).toEqual([8.79, 58.48]);
    });

    it('keeps the position until the map is made', async () => {
        terrain.showPosition(MYRA);
        await terrain.show(ARENDAL, 14);
        expect(you()[0].lngLat).toEqual([8.7, 58.5]);
    });

    it('removes the marker', async () => {
        await shown();
        terrain.showPosition(MYRA);
        terrain.removePosition();
        expect(you()).toEqual([]);
        terrain.removePosition();
    });

    it('flies or eases to the position, keeping zoom, tilt and direction', async () => {
        const map = await shown();
        map.move({zoom: 14.5, pitch: 40, bearing: 120});
        terrain.moveTo(MYRA, 'fly');
        terrain.moveTo(ARENDAL, 'pan');
        expect(map.moves).toEqual(['fly', 'ease']);
        expect(map.flights).toEqual([{center: [8.7, 58.5]}]);
        expect(map.camera).toEqual({center: {lng: 8.79, lat: 58.48}, zoom: 14.5, pitch: 40, bearing: 120});
    });

    it('does not move the camera while hidden or before it is made', async () => {
        terrain.moveTo(MYRA, 'fly');
        const map = await shown();
        terrain.hide();
        terrain.moveTo(MYRA, 'pan');
        expect(map.moves).toEqual([]);
    });

    it('tells of a drag with a mouse or one finger, until told to stop', async () => {
        const map = await shown();
        let drags = 0;
        const stop = terrain.onUserDrag(() => { drags++; });
        map.fire('dragstart', undefined, new MouseEvent('mousedown'));
        map.fire('dragstart', undefined, new TouchEvent('touchstart', {touches: [{} as Touch]}));
        expect(drags).toBe(2);
        stop();
        map.fire('dragstart');
        expect(drags).toBe(2);
    });

    it('does not take two fingers, which tilt and turn the map, for a drag', async () => {
        const map = await shown();
        let drags = 0;
        terrain.onUserDrag(() => { drags++; });
        map.fire('dragstart', undefined, new TouchEvent('touchstart', {touches: [{} as Touch, {} as Touch]}));
        expect(drags).toBe(0);
    });
});

describe('a lost WebGL context', () => {
    beforeEach(() => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('is waited for while MapLibre draws the map again', async () => {
        const map = await shown();
        map.fire('webglcontextlost');
        vi.advanceTimersByTime(RESTORE_TIMEOUT - 1);
        map.fire('webglcontextrestored');
        vi.advanceTimersByTime(RESTORE_TIMEOUT);
        expect(clicked).toEqual([]);
        expect(map.removed).toBe(false);
        expect(isShown()).toBe(true);
    });

    it('that does not come back ends the map, after telling while it still has its view', async () => {
        const map = await shown();
        let view: unknown = null;
        handlers.onFailure = () => { view = terrain.getView(); clicked.push('failure'); };
        map.fire('webglcontextlost');
        vi.advanceTimersByTime(RESTORE_TIMEOUT);
        expect(clicked).toEqual(['failure']);
        expect(view).toEqual({center: {lat: 58.48, lng: 8.79}, zoom: 16});
        expect(map.removed).toBe(true);
        expect(isShown()).toBe(false);
        expect(terrain.getView()).toBeNull();
    });

    it('is waited for longer while the page is hidden', async () => {
        const map = await shown();
        const hidden = vi.spyOn(Document.prototype, 'hidden', 'get').mockReturnValue(true);
        map.fire('webglcontextlost');
        vi.advanceTimersByTime(RESTORE_TIMEOUT * 3);
        expect(clicked).toEqual([]);
        hidden.mockReturnValue(false);
        vi.advanceTimersByTime(RESTORE_TIMEOUT);
        expect(map.removed).toBe(true);
    });

    it('leaves what the map was given for the next map', async () => {
        terrain.setTrails(LINES);
        terrain.setRoute(LINES[0].coordinates, []);
        terrain.selectTrail(3);
        terrain.showPosition(MYRA);
        const first = await shown();
        first.fire('webglcontextlost');
        vi.advanceTimersByTime(RESTORE_TIMEOUT);

        expect(await terrain.show(ARENDAL, 14)).toBe(true);
        expect(maps).toHaveLength(2);
        const second = maps[1];
        second.load();
        expect(features(second.data.trails)).toHaveLength(2);
        expect(features(second.data.route)).toHaveLength(1);
        expect(second.filters['trail-selected']).toEqual(['==', ['get', 'id'], 3]);
        expect(second.markers.some((m) => (m as unknown as Marker).element.className === 'map3d-you')).toBe(true);
    });
});

describe('data-idle', () => {
    it('is set when the map is idle, and cleared when it moves or loads', async () => {
        const map = await shown();
        expect(container.dataset.idle).toBeUndefined();
        map.fire('idle');
        expect(container.dataset.idle).toBe('');
        map.fire('movestart');
        expect(container.dataset.idle).toBeUndefined();
        map.fire('idle');
        map.fire('dataloading');
        expect(container.dataset.idle).toBeUndefined();
    });
});
