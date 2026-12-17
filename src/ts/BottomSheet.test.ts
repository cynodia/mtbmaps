import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import BottomSheet from './BottomSheet';

const VIEWPORT = 1000;

let el: HTMLElement;
let handle: HTMLElement;
let snaps: number[];
let sheet: BottomSheet;

const height = () => Number(el.style.getPropertyValue('--sheet-height'));
const dragging = () => el.classList.contains('is-dragging');

function pointer(type: string, clientY: number, init: PointerEventInit = {}): void {
    handle.dispatchEvent(new PointerEvent(type, {pointerId: 1, pointerType: 'touch', clientY, ...init}));
}

/** Drags the handle by a number of pixels; positive is upwards. */
function drag(up: number): void {
    pointer('pointerdown', 500);
    pointer('pointermove', 500 - up);
    pointer('pointerup', 500 - up);
}

function tap(): void {
    pointer('pointerdown', 500);
    pointer('pointerup', 500);
    handle.click(); // browsers send a click after the pointer events
}

function transition(property: string, duration: string): void {
    el.style.transitionProperty = property;
    el.style.transitionDuration = duration;
}

function transitionEnd(target: HTMLElement, propertyName: string): void {
    target.dispatchEvent(new TransitionEvent('transitionend', {propertyName, bubbles: true}));
}

function resizeTo(innerHeight: number, type = 'resize'): void {
    vi.stubGlobal('innerHeight', innerHeight);
    window.dispatchEvent(new Event(type));
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('innerHeight', VIEWPORT);
    document.body.innerHTML = '<aside><button></button><p></p></aside>';
    el = document.querySelector('aside')!;
    handle = document.querySelector('button')!;
    handle.setPointerCapture = () => {}; // jsdom only accepts pointers it knows are down
    snaps = [];
    sheet = new BottomSheet(el, {handle, snapPoints: [0.3, 0.6, 1], onSnap: (index) => snaps.push(index)});
});

afterEach(() => {
    sheet.close(); // the window listeners stay; a closed sheet ignores them
    vi.useRealTimers();
});

describe('open and close', () => {
    it('opens at the lowest snap point without animating or reporting a snap', () => {
        transition('height', '300ms');
        sheet.open();
        expect(height()).toBe(300);
        expect(sheet.snapIndex).toBe(0);
        expect(dragging()).toBe(false);
        vi.runAllTimers();
        expect(snaps).toEqual([]);
    });

    it.each([[1, 1, 600], [7, 2, 1000], [-3, 0, 300]])('open(%i) uses snap point %i', (index, used, px) => {
        sheet.open(index);
        expect(sheet.snapIndex).toBe(used);
        expect(height()).toBe(px);
    });

    it('ignores the handle while closed', () => {
        tap();
        handle.click();
        drag(200);
        expect(snaps).toEqual([]);
        expect(el.style.getPropertyValue('--sheet-height')).toBe('');
    });

    it('drops a drag in progress when it is closed', () => {
        sheet.open();
        pointer('pointerdown', 500);
        pointer('pointermove', 400);
        expect(dragging()).toBe(true);
        sheet.close();
        expect(dragging()).toBe(false);
        pointer('pointermove', 300);
        pointer('pointerup', 300);
        expect(height()).toBe(400);
        expect(snaps).toEqual([]);
    });

    it('works without an onSnap callback', () => {
        const silent = new BottomSheet(el, {handle, snapPoints: [0.5, 1]});
        silent.open();
        silent.snapTo(1);
        expect(silent.snapIndex).toBe(1);
        silent.close();
    });
});

describe('dragging', () => {
    it('follows the pointer, marked as dragging, up to the highest snap point', () => {
        sheet.open(1);
        pointer('pointerdown', 500);
        pointer('pointermove', 450);
        expect(height()).toBe(650);
        expect(dragging()).toBe(true);
        pointer('pointermove', -400);
        expect(height()).toBe(1000);
        pointer('pointermove', 2000);
        expect(height()).toBe(0);
    });

    it.each([
        [100, 0, 300], // 400 px
        [160, 1, 600], // 460 px
        [490, 1, 600], // 790 px
        [510, 2, 1000] // 810 px
    ])('snaps to the nearest point after a drag of %i px', (up, index, px) => {
        sheet.open(0);
        drag(up);
        expect(sheet.snapIndex).toBe(index);
        expect(height()).toBe(px);
        expect(snaps).toEqual([index]);
        expect(dragging()).toBe(false);
    });

    it('goes back to the lowest point after a short drag below it', () => {
        sheet.open(0);
        drag(-240); // closes below 300 - 250 = 50 px
        expect(height()).toBe(300);
        expect(snaps).toEqual([0]);
    });

    it('closes and reports -1 after a drag far below the lowest point', () => {
        sheet.open(0);
        drag(-260);
        expect(snaps).toEqual([-1]);
        expect(dragging()).toBe(false);
        drag(400);
        expect(snaps).toEqual([-1]);
    });

    it('does not count the click after a drag as a tap', () => {
        sheet.open(0);
        drag(300);
        handle.click();
        expect(sheet.snapIndex).toBe(1);
        expect(snaps).toEqual([1]);
    });

    it('ignores other pointers during a drag', () => {
        sheet.open(0);
        pointer('pointerdown', 500);
        pointer('pointermove', 100, {pointerId: 2});
        pointer('pointerup', 100, {pointerId: 2});
        pointer('pointercancel', 100, {pointerId: 2});
        expect(height()).toBe(300);
        pointer('pointermove', 400);
        expect(height()).toBe(400);
    });

    it('returns to the snap point it came from when the drag is cancelled', () => {
        sheet.open(1);
        pointer('pointerdown', 500);
        pointer('pointermove', 150);
        pointer('pointercancel', 150);
        expect(sheet.snapIndex).toBe(1);
        expect(height()).toBe(600);
        expect(dragging()).toBe(false);
    });

    it('ignores mouse buttons other than the first', () => {
        sheet.open(0);
        pointer('pointerdown', 500, {pointerType: 'mouse', button: 2});
        pointer('pointermove', 300, {pointerType: 'mouse'});
        expect(height()).toBe(300);
        pointer('pointerdown', 500, {pointerType: 'mouse', button: 0});
        pointer('pointermove', 300, {pointerType: 'mouse'});
        expect(height()).toBe(500);
    });
});

describe('tapping', () => {
    it('cycles through the snap points, one step per tap', () => {
        sheet.open(0);
        tap();
        tap();
        tap();
        expect(snaps).toEqual([1, 2, 0]);
    });

    it('counts a movement below 6 px as a tap', () => {
        sheet.open(0);
        drag(5);
        expect(snaps).toEqual([1]);
        expect(height()).toBe(600);
    });

    it('cycles on a click without pointer events (keyboard)', () => {
        sheet.open(0);
        handle.click();
        handle.click();
        expect(snaps).toEqual([1, 2]);
    });
});

describe('onSnap with a height transition', () => {
    beforeEach(() => {
        sheet.open(0);
        transition('transform, height', '1s, 0.2s');
    });

    it('is called once, when the height transition has ended', () => {
        sheet.snapTo(1);
        expect(height()).toBe(600);
        expect(snaps).toEqual([]);

        transitionEnd(el, 'transform');
        transitionEnd(el.querySelector('p')!, 'height');
        expect(snaps).toEqual([]);

        transitionEnd(el, 'height');
        expect(snaps).toEqual([1]);

        transitionEnd(el, 'height');
        vi.runAllTimers();
        expect(snaps).toEqual([1]);
    });

    it('is called by a timer when the transition never ends', () => {
        sheet.snapTo(1);
        vi.advanceTimersByTime(349);
        expect(snaps).toEqual([]);
        vi.advanceTimersByTime(1);
        expect(snaps).toEqual([1]);
        transitionEnd(el, 'height');
        expect(snaps).toEqual([1]);
    });

    it('is called at once when the height does not change', () => {
        sheet.snapTo(0);
        expect(snaps).toEqual([0]);
    });

    it('is called for the last snap only when snaps follow each other', () => {
        sheet.snapTo(1);
        vi.advanceTimersByTime(100);
        sheet.snapTo(2);
        vi.runAllTimers();
        expect(snaps).toEqual([2]);
    });

    it('is not called when the sheet is closed, or grabbed, during the transition', () => {
        sheet.snapTo(1);
        pointer('pointerdown', 500);
        vi.runAllTimers();
        expect(snaps).toEqual([]);
        pointer('pointerup', 500);
        sheet.close();
        vi.runAllTimers();
        expect(snaps).toEqual([]);
    });

    it('reads durations in seconds and milliseconds, and "all" as including the height', () => {
        transition('all', '50ms');
        sheet.snapTo(1);
        vi.advanceTimersByTime(199);
        expect(snaps).toEqual([]);
        vi.advanceTimersByTime(1);
        expect(snaps).toEqual([1]);
    });

    it('is called at once when only other properties have a transition', () => {
        transition('transform', '1s');
        sheet.snapTo(2);
        expect(snaps).toEqual([2]);
    });
});

describe('resizing the window', () => {
    it.each(['resize', 'orientationchange'])('keeps the snap point on %s', (type) => {
        sheet.open(1);
        resizeTo(500, type);
        expect(sheet.snapIndex).toBe(1);
        expect(height()).toBe(300);
        expect(snaps).toEqual([1]);
    });

    it('is ignored during a drag and while closed', () => {
        sheet.open(0);
        pointer('pointerdown', 500);
        pointer('pointermove', 400);
        resizeTo(500);
        expect(height()).toBe(400);
        sheet.close();
        resizeTo(800);
        expect(height()).toBe(400);
        expect(snaps).toEqual([]);
    });
});
