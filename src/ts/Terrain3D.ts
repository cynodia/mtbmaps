import type {Map as MapLibreMap, StyleSpecification} from 'maplibre-gl';

export interface Position { lat: number; lng: number }

/** A place on the map, as the 2D map has it: the zoom is a Leaflet zoom. */
export interface MapView { center: Position; zoom: number }

const PITCH = 60;
const MAX_PITCH = 75;
const EXAGGERATION = 1.3;

/** MapLibre counts zoom levels in tiles of 512 px, Leaflet in tiles of 256 px. */
export function toMapLibreZoom(leafletZoom: number): number {
    return leafletZoom - 1;
}

export function toLeafletZoom(mapLibreZoom: number): number {
    return mapLibreZoom + 1;
}

const STYLE: StyleSpecification = {
    version: 8,
    sources: {
        topo: {
            type: 'raster',
            tiles: ['https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png'],
            tileSize: 256,
            maxzoom: 17,
            attribution: '&copy; <a href="https://www.kartverket.no/">Kartverket</a>'
        },
        terrain: {
            type: 'raster-dem',
            tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
            encoding: 'terrarium',
            tileSize: 256,
            maxzoom: 15,
            attribution: 'Terreng: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Terrain Tiles</a>, &copy; Kartverket'
        }
    },
    layers: [{id: 'topo', type: 'raster', source: 'topo'}],
    terrain: {source: 'terrain', exaggeration: EXAGGERATION},
    sky: {
        'sky-color': '#8fc1e8',
        'horizon-color': '#e4eff6',
        'fog-color': '#e4eff6',
        'sky-horizon-blend': 0.7,
        'horizon-fog-blend': 0.6,
        'fog-ground-blend': 0.8
    }
};

/** Loads MapLibre, which is large, in a chunk of its own. Loaded once; a failed load is tried again by the next call. */
async function loadMapLibre(): Promise<typeof import('maplibre-gl')> {
    const [mapLibre] = await Promise.all([
        import(/* webpackChunkName: "maplibre" */ 'maplibre-gl'),
        import(/* webpackChunkName: "maplibre" */ 'maplibre-gl/dist/maplibre-gl.css')
    ]);
    return mapLibre;
}

/**
 * The map in 3D: the topographic map draped over the terrain, in one element that covers the 2D map.
 * All zoom levels that go in and out are Leaflet zoom levels.
 */
export default class Terrain3D {
    private readonly container: HTMLElement;
    private map: MapLibreMap | null;
    private visible: boolean;
    /** The view that was asked for last; null when hidden. */
    private wanted: MapView | null;

    constructor(container: HTMLElement) {
        this.container = container;
        this.map = null;
        this.visible = false;
        this.wanted = null;
    }

    /** MapLibre needs WebGL 2. A browser can have the API and still refuse a context, so this asks for one. */
    static isSupported(): boolean {
        try {
            const gl = document.createElement('canvas').getContext('webgl2');
            gl?.getExtension('WEBGL_lose_context')?.loseContext();
            return !!gl;
        } catch {
            return false;
        }
    }

    /**
     * Shows the place, tilted and with north up; flies there when the map is shown already.
     * The first call loads MapLibre. Gives false when hide() or another show() came in between,
     * and rejects when MapLibre cannot be loaded or started.
     */
    async show(center: Position, zoom: number): Promise<boolean> {
        const wanted = this.wanted = {center, zoom};
        const mapLibre = await loadMapLibre();
        if(this.wanted !== wanted) {
            return false;
        }

        const camera = {center: [center.lng, center.lat] as [number, number], zoom: toMapLibreZoom(zoom)};
        const tilted = {...camera, pitch: PITCH, bearing: 0};
        if(!this.map) {
            this.map = this.createMap(mapLibre, tilted);
        } else if(this.visible) {
            this.map.flyTo(camera);
        } else {
            this.map.jumpTo(tilted);
        }
        this.visible = true;
        this.container.classList.add('is-open');
        return true;
    }

    hide(): void {
        this.wanted = null;
        this.visible = false;
        this.map?.stop();
        this.container.classList.remove('is-open');
    }

    /** The place the camera looks at; null until the map has been shown. */
    getView(): MapView | null {
        if(!this.map) {
            return null;
        }
        const {lat, lng} = this.map.getCenter();
        return {center: {lat, lng}, zoom: toLeafletZoom(this.map.getZoom())};
    }

    private createMap(
        mapLibre: typeof import('maplibre-gl'),
        camera: {center: [number, number]; zoom: number; pitch: number; bearing: number}
    ): MapLibreMap {
        // MapLibre cannot find its worker from inside a bundle; webpack emits the file and gives its address.
        mapLibre.setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href);
        const map = new mapLibre.Map({
            container: this.container,
            style: STYLE,
            ...camera,
            maxPitch: MAX_PITCH,
            maxZoom: toMapLibreZoom(18),
            locale: {
                'Map.Title': '3D-kart',
                'NavigationControl.ResetBearing': 'Dra for å rotere kartet, klikk for å vende mot nord',
                'AttributionControl.ToggleAttribution': 'Vis eller skjul kartkilder'
            }
        });
        map.addControl(new mapLibre.NavigationControl({showZoom: false, visualizePitch: true}), 'top-right');
        return map;
    }
}
