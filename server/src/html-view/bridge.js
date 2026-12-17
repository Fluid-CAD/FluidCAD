// The bridge of an HTML view (docs/workspace-panels-plan.md, 2.9). The server
// puts it first in every document it serves under /api/html-view/<id>/, and it
// tells the page hosting the frame two things with postMessage, nothing else:
//
//   { channel: 'fluidcad-frame', version: 1, type: 'loaded' }
//   { channel: 'fluidcad-frame', version: 1, type: 'error', message: '<text>' }
//
// `error` covers script errors, unhandled rejections and loads the isolation
// blocked (a CDN script with no network allowed), so an agent learns why its
// page broke. The host's side is ui/src/workspace/frame-bridge.ts, which keeps
// the same shapes: change both together.
//
// Where the message goes: the frame is sandboxed without allow-same-origin, so
// this document's origin is opaque and the host's origin cannot be named as a
// target. The message goes to `parent` with target origin '*'. That is safe
// because what is sent is only what the page says about itself, and the host
// accepts a message only from its own frame's window
// (event.source === frame.contentWindow), checks its shape and treats it as
// plain text.
//
// The server puts this script on one line, so the page's own line numbers stay
// the same in its error reports: keep comments on lines of their own and end
// every statement with a semicolon.
(function () {
  'use strict';
  var CHANNEL = 'fluidcad-frame';
  var MAX_CHARS = 1000;
  var MAX_ERRORS = 20;
  var host = window.parent;
  var sent = 0;
  if (!host || host === window) {
    return;
  }
  function post(type, message) {
    try {
      var data = { channel: CHANNEL, version: 1, type: type };
      if (type === 'error') {
        if (sent >= MAX_ERRORS) {
          return;
        }
        sent += 1;
        data.message = String(message).slice(0, MAX_CHARS);
      }
      host.postMessage(data, '*');
    } catch (ignored) {
      return;
    }
  }
  function describe(value) {
    try {
      if (value && typeof value === 'object' && typeof value.message === 'string') {
        return (typeof value.name === 'string' && value.name ? value.name + ': ' : '') + value.message;
      }
      return String(value);
    } catch (ignored) {
      return 'An error that could not be read.';
    }
  }
  window.addEventListener('error', function (event) {
    var text = event.message || describe(event.error);
    if (event.lineno) {
      text += ' (line ' + event.lineno + (event.colno ? ', column ' + event.colno : '') + ')';
    }
    post('error', text);
  });
  window.addEventListener('unhandledrejection', function (event) {
    post('error', 'Unhandled rejection: ' + describe(event.reason));
  });
  document.addEventListener('securitypolicyviolation', function (event) {
    var what = event.blockedURI || 'inline code';
    post('error', 'Blocked by the page\'s isolation: ' + what + ' (' + event.effectiveDirective + ')');
  });
  window.addEventListener('load', function () {
    // After the page's own load handlers: an error one throws comes first.
    setTimeout(function () {
      post('loaded');
    }, 0);
  });
})();
