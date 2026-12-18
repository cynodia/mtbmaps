import L from 'leaflet';
import {calcCrow, createMarkerIcon, parseGpxData, replaceLinks} from './MapDataUtils';
import type {LatLng, MapLayerParent, RouteConfig, RouteSegment, TrailLevel} from './types';

export default class Route {
    private readonly config: RouteConfig;
    private heightDiff: number;
    private coordinates: LatLng[];
    private altitudes: number[];
    private distances: number[];
    private startMarker: L.Marker | null;
    private stopMarker: L.Marker | null;
    private length: number;
    private path: L.Polyline | null;
    private segmentLayer: { path: L.Polyline | null; bounds: L.LatLngBounds | null };
    private mapPath: L.Polyline | null;
    private clickCb: ((route: Route) => void) | null;
    private bounds: L.LatLngBounds;

    constructor(config: RouteConfig) {
        this.config = config;
        this.heightDiff = 0;
        this.coordinates = [];
        this.altitudes = [];
        this.distances = [];
        this.startMarker = null;
        this.stopMarker = null;
        this.length = 0;
        this.path = null;
        this.segmentLayer = {
            path: null,
            bounds: null
        };
        this.mapPath = null;
        this.clickCb = null;
        this.bounds = L.latLngBounds([]);

        if(config.description) { this.config.description = replaceLinks(this.config.description); }
        for(let i = 0; i < this.config.segments.length; i++) {
            this.config.segments[i].text = replaceLinks(this.config.segments[i].text);
        }
    }

    getDescription(): string {
        return this.config.description;
    }

    getLevel(): TrailLevel {
        return this.config.level;
    }

    getCurrSegmentBounds(): L.LatLngBounds | null {
        return this.segmentLayer.bounds;
    }

    getSegmentCount(): number {
        return this.config.segments.length;
    }

    getSegment(idx: number): RouteSegment | null {
        if(idx >= 0 && idx < this.config.segments.length) {
            return this.config.segments[idx];
        }
        return null;
    }

    /** The points of a step of the tour; none while the GPX file has not loaded or for a step that does not exist. */
    getSegmentCoords(idx: number): LatLng[] {
        const segment = this.getSegment(idx);
        return segment ? this.coordinates.slice(segment.start, segment.stop) : [];
    }

    getTitle(): string {
        return this.config.title;
    }

    getHeightDiff(): number {
        return this.heightDiff;
    }

    getCoords(): LatLng[] {
        return this.coordinates;
    }

    getAltitudes(): number[] {
        return this.altitudes;
    }

    getDistances(): number[] {
        return this.distances;
    }

    getLength(): number {
        return this.length;
    }

    getTrailColor(): string {
        if(this.config.level === 0) {
            return 'gray';
        }
        if(window.printRender) {
            return 'black';
        }
        return 'gray';
    }

    getLevelAsText(): string {
        switch(this.config.level) {
            case 2:
                return 'Middles';
            case 3:
                return 'Høy';
            default:
                return 'Lav';
        }
    }

    getBounds(): L.LatLngBounds {
        return this.bounds;
    }

    parseGpx(xml: string | XMLDocument): void {
        Object.assign(this, parseGpxData(xml));
    }

    loadTrail(): Promise<Route> {
        return new Promise((resolve, reject) => {
            $.ajax({
                type: "GET",
                url: this.config.url,
                cache: false,
                dataType: "xml",
                success: (xml: XMLDocument) => {
                    this.parseGpx(xml);
                    resolve(this);
                },
                error: () => {
                    console.error("Could not load trail info from " + this.config.url);
                    reject(this);
                }
            });
        });
    }

    distanceTo(lat: number, lng: number): number {
        if(this.config.bidirectional) {
            const toStart = calcCrow(lat, lng, this.coordinates[0].lat, this.coordinates[0].lng);
            const toEnd = calcCrow(lat, lng, this.coordinates[this.coordinates.length - 1].lat, this.coordinates[this.coordinates.length - 1].lng)
            return Math.min(toStart, toEnd);
        } else {
            return calcCrow(lat, lng, this.coordinates[0].lat, this.coordinates[0].lng);
        }
    }

    private pathClicked(): void {
        if(this.clickCb) {
            this.clickCb(this);
        }
    }

    removeFrom(layer: MapLayerParent, markerLayer?: MapLayerParent): void {
        if(this.startMarker) {
            this.startMarker.removeFrom(markerLayer ? markerLayer : layer);
        }
        this.mapPath?.removeFrom(layer);
    }

    displayToolTip(): void {
        if(this.config.title != null && this.mapPath) {
            this.mapPath.unbindTooltip();
            this.mapPath.bindTooltip(this.config.title,
                    {
                        permanent: true,
                        direction: 'auto',
                        interactive: true,
                        opacity: 0.7
                    }
            );
        }
    }

    removeToolTip(): void {
        if(this.config.title != null && this.mapPath) {
            this.mapPath.unbindTooltip();
        }
    }

    removeCurrentSegment(trackLayer: L.LayerGroup, markerLayer: L.LayerGroup): void {
        if(this.segmentLayer.path) {
            this.segmentLayer.path.removeFrom(trackLayer);
        }
        this.segmentLayer = {
            path: null,
            bounds: L.latLngBounds([])
        };
    }

    renderSegmentMap(idx: number, trackLayer: L.LayerGroup, markerLayer: L.LayerGroup): void {
        this.removeCurrentSegment(trackLayer, markerLayer);

        const options = {
            color: 'red',
            weight: 4
        };

        const coords = this.getSegmentCoords(idx);
        this.segmentLayer.path = L.polyline(coords, options);
        this.segmentLayer.bounds!.extend(L.latLngBounds(coords));
        this.segmentLayer.path.addTo(trackLayer);
    }

    /**
     * Can be re-used, will only generate objects the first time
     */
    renderToMap(trackLayer: L.LayerGroup, markerLayer: L.LayerGroup): void {
        if (!this.startMarker) {
            this.startMarker = L.marker(this.coordinates[0], {
                icon: createMarkerIcon('data/imgs/marker_start2.png', [20, 20], [10, 10])
            });
            this.startMarker.on('click', this.pathClicked.bind(this));
            this.startMarker.bindTooltip("Start: " + this.getTitle(),
                    {
                        permanent: false,
                        direction: 'auto'
                    }
            );
            this.startMarker.addTo(markerLayer)
        }

        if(!this.mapPath) {
            const options = {
                color: 'black',
                weight: 7
            };

            this.mapPath = L.polyline(this.coordinates, options);
        }

        this.mapPath.addTo(trackLayer);
    }

}