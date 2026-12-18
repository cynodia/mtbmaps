import {readFileSync} from 'node:fs';
import {describe, expect, it, vi} from 'vitest';
import {calcCrow, createMarkerIcon, parseGpxData, replaceLinks} from './MapDataUtils';
import {gpx, northwards} from '../test/gpx';

describe('calcCrow', () => {
    it('is zero between a point and itself', () => {
        expect(calcCrow(58.48, 8.78, 58.48, 8.78)).toBe(0);
    });

    it('measures one degree of latitude as 1/360 of the circumference', () => {
        expect(calcCrow(0, 0, 1, 0)).toBeCloseTo(2 * Math.PI * 6371000 / 360, 3);
    });

    it('measures the distance between two cities in metres', () => {
        // Oslo - Bergen, about 305 km in a straight line
        const distance = calcCrow(59.9139, 10.7522, 60.3913, 5.3221);
        expect(distance).toBeGreaterThan(303000);
        expect(distance).toBeLessThan(307000);
    });

    it('is the same in both directions', () => {
        expect(calcCrow(58.48, 8.78, 58.43, 8.76)).toBeCloseTo(calcCrow(58.43, 8.76, 58.48, 8.78), 6);
    });

    it('takes the short way across the antimeridian', () => {
        expect(calcCrow(0, 179.5, 0, -179.5)).toBeCloseTo(calcCrow(0, 0, 0, 1), 3);
    });

    it('measures half the circumference to the opposite side of the earth', () => {
        expect(calcCrow(0, 0, 0, 180)).toBeCloseTo(Math.PI * 6371000, 3);
    });
});

describe('replaceLinks', () => {
    const links = (html: string) => {
        const div = document.createElement('div');
        div.innerHTML = replaceLinks(html);
        return [...div.querySelectorAll('a')];
    };

    it('leaves text without brackets as it is', () => {
        expect(replaceLinks('Følg <b>stien</b> (til venstre).')).toBe('Følg <b>stien</b> (til venstre).');
    });

    it('turns every bracketed name into a link with the name as text', () => {
        const html = 'Kjør [Kun To] og så [X-Kjærringene] hjem.';
        expect(links(html).map((a) => a.textContent)).toEqual(['Kun To', 'X-Kjærringene']);

        const div = document.createElement('div');
        div.innerHTML = replaceLinks(html);
        expect(div.textContent).toBe('Kjør Kun To og så X-Kjærringene hjem.');
    });

    it('gives the same result when applied twice', () => {
        const once = replaceLinks('Se [Flatan].');
        expect(replaceLinks(once)).toBe(once);
    });

    it('makes links that open the named trail without following the href', () => {
        const opened: string[] = [];
        vi.stubGlobal('application', {openTrailByName: (name: string) => opened.push(name)});
        const event = new MouseEvent('click', {cancelable: true});

        const onclick = links('[Gullrekka til Haldor]')[0].getAttribute('onclick')!;
        new Function('event', onclick)(event);

        expect(opened).toEqual(['Gullrekka til Haldor']);
        expect(event.defaultPrevented).toBe(true);
    });

    it('logs and returns the value when it is not a string', () => {
        const logged: unknown[] = [];
        vi.spyOn(console, 'error').mockImplementation((e) => { logged.push(e); });
        const notAString = 42 as unknown as string;

        expect(replaceLinks(notAString)).toBe(42);
        expect(logged).toHaveLength(1);
        expect(logged[0]).toBeInstanceOf(TypeError);
    });
});

describe('createMarkerIcon', () => {
    it('makes an icon image with the given picture, size and anchor', () => {
        const img = createMarkerIcon('data/imgs/marker_star.png', [30, 40], [15, 38]).createIcon();

        expect(img.getAttribute('src')).toBe('data/imgs/marker_star.png');
        expect([img.style.width, img.style.height]).toEqual(['30px', '40px']);
        expect([img.style.marginLeft, img.style.marginTop]).toEqual(['-15px', '-38px']);
    });
});

describe('parseGpxData', () => {
    it('reads points, altitudes, distances, bounds and height difference', () => {
        const data = parseGpxData(gpx([[58.5, 8.8, 40], [58.501, 8.8, 52.5], [58.501, 8.802, 31]]));

        expect(data.coordinates).toEqual([
            {lat: 58.5, lng: 8.8}, {lat: 58.501, lng: 8.8}, {lat: 58.501, lng: 8.802}
        ]);
        expect(data.altitudes).toEqual([40, 52.5, 31]);
        expect(data.heightDiff).toBe(21.5);
        expect(data.distances[0]).toBe(0);
        expect(data.distances[1]).toBeCloseTo(111.19, 2);
        expect(data.distances[2]).toBeCloseTo(116.19, 1);
        expect(data.bounds.toBBoxString()).toBe('8.8,58.5,8.802,58.501');
    });

    it('accepts a parsed document as well as a string', () => {
        const xml = gpx([[58.5, 8.8, 40], [58.501, 8.8, 41]]);
        const doc = new DOMParser().parseFromString(xml, 'text/xml');
        expect(parseGpxData(doc)).toEqual(parseGpxData(xml));
    });

    it('counts a point without elevation as 0 metres above sea level', () => {
        const data = parseGpxData(gpx([[58.5, 8.8], [58.501, 8.8, 12]]));
        expect(data.altitudes).toEqual([0, 12]);
        expect(data.heightDiff).toBe(12);
    });

    it('handles altitudes below sea level', () => {
        expect(parseGpxData(gpx([[58.5, 8.8, -4], [58.501, 8.8, 3], [58.502, 8.8, -1]])).heightDiff).toBe(7);
    });

    it('gives the length in kilometres', () => {
        expect(parseGpxData(gpx(northwards(58.5, 8.8, [100.2, 250.4]))).length).toBeCloseTo(0.3506, 6);
    });

    it('does not lose the fraction of a metre in every step', () => {
        const data = parseGpxData(gpx(northwards(58.5, 8.8, new Array(100).fill(3.9))));
        expect(data.length).toBeCloseTo(0.39, 6);
    });

    it('does not count GPS wobble of a metre to the side as distance', () => {
        // 200 m due north in 2 m steps, every other point 1 m east of the line
        const lngStep = 1 / (111195 * Math.cos(58.5 * Math.PI / 180));
        const points = Array.from({length: 101}, (_, i): [number, number] =>
                [58.5 + i * 2 / 111195, 8.8 + (i % 2) * lngStep]);
        const data = parseGpxData(gpx(points));

        expect(data.length * 1000).toBeGreaterThan(199);
        expect(data.length * 1000).toBeLessThan(203);
        // The steps themselves are left as recorded
        expect(data.distances.reduce((sum, d) => sum + d, 0)).toBeGreaterThan(215);
    });

    it('keeps real turns in the length', () => {
        // 100 m north, then 100 m east, in 5 m steps
        const lngStep = 5 / (111195 * Math.cos(58.5 * Math.PI / 180));
        const north = Array.from({length: 21}, (_, i): [number, number] => [58.5 + i * 5 / 111195, 8.8]);
        const east = Array.from({length: 20}, (_, i): [number, number] => [north[20][0], 8.8 + (i + 1) * lngStep]);

        expect(parseGpxData(gpx([...north, ...east])).length * 1000).toBeCloseTo(200, 0);
    });

    it('measures a trail that returns to where it started', () => {
        const out = Array.from({length: 21}, (_, i): [number, number] => [58.5 + i * 5 / 111195, 8.8]);
        const back = out.slice(0, 20).reverse();

        expect(parseGpxData(gpx([...out, ...back])).length * 1000).toBeCloseTo(200, 0);
    });

    it('does not make a noisy real recording longer than its smoothed line', () => {
        const data = parseGpxData(readFileSync('data/trails/asbie/duppedalen_jordet.gpx', 'utf8'));

        expect(data.length * 1000).toBeGreaterThan(420);
        expect(data.length * 1000).toBeLessThan(460);
    });

    it('reads a real GPX file', () => {
        const xml = readFileSync('data/trails/tungvekter/halvfire.gpx', 'utf8');
        const data = parseGpxData(xml);

        expect(data.coordinates).toHaveLength(xml.match(/<trkpt/g)!.length);
        expect(data.altitudes).toHaveLength(data.coordinates.length);
        expect(data.distances).toHaveLength(data.coordinates.length);
        expect(data.heightDiff).toBe(Math.max(...data.altitudes) - Math.min(...data.altitudes));
        expect(data.length).toBeGreaterThan(0.4);
        expect(data.length).toBeLessThan(0.7);
        // In the Arendal area
        expect(data.bounds.getCenter().distanceTo([58.4829, 8.787])).toBeLessThan(1000);
    });

    it.each([
        ['an empty track', gpx([])],
        ['malformed XML', '<gpx><trk'],
        ['an empty string', ''],
        ['another kind of document', '<html><body>404</body></html>']
    ])('gives an empty result for %s', (_, xml) => {
        const data = parseGpxData(xml);
        expect(data).toMatchObject({coordinates: [], altitudes: [], distances: [], length: 0, heightDiff: 0});
        expect(data.bounds.isValid()).toBe(false);
    });
});
