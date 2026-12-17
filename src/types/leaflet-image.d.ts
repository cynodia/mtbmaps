declare module 'leaflet-image' {
    import type {Map} from 'leaflet';

    /** Draws the current map view on a canvas. The package has no types of its own. */
    function leafletImage(map: Map, callback: (err: unknown, canvas: HTMLCanvasElement) => void): void;

    export = leafletImage;
}
