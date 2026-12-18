import L from 'leaflet';
import {beforeEach, describe, expect, it} from 'vitest';
import {LeafletLocationMap} from './LocationMap';
import FakeMap from '../test/FakeMap';

let map: FakeMap;
let location: LeafletLocationMap;
const marker = () => [...map.layers][0] as L.Marker | undefined;

beforeEach(() => {
    map = new FakeMap();
    location = new LeafletLocationMap(map.asMap());
});

describe('LeafletLocationMap', () => {
    it('puts one marker of 40 x 40 pixels, pointing down, at the position and moves it', () => {
        location.showPosition({lat: 58.1, lng: 8.1});
        const first = marker()!;
        const icon = first.options.icon as L.Icon;
        expect([icon.options.iconUrl, icon.options.iconSize, icon.options.iconAnchor])
            .toEqual(['data/imgs/marker_you.png', [40, 40], [20, 40]]);
        location.showPosition({lat: 58.2, lng: 8.2});
        expect(map.layers.size).toBe(1);
        expect(marker()).toBe(first);
        expect(first.getLatLng()).toEqual(L.latLng(58.2, 8.2));
    });

    it('removes the marker, and puts the same one back', () => {
        location.removePosition();
        location.showPosition({lat: 58.1, lng: 8.1});
        const first = marker();
        location.removePosition();
        expect(map.layers.size).toBe(0);
        location.showPosition({lat: 58.1, lng: 8.1});
        expect(marker()).toBe(first);
    });

    it('flies or pans to the position', () => {
        location.moveTo({lat: 58.1, lng: 8.1}, 'fly');
        expect([map.lastMove, map.center]).toEqual(['fly', L.latLng(58.1, 8.1)]);
        location.moveTo({lat: 58.2, lng: 8.2}, 'pan');
        expect([map.lastMove, map.center]).toEqual(['pan', L.latLng(58.2, 8.2)]);
    });

    it('tells of a drag of the user until told to stop', () => {
        let drags = 0;
        const stop = location.onUserDrag(() => { drags++; });
        map.fire('dragstart');
        stop();
        map.fire('dragstart');
        expect(drags).toBe(1);
    });
});
