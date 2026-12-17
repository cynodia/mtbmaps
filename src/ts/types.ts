/** Shapes of the trail configuration in Config, and the values passed between the map classes. */

import type L from 'leaflet';

export interface LatLng {
    lat: number;
    lng: number;
}

/** 0 = road/path (gray), 1 = easy, 2 = medium, 3 = hard. */
export type TrailLevel = 0 | 1 | 2 | 3;

/** Line colour per trail level; levels without an entry are drawn gray. */
export type LevelColors = Partial<Record<TrailLevel, string>>;

/** What a path or marker can be added to: the mini-map or one of the main map's layer groups. */
export type MapLayerParent = L.Map | L.LayerGroup;

export interface TrailImages {
    /** Path below data/pics/, or null when there is no picture of the entrance. */
    trailStart: string | null;
    /** Set on a single trail and not shown anywhere. */
    trailStop?: string;
}

export interface TrailConfig {
    /** GPX file. */
    url: string;
    /** Null for connecting roads/paths, which are drawn but not listed or clickable. */
    title: string | null;
    level: TrailLevel;
    bidirectional: boolean;
    /** HTML; [Trail name] becomes a link to that trail. */
    findStartText: string | null;
    /** HTML; [Trail name] becomes a link to that trail. */
    infoText: string | null;
    images: TrailImages;
}

/** One step of a suggested tour. start and stop are indexes into the track points of the GPX file; stop is exclusive. */
export interface RouteSegment {
    /** HTML; [Trail name] becomes a link to that trail. */
    text: string;
    start: number;
    stop: number;
}

export interface RouteConfig {
    /** GPX file. */
    url: string;
    title: string;
    level: TrailLevel;
    description: string;
    segments: RouteSegment[];
    /** Read by Route.distanceTo, but not set on any route. */
    bidirectional?: boolean;
}

export interface MarkerConfig {
    title: string;
    /** Image path. */
    icon: string;
    position: LatLng;
}

export interface AreaConfig {
    title: string;
    main: {
        /** Document title while the area is selected. */
        mainHeader: string;
        /** HTML for the "Om området" dialog. */
        infoText: string;
        center: LatLng;
    };
    markers: Record<string, MarkerConfig>;
    /** Suggested tours; not every area has any. */
    routes?: RouteConfig[];
    trails: TrailConfig[];
}
