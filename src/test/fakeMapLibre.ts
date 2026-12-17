import type {LngLatLike, MapOptions} from 'maplibre-gl';

/** Stands in for maplibre-gl, which needs WebGL: keeps the options and the camera, draws nothing. */
interface Camera { center: {lng: number; lat: number}; zoom: number; pitch: number; bearing: number }
interface CameraChange { center?: LngLatLike; zoom?: number; pitch?: number; bearing?: number }

/** The maps that were made, and the error that the next one throws. Cleared by resetMapLibre(). */
export const maps: Map[] = [];
let failure: Error | null = null;

export function resetMapLibre(): void {
    maps.length = 0;
    failure = null;
}

export function failNextMap(message: string): void {
    failure = new Error(message);
}

export class Map {
    readonly camera: Camera = {center: {lng: 0, lat: 0}, zoom: 0, pitch: 0, bearing: 0};
    readonly moves: ('jump' | 'fly')[] = [];
    readonly controls: {control: unknown; position?: string}[] = [];

    constructor(readonly options: MapOptions) {
        if(failure) {
            const error = failure;
            failure = null;
            throw error;
        }
        this.move(options as CameraChange);
        maps.push(this);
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
    jumpTo(to: CameraChange): this { this.moves.push('jump'); this.move(to); return this; }
    flyTo(to: CameraChange): this { this.moves.push('fly'); this.move(to); return this; }
    stop(): this { return this; }
    addControl(control: unknown, position?: string): this { this.controls.push({control, position}); return this; }
    getCenter(): Camera['center'] { return this.camera.center; }
    getZoom(): number { return this.camera.zoom; }
}

export class NavigationControl {
    constructor(readonly options: object) {}
}

export function setWorkerUrl(): void {}
