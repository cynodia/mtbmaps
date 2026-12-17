import L from 'leaflet';

/** Stands in for L.Map where only its layers and its position matter. Draws nothing. */
export default class FakeMap extends L.Evented {
    readonly layers = new Set<L.Layer>();
    center: L.LatLng | null = null;
    /** How the map last moved. */
    lastMove: 'pan' | 'fly' | null = null;

    /** The same object, for parameters typed as a real map. */
    asMap(): L.Map {
        return this as unknown as L.Map;
    }

    addLayer(layer: L.Layer): this {
        this.layers.add(layer);
        return this;
    }

    removeLayer(layer: L.Layer): this {
        this.layers.delete(layer);
        return this;
    }

    hasLayer(layer: L.Layer): boolean {
        return this.layers.has(layer);
    }

    panTo(center: L.LatLngExpression): this {
        this.center = L.latLng(center);
        this.lastMove = 'pan';
        return this;
    }

    flyTo(center: L.LatLngExpression): this {
        this.center = L.latLng(center);
        this.lastMove = 'fly';
        return this;
    }
}
