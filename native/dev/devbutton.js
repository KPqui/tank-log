/* Developer builds only (FF_DEV=1): a small corner link to the on-device AI test. Never in store or Pages builds. */
(function () {
  if (!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())) return;
  const a = document.createElement("a");
  a.href = "aitest.html"; a.textContent = "AI test";
  a.style.cssText = "position:fixed;left:8px;bottom:calc(env(safe-area-inset-bottom) + 8px);z-index:9999;font:12px system-ui;padding:4px 9px;border-radius:9px;background:rgba(0,0,0,.45);color:#fff;text-decoration:none;opacity:.6";
  document.body.appendChild(a);
})();
