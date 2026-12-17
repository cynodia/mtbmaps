import GeoLocator from "./GeoLocator";
import Trail from "./Trail";
import Route from "./Route";
import mmConfigurations from "./Config";
import L from 'leaflet';
import leafletImage from "leaflet-image";
import BottomSheet from "./BottomSheet";
import mobile from 'is-mobile';
import {createMarkerIcon} from './MapDataUtils';

export default class MtbMapApplication {

    constructor(config) {
        this.config = config ? mmConfigurations[config] : null;
        this.configName = config;
        this.trailMap = null;
        this.infoTimeout = null;
        this.trails = [];
        this.currDetailTrail = null;
        this.show3d = true; /* 3D by default */
        this.mainBounds = {};
        this.areaBounds = L.latLngBounds();
        this.geoLocator = new GeoLocator(this, (state) => this.updateLocationButton(state));
        this.closestTrail = null;
        this.ctxMenuVisible = false;
        this.trailMenu = null;
        this.trailMenuVisible = false;
        this.trailBody = null;
        this.lMap = null;
        this.titleLayer = null;
        this.trackLayer = null;
        this.markerLayer = null;
        this.topologyLayer = null;
        this.satelliteLayer = null;
        this.satelliteActive = false;
        this.satelliteButton = null;
        this.heatmapLayer = null;
        this.heatmapButton = null;
        this.heatmapActive = false;
        this.userAddedTrails = [];
        this.showingTooltips = false;
        this.tooltipTimer = null;
        this.currRoute = null;
        this.currRouteSegment = 0;
        this.routeHelpText = '<br>Trykk <i class="fa fa-caret-right"></i> for å starte turen.';

        this.levelColors = {
            1: '#090',
            2: '#66f',
            3: '#f00'
        };

        this.sheet = null;
        this.updateStaticText();
        $('#closetrailinfo').click(this.closeTrailInfo.bind(this));
        $('#trail3dBtn').click(this.showTrail3d.bind(this));
        $('#trail2dBtn').click(this.showTrail2d.bind(this));
        $('#infopopup').click(this.infoPopupClicked.bind(this));
        $('#closeinfobtn').on('click', () => this.closeDialog());
        $('#closehelpbtn').on('click', () => this.closeDialog());
        this.openDialogEl = null;

        if(window.ResizeObserver) {
            new ResizeObserver(() => {
                document.body.style.setProperty('--route-card-height', $('#routewindow').outerHeight() + 'px');
            }).observe($('#routewindow')[0]);
        }

        if(this.show3d) {
            $('#trail3dBtn').hide();
            $('#trail2dBtn').show();
        } else {
            $('#trail3dBtn').show();
            $('#trail2dBtn').hide();
        }
    }

    updateStaticText() {
        if(this.config) {
            $('#infotextcontent').html(
                this.config.main.infoText
            );
            document.title = this.config.main.mainHeader;
        }

        $('#helptextcontent').html(
                "<h2>Bruk</h2>" +
                "Naviger deg rundt i kartet ved å dra for å flytte og klype for å zoome. Klikk på en sti for å få opp teknisk data, beskrivelse og informasjon om hvordan du finner stien.<br><br>" +
                "Små hvite flagg markerer startpunktet på stier som er enveis.<br><br>" +
                "Om du trykker på geo-lokasjon(\"siktet\" oppe i høyre hjørne), så vil appen vise hvor du befinner deg og følge posisjonen din så lenge knappen er aktiv. Drar du i kartet slutter kartet å følge deg; trykk på knappen igjen for å sentrere på nytt, og en gang til for å slå av. Første gang posisjonen blir funnet beregner appen også hva som er nærmeste sti-inngang. Av hensyn til batteribruk stopper oppdateringen når siden ikke er synlig.<br><br>" +
                "Det er også markert interessepunkter i kartet. Disse inkluderer parkeringsmuligheter og punkter i terrenget som er sentrale eller av interesse av andre grunner.<br><br>" +
                "Du kan veksle mellom topologikart fra <i>Statkart</i> eller sattelittbilde fra <i>ArcGIS</i>. Det er også mulig å legge på et sykkel-heatmap fra Strava - dette er ganske " +
                "lavoppløst, men gir fremdeles en god ide om hvor det er mye aktivitet.<br>" +
                "Etter turen kan du laste opp en GPX-fil for å sammenligne og se hvilke stier du var innom. Denne ligger kun i nettleseren din og vil forsvinne så snart du laster siden på nytt." +
                "<h2>Om mtbmaps.net</h2>" +
                "Målet med mtbmaps.net er å tilby en lettvekts webapplikasjon for navigasjon i stinettverk i Arendalsregionen som består av flere små segmenter i motsetning til lange sammenhengende løyper. Det er fokus på å kunne finne inngangen på stiene.<br>" +
                "<br><br>Løsningen er utviklet og driftet av <a href=\"mailto:andreas.tonnesen@gmail.com\">Andreas Tønnesen</a>.<br>" +
                "All data er samlet inn på frivillig basis og kan derfor inneholde feil og være mangelfulle. Ønsker du å bidra, eller har forslag til endringer - send meg en mail!"
        );
    }

    infoPopupClicked() {
        if(this.closestTrail) {
            this.onMapElemClicked(this.closestTrail);
        }
        this.hideInfo();
    }

    setClosestTrail(trail) {
        this.closestTrail = trail;
    }

    updateLocationButton(state) {
        const btn = this.locationButton;
        if (!btn) {
            return;
        }
        btn.classList.toggle('is-active', state === 'following');
        btn.classList.toggle('is-tracking', state === 'tracking');
        btn.setAttribute('aria-pressed', state === 'off' ? 'false' : 'true');
    }

    /** @returns {import("leaflet").Map} */
    getMainMap() {
        return this.lMap;
    }

    getTrailMap() {
        return this.trailMap;
    }

    closeTrailInfo() {
        if(this.currDetailTrail) {
            this.currDetailTrail.removeFromTrackInfo(this.trailMap);
            this.currDetailTrail = null;
        }
        $("#trailwindow").removeClass('is-open');
        if(this.sheet) {
            this.sheet.close();
        }
        $(document.body).removeClass('has-trail-panel');
        window.location.hash = "";
    }

    /**
     * Slides the trail panel in. The mini-map and chart are laid out once the slide has finished
     * (or immediately when the panel is already open or motion is reduced).
     */
    openTrailPanel() {
        const panel = $("#trailwindow");
        $(document.body).addClass('has-trail-panel');
        if(panel.hasClass('is-open')) {
            this.refreshTrailPanelLayout();
            return;
        }
        if(window.matchMedia('(max-width: 600px)').matches) {
            if(!this.sheet) {
                this.sheet = new BottomSheet(panel[0], {
                    handle: panel.find('.sheet-handle')[0],
                    snapPoints: [0.6, 1],
                    onSnap: (index) => {
                        if(index < 0) {
                            this.closeTrailInfo();
                        } else {
                            this.refreshTrailPanelLayout();
                        }
                    }
                });
            }
            panel.addClass('is-sheet');
            this.sheet.open(0);
        } else {
            panel.removeClass('is-sheet');
        }
        panel.addClass('is-open');

        const first = (getComputedStyle(panel[0]).transitionDuration || '0s').split(',')[0].trim();
        const duration = first.endsWith('ms') ? parseFloat(first) : parseFloat(first) * 1000;
        if(!(duration > 0)) {
            this.refreshTrailPanelLayout();
            return;
        }

        let done = false;
        const finish = () => {
            if(done) {
                return;
            }
            done = true;
            panel.off('transitionend.trailpanel');
            clearTimeout(timer);
            this.refreshTrailPanelLayout();
        };
        const timer = setTimeout(finish, duration + 150);
        panel.on('transitionend.trailpanel', (ev) => {
            if(ev.target === panel[0] && ev.originalEvent.propertyName === 'transform') {
                finish();
            }
        });
    }

    /** Re-measures the mini-map, refits it to the current trail and redraws the chart. Safe to call at any time. */
    refreshTrailPanelLayout() {
        const trail = this.currDetailTrail;
        if(!trail || !this.trailMap) {
            return;
        }
        this.trailMap.invalidateSize();
        trail.renderToTrackInfo(this.trailMap);
        this.trailMap.fitBounds(trail.getBounds());
        $("#trailchart").empty();
        if(this.show3d) {
            this.generateGraph3d(trail);
        } else {
            this.generateGraph2d(trail);
        }
    }

    hideInfo() {
        if (this.infoTimeout != null) {
            clearTimeout(this.infoTimeout);
        }
        $('#infopopup').removeClass('is-open');
    }

    /** Fades out the startup loader from index.html, then hides it. Idempotent; a no-op if it is already gone. */
    hideLoader() {
        const el = document.getElementById('apploader');
        if (!el || el.hidden || el.classList.contains('is-done')) {
            return;
        }
        el.classList.add('is-done');
        const fade = parseFloat(getComputedStyle(el).transitionDuration) || 0;
        if (fade > 0) {
            setTimeout(() => { el.hidden = true; }, fade * 1000);
        } else {
            el.hidden = true;
        }
    }

    openDialog($dialog) {
        if(this.openDialogEl) {
            this.closeDialog();
        }
        this.openDialogEl = $dialog;
        $dialog.addClass('is-open');
        $dialog.find('.dialog__body').scrollTop(0);
        this.showBackdrop(() => this.closeDialog());
        $dialog.find('.dialog__header .icon-btn').trigger('focus');
    }

    closeDialog() {
        if(this.openDialogEl) {
            this.openDialogEl.removeClass('is-open');
            this.openDialogEl = null;
            this.hideBackdrop();
        }
    }

    showInfo(message, timeout) {
        if (!timeout) {
            timeout = 4;
        }
        if (this.infoTimeout != null) {
            clearTimeout(this.infoTimeout);
        }

        $('#infopopup').html(message);
        $('#infopopup').addClass('is-open');
        this.infoTimeout = setTimeout(() => {
            $('#infopopup').removeClass('is-open');
            this.infoTimeout = null;
        }, timeout * 1000)
    }

    initMap() {
        this.lMap = L.map('lmap', {
            zoomControl: false,
            preferCanvas: true,
            renderer: L.canvas({padding: 0.5, tolerance: 12}) // L.svg()
        });

        /*
                this.topologyLayer = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
                        {
                            maxNativeZoom: 16,
                            attribution: 'Map data: &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, <a href="http://viewfinderpanoramas.org">SRTM</a> | Map style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC-BY-SA</a>)'
                        }
                );
        */
        this.topologyLayer = L.tileLayer('https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png',
                {
                    maxNativeZoom: 17,
                    attribution: '&copy; <a href="https://www.kartverket.no/">Kartverket</a>'
                }
        );

        this.satelliteLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
            maxNativeZoom: 16,
            attribution: 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community'
        });

        this.heatmapLayer = L.tileLayer('https://heatmap-external-{s}.strava.com/tiles/ride/bluered/{zoom}/{x}/{y}.png?px=256', {
            maxNativeZoom: 12,
            zoom: 12,
            attribution: 'Tiles &copy; Strava'
        });

        this.trackLayer = new L.FeatureGroup();
        this.titleLayer = new L.FeatureGroup();
        this.markerLayer = new L.FeatureGroup();

        L.control.scale({imperial: false}).addTo(this.lMap);

        if (localStorage['mtbmaps.settings.showSatellite'] === "true") {
            this.satelliteActive = true;
            this.satelliteLayer.addTo(this.lMap);
        } else {
            this.topologyLayer.addTo(this.lMap);
        }

        if (localStorage['mtbmaps.settings.showHeatmap'] === "true") {
            this.heatmapActive = true;
            this.heatmapLayer.addTo(this.lMap);
        }

        this.infoWindow = L.popup();

        if (!window.printRender) {
            this.lMap.on('zoomend', () => {
                if (this.tooltipTimer) {
                    clearTimeout(this.tooltipTimer);
                    this.tooltipTimer = null;
                }
                if (this.lMap.getZoom() > 14) {
                    if (!this.showingTooltips) {
                        this.tooltipTimer = setTimeout(() => {
                            this.tooltipTimer = null;
                            this.showingTooltips = true;
                            this.trails.forEach((t) => {
                                t.displayToolTip();
                            });
                        }, 200);
                    }
                } else {
                    if (this.showingTooltips) {
                        this.showingTooltips = false;
                        this.trails.forEach((t) => {
                            t.removeToolTip();
                        });
                    }
                }

                if (this.lMap.getZoom() > 15) {
                    this.lMap.addLayer(this.markerLayer);
                    this.lMap.addLayer(this.trackLayer);
                    this.lMap.removeLayer(this.titleLayer);
                } else if (this.lMap.getZoom() > 13) {
                    this.lMap.removeLayer(this.markerLayer);
                    this.lMap.addLayer(this.trackLayer);
                    this.lMap.removeLayer(this.titleLayer);
                } else {
                    this.lMap.removeLayer(this.markerLayer);
                    this.lMap.removeLayer(this.trackLayer);
                    this.lMap.addLayer(this.titleLayer);
                }
            });
        } else {
            this.lMap.addLayer(this.markerLayer);
            this.lMap.addLayer(this.trackLayer);
            this.lMap.removeLayer(this.titleLayer);
        }

        this.lMap.on('click', (ev) => {
            if (!mobile()) {
                this.infoWindow.remove();
            }
            this.closeContextMenu();
            this.closeTrailMenu();
            this.lMap.mouseEventToLatLng(ev.originalEvent);
        });

        this.trailMap = L.map('trailmap', {
            zoomControl: false,
            tap: false,
            dragging: !mobile()
        });
        L.tileLayer('https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png',
                {
                    maxNativeZoom: 17,
                    attribution: '&copy; <a href="https://www.kartverket.no/">Kartverket</a>'
                }
        ).addTo(this.trailMap);

        let trailToLoad = null;
        let trailIdxToLoad = -1;
        if (typeof window.location.hash === 'string' && window.location.hash.length > 1) {
            trailIdxToLoad = parseInt(window.location.hash.substr(1));
        }
        let currIdx = 0;
        let configsToLoad = Object.keys(mmConfigurations).length;

        for (let config in mmConfigurations) {
            if (mmConfigurations.hasOwnProperty(config)) {
                const trails = mmConfigurations[config].trails;
                let trailsToLoad = 0;
                const cfg = mmConfigurations[config];
                this.mainBounds[config] = L.latLngBounds();

                /** Add markers */
                for (let key in cfg.markers) {
                    if (cfg.markers.hasOwnProperty(key)) {
                        const marker = L.marker(cfg.markers[key].position, {
                            icon: createMarkerIcon(cfg.markers[key].icon, [30, 30], [15, 30])
                        });
                        /** Add them to the path layer */
                        marker.addTo(this.trackLayer);

                        marker.bindTooltip(cfg.markers[key].title,
                                {
                                    //permanent: true,
                                    direction: 'auto'
                                }
                        );
                        this.mainBounds[config].extend(cfg.markers[key].position.lat, cfg.markers[key].position.lng);
                    }
                }

                /** Add titles */
                const titleMarker = new L.marker([cfg.main.center.lat, cfg.main.center.lng], {
                    icon: createMarkerIcon('data/imgs/marker_star.png', [30, 30], [15, 30])
                });
                titleMarker.bindTooltip(cfg.title + '<br>' + trails.length + ' stier', {
                    permanent: true,
                    className: "title-label",
                    offset: [0, 0],
                    direction: 'bottom'
                });
                titleMarker.addTo(this.titleLayer);
                titleMarker.on('click', () => {
                    this.setConfiguration(config);
                });
                this.areaBounds.extend([cfg.main.center.lat, cfg.main.center.lng]);

                trailsToLoad = trails.length;

                /** Add trails */
                for (let i = 0; i < trails.length; i++) {
                    let t = new Trail(trails[i], this.levelColors, currIdx, this.infoWindow);
                    if (currIdx === trailIdxToLoad) {
                        trailToLoad = t;
                    }
                    t.loadTrail().then((trail) => {
                        trail.renderToMap(this.trackLayer, this.markerLayer, this.onMapElemClicked.bind(this));
                        this.mainBounds[config].extend(trail.getBounds().getNorthEast());
                        this.mainBounds[config].extend(trail.getBounds().getSouthWest());
                    }, () => {
                    }).finally(() => {
                        trailsToLoad--;
                        if (trailsToLoad === 0) {
                            configsToLoad--;
                            if(configsToLoad === 0) {
                                    this.setUpUI(trailToLoad);
                            }
                        }
                    });
                    this.trails.push(t);
                    currIdx++;
                }
            }
        }

    }

    setUpUI(trailToLoad) {
        try {
            this.createContextMenu();
            this.createTrailMenu();
            this.populateTrailMenu();
            this.addUIOverlays();
            this.hideInfo();
            if (trailToLoad) {
                this.onMapElemClicked(trailToLoad);
            }

            if (mobile()) {
                this.showInfo("Klikk på stiene for mer informasjon", 5);
            }
            this.configureRouteEvents();

            this.lMap.fitBounds(this.configName ? this.mainBounds[this.configName] : this.areaBounds);
        } finally {
            // Runs from a promise callback, where a throw would not reach the window error fallback.
            this.hideLoader();
        }
    }

    updateRouteStep() {
        const step = $('#routestep');
        if(this.currRoute && this.currRouteSegment >= 0) {
            step.text((this.currRouteSegment + 1) + ' / ' + this.currRoute.getSegmentCount());
        } else {
            step.text('');
        }
        const count = this.currRoute ? this.currRoute.getSegmentCount() : 0;
        $('#prevroutebtn').prop('hidden', this.currRouteSegment <= 0);
        $('#nextroutebtn').prop('hidden', this.currRouteSegment + 1 >= count);
    }

    configureRouteEvents() {
        $('#closeroutebtn').on('click', () => {
            if(this.currRoute) {
                this.currRoute.removeFrom(this.trackLayer, this.markerLayer);
                this.currRoute.removeCurrentSegment(this.trackLayer, this.markerLayer);
                $('#routewindow').removeClass('is-open');
                $(document.body).removeClass('has-route-card');
                this.currRoute = null;
                this.currRouteSegment = 0;
                this.updateRouteStep();
                this.resetMainMap();
            }
        });
        $('#prevroutebtn').on('click', () => {
            if(this.currRoute && this.currRouteSegment > 0) {
                const segment = this.currRoute.getSegment(this.currRouteSegment - 1);
                if(segment) {
                    this.currRouteSegment--;
                    $('#routeinfo').html(segment.text);
                    this.currRoute.renderSegmentMap(this.currRouteSegment, this.trackLayer, this.markerLayer);
                    this.lMap.flyToBounds(this.currRoute.getCurrSegmentBounds());
                    this.updateRouteStep();
                }
            }
        });
        $('#nextroutebtn').on('click', () => {
            if(this.currRoute) {
                const segment = this.currRoute.getSegment(this.currRouteSegment + 1);
                if(segment) {
                    this.currRouteSegment++;
                    $('#routeinfo').html(segment.text);
                    this.currRoute.renderSegmentMap(this.currRouteSegment, this.trackLayer, this.markerLayer);
                    this.lMap.flyToBounds(this.currRoute.getCurrSegmentBounds());
                    this.updateRouteStep();
                }
            }
        });

    }

    getClosestTrailStart(lat, lng) {
        let closestDist = Infinity;
        let closestTrail = null;
        for(let i = 0; i < this.trails.length; i++) {
            if(this.trails[i].getLevel() > 0) {
                const dist = this.trails[i].distanceTo(lat, lng);
                if (dist < closestDist) {
                    closestDist = dist;
                    closestTrail = this.trails[i];
                }
            }
        }
        return closestTrail;
    }

    resetMainMap() {
        this.lMap.flyToBounds(this.configName ? this.mainBounds[this.configName] : this.areaBounds);
    }

    openContextMenu() {
        this.closeTrailMenu();
        this.openDrawer(this.ctxMenu, () => this.closeContextMenu());
        this.ctxMenuVisible = true;
    }

    closeContextMenu() {
        if(this.ctxMenuVisible) {
            this.ctxMenuVisible = false;
            this.closeDrawer(this.ctxMenu);
        }
    }

    openTrailMenu() {
        this.closeContextMenu();
        this.openDrawer(this.trailMenu, () => this.closeTrailMenu());
        this.trailMenuVisible = true;
    }

    closeTrailMenu() {
        if(this.trailMenuVisible) {
            this.trailMenuVisible = false;
            this.closeDrawer(this.trailMenu);
        }
    }

    openDrawer($drawer, onDismiss) {
        $drawer.addClass('is-open').removeAttr('aria-hidden');
        this.showBackdrop(onDismiss);
        $drawer.find('.drawer__header .icon-btn').trigger('focus');
    }

    closeDrawer($drawer) {
        $drawer.removeClass('is-open').attr('aria-hidden', 'true');
        this.hideBackdrop();
    }

    showBackdrop(onDismiss) {
        if(!this.backdrop) {
            this.backdrop = $('<div class="drawer-backdrop"/>').appendTo(document.body);
            this.backdrop.on('click', () => {
                if(this.backdropDismiss) {
                    this.backdropDismiss();
                }
            });
            $(document).on('keydown', (ev) => {
                if(ev.key === 'Escape' && this.backdropDismiss) {
                    this.backdropDismiss();
                }
            });
        }
        this.backdropDismiss = onDismiss;
        this.backdrop.addClass('is-open');
    }

    hideBackdrop() {
        this.backdropDismiss = null;
        if(this.backdrop) {
            this.backdrop.removeClass('is-open');
        }
    }

    menuRow(icon, label) {
        const row = $('<button type="button" class="menu-row"/>');
        if(icon) {
            row.append($('<i class="menu-row__icon fa"/>').addClass(icon));
        }
        row.append($('<span class="menu-row__label"/>').text(label));
        return row;
    }

    levelRow(level, label) {
        const row = $('<button type="button" class="menu-row"/>');
        row.append($('<span class="menu-row__icon pill pill--dot"/>').addClass('pill--level-' + level));
        row.append($('<span class="menu-row__label"/>').text(label));
        return row;
    }

    switchRow(icon, label, on) {
        const row = this.menuRow(icon, label);
        row.attr('role', 'switch');
        row.append('<span class="switch"/>');
        this.setSwitch(row, on);
        return row;
    }

    setSwitch($row, on) {
        $row.toggleClass('is-on', !!on);
        $row.find('.switch').toggleClass('is-on', !!on);
        $row.attr('aria-checked', on ? 'true' : 'false');
    }

    drawerHeader(title, onClose) {
        const header = $('<div class="drawer__header"/>');
        const titleEl = $('<div class="drawer__title"/>').text(title);
        const close = $('<button type="button" class="icon-btn" aria-label="Lukk"><i class="fa fa-times"></i></button>');
        close.on('click', onClose);
        header.append(titleEl, close);
        return {header, titleEl};
    }

    parseUserGPX(title, data) {
        let t = new Trail({
            url: 'data/trails/tungvekter/lysloypa.gpx',
            title: title,
            level: 1,
            bidirectional: true,
            findStartText: "",
            infoText: "Opplastet av bruker",
            images: {
                trailStart: null
            }

        }, { 1: '#000000' }, 0, this.infoWindow);
        t.parseGpx(data);
        t.renderToMap(this.trackLayer, this.markerLayer, this.onMapElemClicked.bind(this), true);
        this.mainBounds[this.configName].extend(t.getBounds().getNorthEast());
        this.mainBounds[this.configName].extend(t.getBounds().getSouthWest());
        this.lMap.fitBounds(this.mainBounds[this.configName]);
        this.userAddedTrails.push(t);

        this.showInfo("Brukerdefinert sti lagt til. Denne forsvinner så snart du laster siden på nytt.", 5);

    }

    setConfiguration(key) {
        this.config = mmConfigurations[key];
        this.configName = key;
        this.ctxHeader.text(this.config.title);
        this.ctxInfo.prop('hidden', false);
        this.resetMainMap();
        this.updateStaticText();
        this.populateTrailMenu();
        if (history.replaceState) {
            window.history.replaceState(null, '', '?c=' + key);
        }
    }

    createContextMenu() {
        this.ctxMenu = $('<aside class="drawer" aria-hidden="true"/>');
        this.ctxMenu.append(this.drawerHeader('mtbmaps.net', () => this.closeContextMenu()).header);
        const body = $('<div class="drawer__body"/>');

        this.ctxHeader = $('<div class="section-label"/>').text(this.config ? this.config.title : "Alle områder");
        body.append(this.ctxHeader);

        this.ctxInfo = this.menuRow('fa-info-circle', 'Om området');
        this.ctxInfo.on('click', () => {
            this.closeContextMenu();
            this.openDialog($('#infotext'));
        });
        body.append(this.ctxInfo);
        this.ctxInfo.prop('hidden', !this.config);

        const ctxReset = this.menuRow('fa-home', 'Tilbakestill');
        ctxReset.on('click', () => {
            this.closeContextMenu();
            this.resetMainMap();
        });
        body.append(ctxReset);

        this.satelliteButton = this.switchRow('fa-satellite', 'Satellittkart', this.satelliteActive);
        this.satelliteButton.on('click', this.toggleSatellite.bind(this));
        body.append(this.satelliteButton);

        this.heatmapButton = this.switchRow('fa-fire', 'Strava heatmap', this.heatmapActive);
        this.heatmapButton.on('click', this.toggleHeatmap.bind(this));
        body.append(this.heatmapButton);

        if(!mobile()) {
            this.downloadButton = this.menuRow('fa-download', 'Eksporter bilde');
            this.downloadButton.on('click', () => {
                $('#exportpopup').html("Genererer bilde...");
                $('#exportpopup').addClass('is-open');
                leafletImage(this.lMap, (err, canvas) => {
                    canvas.toBlob( (blob) => {
                        $('#exportpopup').html("Eksport klar<br><a href=" + URL.createObjectURL(blob) + " download=\"kart.png\">Klikk her for å laste ned</a>");
                        $('#exportpopup a').on('click', (ev) => {
                            $('#exportpopup').removeClass('is-open');
                            this.closeContextMenu();
                        });
                    });
                });
            });

            body.append(this.downloadButton);
        }

        const ctxHelp = this.menuRow('fa-question-circle', 'Informasjon');
        ctxHelp.on('click', () => {
            this.closeContextMenu();
            this.openDialog($('#helptext'));
        });
        body.append(ctxHelp);

        body.append($('<div class="section-label section-label--spaced"/>').text('Tilgjengelige områder'));

        for(let key in mmConfigurations) {
            if (mmConfigurations.hasOwnProperty(key)) {
                const entry = this.menuRow('fa-map', mmConfigurations[key].title);
                entry.on('click', () => {
                    this.setConfiguration(key);
                    this.closeContextMenu();
                });
                body.append(entry);
            }
        }

        this.ctxMenu.append(body);
        this.ctxMenu.appendTo(document.body);
        this.ctxMenuVisible = false;
    }

    createTrailMenu() {
        this.trailMenu = $('<aside class="drawer" aria-hidden="true"/>');
        const h = this.drawerHeader('', () => this.closeTrailMenu());
        h.titleEl.attr('id', 'trailList');
        this.trailMenu.append(h.header);

        this.trailBody = $('<div class="drawer__body"/>');
        this.trailMenu.append(this.trailBody);
        this.trailMenu.appendTo(document.body);
        this.trailMenuVisible = false;
    }

    populateTrailMenu() {
        this.trailBody.empty();

        if(this.config) {
            $('#trailList').text(this.config.title);

            if (this.config.hasOwnProperty('routes') && this.config.routes.length > 0) {
                this.trailBody.append($('<div class="section-label"/>').text('Turforslag'));

                for (let i = 0; i < this.config.routes.length; i++) {
                    const route = this.config.routes[i];
                    const entry = this.levelRow(route.level, route.title);
                    entry.on('click', () => {
                        this.currRoute = new Route(route);
                        this.currRouteSegment = -1;
                        this.closeTrailMenu();
                        this.hideInfo();
                        this.currRoute.loadTrail().then(() => {
                            this.currRoute.renderToMap(this.trackLayer, this.markerLayer);
                            this.lMap.flyToBounds(this.currRoute.getBounds());
                        });
                        $('#routeinfo').html(this.currRoute.getDescription() + this.routeHelpText);
                        this.updateRouteStep();
                        $(document.body).addClass('has-route-card');
                        $('#routewindow').addClass('is-open');
                    });
                    this.trailBody.append(entry);
                }
            }
            this.trailBody.append($('<div class="section-label section-label--spaced"/>').text('Stier'));
            let id = 0;

            /** Need to loop trough all configs to find IDs */
            for (let config in mmConfigurations) {
                if (mmConfigurations.hasOwnProperty(config)) {
                    const trails = mmConfigurations[config].trails;
                    if (config !== this.configName) {
                        id += trails.length;
                        continue;
                    }

                    for (let i = 0; i < trails.length; i++) {
                        let trail = trails[i];
                        if (trail.level === 0 || trail.title === null) {
                            id++;
                            continue;
                        }
                        const entry = this.levelRow(trail.level, trail.title);
                        const t = this.trails[id];
                        entry.on('click', () => {
                            this.closeTrailMenu();
                            this.lMap.flyToBounds(t.getBounds());
                            this.onMapElemClicked(t);
                        });
                        this.trailBody.append(entry);
                        id++;
                    }
                }
            }
        } else {
            $('#trailList').text("");
            this.trailBody.append($('<div class="section-label"/>').text('Velg område'));

            for (let area in mmConfigurations) {
                const entry = this.menuRow('fa-map', mmConfigurations[area].title);
                entry.on('click', () => {
                    this.setConfiguration(area);
                });
                this.trailBody.append(entry);
            }
        }

    }

    requestFullscreen(elem) {
        if (elem.requestFullscreen) {
            elem.requestFullscreen();
        } else if (elem.mozRequestFullScreen) { /* Firefox */
            elem.mozRequestFullScreen();
        } else if (elem.webkitRequestFullscreen) { /* Chrome, Safari and Opera */
            elem.webkitRequestFullscreen();
        } else if (elem.msRequestFullscreen) { /* IE/Edge */
            elem.msRequestFullscreen();
        }
    }

    addUIOverlays() {
        if(!window.printRender) {
            L.Control.MtbMapsInfo = L.Control.extend({
                onAdd: (map) => {
                    const legend = document.createElement('div');
                    legend.className = 'map-legend card';
                    const row = (swatch, label) => '<div class="map-legend__row">' + swatch + '<span>' + label + '</span></div>';
                    const sw = (n) => '<i class="map-legend__swatch map-legend__swatch--' + n + '"></i>';
                    legend.innerHTML =
                        '<button type="button" class="map-legend__toggle" aria-label="Tegnforklaring" aria-expanded="true"><i class="fa fa-layer-group"></i></button>' +
                        '<div class="map-legend__body">' +
                        row(sw(0), 'Veg/sti') +
                        row(sw(1), 'Lett') +
                        row(sw(2), 'Middels') +
                        row(sw(3), 'Vanskelig') +
                        '<hr class="map-legend__sep">' +
                        row('<img class="map-legend__marker" src="data/imgs/marker_start2.png" alt=""/>', 'Start(enveis)') +
                        row('<img class="map-legend__marker" src="data/imgs/marker_you.png" alt=""/>', 'Deg') +
                        '</div>';

                    const toggle = legend.querySelector('.map-legend__toggle');
                    const setCollapsed = (collapsed) => {
                        legend.classList.toggle('is-collapsed', collapsed);
                        toggle.setAttribute('aria-expanded', String(!collapsed));
                    };
                    setCollapsed(window.matchMedia('(max-width: 600px)').matches);
                    toggle.addEventListener('click', () => {
                        setCollapsed(!legend.classList.contains('is-collapsed'));
                    });

                    L.DomEvent.disableClickPropagation(legend);
                    return legend;
                },
                onRemove: function (map) {
                    // Nothing to do here
                }
            });

            const info = new L.Control.MtbMapsInfo({position: 'topleft'});
            info.addTo(this.lMap);
        }

        L.Control.MtbMapsMenu = L.Control.extend({
            onAdd: (map) => {
                const btnDiv = document.createElement('div');
                btnDiv.className = 'map-controls';

                const addButton = (label, icon, handler) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'icon-btn';
                    btn.setAttribute('aria-label', label);
                    btn.innerHTML = '<i class="fa ' + icon + '"></i>';
                    btn.onclick = (e) => {
                        handler();
                        L.DomEvent.stopPropagation(e);
                    };
                    btnDiv.appendChild(btn);
                    return btn;
                };

                if(!mobile()) {
                    addButton('Fullskjerm', 'fa-arrows-alt', () => this.requestFullscreen(document.body));
                }
                if(mobile({ tablet: true, featureDetect: true })) {
                    this.locationButton = addButton('Min posisjon', 'fa-crosshairs', () => this.geoLocator.toggle());
                    this.locationButton.setAttribute('aria-pressed', 'false');
                }
                addButton('Stier', 'fa-directions', () => this.openTrailMenu());
                addButton('Meny', 'fa-bars', () => this.openContextMenu());

                L.DomEvent.disableClickPropagation(btnDiv);
                return btnDiv;
            },
            onRemove: function(map) {
                // Nothing to do here
            }
        });

        const buttons = new L.Control.MtbMapsMenu({ position: 'topright'});
        buttons.addTo(this.lMap);
    }

    toggleSatellite() {
        if(this.satelliteActive) {
            this.satelliteLayer.removeFrom(this.lMap);
            this.topologyLayer.addTo(this.lMap);
        } else {
            this.topologyLayer.removeFrom(this.lMap);
            this.satelliteLayer.addTo(this.lMap);
        }
        this.satelliteActive = !this.satelliteActive;
        this.setSwitch(this.satelliteButton, this.satelliteActive);
        if(localStorage) {
            localStorage['mtbmaps.settings.showSatellite'] = this.satelliteActive;
        }
    }

    toggleHeatmap() {
        if(this.heatmapActive) {
            this.heatmapLayer.removeFrom(this.lMap);
        } else {
            this.heatmapLayer.addTo(this.lMap);
            this.heatmapLayer.bringToFront();
        }
        this.heatmapActive = !this.heatmapActive;
        this.setSwitch(this.heatmapButton, this.heatmapActive);
        if(localStorage) {
            localStorage['mtbmaps.settings.showHeatmap'] = this.heatmapActive;
        }
    }

    generateGraph3d(trail) {
        const data = new vis.DataSet();
        const coords = trail.getCoords();
        const alts = trail.getAltitudes();
        let counter = 0;

        for(let i = 0; i < coords.length; i++) {
            data.add({
                id: counter++,
                x: coords[i].lng,
                y: coords[i].lat,
                z: alts[i],
                style: 50
            });
        }

        // specify options
        const options = {
            width: '100%',
            height: '100%',
            style: 'bar-size',
            showPerspective: true,
            showGrid: false,
            showShadow: false,
            keepAspectRatio: true,
            verticalRatio: trail.getHeightDiff() < 10 ? 0.1 : 0.2,
            xBarWidth: 0.0003,
            yBarWidth: 0.0003,
            xLabel: '',
            yLabel: '',
            zLabel: 'moh',
            xValueLabel: (x) => {
                return "";
            },
            yValueLabel: (y) => {
                return "";
            }
        };

        new vis.Graph3d(document.getElementById('trailchart'), data, options);
    }

    generateGraph2d(trail) {
        const data = new vis.DataSet();
        const alts = trail.getAltitudes();
        const dists = trail.getDistances();
        let curr = 0;

        for(let i = 0; i < alts.length; i++) {
            curr += dists[i];
            data.add({
                x: curr,
                y: alts[i]
            });
        }

        const options = {
            width: '100%',
            height: '100%',
            moveable: false,
            zoomable: false,
            drawPoints: false,
            style: 'bar',
            showMajorLabels: false
            // start: '0',
            // end: alts.length
        };
        new vis.Graph2d(document.getElementById('trailchart'), data, options);
    }

    showTrail3d() {
        this.show3d = true;
        $('#trail3dBtn').hide();
        $('#trail2dBtn').show();
        if(!this.currDetailTrail) {
            return;
        }
        $("#trailchart").empty();
        this.generateGraph3d(this.currDetailTrail);
    }

    showTrail2d() {
        this.show3d = false;
        $('#trail3dBtn').show();
        $('#trail2dBtn').hide();
        if(!this.currDetailTrail) {
            return;
        }
        $("#trailchart").empty();
        this.generateGraph2d(this.currDetailTrail);
    }

    openTrail(id) {
        this.onMapElemClicked(this.trails[id]);
    }

    openTrailByName(name) {
        name = name.toLowerCase();
        for(let i = 0; i < this.trails.length; i++) {
            if(this.trails[i].getTitle() && this.trails[i].getTitle().toLowerCase() === name) {
                if(this.currDetailTrail) {
                    this.currDetailTrail.removeFromTrackInfo(this.trailMap);
                    this.currDetailTrail = null;
                }
                this.openTrail(i);
                return;
            }
        }
    }

    onMapElemClicked(trail) {
        if(this.currDetailTrail) {
            this.currDetailTrail.removeFromTrackInfo(this.trailMap);
        }
        this.currDetailTrail = trail;

        window.location.hash = trail.getId();

        $("#trailinfoheader").html(trail.getTitle());
        const level = trail.getLevel();
        $("#traillevel").empty()
                .append($('<span class="pill pill--dot"/>').addClass(level > 0 ? 'pill--level-' + level : ''))
                .append(document.createTextNode(trail.getLevelAsText()));
        $("#trailchart").empty();

        const entranceImg = trail.getStartImage();
        const photo = $('.trail-panel__photo');
        if(entranceImg) {
            $('#entranceimg').attr("src", entranceImg);
            photo.prop('hidden', false);
        } else {
            $('#entranceimg').removeAttr("src");
            photo.prop('hidden', true);
        }
        $('#entranceimg').off('error').on('error', () => photo.prop('hidden', true));

        const entrance = trail.getFindStartText();
        const infoText = trail.getInfoText();
        $('#trailentrance').html(entrance);
        $("#trailinfotext").html(infoText);
        $('#trailentrance').closest('.trail-panel__section').prop('hidden', !entrance);
        $('#trailinfotext').closest('.trail-panel__section').prop('hidden', !infoText);

        const tile = (value, label) => $('<div class="stat-tile"/>')
                .append($('<div class="stat-tile__value"/>').text(value))
                .append($('<div class="stat-tile__label"/>').text(label));
        $("#trailfacts").empty().append(
                tile(Math.floor(trail.getLength() * 10000) / 10 + "m", "Lengde"),
                tile(Math.floor(trail.getHeightDiff() * 10) / 10 + "m", "Høydeforskjell"),
                tile(trail.isBidirectional() ? "Nei" : "Ja", "Enveis"));

        $("#trailcontent").scrollTop(0);
        this.openTrailPanel();
    }
}