# UX update: modern look and a trail panel that keeps the map visible

Date: 2026-12-16 · Branch: `ux-update` (experimental, not deployed)

## Intent

Make mtbmaps.net feel current and pleasant to use, especially on a phone at
the trailhead, without changing what the site does. Today the interface is
functional but dated: a trail detail sheet that hides the map, full-height
drawers with black divider lines, large black-outlined buttons, and a phone
layout that is zoomed out to 71% instead of sized for phones.

## Goals

- A consistent visual language: one type scale, one spacing scale, one set
  of colours, defined once as CSS custom properties.
- The map stays the hero. Everything else sits on soft white cards with
  rounded corners and light shadows.
- Trail details open beside or below the map instead of covering it.
- Proper phone sizing with comfortable touch targets (44px minimum).

## Non-goals

- No change to trail data, GPX files, map tile sources, URL parameters
  (`?c=`, `#N`, `?printRender=true`) or the feature set.
- No new navigation model, search, or persistent trail list (that was
  option 3).
- No framework, CSS preprocessor or new runtime dependency.
- Norwegian UI text stays as is.

## Anti-goals

- Print rendering (`?printRender=true`) and image export must not regress.
- Difficulty colours must stay recognisable: green `#090`, blue `#66f`,
  red `#f00` on the map lines.
- Nothing that makes the map harder to reach or slower to load.

## Approaches considered

1. **Restyle only.** Same layout and behaviour, new styling. Lowest risk,
   but the trail sheet still hides the map, which is the most dated part.
2. **Restyle plus a new trail panel (chosen).** Restyle everything, and
   turn the trail detail sheet into a side panel on desktop and a pull-up
   sheet on phones. Fixes the biggest usability problem at moderate cost.
3. **Full rethink.** Also rework navigation. Largest, most likely to break
   habits, and not needed to make the site feel modern.

Picked by the user: option 2.

## Design

### Foundations

- CSS custom properties in `src/css/common.css` for colours, radii,
  shadows, spacing and type sizes. Accent: forest green. Surfaces: white
  with a soft shadow; no black borders.
- Difficulty shown in the UI as small coloured pills (Lett / Middels /
  Vanskelig), using the existing level colours.
- Inline styles in `index.html`, the `html/trailcontent_*.html` fragments
  and the script-built markup move into classes.
- Viewport becomes `width=device-width, initial-scale=1`; sizes that were
  inflated to compensate for the 0.71 zoom are brought back down.

### Map controls

- Top-right buttons: smaller (44px), white, borderless, soft shadow.
- Legend: compact card; on phones it collapses to an icon that expands on
  tap.

### Menus (area menu and trail list)

- Slide-in drawers with a dimmed backdrop; tap outside or the close button
  to dismiss.
- Roomy rows with hover/active states, thin light separators, section
  labels in small caps.
- Satellite and heatmap become real toggle switches.

### Trail panel

- **Desktop (over 600px):** a panel about 440px wide on the right edge.
  The main map stays visible and interactive beside it.
- **Phones:** a sheet that rises from the bottom to about 60% of the
  screen, with a handle that drags or taps it to full height.
- **Content order:** entrance photo (when there is one), title with
  difficulty pill and close button, a row of stat tiles (length, height
  difference, one-way), mini-map, elevation chart with the 2D/3D toggle,
  "Litt om stien", "Adkomst".
- In the narrower panel the mini-map and chart stack vertically.
- Closing behaves as today (close button; `#N` handling unchanged).

### Info and help windows

- Same content, restyled as centred cards on desktop and full-height
  sheets on phones, sharing the panel header style.

### Route guide and loading message

- Route guide: a floating card at the bottom with previous/next buttons, a
  step counter ("2 / 7") and a close button.
- Loading/info message: a small floating pill instead of a wide bar.

## Calls made by the builder (not decided by the user)

- Keep the Ubuntu typeface and Font Awesome 5.7.2, to limit scope; only
  sizes and weights change.
- The phone sheet is hand-written (pointer events), with no library.
- `index_mobile.html` appears unused by the app and is left alone.
- Phone/desktop split keeps using the existing `is-mobile` check for
  behaviour and the 600px media query for layout.

## Left to the builder

- Exact colour values, radii, shadow and spacing scale.
- Animation timings (keep them short; respect `prefers-reduced-motion`).
- How the Leaflet maps and vis.js chart are re-measured when the panel
  opens or the sheet changes height.

## Verification

There are no automated tests. Each step is checked by building
(`npm run build-dev`, `npm run build-prod`) and loading the app in headless
Chrome at desktop (1400x900) and phone (390x844) sizes: area view, trail
panel, menus, route guide, and `?printRender=true`.
