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

Guest passes (a planned main feature: the printed guide and the guest page are its first version)
- Today each owner makes a private repo and a key by hand, and everyone with the link shares that one key.
- Goal: tap "New pass", pick plants and days, send the link. One pass per person, ends by itself, can be stopped with one tap; the guest needs no account.
- This needs a small server that hands out and ends passes, so the key never sits in the link. Decide first what it stores, who runs it, what it costs and which privacy duties follow.
- Before building: learn from real visits what guests used, skipped or misread.
- Keep the printed guide working without any of it.
- Guest mode: guests get the real Today page (same cards, how-tos and look), not a second page built beside it. They need no store access for that: the owner's app shares a small extract (type of plant, stage, targets, learned drinking and pH drift, last readings, the steps for the shared days), and the public rules and knowledge pages do the rest on the guest's phone.
- Each recommendation should link the knowledge page it rests on, and a check should flag numbers that disagree with it. Today the guest page's numbers come from the plant's own targets and logs plus fixed limits; nothing compares them with the knowledge pages.

Premix (idea after the first trip)
- A closed mix kept its pH and strength for six days (one canister measured). Let the owner save a mix as a recipe (per litre, target EC and pH) and log a top-off as "from the mix" with one tap.
- Suggest the strength and pH of the next mix from what the tank did between fills; remind when the mix is about a week old or runs low.

Learning from your own AIs
- Each run keeps what an AI offered, what was taken, skipped or undone (plant.aiLog). With a few runs: show per AI how often its advice was kept, and set it against how the plant did (readings in range, harvest).
- Only the grower's own data, on their own storage. Learning across growers needs their clear consent and a plan first.
