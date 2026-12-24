// Runs in the head of both pages, before anything is painted: the user's
// theme, as the last page left it (`EarlyTheme`), in place of the one in the
// markup.
(function () {
  try {
    var theme = localStorage.getItem('fluidcad-theme');
    if (/^fluidcad-(dark|light)$/.test(theme)) {
      document.documentElement.setAttribute('data-theme', theme);
    }
  } catch (error) {
    // No storage for this page: it is dark until it knows better.
  }
})();
