import 'leaflet';

/** Parts of the Leaflet API the app uses that @types/leaflet does not cover. */
declare module 'leaflet' {
    interface Layer {
        /** Leaflet also accepts a layer group here, as addTo does. */
        removeFrom(map: Map | LayerGroup): this;
    }

    interface TileLayerOptions {
        /** Fills {zoom} in the URL template of the heatmap layer. */
        zoom?: number;
    }

    namespace Control {
        /** The app's own controls, defined in MtbMapApplication.addUIOverlays(). */
        let MtbMapsInfo: new (options?: ControlOptions) => Control;
        let MtbMapsMenu: new (options?: ControlOptions) => Control;
    }
}
