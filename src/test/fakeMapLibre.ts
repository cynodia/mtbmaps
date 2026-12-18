import type {FilterSpecification, LayerSpecification, LngLatLike, MapOptions, PointLike} from 'maplibre-gl';

/**
 * Stands in for maplibre-gl, which needs WebGL: keeps the options, the camera, the sources and layers,
 * draws nothing. Its screen is 1000 x 1000 pixels, with north up and 10000 pixels to a degree around the
 * centre of the camera, whatever the zoom; queryRenderedFeatures gives what a test put in hits.
 */
interface Camera { center: {lng: number; lat: number}; zoom: number; pitch: number; bearing: number }
interface CameraChange { center?: LngLatLike; zoom?: number; pitch?: number; bearing?: number }
interface Event { point: {x: number; y: number}; error?: Error; sourceId?: string; originalEvent?: globalThis.Event }
type Handler = (event: Event) => void;
export interface Feature { layer: {id: string}; properties: Record<string, unknown> }

/** The maps that were made, and the error that the next one throws. Cleared by resetMapLibre(). */
export const maps: Map[] = [];
let failure: Error | null = null;
/** The picture loadImage gives, or the error it throws. */
let image: {width: number; height: number} | Error = {width: 128, height: 128};

export function resetMapLibre(): void {
    maps.length = 0;
    failure = null;
    image = {width: 128, height: 128};
}

export function failNextMap(message: string): void {
    failure = new Error(message);
}

export function failImages(message: string): void {
    image = new Error(message);
}

export const PIXELS_PER_DEGREE = 10000;
export const SCREEN = 1000;

export class Map {
    readonly camera: Camera = {center: {lng: 0, lat: 0}, zoom: 0, pitch: 0, bearing: 0};
    readonly moves: ('jump' | 'fly' | 'ease')[] = [];
    readonly controls: {control: unknown; position?: string}[] = [];
    readonly handlers: Record<string, Handler[]> = {};
    readonly data: Record<string, unknown> = {};
    readonly layers: LayerSpecification[];
    readonly filters: Record<string, FilterSpecification | null | undefined> = {};
    readonly visibility: Record<string, string> = {};
    readonly images: Record<string, unknown> = {};
    /** The bounds and options of cameraForBounds, and the options of each flyTo. */
    readonly fits: {bounds: [[number, number], [number, number]]; options: Record<string, unknown>}[] = [];
    readonly flights: Record<string, unknown>[] = [];
    readonly markers: Marker[] = [];
    /** What queryRenderedFeatures gives, and the boxes and layers it was asked for. */
    hits: Feature[] = [];
    readonly queries: {box: [PointLike, PointLike]; layers: string[]}[] = [];
    private readonly canvas = document.createElement('canvas');
    loaded = false;
    removed = false;

    constructor(readonly options: MapOptions) {
        if(failure) {
            const error = failure;
            failure = null;
            throw error;
        }
        this.move(options as CameraChange);
        const style = options.style;
        this.layers = style && typeof style !== 'string' ? [...style.layers] : [];
        maps.push(this);
    }
    /** As MapLibre: the style loads after the map has been made. */
    load(): void {
        this.loaded = true;
        this.fire('load');
    }
    move(to: CameraChange): void {
        const {center, ...rest} = to;
        if(center) {
            const [lng, lat] = center as [number, number];
            this.camera.center = {lng, lat};
        }
        for(const key of ['zoom', 'pitch', 'bearing'] as const) {
            this.camera[key] = rest[key] ?? this.camera[key];
        }
    }
    on(type: string, handler: Handler): this {
        (this.handlers[type] ??= []).push(handler);
        return this;
    }
    fire(type: string, point = {x: 0, y: 0}, originalEvent?: globalThis.Event): void {
        (this.handlers[type] ?? []).forEach((handler) => handler({point, ...(originalEvent ? {originalEvent} : {})}));
    }
    fireError(error: Error, sourceId?: string): void {
        (this.handlers.error ?? []).forEach((handler) => handler({point: {x: 0, y: 0}, error, ...(sourceId ? {sourceId} : {})}));
    }
    /** Zooms, as a user does, and tells it as MapLibre does. */
    zoomTo(zoom: number): void {
        this.camera.zoom = zoom;
        this.fire('zoom');
        this.fire('moveend');
    }
    jumpTo(to: CameraChange): this { this.moves.push('jump'); this.move(to); return this; }
    flyTo(to: CameraChange): this { this.moves.push('fly'); this.flights.push({...to}); this.move(to); return this; }
    easeTo(to: CameraChange): this { this.moves.push('ease'); this.move(to); return this; }
    remove(): void { this.removed = true; }
    /** The centre of the bounds at zoom 15, with the padding when it is absolute. */
    cameraForBounds(bounds: [[number, number], [number, number]], options: Record<string, unknown>): Record<string, unknown> {
        this.fits.push({bounds, options});
        const [[west, south], [east, north]] = bounds;
        return {center: [(west + east) / 2, (south + north) / 2], zoom: 15, bearing: options.bearing,
            ...(options.absolutePadding ? {padding: options.padding} : {})};
    }
    stop(): this { return this; }
    addControl(control: unknown, position?: string): this { this.controls.push({control, position}); return this; }
    getCenter(): Camera['center'] { return this.camera.center; }
    getZoom(): number { return this.camera.zoom; }
    getPitch(): number { return this.camera.pitch; }
    getBearing(): number { return this.camera.bearing; }
    getCanvas(): HTMLCanvasElement { return this.canvas; }
    getSource(id: string): {setData(data: unknown): void} | undefined {
        if(!this.loaded) {
            return undefined;
        }
        return {setData: (data: unknown) => { this.data[id] = data; }};
    }
    getLayer(id: string): LayerSpecification | undefined { return this.layers.find((l) => l.id === id); }
    addLayer(layer: LayerSpecification): this { this.layers.push(layer); return this; }
    setFilter(id: string, filter?: FilterSpecification | null): void { this.filters[id] = filter; }
    setLayoutProperty(id: string, name: string, value: string): void {
        if(name === 'visibility') {
            this.visibility[id] = value;
        }
    }
    async loadImage(url: string): Promise<{data: {width: number; height: number; url: string}}> {
        if(image instanceof Error) {
            throw image;
        }
        return {data: {...image, url}};
    }
    addImage(id: string, data: unknown): void { this.images[id] = data; }
    queryRenderedFeatures(box: [PointLike, PointLike], options: {layers: string[]}): Feature[] {
        this.queries.push({box, layers: options.layers});
        return this.hits.filter((f) => options.layers.includes(f.layer.id));
    }
    project(lngLat: LngLatLike): {x: number; y: number} {
        const [lng, lat] = lngLat as [number, number];
        return {
            x: SCREEN / 2 + (lng - this.camera.center.lng) * PIXELS_PER_DEGREE,
            y: SCREEN / 2 - (lat - this.camera.center.lat) * PIXELS_PER_DEGREE
        };
    }
}

export class Marker {
    readonly element: HTMLElement;
    lngLat: [number, number] | null = null;
    map: Map | null = null;

    constructor(readonly options: {element: HTMLElement; anchor?: string; offset?: PointLike}) {
        this.element = options.element;
    }
    setLngLat(lngLat: [number, number]): this { this.lngLat = lngLat; return this; }
    /** As MapLibre: a marker that is on a map already is taken off first. */
    addTo(map: Map): this {
        this.remove();
        this.map = map;
        map.markers.push(this);
        return this;
    }
    remove(): this {
        if(this.map) {
            this.map.markers.splice(this.map.markers.indexOf(this), 1);
            this.map = null;
        }
        return this;
    }
    getElement(): HTMLElement { return this.element; }
}

export class NavigationControl {
    constructor(readonly options: object) {}
}

export function setWorkerUrl(): void {}
