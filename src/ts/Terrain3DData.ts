import type {Feature, FeatureCollection, LineString, Point} from 'geojson';
import type {LatLng, TrailLevel} from './types';

/** The data the 3D map needs of a trail. Pure functions only: no MapLibre, no Leaflet, no DOM. */

/** What the 3D map takes of a Trail; Trail has these methods. */
export interface TrailLike {
    getId(): number;
    getTitle(): string | null;
    getLevel(): TrailLevel;
    getTrailColor(): string;
    getCoords(): LatLng[];
    isBidirectional(): boolean;
}

/** A trail whose GPX file has loaded, as the 3D map draws it. */
export interface TrailLine {
    /** The index in the trails of the application, as in the #N of the address. */
    id: number;
    title: string | null;
    level: TrailLevel;
    color: string;
    /** One-way trails have a start marker. */
    oneWay: boolean;
    coordinates: LatLng[];
}

export interface TrailLineProperties {
    id: number;
    title: string | null;
    level: TrailLevel;
    color: string;
    /** As in 2D, connecting roads and paths without a title cannot be selected. */
    clickable: boolean;
}

export interface TrailStartProperties {
    id: number;
    title: string | null;
    clickable: boolean;
}

/** Null while the GPX file has not loaded, or when it did not load: there is no line to draw. */
export function trailLine(trail: TrailLike): TrailLine | null {
    const coordinates = trail.getCoords();
    if(coordinates.length < 2) {
        return null;
    }
    return {
        id: trail.getId(),
        title: trail.getTitle(),
        level: trail.getLevel(),
        color: trail.getTrailColor(),
        oneWay: !trail.isBidirectional(),
        coordinates
    };
}

/** The lines of the trails that have loaded; the others are left out. */
export function trailLines(trails: readonly TrailLike[]): TrailLine[] {
    return trails.flatMap((trail) => {
        const line = trailLine(trail);
        return line ? [line] : [];
    });
}

const position = ({lat, lng}: LatLng): [number, number] => [lng, lat];

export function linesToGeoJSON(lines: readonly TrailLine[]): FeatureCollection<LineString, TrailLineProperties> {
    return {
        type: 'FeatureCollection',
        features: lines.map((line): Feature<LineString, TrailLineProperties> => ({
            type: 'Feature',
            id: line.id,
            geometry: {type: 'LineString', coordinates: line.coordinates.map(position)},
            properties: {id: line.id, title: line.title, level: line.level, color: line.color, clickable: line.title !== null}
        }))
    };
}

/** The first point of each one-way trail, where 2D has its start marker. */
export function startsToGeoJSON(lines: readonly TrailLine[]): FeatureCollection<Point, TrailStartProperties> {
    return {
        type: 'FeatureCollection',
        features: lines.filter((line) => line.oneWay).map((line): Feature<Point, TrailStartProperties> => ({
            type: 'Feature',
            id: line.id,
            geometry: {type: 'Point', coordinates: position(line.coordinates[0])},
            properties: {id: line.id, title: line.title, clickable: line.title !== null}
        }))
    };
}

/** One line, such as a suggested tour or one step of it; no feature with fewer than two points, which make no line. */
export function lineToGeoJSON(coordinates: readonly LatLng[]): FeatureCollection<LineString> {
    return {
        type: 'FeatureCollection',
        features: coordinates.length < 2 ? [] : [{
            type: 'Feature',
            geometry: {type: 'LineString', coordinates: coordinates.map(position)},
            properties: {}
        }]
    };
}

/** One point, such as the start of a tour; no feature without one. */
export function pointToGeoJSON(point: LatLng | undefined): FeatureCollection<Point> {
    return {
        type: 'FeatureCollection',
        features: point ? [{type: 'Feature', geometry: {type: 'Point', coordinates: position(point)}, properties: {}}] : []
    };
}

/** The point halfway along the line, where Leaflet puts the name of a trail. */
export function midpoint(coordinates: readonly LatLng[]): LatLng {
    if(coordinates.length < 2) {
        return coordinates[0];
    }
    // Short distances: degrees of longitude shrink with the cosine of the latitude.
    const scale = Math.cos(coordinates[0].lat * Math.PI / 180);
    const lengths = coordinates.slice(1).map((to, i) => {
        const from = coordinates[i];
        return Math.hypot(to.lat - from.lat, (to.lng - from.lng) * scale);
    });
    let left = lengths.reduce((sum, length) => sum + length, 0) / 2;
    for(let i = 0; i < lengths.length; i++) {
        if(left <= lengths[i] && lengths[i] > 0) {
            const t = left / lengths[i];
            const from = coordinates[i];
            const to = coordinates[i + 1];
            return {lat: from.lat + (to.lat - from.lat) * t, lng: from.lng + (to.lng - from.lng) * t};
        }
        left -= lengths[i];
    }
    return coordinates[coordinates.length - 1];
}

/** Zoom levels at which something is shown: from minZoom, below maxZoom. */
export interface ZoomRange {
    minZoom?: number;
    maxZoom?: number;
}

/**
 * When the 2D map shows what, in Leaflet zoom levels (MtbMapApplication.initMap, zoomend): the area titles
 * up to 13, the trails and the points of interest from 14, the names of the trails from 15, the start markers from 16.
 */
export const LEAFLET_ZOOM_RULES = {
    areaTitles: {maxZoom: 14},
    trails: {minZoom: 14},
    pois: {minZoom: 14},
    trailNames: {minZoom: 15},
    starts: {minZoom: 16}
} as const satisfies Record<string, ZoomRange>;

export type ZoomRule = keyof typeof LEAFLET_ZOOM_RULES;

/** MapLibre counts zoom levels in tiles of 512 px, Leaflet in tiles of 256 px. */
export function toMapLibreZoom(leafletZoom: number): number {
    return leafletZoom - 1;
}

export function toLeafletZoom(mapLibreZoom: number): number {
    return mapLibreZoom + 1;
}

/** A rule of the 2D map in MapLibre zoom levels. */
export function mapLibreZoomRange(rule: ZoomRule): ZoomRange {
    const range: ZoomRange = LEAFLET_ZOOM_RULES[rule];
    return {
        ...(range.minZoom === undefined ? {} : {minZoom: toMapLibreZoom(range.minZoom)}),
        ...(range.maxZoom === undefined ? {} : {maxZoom: toMapLibreZoom(range.maxZoom)})
    };
}

export function isInZoomRange(range: ZoomRange, zoom: number): boolean {
    return (range.minZoom === undefined || zoom >= range.minZoom) && (range.maxZoom === undefined || zoom < range.maxZoom);
}

export interface Padding {
    top: number;
    right: number;
    bottom: number;
    left: number;
}

export interface MapLayout {
    /** Size of the map in CSS pixels. */
    width: number;
    height: number;
    /** The trail panel is open. */
    panelOpen: boolean;
    /** The panel is a bottom sheet (phone) and not a side panel (desktop). */
    phone: boolean;
    /** Width of the side panel. */
    panelWidth: number;
    /** Height of the bottom sheet, as a fraction of the height of the map. */
    sheetFraction: number;
}

/** Space kept free around a trail that the camera fits, so that it is not at the very edge or under the map buttons. */
export const CAMERA_MARGIN = 56;

/**
 * The part of the map that the camera can use: the trail panel covers the right side on desktop,
 * and the bottom of the map on a phone.
 */
export function cameraPadding(layout: MapLayout, margin = CAMERA_MARGIN): Padding {
    const padding = {top: margin, right: margin, bottom: margin, left: margin};
    if(layout.panelOpen) {
        if(layout.phone) {
            padding.bottom += Math.round(layout.height * layout.sheetFraction);
        } else {
            padding.right += layout.panelWidth;
        }
    }
    // At least a quarter of each direction stays free for the trail; MapLibre ignores padding that leaves no room.
    const shrink = (a: number, b: number, size: number): [number, number] => {
        const most = size * 3 / 4;
        return a + b <= most ? [a, b] : [a * most / (a + b), b * most / (a + b)];
    };
    [padding.top, padding.bottom] = shrink(padding.top, padding.bottom, layout.height);
    [padding.left, padding.right] = shrink(padding.left, padding.right, layout.width);
    return padding;
}

export interface ScreenPoint {
    x: number;
    y: number;
}

/** True when every point lies in the part of the map that the padding leaves free. */
export function allInside(points: readonly ScreenPoint[], width: number, height: number, padding: Padding): boolean {
    return points.every(({x, y}) =>
        x >= padding.left && x <= width - padding.right && y >= padding.top && y <= height - padding.bottom);
}

/** Distance in pixels from a point to a line through the given points; Infinity without points. */
export function distanceToLine(point: ScreenPoint, line: readonly ScreenPoint[]): number {
    if(line.length === 1) {
        return Math.hypot(point.x - line[0].x, point.y - line[0].y);
    }
    let nearest = Infinity;
    for(let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const b = line[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const lengthSquared = dx * dx + dy * dy;
        const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
        nearest = Math.min(nearest, Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy)));
    }
    return nearest;
}
