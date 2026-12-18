import L from 'leaflet';
import type {LatLng} from './types';

const EARTH_RADIUS_KM = 6371;
const LINK_PATTERN = /\[(.*?)\]/gim;
/** Sideways wobble smaller than this is treated as GPS noise when a track is measured. */
const LENGTH_TOLERANCE_M = 2;

export interface GpxData {
    coordinates: LatLng[];
    /** Metres above sea level, one per coordinate. */
    altitudes: number[];
    /** Metres from the previous coordinate, one per coordinate. */
    distances: number[];
    /** Kilometres, see measureLength. */
    length: number;
    bounds: L.LatLngBounds;
    /** Metres. */
    heightDiff: number;
}

function toRadians(value: number): number {
    return value * Math.PI / 180;
}

function parseXml(xml: string | XMLDocument): XMLDocument {
    if (typeof xml === 'string') {
        return (new DOMParser()).parseFromString(xml, "text/xml");
    }
    return xml;
}

/**
 * Turns each [Trail name] into a link that opens that trail. The default action is cancelled first:
 * following href='#' would clear the location hash, which holds the id of the open trail.
 */
export function replaceLinks(str: string): string {
    try {
        return str.replace(LINK_PATTERN,
                '<a href=\'#\' onclick=\'event.preventDefault(); application.openTrailByName("$1")\'>$1</a>');
    } catch (e) {
        console.error(e);
        return str;
    }
}

export function calcCrow(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const dLat = toRadians(lat2 - lat1);
    const dLon = toRadians(lon2 - lon1);
    const normalizedLat1 = toRadians(lat1);
    const normalizedLat2 = toRadians(lat2);

    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.sin(dLon / 2) * Math.sin(dLon / 2) * Math.cos(normalizedLat1) * Math.cos(normalizedLat2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return (EARTH_RADIUS_KM * c) * 1000;
}

/**
 * The length of a track in metres, measured along the track with sideways wobble of less than
 * LENGTH_TOLERANCE_M removed (Douglas-Peucker). Some recordings zig-zag a metre back and forth along
 * the path; adding up every recorded step makes those up to 45 % too long, while a clean recording
 * changes by about 1 %.
 */
export function measureLength(coordinates: LatLng[]): number {
    if (coordinates.length < 2) {
        return 0;
    }
    // Metres east and north of the first point: flat is accurate enough over the size of a trail
    const origin = coordinates[0];
    const metresPerDegree = toRadians(1) * EARTH_RADIUS_KM * 1000;
    const eastScale = metresPerDegree * Math.cos(toRadians(origin.lat));
    const xs = coordinates.map((c) => (c.lng - origin.lng) * eastScale);
    const ys = coordinates.map((c) => (c.lat - origin.lat) * metresPerDegree);

    const keep = new Array<boolean>(coordinates.length).fill(false);
    keep[0] = true;
    keep[coordinates.length - 1] = true;
    const spans: Array<[number, number]> = [[0, coordinates.length - 1]];
    for (let span = spans.pop(); span; span = spans.pop()) {
        const [first, last] = span;
        const dx = xs[last] - xs[first];
        const dy = ys[last] - ys[first];
        const chord = Math.hypot(dx, dy);
        let farthest = -1;
        let farthestDistance = LENGTH_TOLERANCE_M;
        for (let i = first + 1; i < last; i++) {
            // From the line through the two ends; from the point itself when they coincide (a loop)
            const distance = chord === 0
                ? Math.hypot(xs[i] - xs[first], ys[i] - ys[first])
                : Math.abs(dy * (xs[i] - xs[first]) - dx * (ys[i] - ys[first])) / chord;
            if (distance > farthestDistance) {
                farthest = i;
                farthestDistance = distance;
            }
        }
        if (farthest !== -1) {
            keep[farthest] = true;
            spans.push([first, farthest], [farthest, last]);
        }
    }

    let length = 0;
    let previous = origin;
    coordinates.forEach((coordinate, i) => {
        if (keep[i]) {
            length += calcCrow(previous.lat, previous.lng, coordinate.lat, coordinate.lng);
            previous = coordinate;
        }
    });
    return length;
}

export function createMarkerIcon(iconUrl: string, iconSize: L.PointTuple, iconAnchor: L.PointTuple): L.Icon {
    return L.icon({
        iconUrl,
        iconSize,
        iconAnchor
    });
}

export function parseGpxData(xml: string | XMLDocument): GpxData {
    const document = parseXml(xml);
    const bounds = L.latLngBounds([]);
    const coordinates: LatLng[] = [];
    const altitudes: number[] = [];
    const distances: number[] = [];
    let lowest = null as number | null;
    let highest = null as number | null;
    let lastLat: number | null = null;
    let lastLng: number | null = null;

    document.querySelectorAll('trkpt').forEach((trackPoint) => {
        const lat = parseFloat(trackPoint.getAttribute('lat')!);
        const lng = parseFloat(trackPoint.getAttribute('lon')!);
        const elevation = trackPoint.querySelector('ele');
        const altitude = elevation ? parseFloat(elevation.textContent) : 0;
        const distance = lastLat === null || lastLng === null ? 0 : calcCrow(lastLat, lastLng, lat, lng);

        coordinates.push({lat, lng});
        distances.push(distance);
        altitudes.push(altitude);
        bounds.extend(L.latLng(lat, lng));

        lastLat = lat;
        lastLng = lng;

        if (lowest === null || altitude < lowest) {
            lowest = altitude;
        }
        if (highest === null || altitude > highest) {
            highest = altitude;
        }
    });

    return {
        coordinates,
        altitudes,
        distances,
        length: measureLength(coordinates) / 1000,
        bounds,
        heightDiff: lowest === null || highest === null ? 0 : highest - lowest
    };
}
