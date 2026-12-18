import type {IControl, Map as MapLibreMap} from 'maplibre-gl';

/** Degrees the map turns for each pixel the compass is dragged sideways. Negative turns the other way. */
const BEARING_PER_PIXEL = 0.8;
/** Degrees the map tilts for each pixel the compass is dragged down. Negative: dragging up tilts it more. */
const PITCH_PER_PIXEL = -0.5;
/** A press that moves less than this many pixels is a click. */
const CLICK_TOLERANCE = 3;

const TITLE = 'Dra for å rotere og vippe kartet, klikk for å vende mot nord';

/**
 * How far the camera turns and tilts for a drag of the compass, in degrees. Dragging to the right moves what is in
 * front of the camera to the right, whatever part of the compass is held; dragging up tilts the map more, towards
 * the horizon, and dragging down brings it back towards straight above.
 */
export function compassDrag(dx: number, dy: number): {bearing: number; pitch: number} {
    return {bearing: dx * BEARING_PER_PIXEL, pitch: dy * PITCH_PER_PIXEL};
}

/**
 * The compass of the 3D map: drag it to turn and tilt the map, click it to face north from straight above. It has
 * the markup and classes of the compass of MapLibre's NavigationControl, so it looks the same, and exists because
 * the directions of that one cannot be chosen.
 */
export default class Compass3D implements IControl {

    private map: MapLibreMap | null = null;
    private readonly container: HTMLElement;
    private readonly button: HTMLButtonElement;
    private readonly icon: HTMLElement;
    private last: {x: number; y: number} | null = null;
    private travelled = 0;
    private dragged = false;

    constructor() {
        this.container = document.createElement('div');
        this.container.className = 'maplibregl-ctrl maplibregl-ctrl-group';
        this.container.addEventListener('contextmenu', (e) => e.preventDefault());

        this.button = document.createElement('button');
        this.button.type = 'button';
        this.button.className = 'maplibregl-ctrl-compass';
        this.button.title = TITLE;
        this.button.setAttribute('aria-label', TITLE);
        this.container.appendChild(this.button);

        this.icon = document.createElement('span');
        this.icon.className = 'maplibregl-ctrl-icon';
        this.icon.setAttribute('aria-hidden', 'true');
        this.button.appendChild(this.icon);

        this.button.addEventListener('pointerdown', this.onPointerDown);
        this.button.addEventListener('pointermove', this.onPointerMove);
        this.button.addEventListener('pointerup', this.onPointerEnd);
        this.button.addEventListener('pointercancel', this.onPointerEnd);
        this.button.addEventListener('click', this.onClick);
    }

    onAdd(map: MapLibreMap): HTMLElement {
        this.map = map;
        map.on('rotate', this.showCamera);
        map.on('pitch', this.showCamera);
        this.showCamera();
        return this.container;
    }

    onRemove(): void {
        this.map?.off('rotate', this.showCamera);
        this.map?.off('pitch', this.showCamera);
        this.map = null;
        this.last = null;
        this.container.remove();
    }

    /** Turns and flattens the needle with the camera, as MapLibre's compass does with visualizePitch. */
    private readonly showCamera = (): void => {
        if(!this.map) {
            return;
        }
        const pitch = this.map.getPitch();
        const scale = 1 / Math.pow(Math.cos(pitch * Math.PI / 180), 0.5);
        this.icon.style.transform = `scale(${scale}) rotateX(${pitch}deg) rotateZ(${-this.map.getBearing()}deg)`;
    };

    private readonly onPointerDown = (e: PointerEvent): void => {
        if(e.button !== 0) {
            return;
        }
        this.last = {x: e.clientX, y: e.clientY};
        this.travelled = 0;
        this.dragged = false;
        // Keeps the drag going outside the button. A pointer that is no longer down cannot be captured.
        try {
            this.button.setPointerCapture(e.pointerId);
        } catch {
            // The drag then works for as long as the pointer is over the button
        }
    };

    private readonly onPointerMove = (e: PointerEvent): void => {
        if(!this.last || !this.map) {
            return;
        }
        const dx = e.clientX - this.last.x;
        const dy = e.clientY - this.last.y;
        this.travelled += Math.hypot(dx, dy);
        if(!this.dragged && this.travelled < CLICK_TOLERANCE) {
            return;
        }
        this.dragged = true;
        this.last = {x: e.clientX, y: e.clientY};
        const turn = compassDrag(dx, dy);
        if(turn.bearing) {
            this.map.setBearing(this.map.getBearing() + turn.bearing);
        }
        if(turn.pitch) {
            this.map.setPitch(this.map.getPitch() + turn.pitch);
        }
        e.preventDefault();
    };

    private readonly onPointerEnd = (): void => {
        this.last = null;
    };

    /** A drag ends with a click on the button too: only a press that did not move resets the camera. */
    private readonly onClick = (e: MouseEvent): void => {
        if(this.dragged) {
            this.dragged = false;
            return;
        }
        this.map?.resetNorthPitch({}, {originalEvent: e});
    };
}
