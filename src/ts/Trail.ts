import L from 'leaflet';
import mobile from 'is-mobile';
import {calcCrow, createMarkerIcon, parseGpxData, replaceLinks} from './MapDataUtils';
import type {LatLng, LevelColors, MapLayerParent, TrailConfig, TrailLevel} from './types';

export type TrailClickHandler = (trail: Trail) => void;

export default class Trail {
    private readonly config: TrailConfig;
    private heightDiff: number;
    private coordinates: LatLng[];
    private altitudes: number[];
    private distances: number[];
    private startMarker: L.Marker | null;
    private stopMarker: L.Marker | null;
    private length: number;
    private path: L.Polyline | null;
    private mapPath: L.Polyline | null;
    private infoPath: L.Polyline | null;
    private decoration: null;
    private clickCb: TrailClickHandler | null;
    private readonly id: number;
    private readonly levelColors: LevelColors;
    private bounds: L.LatLngBounds;
    private readonly infoWindow: L.Popup;
    private infoTimeout: number | null;

    constructor(config: TrailConfig, levelColors: LevelColors, id: number, infoWindow: L.Popup) {
        this.config = config;
        this.id = id;
        this.heightDiff = 0;
        this.coordinates = [];
        this.altitudes = [];
        this.distances = [];
        this.startMarker = null;
        this.stopMarker = null;
        this.length = 0;
        this.path = null;
        this.mapPath = null;
        this.infoPath = null;
        this.decoration = null;
        this.clickCb = null;
        this.levelColors = levelColors;
        this.bounds = L.latLngBounds([]);
        this.infoWindow = infoWindow;
        this.infoTimeout = null;
        //this.config.title = this.config.url;

        if(config.findStartText) { config.findStartText = replaceLinks(config.findStartText); }
        if(config.infoText) { config.infoText = replaceLinks(config.infoText); }
    }

    isBidirectional(): boolean {
        return this.config.bidirectional;
    }

    getId(): number {
        return this.id;
    }

    getInfoText(): string | null {
        return this.config.infoText;
    }

    getFindStartText(): string | null {
        return this.config.findStartText;
    }

    getStartImage(): string | null {
        if(!this.config.images.trailStart) {
            return null;
        }
        return "data/pics/" + this.config.images.trailStart;
    }

    getLevel(): TrailLevel {
        return this.config.level;
    }

    getTitle(): string | null {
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
        if(this.levelColors[this.config.level]) {
            return this.levelColors[this.config.level]!;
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

    loadTrail(): Promise<Trail> {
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

    /** Infinity when the GPX file has not loaded. */
    distanceTo(lat: number, lng: number): number {
        if(this.coordinates.length === 0) {
            return Infinity;
        }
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

    /**
     * Can be re-used, will only generate objects the first time
     */
    renderToMap(trackLayer: L.LayerGroup, markerLayer: L.LayerGroup, callback: TrailClickHandler, userUpload?: boolean): void {
        if(!window.printRender && this.config.bidirectional === false) {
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

            }
            this.startMarker.addTo(markerLayer)
        }

        if(!this.mapPath) {
            const options: L.PolylineOptions = {
                color: this.getTrailColor(),
                weight: userUpload ? 4 : (window.printRender ? 7 : 5)
            };
            if(!window.printRender) {
                options['dashArray'] = userUpload ? "" : "14 8";
            }

            this.mapPath = L.polyline(this.coordinates, options);

            if(this.config.title != null) {

                this.mapPath.on('click', this.pathClicked.bind(this));

                if (!mobile()) {
                    const displayInfoWindow = (e: L.LeafletMouseEvent) => {
                        this.infoWindow.remove();
                        this.infoTimeout = setTimeout(() => {
                            this.infoTimeout = null;
                            this.infoWindow.setLatLng(e.latlng);
                            this.infoWindow.setContent("<b>" + this.getTitle() + "</b>" +
                                    "<br>Lengde: <b>" + Math.round(this.getLength() * 10000) / 10 + "m" + "</b>" +
                                    "<br>Høydeforskjell: <b>" + (Math.round(this.getHeightDiff() * 10) / 10) + "m" + "</b>" +
                                    "<br>Vanskelighetsgrad: <b>" + this.getLevelAsText() + "</b>" +
                                    "<br>Enveis: <b>" + (this.isBidirectional() ? "Nei" : "Ja") + "</b>" +
                                    "<br>" + (this.getInfoText() ?? '') +
                                    "<br><b>Klikk på stien for mer informasjon</b>");
//                                    "<br><span style=\"float:right;\"><a href=\"#\" onclick=\"openTrail(" + this.getId() + ");return false;\">Åpne</a></span><br>");
                            this.infoWindow.openOn(application.lMap);
                        }, 600);
                    };
                    const hideInfoWindow = () => {
                        if (this.infoTimeout) {
                            clearTimeout(this.infoTimeout);
                            this.infoTimeout = null;
                        }
                        this.infoWindow.remove();
                    };
                    this.mapPath.on('mouseover', displayInfoWindow);
                    this.mapPath.on('mouseout', hideInfoWindow);
                }
            }
        }
        //this.mapPath.setText(this.getTitle() + "                   ", { repeat: true, attributes: { x: 10 }});
        this.mapPath.addTo(trackLayer);
        this.clickCb = callback;
    }

    /**
     * Can be re-used, will only generate objects the first time
     */
    renderToTrackInfo(layer: MapLayerParent, userUpload?: boolean): void {

        if(!this.infoPath) {
            const options: L.PolylineOptions = {
                color: this.getTrailColor(),
                weight: userUpload ? 4 : (window.printRender ? 7 : 5),
                dashArray: "14 8"
            };

            this.infoPath = L.polyline(this.coordinates, options);
        }

        this.infoPath.addTo(layer);
    }

    removeFromTrackInfo(layer: MapLayerParent): void {
        if(this.infoPath) {
            this.infoPath.removeFrom(layer);
        }
    }

}