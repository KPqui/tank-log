#!/bin/sh
# Builds native/www from the same files GitHub Pages serves (../build.sh), unchanged.
# FF_DEV=1 adds the developer-only on-device AI test screen (aitest.html + a small dev button). Store builds leave it out.
set -e
cd "$(dirname "$0")/.."
sh build.sh >/dev/null
rm -rf native/www && cp -r dist native/www && rm -rf dist
rm -f native/www/_headers
# In the native shell every file is already on the phone. A caching service worker would only intercept
# Capacitor's local server (known to break loads on Android), so the native copy gets a pass-through one.
printf '%s\n' "/* native build: files ship inside the app; no caching, no fetch handler */" "self.addEventListener('install',()=>self.skipWaiting());" "self.addEventListener('activate',e=>e.waitUntil(self.registration.unregister()));" > native/www/sw.js
if [ "${FF_DEV:-0}" = "1" ]; then
  cp native/dev/aitest.html native/dev/aitest.js native/dev/devbutton.js native/www/
  # one script tag before </body>; only in this copy, never in the repo's index.html
  sed -i.bak 's#</body>#<script src="devbutton.js"></script></body>#' native/www/index.html && rm -f native/www/index.html.bak
fi
echo "www ready (dev=${FF_DEV:-0}): $(ls native/www | wc -l) entries"
