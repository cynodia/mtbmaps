import type {
    ExpressionSpecification,
    GeoJSONSource,
    LayerSpecification,
    Map as MapLibreMap,
    MapMouseEvent,
    Marker,
    PointLike,
    StyleSpecification
} from 'maplibre-gl';
import type {FeatureCollection} from 'geojson';
import {
    allInside,
    distanceToLine,
    isInZoomRange,
    lineToGeoJSON,
    linesToGeoJSON,
    mapLibreZoomRange,
    midpoint,
    pointToGeoJSON,
    startsToGeoJSON,
    toLeafletZoom,
    toMapLibreZoom,
    type Padding,
    type TrailLine,
    type ZoomRule
} from './Terrain3DData';
import {POSITION_ICON, type LocationMap, type LocationMove} from './LocationMap';
import type {LatLng} from './types';

export {toLeafletZoom, toMapLibreZoom};

export interface Position { lat: number; lng: number }

/** A place on the map, as the 2D map has it: the zoom is a Leaflet zoom. */
export interface MapView { center: Position; zoom: number }

export interface Bounds { south: number; west: number; north: number; east: number }

/** The star of an area, with its name, shown when zoomed out. */
export interface AreaMarker { key: string; title: string; trailCount: number; position: LatLng }

/** A point of interest of an area, such as a parking place. */
export interface PoiMarker { title: string; icon: string; position: LatLng }

export type Overlay = 'satellite' | 'heatmap';

export interface Terrain3DHandlers {
    /** A trail line, its start marker or its name was clicked or tapped. */
    onTrailClick(id: number): void;
    /** The star of an area was clicked or tapped. */
    onAreaClick(key: string): void;
    /**
     * The map stopped working: the browser took its WebGL context away and did not give it back in time.
     * Called while the map can still tell where it looked (getView); after that the map is gone, and the next show() makes a new one.
     */
    onFailure(): void;
}

const PITCH = 60;
const MAX_PITCH = 75;
const EXAGGERATION = 1.3;
/** Pixels around a click or tap that still hit a trail; Leaflet's canvas uses 12. */
const MOUSE_TOLERANCE = 12;
const TOUCH_TOLERANCE = 22;
/** As close as the camera fits a trail; the topo map has no tiles beyond Leaflet zoom 17. */
const FIT_MAX_ZOOM = toMapLibreZoom(17);
/** Points of a trail that are checked to tell whether it is in sight. */
const SIGHT_SAMPLES = 64;
/** How long a lost WebGL context may take to come back, while the page is visible, before the map gives up. */
export const RESTORE_TIMEOUT = 4000;

const START_ICON = 'data/imgs/marker_start2.png';
const START_SIZE = 20;
const AREA_ICON = 'data/imgs/marker_star.png';

const LINE_WIDTH = 5;
/** Leaflet's dashArray "14 8" in pixels; MapLibre counts dashes in line widths. */
const DASHES = [14 / LINE_WIDTH, 8 / LINE_WIDTH];
const NO_TRAIL = -1;

const zooms = (rule: ZoomRule): {minzoom?: number; maxzoom?: number} => {
    const {minZoom, maxZoom} = mapLibreZoomRange(rule);
    return {...(minZoom === undefined ? {} : {minzoom: minZoom}), ...(maxZoom === undefined ? {} : {maxzoom: maxZoom})};
};
const selected = (id: number | null): ExpressionSpecification => ['==', ['get', 'id'], id ?? NO_TRAIL];
const empty = (): FeatureCollection => ({type: 'FeatureCollection', features: []});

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
        // The Strava heatmap of 2D is left out: its tiles have no CORS header, and WebGL cannot draw them.
        satellite: {
            type: 'raster',
            tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
            tileSize: 256,
            maxzoom: 16,
            attribution: 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community'
        },
        terrain: {
            type: 'raster-dem',
            tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
            encoding: 'terrarium',
            tileSize: 256,
            maxzoom: 15,
            attribution: 'Terreng: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Terrain Tiles</a>, &copy; Kartverket'
        },
        trails: {type: 'geojson', data: empty()},
        starts: {type: 'geojson', data: empty()},
        route: {type: 'geojson', data: empty()},
        'route-step': {type: 'geojson', data: empty()},
        'route-start': {type: 'geojson', data: empty()}
    },
    layers: [
        {id: 'topo', type: 'raster', source: 'topo'},
        {id: 'satellite', type: 'raster', source: 'satellite', layout: {visibility: 'none'}},
        {
            id: 'trails', type: 'line', source: 'trails', ...zooms('trails'),
            // Roads and paths (level 0) under the trails.
            layout: {'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'level']},
            paint: {'line-color': ['get', 'color'], 'line-width': LINE_WIDTH, 'line-dasharray': DASHES}
        },
        // A suggested tour, and its current step, as Route draws them in 2D: in the layer of the trails, on top.
        {
            id: 'route', type: 'line', source: 'route', ...zooms('trails'),
            layout: {'line-join': 'round'},
            paint: {'line-color': '#000', 'line-width': 7}
        },
        {
            id: 'route-step', type: 'line', source: 'route-step', ...zooms('trails'),
            layout: {'line-join': 'round'},
            paint: {'line-color': '#f00', 'line-width': 4}
        },
        // The selected trail, whole and on top, at every zoom.
        {
            id: 'trail-selected-casing', type: 'line', source: 'trails', filter: selected(null),
            layout: {'line-cap': 'round', 'line-join': 'round'},
            paint: {'line-color': '#fff', 'line-width': LINE_WIDTH + 6}
        },
        {
            id: 'trail-selected', type: 'line', source: 'trails', filter: selected(null),
            layout: {'line-cap': 'round', 'line-join': 'round'},
            paint: {'line-color': ['get', 'color'], 'line-width': LINE_WIDTH + 1}
        }
    ],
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

function isMultiTouch(event: Event | undefined): boolean {
    return typeof TouchEvent !== 'undefined' && event instanceof TouchEvent && event.touches.length > 1;
}

function coarsePointer(): boolean {
    return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

/** Up to count points of the line, its ends included. */
function sample<T>(points: readonly T[], count: number): T[] {
    if(points.length <= count) {
        return [...points];
    }
    const step = (points.length - 1) / (count - 1);
    return Array.from({length: count}, (_, i) => points[Math.round(i * step)]);
}

/** HTML markers of one kind, on the map only at the zoom levels where 2D shows them. */
interface MarkerGroup { rule: ZoomRule; markers: Marker[]; shown: boolean }

/** A suggested tour: the whole of it, and the step that the route card shows. */
interface RouteLines { tour: LatLng[]; step: LatLng[] }

/**
 * The map in 3D: the topographic map draped over the terrain, in one element that covers the 2D map,
 * with the trails, their start markers and names, the stars of the areas, the points of interest, a suggested tour
 * and the user's position. All zoom levels that go in and out are Leaflet zoom levels. Data and state can be given
 * at any time: they are kept, and drawn once the map is there.
 */
export default class Terrain3D implements LocationMap {
    private readonly container: HTMLElement;
    private readonly handlers: Terrain3DHandlers;
    private mapLibre: typeof import('maplibre-gl') | null;
    private map: MapLibreMap | null;
    /** The style has loaded: sources and layers can be changed. */
    private ready: boolean;
    private visible: boolean;
    /** The view that was asked for last; null when hidden. */
    private wanted: MapView | null;

    private lines: Map<number, TrailLine>;
    private linesChanged: boolean;
    private areas: AreaMarker[];
    private pois: PoiMarker[];
    private markersChanged: boolean;
    private selectedId: number | null;
    private readonly overlays: Record<Overlay, boolean>;

    private readonly areaMarkers: MarkerGroup;
    private readonly poiMarkers: MarkerGroup;
    /** Names of trails near the camera, by trail id. */
    private readonly nameMarkers: Map<number, Marker>;

    private route: RouteLines;
    private routeChanged: boolean;
    private position: LatLng | null;
    private positionMarker: Marker | null;
    private readonly dragHandlers: Set<() => void>;
    /** Runs out when a lost WebGL context has not come back. */
    private restoreTimer: number | null;

    constructor(container: HTMLElement, handlers: Terrain3DHandlers) {
        this.container = container;
        this.handlers = handlers;
        this.mapLibre = null;
        this.map = null;
        this.ready = false;
        this.visible = false;
        this.wanted = null;
        this.lines = new Map();
        this.linesChanged = false;
        this.areas = [];
        this.pois = [];
        this.markersChanged = false;
        this.selectedId = null;
        this.overlays = {satellite: false, heatmap: false};
        this.areaMarkers = {rule: 'areaTitles', markers: [], shown: false};
        this.poiMarkers = {rule: 'pois', markers: [], shown: false};
        this.nameMarkers = new Map();
        this.route = {tour: [], step: []};
        this.routeChanged = false;
        this.position = null;
        this.positionMarker = null;
        this.dragHandlers = new Set();
        this.restoreTimer = null;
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

    /** The overlays of 2D that 3D can show. The heatmap cannot: its host does not allow WebGL to read its tiles (no CORS). */
    static supportsOverlay(overlay: Overlay): boolean {
        return overlay === 'satellite';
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
            this.mapLibre = mapLibre;
            this.map = this.createMap(mapLibre, tilted);
            this.updatePosition();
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

    /** True once show() has finished and until hide(). */
    isVisible(): boolean {
        return this.visible;
    }

    /** The place the camera looks at; null until the map has been shown. */
    getView(): MapView | null {
        if(!this.map) {
            return null;
        }
        const {lat, lng} = this.map.getCenter();
        return {center: {lat, lng}, zoom: toLeafletZoom(this.map.getZoom())};
    }

    /** The trails to draw; trails that have not loaded are left out by the caller (trailLines). */
    setTrails(lines: readonly TrailLine[]): void {
        this.lines = new Map(lines.map((line) => [line.id, line]));
        this.linesChanged = true;
        this.update();
    }

    setMarkers(areas: readonly AreaMarker[], pois: readonly PoiMarker[]): void {
        this.areas = [...areas];
        this.pois = [...pois];
        this.markersChanged = true;
        this.update();
    }

    /**
     * Highlights the trail, or nothing. With padding, and when the map is shown, the camera moves to the trail
     * when part of it is out of sight or behind what the padding covers (the trail panel).
     */
    selectTrail(id: number | null, padding?: Padding): void {
        this.selectedId = id;
        this.update();
        const line = id === null ? undefined : this.lines.get(id);
        if(line && padding && this.map && this.ready && this.visible && !this.inSight(line, padding)) {
            this.fit(this.boundsOf(line.coordinates), padding);
        }
    }

    /** A suggested tour, drawn as Route draws it in 2D; empty lists for none. The step is the part that the route card shows. */
    setRoute(tour: readonly LatLng[], step: readonly LatLng[]): void {
        this.route = {tour: [...tour], step: [...step]};
        this.routeChanged = true;
        this.update();
    }

    /** LocationMap: the marker of the user's position, as in 2D, at every zoom. */
    showPosition(position: LatLng): void {
        this.position = position;
        this.updatePosition();
    }

    removePosition(): void {
        this.position = null;
        this.updatePosition();
    }

    /** LocationMap: keeps the zoom, the tilt and the direction that the user chose. Does nothing while the map is not shown. */
    moveTo(position: LatLng, move: LocationMove): void {
        if(!this.map || !this.visible) {
            return;
        }
        const center: [number, number] = [position.lng, position.lat];
        if(move === 'fly') {
            this.map.flyTo({center});
        } else {
            this.map.easeTo({center});
        }
    }

    /** LocationMap: a pan of the map by the user, with a mouse or one finger; tilting and turning it are not drags. */
    onUserDrag(handler: () => void): () => void {
        const listener = () => handler(); // a set keeps a handler that is given twice once
        this.dragHandlers.add(listener);
        return () => { this.dragHandlers.delete(listener); };
    }

    /** Overlays that 3D cannot show are remembered and ignored. */
    setOverlay(overlay: Overlay, on: boolean): void {
        this.overlays[overlay] = on;
        this.update();
    }

    /** Flies to show all of the bounds in the part of the map that the padding leaves free. False when the map is not shown. */
    flyToBounds(bounds: Bounds, padding: Padding): boolean {
        if(!this.map || !this.visible) {
            return false;
        }
        this.fit(bounds, padding);
        return true;
    }

    /**
     * Flies to show the bounds in the free part of the map. fitBounds cannot be used: it places the bounds for a map
     * seen from above, and when tilted they end up lower on the screen, under a bottom sheet. Given as the padding of
     * the camera, MapLibre draws the centre in the middle of the free part, in perspective. The padding stays with the
     * camera until the next flight, so that the map does not move when the panel closes.
     */
    private fit(bounds: Bounds, padding: Padding): void {
        const map = this.map!;
        const camera = map.cameraForBounds([[bounds.west, bounds.south], [bounds.east, bounds.north]], {
            padding,
            absolutePadding: true,
            bearing: map.getBearing(),
            maxZoom: FIT_MAX_ZOOM
        });
        if(camera) {
            map.flyTo({...camera, pitch: map.getPitch()});
        }
    }

    private boundsOf(points: readonly LatLng[]): Bounds {
        const lats = points.map((p) => p.lat);
        const lngs = points.map((p) => p.lng);
        return {south: Math.min(...lats), west: Math.min(...lngs), north: Math.max(...lats), east: Math.max(...lngs)};
    }

    private inSight(line: TrailLine, padding: Padding): boolean {
        const map = this.map!;
        const points = sample(line.coordinates, SIGHT_SAMPLES).map(({lat, lng}) => map.project([lng, lat]));
        return allInside(points, this.container.clientWidth, this.container.clientHeight, padding);
    }

    /** Brings the map up to date with what it was given; does nothing until the style has loaded. */
    private update(): void {
        const map = this.map;
        if(!map || !this.ready) {
            return;
        }
        if(this.linesChanged) {
            this.linesChanged = false;
            const lines = [...this.lines.values()];
            (map.getSource('trails') as GeoJSONSource).setData(linesToGeoJSON(lines));
            (map.getSource('starts') as GeoJSONSource).setData(startsToGeoJSON(lines));
            this.nameMarkers.forEach((marker) => marker.remove());
            this.nameMarkers.clear();
            this.updateNames();
        }
        if(this.markersChanged) {
            this.markersChanged = false;
            this.makeMarkers();
        }
        if(this.routeChanged) {
            this.routeChanged = false;
            (map.getSource('route') as GeoJSONSource).setData(lineToGeoJSON(this.route.tour));
            (map.getSource('route-step') as GeoJSONSource).setData(lineToGeoJSON(this.route.step));
            (map.getSource('route-start') as GeoJSONSource).setData(pointToGeoJSON(this.route.tour[0]));
        }
        map.setFilter('trail-selected-casing', selected(this.selectedId));
        map.setFilter('trail-selected', selected(this.selectedId));
        const satellite = this.overlays.satellite;
        map.setLayoutProperty('satellite', 'visibility', satellite ? 'visible' : 'none');
        map.setLayoutProperty('topo', 'visibility', satellite ? 'none' : 'visible');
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
        map.on('load', () => {
            this.ready = true;
            this.update();
            this.showMarkersForZoom();
            this.addStartMarkers();
        });
        // MapLibre logs every error without a listener. A tile that does not load is left out quietly, as Leaflet does.
        map.on('error', (ev) => {
            if(!('sourceId' in ev)) {
                console.error('3D map: ' + ev.error);
            }
        });
        // MapLibre keeps its style when the browser takes the WebGL context away, and draws it again when the context
        // comes back. When it does not come back, the application goes back to 2D and the next show() makes a new map.
        map.on('webglcontextlost', () => this.waitForContext());
        map.on('webglcontextrestored', () => this.stopWaitingForContext());
        // For scripts/ui-check.sh: data-idle is there when everything in sight has been drawn and nothing moves.
        map.on('idle', () => { this.container.dataset.idle = ''; });
        map.on('movestart', () => { delete this.container.dataset.idle; });
        map.on('dataloading', () => { delete this.container.dataset.idle; });
        // Only a pan by the user starts a drag; flyTo and easeTo do not. Two fingers tilt, turn and zoom the map,
        // and move its centre a little while they do: that is no drag, as a pinch of the 2D map is none.
        map.on('dragstart', (ev: {originalEvent?: Event}) => {
            if(!isMultiTouch(ev.originalEvent)) {
                this.dragHandlers.forEach((handler) => handler());
            }
        });
        map.on('zoom', () => this.showMarkersForZoom());
        map.on('moveend', () => this.updateNames());
        map.on('click', (ev: MapMouseEvent) => {
            const id = this.trailAt(ev.point, coarsePointer() ? TOUCH_TOLERANCE : MOUSE_TOLERANCE);
            if(id !== null) {
                this.handlers.onTrailClick(id);
            }
        });
        map.on('mousemove', (ev: MapMouseEvent) => {
            map.getCanvas().style.cursor = this.trailAt(ev.point, MOUSE_TOLERANCE) === null ? '' : 'pointer';
        });
        return map;
    }

    private waitForContext(): void {
        this.stopWaitingForContext();
        this.restoreTimer = setTimeout(() => {
            this.restoreTimer = null;
            if(document.hidden) {
                this.waitForContext(); // a browser gives contexts back to pages that are seen
                return;
            }
            this.handlers.onFailure();
            this.destroy();
        }, RESTORE_TIMEOUT);
    }

    private stopWaitingForContext(): void {
        if(this.restoreTimer !== null) {
            clearTimeout(this.restoreTimer);
            this.restoreTimer = null;
        }
    }

    /** Removes the map; what it was given is kept, and drawn again by the next map. */
    private destroy(): void {
        this.stopWaitingForContext();
        const map = this.map;
        if(!map) {
            return;
        }
        this.hide();
        this.map = null;
        this.ready = false;
        this.linesChanged = true;
        this.markersChanged = true;
        this.routeChanged = true;
        this.nameMarkers.clear();
        this.positionMarker = null;
        for(const group of [this.areaMarkers, this.poiMarkers]) {
            group.markers = [];
            group.shown = false;
        }
        delete this.container.dataset.idle;
        try {
            map.remove();
        } catch(e) {
            console.error('Could not remove the 3D map: ' + e);
        }
    }

    /** The marker of the user's position follows this.position; it is made once there is a map. */
    private updatePosition(): void {
        const map = this.map;
        const mapLibre = this.mapLibre;
        if(!map || !mapLibre) {
            return;
        }
        if(!this.position) {
            this.positionMarker?.remove();
            return;
        }
        if(!this.positionMarker) {
            const icon = document.createElement('img');
            icon.className = 'map3d-you';
            icon.src = POSITION_ICON;
            icon.alt = '';
            this.positionMarker = new mapLibre.Marker({element: icon, anchor: 'bottom'});
        }
        this.positionMarker.setLngLat([this.position.lng, this.position.lat]).addTo(map);
    }

    /** The start marker of 2D, as a symbol on the terrain; drawn once its picture has loaded. */
    private async addStartMarkers(): Promise<void> {
        const map = this.map!;
        try {
            const {data} = await map.loadImage(START_ICON);
            if(map !== this.map) {
                return; // removed meanwhile
            }
            map.addImage('trail-start', data);
            map.addLayer({
                id: 'trail-starts', type: 'symbol', source: 'starts', ...zooms('starts'),
                layout: {
                    'icon-image': 'trail-start',
                    'icon-size': START_SIZE / data.width,
                    'icon-allow-overlap': true,
                    'icon-ignore-placement': true
                }
            } satisfies LayerSpecification);
            // The start of a tour, which 2D marks as it marks the start of a trail.
            map.addLayer({
                id: 'route-start', type: 'symbol', source: 'route-start', ...zooms('starts'),
                layout: {
                    'icon-image': 'trail-start',
                    'icon-size': START_SIZE / data.width,
                    'icon-allow-overlap': true,
                    'icon-ignore-placement': true
                }
            } satisfies LayerSpecification);
        } catch(e) {
            console.error('Could not load the start marker of the 3D map: ' + e);
        }
    }

    /** The clickable trail at a point: a start marker first, then the nearest line. */
    private trailAt(point: {x: number; y: number}, tolerance: number): number | null {
        const map = this.map;
        if(!map || !this.ready) {
            return null;
        }
        const box: [PointLike, PointLike] = [[point.x - tolerance, point.y - tolerance], [point.x + tolerance, point.y + tolerance]];
        const layers = ['trail-starts', 'trails'].filter((id) => map.getLayer(id));
        const hits = map.queryRenderedFeatures(box, {layers}).filter((f) => f.properties.clickable === true);
        const start = hits.find((f) => f.layer.id === 'trail-starts');
        if(start) {
            return Number(start.properties.id);
        }
        let nearest: number | null = null;
        let distance = Infinity;
        for(const id of new Set(hits.map((f) => Number(f.properties.id)))) {
            const line = this.lines.get(id);
            if(line) {
                const d = distanceToLine(point, line.coordinates.map(({lat, lng}) => map.project([lng, lat])));
                if(d < distance) {
                    distance = d;
                    nearest = id;
                }
            }
        }
        return nearest;
    }

    private makeMarkers(): void {
        const mapLibre = this.mapLibre!;
        for(const group of [this.areaMarkers, this.poiMarkers]) {
            group.markers.forEach((marker) => marker.remove());
            group.markers = [];
            group.shown = false;
        }
        this.areaMarkers.markers = this.areas.map((area) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'map3d-area';
            const icon = document.createElement('img');
            icon.src = AREA_ICON;
            icon.alt = '';
            const label = document.createElement('span');
            label.className = 'map3d-label map3d-label--area';
            label.append(area.title, document.createElement('br'), area.trailCount + ' stier');
            button.append(icon, label);
            button.addEventListener('click', (ev) => {
                ev.stopPropagation();
                this.handlers.onAreaClick(area.key);
            });
            return new mapLibre.Marker({element: button, anchor: 'top', offset: [0, -30]})
                .setLngLat([area.position.lng, area.position.lat]);
        });
        this.poiMarkers.markers = this.pois.map((poi) => {
            const icon = document.createElement('img');
            icon.className = 'map3d-poi';
            icon.src = poi.icon;
            icon.alt = poi.title;
            icon.title = poi.title;
            return new mapLibre.Marker({element: icon, anchor: 'bottom'}).setLngLat([poi.position.lng, poi.position.lat]);
        });
        this.showMarkersForZoom();
    }

    /** Puts each group of markers on the map at the zoom levels where 2D shows it, and takes it off at the others. */
    private showMarkersForZoom(): void {
        const map = this.map;
        if(!map || !this.ready) {
            return;
        }
        const zoom = map.getZoom();
        for(const group of [this.areaMarkers, this.poiMarkers]) {
            const show = isInZoomRange(mapLibreZoomRange(group.rule), zoom);
            if(show !== group.shown) {
                group.shown = show;
                group.markers.forEach((marker) => show ? marker.addTo(map) : marker.remove());
            }
        }
        if(!isInZoomRange(mapLibreZoomRange('trailNames'), zoom) && this.nameMarkers.size > 0) {
            this.nameMarkers.forEach((marker) => marker.remove());
            this.nameMarkers.clear();
        }
    }

    /**
     * The names of the trails, as 2D shows them from zoom 15. Only names that are in sight are on the map:
     * each HTML marker is moved on every frame.
     */
    private updateNames(): void {
        const map = this.map;
        const mapLibre = this.mapLibre;
        if(!map || !mapLibre || !this.ready || !isInZoomRange(mapLibreZoomRange('trailNames'), map.getZoom())) {
            return;
        }
        const width = this.container.clientWidth;
        const height = this.container.clientHeight;
        const margin = 50;
        for(const line of this.lines.values()) {
            if(line.title === null) {
                continue;
            }
            const at = midpoint(line.coordinates);
            const {x, y} = map.project([at.lng, at.lat]);
            const inSight = x >= -margin && x <= width + margin && y >= -margin && y <= height + margin;
            const marker = this.nameMarkers.get(line.id);
            if(inSight && !marker) {
                const label = document.createElement('button');
                label.type = 'button';
                label.className = 'map3d-label map3d-label--trail';
                label.textContent = line.title;
                const id = line.id;
                label.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    this.handlers.onTrailClick(id);
                });
                this.nameMarkers.set(id, new mapLibre.Marker({element: label}).setLngLat([at.lng, at.lat]).addTo(map));
            } else if(!inSight && marker) {
                marker.remove();
                this.nameMarkers.delete(line.id);
            }
        }
    }
}
