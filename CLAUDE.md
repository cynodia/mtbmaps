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

**Screenshots** — `bash scripts/ui-check.sh`, for what needs a real browser (layout, tiles, charts, the loading screen). It runs the production build, serves `dist/` on 127.0.0.1:18100 and takes six headless-Chrome screenshots (desktop 1400x900 and phone 390x844; area, trail panel, `printRender`) into `.cache/ui-check/`. It exits non-zero if the build fails or a page logs a console error. Needs Chrome (`CHROME=...` overrides the binary); look at the screenshots after UI changes.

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
- **`GeoLocator`** — live location tracking state machine. `state` is `'off' | 'following' | 'tracking'`. `toggle()` (the location button): `off` → `following` (marker updates and the map follows); a user drag of the map moves `following` → `tracking` (marker updates, map stays put); `toggle()` in `tracking` → `following` again; `toggle()` in `following` → `off`. Uses `watchPosition` with high accuracy, paused while the page is hidden, and calls back into `MtbMapApplication` to highlight the nearest trail. The location button is shown on phones and tablets.
- **`BottomSheet`** (`src/ts/BottomSheet.ts`) — pointer-event drag helper for the phone trail panel. Manages one element and a handle with snap points (fractions of viewport height, `[0.6, 1]`), writes the height to `--sheet-height`, adds `is-dragging` during a drag and closes the sheet when dragged far below the lowest snap.
- **`Terrain3D`** (`src/ts/Terrain3D.ts`) — the 3D map: one MapLibre GL map in `#map3d`, with the topo tiles draped over the terrain. `show(center, zoom)` (async; gives `false` when a later call or `hide()` overtook it), `hide()`, `getView()`, static `isSupported()` (WebGL 2). All zooms in this interface are Leaflet zooms; MapLibre's are one lower. No jQuery, no Leaflet. `MtbMapApplication` owns the state (`terrainActive`) and the "3D" button.

### Two-map layout

There are two Leaflet map instances (and, once 3D has been switched on, the MapLibre map of `Terrain3D`):
- **`lMap`** (`#lmap`) — the main interactive map. Tile layers (topo/satellite/heatmap) and trail polylines live here. Layer visibility is zoom-dependent: title markers shown up to zoom 13, track polylines from zoom 14, trail names from zoom 15, start markers from zoom 16.
- **`trailMap`** (`#trailmap`) — the small map inside the trail panel. Shows only the selected trail's polyline. It is re-measured and refitted by `refreshTrailPanelLayout()` (`invalidateSize`) after the panel opens or the sheet snaps, because it is sized while hidden or animating.

**3D map:** `#map3d` lies over the panes of `lMap` and under its controls (z-index 500, between Leaflet's 400 and 1000), so `#lmap` is not hidden and keeps its size, and the map buttons and the legend stay in use. `body.is-3d` hides the panes, scale and attribution of `lMap`. Switching off gives the 3D camera's centre and zoom to `lMap`. Code that moves the main map should use `flyToBounds()` of `MtbMapApplication`, which moves the map that is shown. The 3D map shows terrain and topo only: no trails, markers, location, satellite or heatmap yet. It is not offered without WebGL 2 or in print render, and the image export switches back to 2D first.

**MapLibre is loaded on demand**: `Terrain3D` is in the main bundle and imports only types from `maplibre-gl`; the library and its CSS come with a dynamic `import()` in the chunk `mtbmaps.maplibre.[contenthash].min.js` the first time 3D is switched on. Its worker is a separate file that `webpack.config.js` emits. A static value import of `maplibre-gl` anywhere would put 1 MB in the main bundle. Tests replace it with `src/test/fakeMapLibre.ts`.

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
