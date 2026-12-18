import L from 'leaflet';
import {createMarkerIcon} from './MapDataUtils';
import type {LatLng} from './types';

/** How the map moves to a position: a flight for the first fix, a short pan after that. */
export type LocationMove = 'fly' | 'pan';

/**
 * What GeoLocator needs of a map: the marker of the user's position, moving the map there, and hearing of a drag
 * by the user. The 2D map (LeafletLocationMap) and the 3D map (Terrain3D) both have it, and the application
 * gives GeoLocator the one that is shown.
 */
export interface LocationMap {
    /** Puts the marker at the position, or moves it there; puts it back if it was taken off the map. */
    showPosition(position: LatLng): void;
    removePosition(): void;
    /** Moves the map so that the position is in the middle; zoom, and in 3D tilt and direction, stay as they are. */
    moveTo(position: LatLng, move: LocationMove): void;
    /** The handler is called when the user starts to drag the map, never for a move of the program's own. Gives the function that stops it. */
    onUserDrag(handler: () => void): () => void;
}

export const POSITION_ICON = 'data/imgs/marker_you.png';

/** The 2D map. */
export class LeafletLocationMap implements LocationMap {
    private readonly map: L.Map;
    private marker: L.Marker | null;

    constructor(map: L.Map) {
        this.map = map;
        this.marker = null;
    }

    showPosition(position: LatLng): void {
        if(this.marker) {
            this.marker.setLatLng(position);
        } else {
            this.marker = L.marker(position, {icon: createMarkerIcon(POSITION_ICON, [40, 40], [20, 40])});
        }
        if(!this.map.hasLayer(this.marker)) {
            this.marker.addTo(this.map);
        }
    }

    removePosition(): void {
        if(this.marker) {
            this.map.removeLayer(this.marker);
        }
    }

    moveTo(position: LatLng, move: LocationMove): void {
        if(move === 'fly') {
            this.map.flyTo(position);
        } else {
            this.map.panTo(position);
        }
    }

    onUserDrag(handler: () => void): () => void {
        // dragstart fires for drags of the user only, not for panTo or flyTo.
        const listener = () => handler();
        this.map.on('dragstart', listener);
        return () => { this.map.off('dragstart', listener); };
    }
}
