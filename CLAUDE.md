# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build & Development

```bash
npm run build-dev      # Development build with source maps
npm run build-prod     # Production build (minified)
npm run typecheck      # tsc --noEmit, tests included (the builds also fail on type errors)
npm test               # Unit tests (Vitest, jsdom; no browser or network needed)
npm run test:coverage  # The same, with coverage per file
npm run serve-dev      # Dev server at http://localhost:8080 with hot reload
npm run deploy-prod    # Production build + deploy via stage_and_deploy.sh
```

The current Webpack 5 toolchain works on the project's supported Node versions without any extra manual OpenSSL workaround.

### TypeScript

All source in `src/` is TypeScript with `strict` on (`tsconfig.json`), compiled by `ts-loader` inside the Webpack build; the entry is `src/app.ts`. The build uses `tsconfig.build.json`, which leaves out the tests. The Webpack config files and the scripts stay plain JavaScript and shell.

- TypeScript is held at 6.x: `ts-loader` uses the JavaScript compiler API, which TypeScript 7 does not export.
- Do not use `any` or `@ts-ignore`. When a library has no types, or incomplete ones, declare the part that is used in `src/types/`: `globals.d.ts` (`vis`, `application`, `printRender`, `dataLayer`, the `DefinePlugin` constants), `leaflet.d.ts` (additions to `@types/leaflet`), `leaflet-image.d.ts`, `css.d.ts`.
- `src/ts/types.ts` holds the configuration types (`AreaConfig`, `TrailConfig`, `RouteConfig`, `MarkerConfig`, `TrailLevel`, ...).
- `@types/jquery` marks `.click(handler)` and `.load()` as deprecated. They work; new code should use `.on('click', ...)`.

### Checks

There is no linting. There are two checks, and the deploy workflow runs the first one before the build:

**Unit tests** — `npm test`. One file: `npx vitest run src/ts/Trail.test.ts`; one test: add `-t "part of its name"`; `npx vitest` watches.

- Tests are next to the code as `*.test.ts`; `src/test/` holds the setup (`$`/`jQuery` as globals) and the helpers: `gpx.ts` (make GPX tracks, answer `$.ajax`), `FakeMap.ts`, `page.ts` (the markup of `index.html`).
- `MtbMapApplication.test.ts` runs the real class and Leaflet on the real markup, with a small mocked `Config`; tiles, canvas and `vis` are stubs.
- `Config.test.ts` checks the real trail data: files exist, levels, links between trails, tour segments. Run it after adding a trail or an area.
- A test fails on an unexpected `console.error` or `console.warn`; a test that expects one replaces the implementation with `vi.spyOn`.
- `it.fails` marks a known bug or data problem, explained in a comment. Vitest reports it when it starts to pass: then change it to `it`.
- Do not add `node` to `types` in `tsconfig.json`: it changes the type of `setTimeout` for the application code. `src/test/node.d.ts` declares the few Node functions the tests use.

**Screenshots** — `bash scripts/ui-check.sh`, for what needs a real browser (layout, tiles, charts, the loading screen). It runs the production build, serves `dist/` on 127.0.0.1:18100 and takes eight headless-Chrome screenshots into `.cache/ui-check/`: desktop 1400x900 and phone 390x844 of the area, the trail panel and `printRender`, and `desktop-3d` and `phone-3d` (`?c=tungvekter&view=3d`). The 3D shots are taken by `scripts/ui-check-3d.mjs` over the DevTools protocol: Chrome draws WebGL in software (SwiftShader), and the picture is taken once `#map3d` has had `data-idle` (MapLibre's `idle` event) for 1.5 s, not after a fixed time; one that is not idle within 90 s fails. It exits non-zero if the build fails, a shot is missing or a page logs a console error. Needs Chrome (`CHROME=...` overrides the binary) and Node 22+; look at the screenshots after UI changes. The print and trail shots can differ by a few pixels between runs: lines that cross are drawn in the order their GPX files arrive.

## Architecture

This is a **fully static** MTB trail mapping web app — no server-side logic. The built output in `dist/` is a self-contained directory that can be served from any static host.

### Data flow

All trail/route/area configuration lives in **`src/ts/Config.ts`** (a large ~2300-line file). It exports a `Record<string, AreaConfig>` keyed by area name (e.g. `tungvekter`, `asbie`, `myra`). Each area entry contains:
- `main` — title, center coords, info text
- `trails[]` — array of trail configs (title, GPX URL, level 1/2/3, bidirectional, images, infoText, findStartText)
- `routes[]` — suggested tour routes with segments
- `markers{}` — POI markers (parking, points of interest)

**Adding a new trail area:** add an entry to `Config.ts`, place GPX files under `data/trails/{area}/`, and images under `data/pics/{area}/`.

### Class structure

- **`MtbMapApplication`** — central controller. Owns both Leaflet maps, all layers, menus, and wires everything together. Instantiated as `window.application` from `app.ts`.
- **`Trail`** — loads a GPX file via jQuery AJAX, parses it, renders to the main map and/or trail panel mini-map. One instance per trail config entry.
- **`Route`** — same GPX loading as Trail, but represents a multi-segment suggested tour with step-by-step navigation.
- **`GeoLocator`** — live location tracking state machine. `state` is `'off' | 'following' | 'tracking'`. `toggle()` (the location button): `off` → `following` (marker updates and the map follows); a user drag of the map moves `following` → `tracking` (marker updates, map stays put); `toggle()` in `tracking` → `following` again; `toggle()` in `following` → `off`. Uses `watchPosition` with high accuracy, paused while the page is hidden, and calls back into `MtbMapApplication` (as `LocatorHost`) to highlight the nearest trail. The location button is shown on phones and tablets. It knows no map library: it works on a **`LocationMap`** (`src/ts/LocationMap.ts`: `showPosition`, `removePosition`, `moveTo(position, 'fly' | 'pan')`, `onUserDrag`), given with `setMap()`. `LeafletLocationMap` is the 2D map and `Terrain3D` implements it for 3D; `MtbMapApplication` gives it the map that is shown when 2D and 3D are switched, and the state and the marker go along. There is no accuracy circle, in 2D or 3D.
- **`BottomSheet`** (`src/ts/BottomSheet.ts`) — pointer-event drag helper for the phone trail panel. Manages one element and a handle with snap points (fractions of viewport height, `[0.6, 1]`), writes the height to `--sheet-height`, adds `is-dragging` during a drag and closes the sheet when dragged far below the lowest snap.
- **`Terrain3D`** (`src/ts/Terrain3D.ts`) — the 3D map: one MapLibre GL map in `#map3d`, with the topo (or satellite) tiles draped over the terrain, exaggerated 1.3 times, and a sky. `show(center, zoom)` (async; gives `false` when a later call or `hide()` overtook it), `hide()`, `getView()`, `flyToBounds()`, static `isSupported()` (WebGL 2) and `supportsOverlay()`. Data and state are given with `setTrails`, `setMarkers`, `selectTrail`, `setOverlay`, `setRoute(tour, step)` and the `LocationMap` methods at any time, kept, and drawn once the style has loaded. All zooms in this interface are Leaflet zooms: MapLibre counts zoom in 512 px tiles, Leaflet in 256 px, so MapLibre's zoom is one lower (`toMapLibreZoom`/`toLeafletZoom` in `Terrain3DData.ts`, which holds the pure functions: GeoJSON, the zoom rules of 2D in MapLibre zooms, camera padding). No jQuery, no Leaflet. `MtbMapApplication` owns the state (`terrainActive`) and the "3D" button. The `Terrain3DHandlers` tell the application of clicks on a trail or an area star, and of `onFailure()`. The compass at the bottom centre is our own control, **`Compass3D`** (`src/ts/Compass3D.ts`), with the markup and classes of MapLibre's so it looks the same: drag it to turn and tilt, click it to face north from above. Right is a larger bearing wherever the compass is held, and up is more tilt; MapLibre's `NavigationControl` turns by the angle around the button and its directions cannot be chosen; the two constants at the top of the file set direction and speed. It is added to MapLibre's top-right corner, which the stylesheet moves to the bottom centre.

### Two-map layout

There are two Leaflet map instances (and, once 3D has been switched on, the MapLibre map of `Terrain3D`):
- **`lMap`** (`#lmap`) — the main interactive map. Tile layers (topo/satellite/heatmap) and trail polylines live here. Layer visibility is zoom-dependent: title markers shown up to zoom 13, track polylines from zoom 14, trail names from zoom 15, start markers from zoom 16.
- **`trailMap`** (`#trailmap`) — the small map inside the trail panel. Shows only the selected trail's polyline. It is re-measured and refitted by `refreshTrailPanelLayout()` (`invalidateSize`) after the panel opens or the sheet snaps, because it is sized while hidden or animating.

**3D map:** `#map3d` lies over the panes of `lMap` and under its controls (z-index 500, between Leaflet's 400 and 1000), so `#lmap` is not hidden and keeps its size, and the map buttons and the legend stay in use. `body.is-3d` hides the panes, scale and attribution of `lMap`. Switching on gives `lMap`'s centre and zoom to the 3D camera, tilted 60° with north up; switching off gives the 3D camera's centre and zoom to `lMap`. Code that moves the main map should use `flyToBounds()` of `MtbMapApplication`, which moves the map that is shown, in 3D with padding that keeps the trail clear of the panel or sheet.

The 3D map shows, as 2D does and at the same zooms: the trails (dashed, by level; the selected one highlighted), their start markers and names, the area stars, the points of interest, the satellite map, a suggested tour (black, the current step red; the route card's steps move the 3D camera as they move the 2D map) and the user's position. In `following`, 3D eases to each fix and keeps the user's zoom, tilt and direction; only a one-finger or mouse drag counts as a drag, not a two-finger tilt or turn. Camera moves are MapLibre's `flyTo`/`easeTo`, which jump when `prefers-reduced-motion: reduce`. A trail, a tour, the location state and the overlay are kept when 2D and 3D are switched.

**2D only:** the Strava heatmap (its tiles have no CORS header, and WebGL cannot draw them; its switch is disabled in 3D), the image export (it switches back to 2D first), `?printRender=true` (no 3D button), user-uploaded GPX tracks, and the mini-map of the trail panel. 3D is not offered without WebGL 2.

**Lost WebGL context:** MapLibre keeps its style and draws it again when the browser gives the context back. If it has not come back after `RESTORE_TIMEOUT` (4 s) while the page is visible, `Terrain3D` calls `onFailure()` (the application goes back to 2D at the same place, with the toast of a failed load) and removes the map; the next switch to 3D makes a new map from the data it kept.

`#map3d` has `data-idle` while MapLibre is idle (everything in sight drawn, nothing moving); `scripts/ui-check-3d.mjs` waits for it.

**MapLibre is loaded on demand**: `Terrain3D` is in the main bundle and imports only types from `maplibre-gl`; the library and its CSS come with a dynamic `import()` in the chunk `mtbmaps.maplibre.[contenthash].min.js` the first time 3D is switched on. Its worker is a separate file that `webpack.config.js` emits. Why: MapLibre is about 1.2 MB minified (and a 0.5 MB worker), three times the rest of the app, and most visits never use 3D. A static value import of `maplibre-gl` anywhere would put it in the main bundle. Tests replace it with `src/test/fakeMapLibre.ts`.

### UI components

All markup is in `index.html` (static) or built by `MtbMapApplication`; all styling is in `src/css/common.css`, with no inline `style=` attributes in markup.

- **Trail panel** (`#trailwindow`) — a side panel on desktop, a draggable bottom sheet (`BottomSheet`) on phones (`max-width: 600px`). Its body is the single fragment `html/trailcontent.html`, loaded into `#trailcontent` by `src/app.ts` and filled per trail by `MtbMapApplication`. Opening it adds `body.has-trail-panel` (desktop: the map controls shift left of the panel).
- **Drawers** (area menu, trail list), **dialogs** (info/help), **toasts** (`#infopopup`, `#exportpopup`) and the **route card** (`#routewindow`) are toggled with the `is-open` class. Drawers and dialogs share one `.drawer-backdrop`; clicking it or pressing Escape dismisses the open one.
- **Design tokens** are the CSS custom properties at the top of `src/css/common.css` (colours, `--level-1..3`, radii, shadows, spacing, font sizes, `--tap`, `--panel-width`, `--ease`, `--dur`). Use them instead of literals. Every transition must use `var(--dur)`: `prefers-reduced-motion: reduce` sets it to `0ms`, which is how motion is turned off. Touch targets are at least `--tap` (44px).
- **Loading screen** (`#apploader`, `MtbMapApplication.hideLoader()`) — markup, `<style>` and a small guard script live inline in `index.html` so it paints before the deferred app bundle and `common.css` (injected by `style-loader`) arrive. Do not move its CSS into `common.css`. The guard removes it in print render and hides it after 15s or on a window error if the app never starts. The two `<head>` scripts (`vis.min.js`, the bundle) are `defer`.

### Tile sources

- **Topo (default):** `https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png` (Kartverket — note `{y}/{x}` order, WMTS convention)
- **Satellite overlay:** ArcGIS World Imagery
- **Heatmap overlay:** Strava ride heatmap
- **Terrain (3D):** AWS Terrain Tiles, `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` (terrarium encoding, up to zoom 15; Kartverket's 10 m model in Norway)

### Trail levels

- `0` — road/path (gray, not selectable in geolocation nearest-trail search)
- `1` — easy (green `#090`)
- `2` — medium (blue `#66f`)
- `3` — hard (red `#f00`)

### URL parameters

- `?c={areaKey}` — pre-selects an area on load (e.g. `?c=tungvekter`)
- `#N` — opens trail with index N in the global trails array (set by the app when a trail is clicked)
- `?view=3d` — opens in 3D; combines with `?c=` and `#N`
- `?printRender=true` — switches to print-friendly rendering (black trails, heavier weight)

### External dependencies loaded outside the bundle

`vis.js` (2D/3D elevation charts) is loaded as a global from `lib/vis.min.js` by a deferred script in `index.html`; `vis` is used as a global. jQuery is an npm package, injected as `$`/`jQuery` into the bundle by webpack's `ProvidePlugin` (`webpack.config.js`) — not imported in the modules and **not** a browser global, so `window.$` does not exist (e.g. in the DevTools console). `@types/jquery` declares them as globals, so the compiler does not notice if `ProvidePlugin` is removed.
