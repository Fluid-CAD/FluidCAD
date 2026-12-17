// The panel client (docs/workspace-panels-plan.md, 2.11): what a package
// panel's page talks to FluidCAD with. The server puts it in every document
// it serves under /api/package-ui/, right after bridge.js and before any of
// the page's own scripts, and it gives the page `window.fluidcad.panel`:
//
//   panel.ready                    a promise of { api, panel, permissions, theme, layout, show, scene }
//   panel.request(method, params)  a promise of the answer; rejects with an Error carrying `code`
//   panel.on(name, listener)       an event; returns the call that removes the listener
//   panel.close()
//   panel.state.get(key, fallback) / panel.state.set(key, value)      kept per workspace
//   panel.session.get(key, fallback) / panel.session.set(key, value)  kept per model file, in memory
//   panel.command(id).set({ pressed, hidden })
//   panel.document.read()          a promise of { text }: the file whose tab opened the panel
//   panel.document.write(text)     a promise; puts `text` in that file, as the editor saves it
//   panel.parts.pick(options)      a promise of { picked: [{ path, exportName, kind, name, quantity? }] }, or null
//   panel.parts.describe(part)     a promise of a picked part's parameters, configuration rows and picture
//   panel.model.screenshot(opts)   a promise of { png }: a picture of the model on screen, as a data URL
//   panel.model.parameters()       a promise of the model on screen's parameters, rows and the project's parameters
//   panel.theme, panel.layout      as last told
//
// The methods and events, and the permission each needs, are listed in
// ui/src/workspace/frame-bridge.ts. A panel with "scene:read" asks the engine
// with panel.request('data.query', { provider, args }), hears 'scene' and
// 'active-row', and finds the last render in `ready`'s `scene` (null without
// the permission). One with "selection" has 'selection.get', 'selection.clear',
// 'model.highlight', 'model.pick' and 'model.endPick', and hears 'selection',
// 'hover', 'pick' and 'pick-cancelled'. The session values are those of the
// model file on screen: when another file comes on screen the host says
// 'session', and panel.session reads that file's from then on. A panel a
// document's tab opened (a file of a kind its package declares) is shown
// { document, subject }, each a path from the workspace's root, and reads
// and writes that one file with panel.document; any other panel is refused.
//
// Any panel may ask the user to choose parts and assemblies of the workspace:
// panel.parts.pick({ kinds, multiple, quantities, hint }) opens the part
// picker, from a click in the page only (the host refuses it unless the
// panel's frame has the focus, and this client refuses a call made without
// user activation), and resolves when the user closes it, with no time limit.
// A title bar button the manifest declares with `pick` opens it too, and the
// page hears 'parts-picked' with { button, picked }. What the page was told it
// picked, it may describe with panel.parts.describe(part), for as long as the
// frame lives; nothing else.
//
// A panel with "scene:read" may also take a picture of the model on screen,
// panel.model.screenshot({ width, height, view, transparent, fitToModel }),
// each side 16 to 2048 whole pixels, `view` a named side such as 'iso-ftr' or
// 'top' (left out, the user's own view); it resolves to { png }, a
// 'data:image/png;base64,' URL an <img> shows as it is, and the user's view
// does not move. panel.model.parameters() resolves to the parameters of the
// model on screen with the values the user sees, its configuration rows and
// the one showing, and the project's parameters. Neither changes anything.
//
// What it says to the host, with postMessage:
//
//   { channel: 'fluidcad-frame', version: 1, type: 'hello', api: 1 }
//   { channel: 'fluidcad-frame', version: 1, type: 'request', id, token, method, params }
//
// and what it is told:
//
//   { ..., type: 'init', api, token, panel, permissions, theme, layout, state, sessionValues, show, scene }
//   { ..., type: 'response', id, ok: true, result }
//   { ..., type: 'response', id, ok: false, error: { code, message } }
//   { ..., type: 'event', name, data }
//
// The host's side is ui/src/workspace/frame-bridge.ts, which keeps the same
// shapes: change both together.
//
// Where messages go: this document's origin is opaque, so the host cannot be
// named as a target and a message goes to `parent` with target origin '*'. A
// message is taken only from `parent` (event.source === window.parent) and
// only in the envelope above. Every request carries the token of `init`, which
// the host checks.
//
// The server puts this script on one line: keep comments on lines of their own
// and end every statement with a semicolon.
(function () {
  'use strict';
  var CHANNEL = 'fluidcad-frame';
  // The panel API this client speaks: the engine's PANEL_API_VERSION and the
  // page's FRAME_API_VERSION, kept equal by server/tests/panel-api-version.test.ts.
  var API = 1;
  var TIMEOUT_MS = 30000;
  var host = window.parent && window.parent !== window ? window.parent : null;
  var token = null;
  var nextId = 1;
  var pending = {};
  var listeners = {};
  var values = { state: {}, session: {} };
  // What the page set before `init` came: put back over what `init` brings.
  var early = { state: {}, session: {} };
  var resolveReady;
  var ready = new Promise(function (resolve) {
    resolveReady = resolve;
  });
  function own(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }
  function post(data) {
    data.channel = CHANNEL;
    data.version = 1;
    host.postMessage(data, '*');
  }
  function refusal(code, message) {
    var error = new Error(message);
    error.code = code;
    return error;
  }
  function settle(id) {
    var entry = own(pending, id) ? pending[id] : null;
    if (entry) {
      delete pending[id];
      clearTimeout(entry.timer);
    }
    return entry;
  }
  // A request waits TIMEOUT_MS for its answer, unless `untimed`: one the user answers, as the part picker is.
  function send(method, params, untimed) {
    return new Promise(function (resolve, reject) {
      var id = nextId;
      nextId += 1;
      var timer = untimed ? null : setTimeout(function () {
        if (settle(id)) {
          reject(refusal('timeout', method + ' was not answered in ' + (TIMEOUT_MS / 1000) + ' seconds.'));
        }
      }, TIMEOUT_MS);
      pending[id] = { resolve: resolve, reject: reject, timer: timer };
      try {
        post({ type: 'request', id: id, token: token, method: method, params: params });
      } catch (error) {
        settle(id);
        reject(refusal('bad-params', method + ': the params could not be sent: ' + (error && error.message)));
      }
    });
  }
  function request(method, params, untimed) {
    if (!host) {
      return Promise.reject(refusal('failed', 'This page is not in a FluidCAD panel.'));
    }
    if (typeof method !== 'string') {
      return Promise.reject(refusal('bad-params', 'A method is a string.'));
    }
    return ready.then(function () {
      return send(method, params, untimed === true);
    });
  }
  // Whether the page is handling the user's click (or key) now. A browser without
  // navigator.userActivation is taken at its word: the host's focus rule decides.
  function activated() {
    var activation = window.navigator && window.navigator.userActivation;
    return !activation || activation.isActive === true;
  }
  function emit(name, data) {
    var list = own(listeners, name) ? listeners[name].slice() : [];
    list.forEach(function (listener) {
      try {
        listener(data);
      } catch (error) {
        // On its own turn, so the page's error handlers and the bridge report it and the other listeners still run.
        setTimeout(function () {
          throw error;
        }, 0);
      }
    });
  }
  function applyTheme(theme) {
    if (!theme || typeof theme !== 'object') {
      return;
    }
    panel.theme = theme;
    var style = document.documentElement.style;
    if (theme.scheme === 'dark' || theme.scheme === 'light') {
      style.setProperty('color-scheme', theme.scheme);
    }
    var vars = theme.vars && typeof theme.vars === 'object' ? theme.vars : {};
    Object.keys(vars).forEach(function (name) {
      if (name.indexOf('--') === 0 && typeof vars[name] === 'string') {
        style.setProperty(name, vars[name]);
      }
    });
  }
  function record(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }
  function store(kind, method) {
    return {
      get: function (key, fallback) {
        return own(values[kind], key) ? values[kind][key] : fallback;
      },
      set: function (key, value) {
        values[kind][key] = value;
        if (token === null) {
          early[kind][key] = value;
        }
        return request(method, { key: key, value: value });
      }
    };
  }
  var panel = {
    ready: ready,
    request: request,
    on: function (name, listener) {
      if (!own(listeners, name)) {
        listeners[name] = [];
      }
      listeners[name].push(listener);
      return function () {
        var list = own(listeners, name) ? listeners[name] : [];
        var at = list.indexOf(listener);
        if (at >= 0) {
          list.splice(at, 1);
        }
      };
    },
    close: function () {
      return request('panel.close');
    },
    state: store('state', 'state.set'),
    session: store('session', 'session.set'),
    command: function (id) {
      return {
        set: function (look) {
          var params = { id: id };
          if (look && typeof look.pressed === 'boolean') {
            params.pressed = look.pressed;
          }
          if (look && typeof look.hidden === 'boolean') {
            params.hidden = look.hidden;
          }
          return request('command.set', params);
        }
      };
    },
    document: {
      read: function () {
        return request('document.read');
      },
      write: function (text) {
        return request('document.write', { text: text });
      }
    },
    parts: {
      pick: function (options) {
        if (!activated()) {
          return Promise.reject(refusal('denied', 'parts.pick opens the picker only from a click: call it in the click\'s handler.'));
        }
        return request('parts.pick', options === undefined || options === null ? {} : options, true);
      },
      describe: function (part) {
        var given = record(part);
        return request('parts.describe', { path: given.path, exportName: given.exportName });
      }
    },
    model: {
      screenshot: function (options) {
        return request('model.screenshot', options === undefined || options === null ? {} : options);
      },
      parameters: function () {
        return request('model.parameters');
      }
    },
    theme: null,
    layout: { stacked: false }
  };
  function init(data) {
    if (token !== null || typeof data.token !== 'string') {
      return;
    }
    token = data.token;
    ['state', 'session'].forEach(function (kind) {
      var told = record(kind === 'state' ? data.state : data.sessionValues);
      Object.keys(early[kind]).forEach(function (key) {
        told[key] = early[kind][key];
      });
      values[kind] = told;
    });
    panel.layout = record(data.layout);
    applyTheme(data.theme);
    resolveReady({
      api: data.api,
      panel: data.panel,
      permissions: Array.isArray(data.permissions) ? data.permissions : [],
      theme: panel.theme,
      layout: panel.layout,
      show: record(data.show),
      scene: data.scene && typeof data.scene === 'object' ? data.scene : null
    });
  }
  function respond(data) {
    var entry = settle(data.id);
    if (!entry) {
      return;
    }
    if (data.ok === true) {
      entry.resolve(data.result);
    } else {
      var error = record(data.error);
      entry.reject(refusal(typeof error.code === 'string' ? error.code : 'failed', typeof error.message === 'string' ? error.message : 'The request was refused.'));
    }
  }
  function event(data) {
    if (typeof data.name !== 'string') {
      return;
    }
    if (data.name === 'theme') {
      applyTheme(data.data);
    } else if (data.name === 'layout') {
      panel.layout = record(data.data);
    } else if (data.name === 'state') {
      values.state = record(record(data.data).state);
    } else if (data.name === 'session') {
      values.session = record(record(data.data).sessionValues);
    }
    emit(data.name, data.data);
  }
  window.fluidcad = window.fluidcad || {};
  window.fluidcad.panel = panel;
  if (!host) {
    return;
  }
  window.addEventListener('message', function (message) {
    var data = message.data;
    if (message.source !== host || !data || typeof data !== 'object' || data.channel !== CHANNEL || data.version !== 1) {
      return;
    }
    if (data.type === 'init') {
      init(data);
    } else if (data.type === 'response') {
      respond(data);
    } else if (data.type === 'event') {
      event(data);
    }
  });
  window.addEventListener('pagehide', function () {
    Object.keys(pending).forEach(function (id) {
      var entry = settle(id);
      if (entry) {
        entry.reject(refusal('timeout', 'The page went away before the answer came.'));
      }
    });
  });
  try {
    post({ type: 'hello', api: API });
  } catch (ignored) {
    return;
  }
})();
