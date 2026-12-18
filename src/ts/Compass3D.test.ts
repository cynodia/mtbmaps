import {beforeEach, describe, expect, it} from 'vitest';
import type {Map as MapLibreMap} from 'maplibre-gl';
import Compass3D, {compassDrag} from './Compass3D';

class StubMap {
    bearing = 0;
    pitch = 60;
    resets = 0;
    handlers = new Map<string, Array<() => void>>();
    on(type: string, handler: () => void): this {
        this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
        return this;
    }
    off(type: string, handler: () => void): this {
        this.handlers.set(type, (this.handlers.get(type) ?? []).filter((h) => h !== handler));
        return this;
    }
    fire(type: string): void { (this.handlers.get(type) ?? []).forEach((h) => h()); }
    getBearing(): number { return this.bearing; }
    getPitch(): number { return this.pitch; }
    setBearing(bearing: number): this { this.bearing = bearing; this.fire('rotate'); return this; }
    // As MapLibre: the pitch stays between straight down and the most the map allows
    setPitch(pitch: number): this { this.pitch = Math.min(75, Math.max(0, pitch)); this.fire('pitch'); return this; }
    resetNorthPitch(): this { this.resets++; this.bearing = 0; this.pitch = 0; this.fire('rotate'); return this; }
}

function pointer(type: string, x: number, y: number, button = 0): PointerEvent {
    return new MouseEvent(type, {clientX: x, clientY: y, button, bubbles: true, cancelable: true}) as PointerEvent;
}

describe('compassDrag', () => {
    it('gives a larger bearing to the right and more tilt upwards', () => {
        expect(compassDrag(10, -10)).toEqual({bearing: 8, pitch: 5});
        expect(compassDrag(20, -4)).toEqual({bearing: 16, pitch: 2});
        expect(compassDrag(-10, 10)).toEqual({bearing: -8, pitch: -5});
    });
});

describe('Compass3D', () => {
    let map: StubMap;
    let compass: Compass3D;
    let button: HTMLButtonElement;
    let icon: HTMLElement;

    beforeEach(() => {
        map = new StubMap();
        compass = new Compass3D();
        const el = compass.onAdd(map as unknown as MapLibreMap);
        document.body.replaceChildren(el);
        button = el.querySelector('button')!;
        icon = el.querySelector('.maplibregl-ctrl-icon')!;
    });

    it('looks like the compass of MapLibre and says in Norwegian what it does', () => {
        expect(button.className).toBe('maplibregl-ctrl-compass');
        expect(button.parentElement!.className).toBe('maplibregl-ctrl maplibregl-ctrl-group');
        expect(button.title).toBe('Dra for å rotere og vippe kartet, klikk for å vende mot nord');
        expect(button.getAttribute('aria-label')).toBe(button.title);
    });

    it('tilts more when dragged up and less when dragged down', () => {
        button.dispatchEvent(pointer('pointerdown', 100, 100));
        button.dispatchEvent(pointer('pointermove', 100, 80));
        expect(map.pitch).toBe(70);
        button.dispatchEvent(pointer('pointermove', 100, 120));
        expect(map.pitch).toBe(50);
        expect(map.bearing).toBe(0);
    });

    it('turns to a larger bearing when dragged right and a smaller when dragged left', () => {
        button.dispatchEvent(pointer('pointerdown', 100, 100));
        button.dispatchEvent(pointer('pointermove', 110, 100));
        expect(map.bearing).toBe(8);
        button.dispatchEvent(pointer('pointermove', 90, 100));
        expect(map.bearing).toBe(-8);
        expect(map.pitch).toBe(60);
    });

    it('stops at the limits of the tilt', () => {
        button.dispatchEvent(pointer('pointerdown', 100, 100));
        button.dispatchEvent(pointer('pointermove', 100, -300));
        expect(map.pitch).toBe(75);
        button.dispatchEvent(pointer('pointermove', 100, 500));
        expect(map.pitch).toBe(0);
    });

    it('faces north from above on a click', () => {
        map.bearing = 40;
        button.click();
        expect(map.resets).toBe(1);
        expect([map.bearing, map.pitch]).toEqual([0, 0]);
    });

    it('does not reset the camera on the click that ends a drag, but does on the next click', () => {
        button.dispatchEvent(pointer('pointerdown', 100, 100));
        button.dispatchEvent(pointer('pointermove', 130, 100));
        button.dispatchEvent(pointer('pointerup', 130, 100));
        button.click();
        expect(map.resets).toBe(0);
        expect(map.bearing).toBe(24);

        button.click();
        expect(map.resets).toBe(1);
    });

    it('takes a press that barely moves as a click', () => {
        button.dispatchEvent(pointer('pointerdown', 100, 100));
        button.dispatchEvent(pointer('pointermove', 101, 101));
        button.dispatchEvent(pointer('pointerup', 101, 101));
        button.click();
        expect(map.bearing).toBe(0);
        expect(map.resets).toBe(1);
    });

    it('does nothing when moved over without a press, after release, or for another mouse button', () => {
        button.dispatchEvent(pointer('pointermove', 150, 150));
        button.dispatchEvent(pointer('pointerdown', 100, 100, 2));
        button.dispatchEvent(pointer('pointermove', 150, 150));
        button.dispatchEvent(pointer('pointerdown', 100, 100));
        button.dispatchEvent(pointer('pointerup', 100, 100));
        button.dispatchEvent(pointer('pointermove', 150, 150));
        expect([map.bearing, map.pitch]).toEqual([0, 60]);
    });

    it('shows the direction and tilt of the camera on the needle', () => {
        expect(icon.style.transform).toContain('rotateX(60deg) rotateZ(0deg)');
        map.setBearing(90);
        expect(icon.style.transform).toContain('rotateX(60deg) rotateZ(-90deg)');
    });

    it('lets go of the map when removed', () => {
        compass.onRemove();
        expect(document.body.contains(button)).toBe(false);
        expect([...map.handlers.values()].flat()).toEqual([]);
    });
});
