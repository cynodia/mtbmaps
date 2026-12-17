import {existsSync, readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import mmConfigurations from './Config';
import {parseGpxData, replaceLinks} from './MapDataUtils';

const areas = Object.entries(mmConfigurations);
const trails = areas.flatMap(([area, cfg]) => cfg.trails.map((trail, i) =>
    ({name: `${area} trail ${i} (${trail.title ?? 'untitled'})`, area, trail})));
const routes = areas.flatMap(([area, cfg]) => (cfg.routes ?? []).map((route) =>
    ({name: `${area} route "${route.title}"`, area, route})));

const read = (url: string) => parseGpxData(readFileSync(url, 'utf8'));
const inNorway = ({lat, lng}: {lat: number; lng: number}) => lat > 57 && lat < 72 && lng > 4 && lng < 32;

/** Image files used in an HTML text. */
const imagesIn = (html: string | null) =>
    [...(html ?? '').matchAll(/<img[^>]*src=["']([^"']+)["']/g)].map((match) => match[1]);

/** Names in [brackets] that do not open a trail of the same area. application.openTrailByName takes the first match. */
function deadLinks(area: string, html: string | null): string[] {
    const div = document.createElement('div');
    div.innerHTML = replaceLinks(html ?? '');
    return [...div.querySelectorAll('a[onclick]')].map((a) => a.textContent).filter((name) => {
        const match = trails.find(({trail}) => trail.title?.toLowerCase() === name.toLowerCase());
        return match?.area !== area;
    });
}

describe.each(areas)('area %s', (_, cfg) => {
    it('has a title, a header, an information text and a centre', () => {
        expect(cfg.title).toBeTruthy();
        expect(cfg.main.mainHeader).toBeTruthy();
        expect(cfg.main.infoText).toBeTruthy();
        expect(cfg.main.center).toSatisfy(inNorway);
    });

    it('uses images that exist in the information text', () => {
        expect(imagesIn(cfg.main.infoText).filter((src) => !existsSync(src))).toEqual([]);
    });

    it('has trails', () => {
        // initMap() waits for every area, and an area without trails never finishes.
        expect(cfg.trails.length).toBeGreaterThan(0);
    });

    it('has markers with a title, a position and an icon that exists', () => {
        for (const marker of Object.values(cfg.markers)) {
            expect(marker.title).toBeTruthy();
            expect(marker.position).toSatisfy(inNorway);
            expect(marker.icon).toSatisfy(existsSync);
        }
    });

    it('has no two trails with the same title', () => {
        const titles = cfg.trails.flatMap((trail) => trail.title ? [trail.title.toLowerCase()] : []);
        expect(titles.filter((title, i) => titles.indexOf(title) !== i)).toEqual([]);
    });
});

describe.each(trails)('$name', ({area, trail}) => {
    it('has a GPX file with a track near the area', () => {
        expect(trail.url).toMatch(/^data\/trails\/.+\.gpx$/);
        expect(trail.url).toSatisfy(existsSync);
        const data = read(trail.url);
        expect(data.coordinates.length).toBeGreaterThan(1);
        expect(data.altitudes.every(Number.isFinite)).toBe(true);
        const {center} = mmConfigurations[area].main;
        expect(data.bounds.getCenter().distanceTo([center.lat, center.lng])).toBeLessThan(10000);
    });

    it('has a level from 0 to 3 and a direction', () => {
        expect([0, 1, 2, 3]).toContain(trail.level);
        expect(trail.bidirectional).toBeTypeOf('boolean');
    });

    it('has pictures that exist', () => {
        const pictures = [trail.images.trailStart, trail.images.trailStop].flatMap((p) => p ? ['data/pics/' + p] : []);
        const used = [...pictures, ...imagesIn(trail.infoText), ...imagesIn(trail.findStartText)];
        expect(used.filter((path) => !existsSync(path))).toEqual([]);
    });

    it('links only to trails in its own area', () => {
        expect(deadLinks(area, trail.infoText)).toEqual([]);
        expect(deadLinks(area, trail.findStartText)).toEqual([]);
    });
});

describe('untitled trails', () => {
    const untitled = trails.filter(({trail}) => trail.title === null && trail.level > 0);
    const KNOWN = 'data/trails/tungvekter/motstolen.gpx';

    it('are roads and paths (level 0)', () => {
        expect(untitled.map(({trail}) => trail.url).filter((url) => url !== KNOWN)).toEqual([]);
    });

    // DATA PROBLEM, not fixed: level 1 without a title. The trail can be neither listed nor opened on the map, but
    // it takes part in the search for the nearest trail, which then says "Nærmeste sti: null". It needs a title or level 0.
    it.fails('motstolen.gpx is a road or path, or has a title', () => {
        expect(untitled.map(({trail}) => trail.url)).not.toContain(KNOWN);
    });
});

describe.each(routes)('$name', ({area, route}) => {
    it('has a GPX file, a title, a description and a level', () => {
        expect(route.url).toMatch(/^data\/routes\/.+\.gpx$/);
        expect(route.url).toSatisfy(existsSync);
        expect(route.title).toBeTruthy();
        expect(route.description).toBeTruthy();
        expect([1, 2, 3]).toContain(route.level);
    });

    it('has segments within the track, from its first to its last point', () => {
        const count = read(route.url).coordinates.length;
        expect(route.segments[0].start).toBe(0);
        expect(route.segments[route.segments.length - 1].stop).toBe(count);
        for (const segment of route.segments) {
            expect(segment.text).toBeTruthy();
            expect(segment.start).toBeLessThan(segment.stop);
            expect(segment.stop).toBeLessThanOrEqual(count);
        }
    });

    it('links only to trails in its own area', () => {
        expect([route.description, ...route.segments.map((s) => s.text)].flatMap((text) => deadLinks(area, text))).toEqual([]);
    });
});

describe('route segments', () => {
    /** Places where a segment does not start where the one before it stops. */
    const breaks = routes.flatMap(({area, route}) => route.segments.slice(1).flatMap((segment, i) =>
        segment.start === route.segments[i].stop ? [] : [`${area}/${route.title}: ${route.segments[i].stop}, ${segment.start}`]));
    const KNOWN = ['asbie/Snill tur fra Stoa: 168, 169', 'asbie/Snill tur fra Stoa: 198, 197'];

    it('start where the segment before them stops', () => {
        expect(breaks.filter((b) => !KNOWN.includes(b))).toEqual([]);
    });

    // DATA PROBLEM, not fixed: segment 4 stops at 168 and segment 5 starts at 169; segment 5 stops at 198 and
    // segment 6 starts at 197. All other segments of all tours start where the one before them stops.
    it.fails.each(KNOWN)('%s', (known) => {
        expect(breaks).not.toContain(known);
    });
});
