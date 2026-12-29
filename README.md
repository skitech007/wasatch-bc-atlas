# Wasatch BC Atlas

A 3D backcountry planning map for the Central Wasatch. Static site with no build step.

## Run locally

```bash
python3 -m http.server 8080 -d ~/wasatch-bc-atlas
```

Then open http://localhost:8080.

## Files

- `index.html`, `home.css`: home screen, two tiles (Resorts and Backcountry). The first time the app is opened on a device (nothing saved there yet), any page shows a one-time welcome: the app is free, and a Donate button to the Wasatch Backcountry Alliance's own Support page (wasatchbackcountryalliance.org/support, its donate form); `?welcome` shows it again (`theme.js`). Every other page has a tab bar with Home, Resorts, Backcountry and Forecast Accuracy (`theme.js`; the Backcountry map hides it and has the same links in its menu); a tab or back arrow for the page you're on scrolls to the top, and one for the page you just came from steps back to it rather than stacking another copy. Pages cross-fade where the browser supports view transitions
- `resorts.html`, `resorts.css`, `resorts.js`: the resorts as cards, each with the same next 15 days as its forecast page (swipe back for the last 15; each day's date sits under its weekday) and opening day, over its mountains in shaded relief; a card with a 6"+ day in the next 5 glows orange and its 6"+ days snow. Starred ones sort first, each opens its forecast
- `img/relief/`: the shaded-relief pictures behind the resort cards, from `tools/resort_relief.py`
- `snowbars.js`: the Next 15 days, on a forecast page and the resorts list (each ski day's total on top of a night and a day bar; what fell on the 15 days before off to the left, one muted bar a day, the strip opening at today), the snow colours (snow, mix, rain, 6"+ day) and the weather glyphs
- `backcountry.html`, `backcountry.css`, `app.css`: the 3D map, full screen (no tab bar on this page). Photo or Topo base, zoom to 19; turn ±90° and a 360° spin beside the zoom buttons (the turn buttons on mouse screens only); the shading's colour key on the map. A Menu button opens one page at a time: Tours › a canyon › its tours (Save all maps at the top saves every tour's map in that canyon at once), the picked tour (also a card beside the Menu button), Base map, Shading › Avalanche rose, Layers, and Home / Resorts / Accuracy. On phones the menu rises from the bottom and drags down to close; on wide screens it pops up from its button
- `app.js`: map, layers, avalanche rose, tours, and the tour card (distance, gain, time, high point; Start tour records your GPS track on the phone, Past tours lists those recordings, Learn more folds the profile, hazard numbers, runs, UAC slides and sources)
- `risk.js`, `avalanche.js`: the Avalanche sheet (today's UAC rating, the last 7 days, four red-flag numbers, UAC's YouTube videos) and its red-flag thresholds; each tour in the list and on its card gets today's Avaluator answer (Normal caution, Extra caution, Not recommended) from the UAC rating and its terrain class
- `tools/terrain_wasatch.py`: AutoATES-method terrain class and runout reach tiles (`tiles/runout/`), the tours (`data/tours.geojson`, from `tools/tours.json`: computed lines, map slope/aspect at each named run, avalanche-death locations nearby) and NHD streams. Needs `tools/requirements.txt`
- `manifest.webmanifest`, `sw.js`, `icon-*.png`: add-to-home-screen app and offline shell. The app's own files are served from a cache made for each deploy, so pages open without waiting on the network; the worker stamps the deploy's version into `sw.js`, and a deploy reaches phones as one set (a page opened in the seconds before it switches over reloads once). With no signal: map tiles and the app's terrain tiles come from caches kept across deploys (a tour viewed, or saved with "Save this tour's map" or a canyon's "Save all maps", draws on the skin track; bump `TERRAIN` in `sw.js` after rebuilding `tiles/`), the map shows the last saved UAC rating (up to 3 days, marked with when it was saved, or as expired once its day is over) and the last saved Alta forecast (up to 48 hours), and the UAC video player waits for signal
- `dem.js`: terrain maths shared by the page and workers (Terrarium decode, Horn slope/aspect). Past the elevation data's zoom 15, and for 512 px tiles on sharp screens, slope is worked out at the data's own pixels and the gradient blended between them, so the slope bands stay smooth to zoom 18; ATES and runout classes are drawn the same way from their zoom-14 tiles, each pixel taking the class with the most weight among its four nearest data pixels
- `tile-worker.js`: renders slope / aspect / rose-match / ATES / runout tiles off the main thread
- `lib/`: MapLibre GL JS 5.24.0, unchanged from the npm package (BSD-3 licence alongside), served with the app so the map doesn't depend on a CDN
- `forecast.html`, `forecast.css`, `forecast.js`: one resort's snow forecast, `forecast.html?r=alta|snowbird|brighton|solitude|palisades` (next 15 days with a night/day bar per ski day; day/night, weather video, UDOT Cottonwoods' newest Instagram posts (Alta), hourly, live cams with picture age, trail map, observed, NWS discussion, models)
- `alta3d.html`, `alta3d.css`, `alta3d.js`, `alta3d-gl.js` (the drawing, plain WebGL2, no library), `alta3d-load.js` (unpacks the ground off the main thread): Alta in 3D, opened with `Map | 3D` on Alta's Map tab. Snow-covered ground from 1 m lidar, every mapped run, lift and sidestep, cliffs in red with their height, ground above a cliff in orange, ground with no way down in pink, slope, contours, trees and the aerial photo as layers. Tap the snow: slope, facing, the cliff below and the way down to a lift. Tap a run: length, drop, steepest, cliffs beside it, Fly it, Entrance. Camera pins open a photo of the gate or entrance; where there's none, a 3D view of it, until you add your own (kept on the phone only, IndexedDB). `?run=NAME` opens on a run. One visit with a signal saves all of it (about 13 MB) for offline
- `tools/alta3d_fetch.py`, `alta3d_terrain.py`, `alta3d_pack.py`, `alta3d_photos.py`: build `tiles/alta3d/v1/` and `data/alta3d_photos.json`, in that order. After a rebuild, write to `v2` and change `DATA` in `alta3d.js`, so phones fetch the new files
- `alerts.js`, `worker/push.js`: powder alerts. The bell on Alta's forecast page subscribes the phone to web push (on an iPhone, once the app is on the Home Screen, iOS 16.4+); with alerts on, a tap opens Test and Turn off, and the app checks in as it opens, so a phone that has dropped off the list goes back on; the Worker sends Alta's 6"+ mornings (its report's 24 h snow, at 6:30 am, again at 7:30 if the report is late) and 6"+ forecasts for the coming ski day (at 5 pm MST), each at most once a day. The message is encrypted for the phone (RFC 8291) and signed with the app's VAPID key (RFC 8292) in WebCrypto, no libraries; `tools/push_check.mjs` checks both against the RFC's worked example and a stand-in push service
- `tools/model_test.py`: which weather models and rules make the best water forecast, tested winter by winter (see Checked and not used)
- `forecast-data.js`: fetches and blends the forecast data for a resort; shared by the forecast, resorts and home pages and the map panel
- `data/resorts.json`: each resort's forecast point, SNOTEL, NWS grid, base/peak, opening day and cams, with sources
- `snow.js`: snow maths (Alta's measured snow-to-water ratio, rain/snow split, Kuchera for Palisades Tahoe, weighted blends)
- `tools/calibrate.py <resort>`: measures each model's corrections at that resort's SNOTEL (water by lead day, storm direction, temperature by month and in storm hours); writes `data/<resort>_calibration.json`
- `scorecard.html`, `scorecard.js`: Forecast Accuracy, how the Alta forecast has done against Atwater
- `worker/index.js`, `wrangler.jsonc`: Cloudflare Worker that serves the site and, each morning, saves the forecast, Atwater readings and Hidden Peak wind (KV), learns the wind correction, and serves `/api/scorecard`, `/api/corrections`, `/api/avalanche` (UAC Salt Lake danger and history from avalanche.org, plus saved Hidden Peak wind) `/api/uphill` (Alta's uphill-travel status, read off alta.com/uphill-travel), `/api/report` (Alta's snow report), `/api/widget` (for the iPhone widget: Alta's ski days for the coming week built as the Alta page builds them, minus the NWS line, with Alta's report and the Salt Lake danger, cached 30 min), `/api/video?r=` (newest weather videos) and `/api/camtimes?r=` (when each cam picture was taken) `/photo/{z}/{x}/{y}.jpg` (the map's aerial photo at zooms 15–17, kept in Cloudflare's cache) and `/api/om/forecast|ensemble|previous` (Open-Meteo for the resorts' own points, kept 15 min in Cloudflare's cache; the forecast pages use it when Open-Meteo doesn't answer the phone directly, as it limits each internet address). It also serves `sw.js` with the deploy's version added to the cache name
- `data/`: data snapshots, each with its source recorded inside the file

## Deploy

Live at https://wasatch-bc-atlas.mattsanford.workers.dev (Cloudflare Workers, static assets plus `worker/index.js`).

```bash
npx wrangler@4 deploy
```

`.assetsignore` keeps the worker, tools and git files off the public site. The nightly job runs at 12:30 UTC; `POST /api/run` with the `x-run-key` header (the `RUN_KEY` worker secret) runs it by hand (`?job=am` or `?job=pm` runs that powder alert). Powder alerts need the `VAPID_JWK` secret (for local runs, in `.dev.vars`, which stays out of git and off the site).

## Data rule

No invented data. Every number comes from one of these sources:

| Data | Source |
|---|---|
| Elevation, slope, aspect, route stats | AWS Terrain Tiles (Terrarium; USGS 3DEP in the US), calculated in the browser |
| Basemaps | USGS The National Map: Topo, and Imagery Only to zoom 16; past that, USGS NAIP Plus (imagery.nationalmap.gov, public domain; a winter, snow-on flight over the Cottonwoods) drawn as 1024 px images by the worker |
| Avalanche paths | Utah SGID Avalanche Paths (1989 Wasatch Canyons Master Plan), State of Utah UPLAN copy, snapshot 2026-10-12 |
| Forecast zones | UGRC SGID, UAC Forecast Zones |
| Route ratings and stats | Utah Avalanche Center route pages (`data/uac_routes.json`) |
| Elevation bands | UAC Salt Lake advisories: <8,000′, 8,000–9,500′, >9,500′ |
| Snow per inch of water (Utah resorts) | Shape: NWS co-op station ALTA (420072, 8,710 ft) daily new snow and water via ACIS, by the Atwater SNOTEL's hourly temperature while it fell, every day with 0.20"+ of water since October 2022. Level: moved to Alta's mid-mountain study plot (9,662 ft, the snow Alta reports), daily new snow and water from alta.com/weather (`tools/alta_plot_history.py`, kept out of the repo), fitted on 90 whole storms: the table read 1.5°F warmer and 14% higher (`tools/snow_ratio.py`, written into `data/<resort>_calibration.json`). Checked by replaying past forecasts (`tools/backtest_snow.mjs`): over 52 storms from Nov 2024 to Nov 2026, the day-ahead forecast came to 97% of the plot's snow (the co-op-only table 78%, Kuchera 134%) |
| Resort forecast models | Open-Meteo forecast and ensemble APIs (NBM, ECMWF's AI model AIFS, GFS, GEM; ECMWF and GFS ensembles), fetched live |
| Correction factors | Open-Meteo Previous Runs API vs each resort's SNOTEL, winters 2024–25 and 2025–26 and 2026–27 to Dec 15 (`data/<resort>_calibration.json`): 1308 Atwater (Alta), 766 Snowbird, 366 Brighton (Brighton and Solitude, which has none of its own) |
| Resort forecast points | Alta: the original point (40.5884, −111.6386, 9,895 ft). Others: on the OpenStreetMap ski-area outline at the height halfway between base and peak, from AWS Terrain Tiles |
| Base and peak heights, opening days | Ski Utah resort pages and its 2026–27 opening-dates list (Oct 1, 2026) |
| Live cams | Alta's and Snowbird's own cam pictures (Alta: alta.com/weather, its DigitalOcean and PrismCam feeds; Snowbird: snowbird.com webcams, HDRelay), shown as published and reloaded every minute; Brighton's and Solitude's own YouTube live streams, in YouTube's player; Palisades Tahoe's cams load inside its own page, so the app links there |
| Snow level, NWS snow, alerts, forecast discussion (through the Worker's `/api/nws/` copies when the NWS server is slow) | NWS api.weather.gov, each resort's grid cell (Alta SLC 108,167; Snowbird 107,166; Brighton 110,166; Solitude 109,167) |
| Observed snow | Each resort's SNOTEL (above), fetched live |
| Past 15 days (swipe back on Next 15 days) | Alta: its mid-mountain plot's daily new snow (Alta's report, `/api/report`). Other resorts: their SNOTEL's daily snow-depth gain, as on What fell (fresh snow settles, so it can run under what fell) |
| Resort card backgrounds | Shaded relief from AWS Terrain Tiles (Terrarium; USGS 3DEP in the US), zoom 13 around each forecast point, lit from the northwest (`tools/resort_relief.py`) |
| Alta snow report (24 h on What fell, Report tab) | Alta's own report on alta.com/weather (the `window.Alta` data its page is built from): 24 h snow, storm total, base, season total, mid (9,662 ft) and top-of-Collins (10,443 ft) temperatures, wind, road status, lifts and runs open, and the mid-mountain plot's new snow and water hour by hour for the last 25 hours (step 9 below); read by the worker (`/api/report`), cached 15 min. Other resorts: their SNOTEL and the forecast's current hour |
| Trail map (Alta) | Alta's 2026–27 trail map as published on alta.com/plan-your-trip (the image shown there, and the PDF it links to), loaded from Alta's own image host |
| Alta in 3D: ground, cliffs, trees | USGS 3DEP lidar (public domain): 1 m bare-earth elevation flown 2018, 2020 and 2023 (the 2018 and 2023 surveys agree to 6 cm at the median) and the 2018 point cloud. A cliff is 1 m ground of 55° or more (followed while it stays over 50°) that drops at least 10 ft; "above a cliff" is ground whose fall line goes over one. Trees are the lidar's own treetops |
| Alta in 3D: the way down | Worked out from the ground: the easiest line to a lift bottom that never crosses ground over 53° or a cliff, and "no way down" where there is none. It knows nothing of closures, ropes, snow or avalanche danger |
| Alta in 3D: runs, lifts, lodges, peaks | OpenStreetMap (© OpenStreetMap contributors, ODbL; so is `alta.json`), names and difficulty checked against Alta's 2026–27 trail map. "Not on the trail map" marks the lines OpenStreetMap has and Alta's map doesn't. Snake Pit (permanently closed) was placed by eye from Alta's map. On Alta's map but with no line in OpenStreetMap, so not drawn: So Long, Upper Big Dipper, Upper Sleepy Hollow, High Race Course, High Sunspot, Christmas Tree, Fred's Slot, Baldy Shoulder, West Rustler, Supreme Bowl, Supreme Access, Catherine's Area, Backside Area and the Snowbird gates |
| Alta in 3D: photos | Flickr and Wikimedia Commons photos under CC BY, CC BY-SA or in the public domain, made smaller (one cropped); each shows its author and license and links to its page, all listed in `data/alta3d_photos.json`. Pinned only where the photo's own title, tags, GPS or a sign in it says it is |
| Alta in 3D: gates and splits | Matt's photos and directions (Dec 27-28, 2026) for the three gates at the top of Collins and the split at the top of the High Traverse, and what each one gets you to; the signs in the photos; three entrances, with Eddie's through the highest: firsttracksonline.com thread 12054 (2016); the rope over a cliff band on the way to Eddie's: slopelab.com/high-traverse-alta. The lines are OpenStreetMap's; the way from the top gate to Eddie's isn't mapped, so only the last sidestep is drawn; nor is the lower track at the split. The Castle hike, left off the Sugarloaf chair into Devil's Castle and the Castle Apron: Matt's photos (Dec 28, 2026); the Apron as a bootpack beyond Devil's Castle: unofficialnetworks.com/2025/01/17/alta-devils-castle-apron; its line isn't mapped either, and the cliff warning is from the app's own cliff list (USGS lidar) |
| Weather video (Alta) | Meteorologist Chris Tomer's daily Mountain Weather Update (YouTube @TheChristomer): newest uploads from the channel's public YouTube feed via the worker (`/api/video`, cached 30 min), played in YouTube's player |
| Cam picture age | Each cam picture's Last-Modified header, read by the worker (`/api/camtimes`); PrismCam's clock runs ahead, so Alta's Mount Baldy and Albion Basin show none |
| Temperature and storm-direction corrections | Open-Meteo Previous Runs (temperature, and precipitation to find storm hours) and archived GFS 700 mb wind vs each resort's SNOTEL, winters 2024–25 and 2025–26 and 2026–27 to Dec 15 |
| Wind correction (Alta only) | Learned nightly from NWS station HDP (Hidden Peak) vs saved Alta forecasts |
| Powder alerts | Morning: Alta's report on alta.com/weather, 24 h snow (only once that day's report is out). Evening: the coming ski day (6 pm to 6 pm) as the Alta page forecasts it (`/api/widget`). The line is 6", the forecast's orange "6"+ day" |
| Tour answer for today (Normal caution / Extra caution / Not recommended) | Avalanche Canada's Avaluator 3.0 Trip Planner (2025, avalanche.ca/avaluator): the UAC Salt Lake overall rating (the zone's highest, which the Avaluator uses for Challenging and Complex terrain, and the stricter choice for Simple) against the tour's terrain class, the highest AutoATES class on its line for more than 15 m. The chart is a gradient; `avalanche.js` holds its colour at each crossing, a crossing on a boundary (Moderate × Challenging) taking the more serious side. Not shown when there's no rating or the saved one is past its day |
| Avalanche danger and history | Utah Avalanche Center via the avalanche.org public API (overall rating only; the rose and problems need a UAC API token). The line under the rating is the first sentence of the danger scale's travel advice (avalanche.org) |
| Avalanche videos | Utah Avalanche Center's YouTube channel (@UtahAvalancheCenter), its uploads playlist in YouTube's player |
| Road status (Alta page) | UDOT Cottonwoods on Instagram (@udotcottonwoods): Instagram's own profile embed (instagram.com/udotcottonwoods/embed), cropped to its row of newest posts, and a link |
| Red-flag thresholds | avalanche.org "Loading / Loading Rate" (12" new snow or 1" water in 24 h); Avalanche Canada glossary, wind transport (25–40 km/h ≈ 15 mph+) |
| Terrain class (ATES) and runout reach | AutoATES v2.0 method and default thresholds (Toft et al. 2024, github.com/AutoATES/AutoATES-v2.0), simplified; USFS/NLCD Tree Canopy Cover 2025 |
| Tour endpoints | OpenStreetMap (© OpenStreetMap contributors, ODbL), USGS GNIS, the WBSkiing.com location list, Powder Project; ids in `tools/tours.json`. A few objectives are the highest ground within 250–450 m of a sourced point (labelled so). Lines are computed, not surveyed, except Suicide Chute (OpenStreetMap way 1382646254) |
| Tour names | Matt's photos: onX Backcountry screenshots, a Reddit comment, White Cloud Concierge's list; plus UAC route pages. Names only; onX lines were never traced |
| Tour guides | WBSkiing Guide (wbsguide.com) route pages: trailheads, skin tracks, vertical, distance, run difficulty/slope/aspect; Powder Project line stats; UAC route ratings; UAC avalanche reports read one by one (linked on each row). Paraphrased, each note linked to its page |
| Avalanche deaths near a tour | WBSkiing.com location list, entries of type AvalancheFatality (`data/avalanche_deaths_wbs.json`) |
| Access status | Alta uphill travel (alta.com, live); Mill Creek road (Salt Lake County 3/15/2026 update, Trails Utah) |
| Streams (terrain traps) | USGS National Hydrography Dataset, large-scale flowlines |
| Route-planning rules of thumb | Cody Townsend's route-planning talk: vertical ÷ hourly pace, overhead hazard time, creek-bed traps, low-angle terrain (~20–25°) with nothing above on high-danger days, map slope misses micro-features |
| Recorded tours | Your phone's GPS (browser Geolocation API) while the app is open; climb from the 3DEP elevation under each fix with a 5 m dead band; kept only on the phone (localStorage) |

## How the snow forecast is made

The app shows the numbers only; this is the method behind them (it used to sit behind the Models tab).

1. **Water.** Hourly precipitation from NBM, ECMWF's AI model (AIFS), GFS and GEM at the resort's forecast point, via Open-Meteo. AIFS replaced ECMWF 0.25° on 2026-12-20: in a leave-one-winter-out test (`tools/model_test.py`, every correction fitted on the other winters) it cut Alta's water miss against the co-op ALTA from 0.243" to 0.236" a wet day 1 day ahead (better in all three winters) and from 0.267" to 0.243" 2 days ahead, and against each resort's SNOTEL (calendar days) it broke even or helped at all five resorts (`tools/model_test.py resorts`: 1 day ahead from +1.4% at Alta to −5.0% at Solitude, 3 days ahead −1.6% to −10.9%). Replayed for snow (`tools/backtest_snow.mjs`, against the co-op), the 1-day miss went 3.0" → 3.0", 2.9" → 2.8" and 2.6" → 2.5" a wet day in the three winters, and the blend's temperature in storm hours ran 0.1°F further off. AIFS has no wind gusts or freezing level; those come from the other three.
2. **Resort correction.** Each model's water is multiplied by its factor for that lead day (1–7; days 8–15 use day 7's), measured over the winters since 2024 (Nov 15 – Apr 15) against the resort's SNOTEL. Models with smaller day-to-day error after correction get more weight in the blend.
3. **Storm direction.** Each day is labelled by its 700 mb wind (NW, W, SW, other); each model's water is scaled again for that direction, pulled toward no change where there were few wet days.
4. **Temperature.** Each model's temperature is corrected against the SNOTEL in 3-hour blocks: a table by calendar month, averaged (Alta only) with a rolling 14-day bias re-measured each morning, plus a storm-hour adjustment in hours with precipitation.
5. **Snow per inch of water.** Utah resorts: Alta's measured table by temperature (row above), applied at the SNOTEL's height (forecast-point temperature plus `offset_f`), giving snow as Alta's mid-mountain plot measures it. Rain counts as no snow, so this covers the rain/snow split and the density in one step. Palisades Tahoe: rain/snow split from 32°F (all snow) to 37.4°F (all rain), Jennings et al. 2018, and the Kuchera ratio.
6. **Days 5–15.** The average of the 82 ECMWF and GFS ensemble runs, corrected the same way, instead of the four-model blend. The ECMWF ensemble is corrected with ECMWF 0.25°'s numbers, which `tools/calibrate.py` still measures.
7. **Odds and ranges.** The same steps on all 82 ensemble runs give the chance of 6"+; the likely range is the middle half of the runs centred on the blend, widened by running the forecast 1.8°F warmer and colder (`TEMP_SPREAD_F`).
8. **Everything else** (temperature, feels like, wind, cloud, freezing level) is the weighted blend of the four models; snow level is the NWS grid's, for about 7 days. Wind at Alta is corrected nightly against Hidden Peak.
9. **Hours already gone (Alta).** Each hour Alta's mid-mountain plot (9,662 ft) has measured counts its new snow and water instead of the forecast's, for every model, ensemble run and the NWS line alike, so a day under way is what fell so far plus the forecast for the rest. The plot's last 25 hours come with Alta's report (`/api/report`, `hourly`); the models are fetched from the day before so today's evening before (6 pm to midnight) is in it.

Bars are blue when at least 85% of the water falls as snow, green when at most 15% does, purple in between, orange for any 6"+ day. Days run 6 pm to 6 pm; each hour's snow and water is what fell in the hour ending then, so the 6 pm hour closes the day.

## Alta in 3D: what it can't know

Cliff heights and ways down are measured on bare summer ground. A deep snowpack fills small cliffs, and a thin one leaves rocks that aren't marked. Mapped lines can be several metres off, which in a chute matters. Drops under 10 ft aren't marked. Closures, ropes and avalanche danger aren't in it: the ropes and patrol's signs win.

## Checked and not used

- **The HRRR, ECMWF 9 km, ECMWF's AI model alongside ECMWF 0.25°, and big-storm rules** (2026-12-20, `tools/model_test.py`, Alta, against the co-op ALTA, Nov 2024 to Dec 2026, each winter scored with corrections fitted on the others). Adding the HRRR (3 km; its archive has 1 day ahead only) left the 1-day water miss at 0.242" vs 0.243" and caught fewer 0.4"+ days. ECMWF 9 km in 0.25°'s place (archive from Nov 2025) moved it 0.273" to 0.272", where AIFS gave 0.262". Adding AIFS as a fifth model helped less than putting it in ECMWF 0.25°'s place. Two rules for big storms, leaning toward the wettest model and stretching days over 0.2", were fitted per winter and came out at no change: on days the blend forecasts 0.4"+ of water the co-op measured 2–4% more, so the blend isn't low on big days it sees coming. None of these would have caught Dec 11–15, 2026 (1.5–1.7" of water forecast 1 day ahead, 3.0" measured): every model missed it.
- **Stronger storm-direction scaling from Alta's co-op** (2026-12-17). Replayed 1-day-ahead against the co-op ALTA (`tools/backtest_snow.mjs`, Nov 2024 to Dec 2026, 128 wet days), the forecast's water still ran 17% low in NW flow and 21% high in SW flow after the SNOTEL-fitted direction scaling. A per-direction factor fitted to the co-op on two winters and tested on the third moved the error by under 0.1" a day, better in some winters and worse in others, so it isn't applied. The NW storm of Dec 12, 2026 (0.44" of water forecast, 1.12" measured) was missed by every model, not by the correction. Per-direction model weights were checked too: no model stands out in NW flow (GFS is slightly best), so they stay as they are.
- **PEAKS 2.0-style inversion correction** (2026-10-26). OpenSnow says models run too warm in valleys on calm, clear nights. At Atwater, after the month and hour temperature table, calm (≤5 mph), clear (≤25% cloud) nights show no consistent leftover bias: NBM was 5.5°F too warm in 2024–25 but 2°F too cold in 2025–26, GFS flips sign too, and ECMWF runs about 1–2°F too cold rather than warm. Alta's basin drains cold air rather than pooling it, so the correction isn't applied.

## Run your own copy

The live site deploys only from the maintainer's machine; no Cloudflare credentials live in this repo or on GitHub. To run the Worker yourself, on your own Cloudflare account:

```bash
npx wrangler@4 kv namespace create SCORE      # put the id it prints into wrangler.jsonc
npx wrangler@4 secret put RUN_KEY             # any long random string; guards POST /api/run
npx wrangler@4 secret put VAPID_JWK           # powder alerts: a P-256 private key as a JWK (none: the bell stays hidden)
npx wrangler@4 deploy
```

The pages work without the Worker too (see Run locally); the scorecard and saved wind just stay empty.

## Contributing

Fork the repo and open a pull request against `main`. Keep to the data rule above: any new number needs a source in the table. Never commit keys, tokens or `.dev.vars`.

## License

The code is MIT licensed (`LICENSE`). MapLibre GL JS in `lib/` keeps its own BSD-3 licence. The files in `data/` and `tiles/` are derived from the sources in the table above and stay under those sources' terms, including OpenStreetMap data (© OpenStreetMap contributors, ODbL). Tour notes paraphrase and link the pages they came from. Resort logos are each resort's trademark, so they aren't in the repo: `logos/` is git-ignored, and without it the app shows each resort's initials instead. The home-screen app icon is Alta's own (alta.com/icons/android-chrome-512x512.png, saved as `logos/app-icon-512.png` and scaled to 192 and 180); a copy without `logos/` can point the `apple-touch-icon` links and `manifest.webmanifest` back at the plain `icon-*.png` files. The home page's Resorts and Backcountry tiles use pictures Matt supplied, also kept in `logos/`: the two photos (`tile-resorts-photo.webp`, `tile-backcountry-photo.webp`), the Alta mountain sticker (`tile-alta-sticker.png`) and the Cottonwood Canyons "Roads to Recreation" seal (`tile-cottonwood.png`), each cut out of its background; without them the tiles show their plain art.

This is a planning aid, not an avalanche forecast. Check the Utah Avalanche Center and make your own decisions in the field.
