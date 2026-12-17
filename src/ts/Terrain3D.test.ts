import {beforeEach, describe, expect, it, vi} from 'vitest';
import Terrain3D, {toLeafletZoom, toMapLibreZoom} from './Terrain3D';
import {failNextMap, maps, NavigationControl, resetMapLibre} from '../test/fakeMapLibre';

vi.mock('maplibre-gl', () => import('../test/fakeMapLibre'));

const ARENDAL = {lat: 58.48, lng: 8.79};
const MYRA = {lat: 58.5, lng: 8.7};

let container: HTMLElement;
let terrain: Terrain3D;
const isShown = () => container.classList.contains('is-open');

beforeEach(() => {
    resetMapLibre();
    container = document.createElement('div');
    terrain = new Terrain3D(container);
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
        expect(style.layers.map((l) => l.type)).toEqual(['raster']);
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
