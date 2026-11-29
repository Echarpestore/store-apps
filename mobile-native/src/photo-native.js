// The parent retains the Capacitor bridge. The same-origin iframe retains all AI logic.
(function () {
  var native;
  try { native = window.parent.EcharpeNative || window.EcharpeNative; } catch (e) { return; }
  if (!native || !native.active) return;
  document.documentElement.classList.add('native-app');
  document.addEventListener('click', function (event) {
    var target = event.target.closest && event.target.closest('#shareBtn, a[download]');
    if (!target) return;
    var image = document.getElementById('resultImg');
    var source = target.id === 'shareBtn' ? image && image.src : target.href;
    if (!source) return;
    event.preventDefault(); event.stopImmediatePropagation();
    native.shareImage(source).catch(function () {
      // Cancelling the native share sheet is harmless; the result remains visible.
    });
  }, true);
})();
