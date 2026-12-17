/**
 * Draggable bottom sheet. Manages one element, a handle and a list of snap points
 * (fractions of the viewport height). The height is written to the CSS variable
 * --sheet-height (unitless px); the stylesheet decides how to use it.
 * While a drag is in progress the element has the class "is-dragging".
 *
 * onSnap(index) is called once per snap, after the height transition has ended
 * (immediately when there is no transition). When the sheet is dragged far below
 * the lowest snap point it closes itself and calls onSnap(-1).
 */
const TAP_SLOP = 6;
const CLOSE_FRACTION = 0.25;

export default class BottomSheet {
    constructor(el, opts) {
        this.el = el;
        this.handle = opts.handle;
        this.snapPoints = opts.snapPoints;
        this.onSnap = opts.onSnap || (() => {});
        this._index = 0;
        this._height = 0;
        this._isOpen = false;
        this._drag = null;
        this._suppressClick = false;
        this._snapToken = 0;
        this._cleanup = null;

        this.handle.style.touchAction = 'none';
        this.handle.addEventListener('pointerdown', (ev) => this._onDown(ev));
        this.handle.addEventListener('pointermove', (ev) => this._onMove(ev));
        this.handle.addEventListener('pointerup', (ev) => this._onUp(ev));
        this.handle.addEventListener('pointercancel', (ev) => this._onCancel(ev));
        this.handle.addEventListener('click', (ev) => this._onClick(ev));
        window.addEventListener('resize', () => this._onResize());
        window.addEventListener('orientationchange', () => this._onResize());
    }

    get snapIndex() {
        return this._index;
    }

    open(index = 0) {
        this._index = this._clampIndex(index);
        this._isOpen = true;
        this._abortPending();
        // Place the sheet without animating.
        this.el.classList.add('is-dragging');
        this._setHeight(this._snapHeight(this._index));
        void this.el.offsetHeight;
        this.el.classList.remove('is-dragging');
    }

    close() {
        this._isOpen = false;
        this._drag = null;
        this._abortPending();
        this.el.classList.remove('is-dragging');
    }

    snapTo(index) {
        this._index = this._clampIndex(index);
        const target = this._snapHeight(this._index);
        const changed = Math.abs(target - this._height) > 0.5;
        this._abortPending();
        this.el.classList.remove('is-dragging');
        this._setHeight(target);
        const token = this._snapToken;
        const done = () => {
            if(token === this._snapToken) {
                this._abortPending();
                this.onSnap(this._index);
            }
        };
        const duration = this._transitionMs();
        if(!changed || !(duration > 0)) {
            done();
            return;
        }
        const onEnd = (ev) => {
            if(ev.target === this.el && ev.propertyName === 'height') {
                done();
            }
        };
        const timer = setTimeout(done, duration + 150);
        this.el.addEventListener('transitionend', onEnd);
        this._cleanup = () => {
            clearTimeout(timer);
            this.el.removeEventListener('transitionend', onEnd);
        };
    }

    _abortPending() {
        this._snapToken++;
        if(this._cleanup) {
            this._cleanup();
            this._cleanup = null;
        }
    }

    _clampIndex(i) {
        return Math.max(0, Math.min(this.snapPoints.length - 1, i));
    }

    _snapHeight(i) {
        return Math.round(this.snapPoints[i] * window.innerHeight);
    }

    _setHeight(px) {
        this._height = px;
        this.el.style.setProperty('--sheet-height', String(px));
    }

    _transitionMs() {
        const cs = getComputedStyle(this.el);
        const props = cs.transitionProperty.split(',').map((s) => s.trim());
        const durs = cs.transitionDuration.split(',').map((s) => s.trim());
        let max = 0;
        props.forEach((p, i) => {
            if(p === 'height' || p === 'all') {
                const d = durs[i % durs.length];
                const ms = d.endsWith('ms') ? parseFloat(d) : parseFloat(d) * 1000;
                if(ms > max) {
                    max = ms;
                }
            }
        });
        return max;
    }

    _onDown(ev) {
        if(!this._isOpen || (ev.pointerType === 'mouse' && ev.button !== 0)) {
            return;
        }
        this._abortPending();
        this.handle.setPointerCapture(ev.pointerId);
        this._drag = {id: ev.pointerId, startY: ev.clientY, startH: this._height, moved: false};
    }

    _onMove(ev) {
        const d = this._drag;
        if(!d || ev.pointerId !== d.id) {
            return;
        }
        const dy = d.startY - ev.clientY;
        if(!d.moved) {
            if(Math.abs(dy) < TAP_SLOP) {
                return;
            }
            d.moved = true;
            this.el.classList.add('is-dragging');
        }
        const max = this._snapHeight(this.snapPoints.length - 1);
        this._setHeight(Math.max(0, Math.min(max, d.startH + dy)));
    }

    _onUp(ev) {
        const d = this._drag;
        if(!d || ev.pointerId !== d.id) {
            return;
        }
        this._drag = null;
        this._suppressClick = true;
        if(!d.moved) {
            this.snapTo((this._index + 1) % this.snapPoints.length);
            return;
        }
        const h = this._height;
        const vh = window.innerHeight;
        if(h < this._snapHeight(0) - CLOSE_FRACTION * vh) {
            this.close();
            this.onSnap(-1);
            return;
        }
        let best = 0;
        for(let i = 1; i < this.snapPoints.length; i++) {
            if(Math.abs(this._snapHeight(i) - h) < Math.abs(this._snapHeight(best) - h)) {
                best = i;
            }
        }
        this.snapTo(best);
    }

    _onCancel(ev) {
        const d = this._drag;
        if(!d || ev.pointerId !== d.id) {
            return;
        }
        this._drag = null;
        this.snapTo(this._index);
    }

    _onClick(ev) {
        // Pointer taps are handled on pointerup; this serves keyboard activation (Enter/Space).
        if(this._suppressClick) {
            this._suppressClick = false;
            return;
        }
        if(this._isOpen) {
            this.snapTo((this._index + 1) % this.snapPoints.length);
        }
    }

    _onResize() {
        if(this._isOpen && !this._drag) {
            this.snapTo(this._index);
        }
    }
}
