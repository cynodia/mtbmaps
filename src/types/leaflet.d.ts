import 'leaflet';

/** Parts of the Leaflet API the app uses that @types/leaflet does not cover. */
declare module 'leaflet' {
    interface Layer {
        /** Leaflet also accepts a layer group here, as addTo does. */
        removeFrom(map: Map | LayerGroup): this;
    }
}
