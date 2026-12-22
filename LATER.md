# Later (not urgent)
Checks: `node tools/test.js`. On a release raise `APP_V` in app.js, `CACHE` in sw.js and every `?v=` together.

Clean-up
- app.js is one 3,400-line file: split by screen, starting with storage and sync.
- The same "app: why things moved" write is repeated in many places: one helper.
- `Rules.ack`/`Steps` build text by cutting sentences with patterns: store parts instead.
- Sensor days, photos and data share one small browser store (localStorage): move them to IndexedDB.

Urgent cases the app does not recognise yet (need a decision or a source first)
- Mould, slimy roots, wilting or pests written in a note (only a check that was set up for it reacts).
- Indoor humidity too high in bloom (only drying, jars and the outdoor forecast react).
- Water or indoor air too cold; air pump or power failure; a leak.
- Runoff EC or feed strength in coco and soil.
- Harvest: no step says "check if it's ready" near the expected end of bloom.

Learning
- pH corrections are still few per tank: with 10 or more, check whether stage and strength change the dose enough to model them apart.
- Drinking and watering rhythm still use the last few logs. Replays found nothing better yet; try again with more runs.
- Save the pH product's name with each correction (doses differ between products).
- Learning from other growers: only with their clear consent, as anonymous numbers (never notes, photos, places or dates), and with a plan for storage and wrong data first.
