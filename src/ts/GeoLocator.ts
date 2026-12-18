import type {LocationMap} from './LocationMap';
import type Trail from './Trail';
import type {LatLng} from './types';

export type GeoLocatorState = 'off' | 'following' | 'tracking';

const POSITION_OPTIONS: PositionOptions = {enableHighAccuracy: true, timeout: 15000, maximumAge: 5000};

/** What GeoLocator needs of the application: messages and the nearest trail. */
export interface LocatorHost {
    showInfo(message: string, timeout?: number): void;
    getClosestTrailStart(lat: number, lng: number): Trail | null;
    setClosestTrail(trail: Trail | null): void;
}

/**
 * Location tracking state machine, driven by taps on the location button.
 *   off        - no watch, marker (if any) stays where it was
 *   following  - marker and map follow every fix
 *   tracking   - marker follows every fix, the map does not (user dragged it)
 * It works on one map at a time, the 2D or the 3D one (setMap); the state and the marker go along to the other map.
 */
export default class GeoLocator {
    private readonly app: LocatorHost;
    private readonly onStateChange: ((state: GeoLocatorState) => void) | null;
    private _state: GeoLocatorState;
    private watchId: number | null;
    private lastData: LatLng | null;
    private map: LocationMap | null;
    private stopDragListener: (() => void) | null;
    /** The marker is on the map: from the first fix on, also after switching off. */
    private markerShown: boolean;
    private awaitingFirstFix: boolean;
    private errorShown: boolean;
    private visibilityListenerAdded: boolean;

    constructor(app: LocatorHost, onStateChange?: (state: GeoLocatorState) => void) {
        this.app = app;
        this.onStateChange = onStateChange || null;
        this._state = 'off';
        this.watchId = null;
        this.lastData = null;
        this.map = null;
        this.stopDragListener = null;
        this.markerShown = false;
        this.awaitingFirstFix = false;
        this.errorShown = false;
        this.visibilityListenerAdded = false;
    }

    get state(): GeoLocatorState {
        return this._state;
    }

    /** The map that is shown. The marker moves over to it; a drag of the user on it moves following to tracking. */
    setMap(map: LocationMap): void {
        if (map === this.map) {
            return;
        }
        if (this.stopDragListener) {
            this.stopDragListener();
        }
        if (this.map && this.markerShown) {
            this.map.removePosition();
        }
        this.map = map;
        this.stopDragListener = map.onUserDrag(() => {
            if (this._state === 'following') {
                this.setState('tracking');
            }
        });
        if (this.markerShown && this.lastData) {
            map.showPosition(this.lastData);
        }
    }

    private setState(state: GeoLocatorState): void {
        if (this._state === state) {
            return;
        }
        this._state = state;
        if (this.onStateChange) {
            this.onStateChange(state);
        }
    }

    toggle(): void {
        if (this._state === 'off') {
            if (!navigator.geolocation) {
                this.app.showInfo("Posisjondata ikke tigjengelig!", 6);
                return;
            }
            this.registerListeners();
            this.awaitingFirstFix = true;
            this.errorShown = false;
            this.app.showInfo("Henter din posisjon...", 10);
            this.setState('following');
            this.startWatch();
        } else if (this._state === 'tracking') {
            this.setState('following');
            if (this.lastData) {
                this.map?.moveTo(this.lastData, 'pan');
            }
        } else {
            this.stopWatch();
            this.setState('off');
        }
    }

    private registerListeners(): void {
        if (!this.visibilityListenerAdded) {
            this.visibilityListenerAdded = true;
            document.addEventListener('visibilitychange', () => {
                if (this._state === 'off') {
                    return;
                }
                if (document.hidden) {
                    this.clearWatch();
                } else if (this.watchId === null) {
                    this.startWatch();
                }
            });
        }
    }

    private startWatch(): void {
        this.clearWatch();
        this.watchId = navigator.geolocation.watchPosition(
            this.updatePosition.bind(this), this.geolocationFail.bind(this), POSITION_OPTIONS);
    }

    private clearWatch(): void {
        if (this.watchId !== null) {
            navigator.geolocation.clearWatch(this.watchId);
            this.watchId = null;
        }
    }

    private stopWatch(): void {
        this.clearWatch();
    }

    private geolocationFail(error: GeolocationPositionError): void {
        if (this._state === 'off') {
            return;
        }
        if (error.code === error.PERMISSION_DENIED) {
            this.stopWatch();
            this.setState('off');
            this.app.showInfo("Brukeren avslo forespørsel om posisjon.");
            return;
        }
        if (this.errorShown) {
            return;
        }
        this.errorShown = true;
        switch(error.code) {
            case error.POSITION_UNAVAILABLE:
                this.app.showInfo("Posisjonsinformasjon ikke tilgjengelig.");
                break;
            case error.TIMEOUT:
                this.app.showInfo("Tidsavbrudd i forspørsel om posisjon.");
                break;
            default:
                this.app.showInfo("Posisjonsforespørsel: ukjent feil.");
                break;
        }
    }

    private showClosestTrailInfo(latitude: number, longitude: number, message: string): void {
        const closestTrail = this.app.getClosestTrailStart(latitude, longitude);
        const nearestName = closestTrail ? closestTrail.getTitle() : "ukjent";

        this.app.showInfo(message + "<hr>Nærmeste sti: <b>" + nearestName + "</b><br>Klikk her for å åpne.", 6);
        this.app.setClosestTrail(closestTrail); // after showInfo, which forgets the previous one
    }

    private updatePosition(pos: GeolocationPosition): void {
        if (this._state === 'off') {
            return; // late callback after switching off
        }
        const {latitude, longitude} = pos.coords;
        const firstFix = this.awaitingFirstFix;
        this.awaitingFirstFix = false;
        this.lastData = {lat: latitude, lng: longitude};
        const map = this.map;
        this.markerShown = true;
        map?.showPosition(this.lastData);

        if (firstFix) {
            this.showClosestTrailInfo(latitude, longitude, "Posisjon funnet");
        }

        if (this._state === 'following') {
            map?.moveTo(this.lastData, firstFix ? 'fly' : 'pan');
        }
    }
}
