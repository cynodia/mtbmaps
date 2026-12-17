import L from 'leaflet';
import type {LatLng} from './types';

const EARTH_RADIUS_KM = 6371;
const LINK_PATTERN = /\[(.*?)\]/gim;

export interface GpxData {
    coordinates: LatLng[];
    /** Metres above sea level, one per coordinate. */
    altitudes: number[];
    /** Metres from the previous coordinate, one per coordinate. */
    distances: number[];
    /** Kilometres. */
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
    let length = 0;

    document.querySelectorAll('trkpt').forEach((trackPoint) => {
        const lat = parseFloat(trackPoint.getAttribute('lat')!);
        const lng = parseFloat(trackPoint.getAttribute('lon')!);
        const elevation = trackPoint.querySelector('ele');
        const altitude = elevation ? parseFloat(elevation.textContent) : 0;
        const distance = lastLat === null || lastLng === null ? 0 : calcCrow(lastLat, lastLng, lat, lng);

        coordinates.push({lat, lng});
        distances.push(distance);
        altitudes.push(altitude);
        length += Math.floor(distance) / 1000;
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
        length,
        bounds,
        heightDiff: lowest === null || highest === null ? 0 : highest - lowest
    };
}
