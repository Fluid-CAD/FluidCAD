// The workspace client (docs/workspace-panels-plan.md, 2.11): what a package
// workspace's page talks to FluidCAD with. The server puts it in every document
// it serves under /api/package-ui/, right after bridge.js and before any of
// the page's own scripts, and it gives the page `window.fluidcad.workspace`:
//
//   workspace.ready                    a promise of { api, workspace, permissions, theme, layout, show, scene }
//   workspace.request(method, params)  a promise of the answer; rejects with an Error carrying `code`
//   workspace.on(name, listener)       an event; returns the call that removes the listener
//   workspace.close()
//   workspace.state.get(key, fallback) / workspace.state.set(key, value)      kept per project
//   workspace.files.list(scope, dir)   a promise of { entries: [{ path, size, mtimeMs, dir }] }: a folder of the package's own
//   workspace.files.read(scope, path, { as })   a promise of { text }, or { base64 } with as: 'base64'
//   workspace.files.write(scope, path, content) a promise; content a string, { text } or { base64 }: the whole file
//   workspace.files.delete(scope, path)         a promise
//   workspace.files.url(scope, path)   a promise of { url }: the file as a data: URL, for an <img>
//   workspace.session.get(key, fallback) / workspace.session.set(key, value)  kept per model file, in memory
//   workspace.command(id).set({ pressed, hidden })
//   workspace.files.save(options)      a promise of { result }: 'saved', 'downloaded' or 'cancelled' (see below)
//   workspace.clipboard.write(text)    a promise; the text is on the clipboard
//   workspace.print(options)           a promise of { result }: 'printed', 'cancelled', 'saved' or 'closed' (see below)
//   workspace.document.read()          a promise of { text }: the file whose tab opened the workspace
//   workspace.document.write(text)     a promise; puts `text` in that file, as the editor saves it
//   workspace.documents.create(options)  a promise of { path }: a new document of one of the package's own kinds
//   workspace.parts.pick(options)      a promise of { picked: [{ path, exportName, kind, name, quantity? }] }, or null
//   workspace.parts.describe(part)     a promise of a picked part's parameters, configuration rows and picture
//   workspace.parts.picked()           a promise of { picked: [...] }: the parts the workspace may use now, as parts.pick answered them
//   workspace.parts.forget(parts)      a promise; the workspace no longer uses those parts (left out, any of them)
//   workspace.model.open(part)         a promise; opens the tab of a project file picked for the workspace, from a click
//   workspace.model.resetPose(opts)    a promise; puts the assembly on screen back as it opens, from a click
//   workspace.model.screenshot(opts)   a promise of { png }: a picture of the model on screen, as a data URL
//   workspace.model.screenshots(opts)  a promise of { pictures }: several pictures of the model on screen, in one request
//   workspace.model.parameters()       a promise of the model on screen's parameters, rows and the project's parameters
//   workspace.model.materials()        a promise of { materials: [{ id, name, density, densityUnit, source }] }
//   workspace.model.build(options)     a promise of a model built off screen, once it is built (see below)
//   workspace.theme, workspace.layout      as last told
//
// The methods and events, and the permission each needs, are listed in
// ui/src/workspace/frame-bridge.ts. A workspace with "scene:read" asks the engine
// with workspace.request('data.query', { provider, args }), hears 'scene' and
// 'active-row', and finds the last render in `ready`'s `scene` (null without
// the permission). One with "selection" has 'selection.get', 'selection.clear',
// 'model.highlight', 'model.pick' and 'model.endPick', and hears 'selection',
// 'hover', 'pick' and 'pick-cancelled'. The session values are those of the
// model file on screen: when another file comes on screen the host says
// 'session', and workspace.session reads that file's from then on. A workspace a
// document's tab opened (a file of a kind its package declares) is shown
// { document, subject }, each a path from the project's root, and reads
// and writes that one file with workspace.document; any other workspace is refused.
// One with "files" makes new documents of its package's own kinds with
// workspace.documents.create({ id, name, text, open }): the file <name><suffix>
// beside the model on screen, numbered when the name is taken, never over
// another; `open: true` opens its tab, and so the kind's workspace on it.
//
// A workspace with "files" keeps files of its package's own, in two folders and
// nowhere else: scope 'project' is data/@scope/name/ in the project, committed
// with it; 'user' is data/@scope/name/ in the FluidCAD folder, shared by every
// project on the computer. Every path is from that folder, with forward
// slashes. A file is at most 8 MB; a write replaces the whole file and makes
// the folders it needs, and the writes of one file are made in the order
// asked. The page hears 'files-changed' with { scope, paths } when files of a
// folder change on disk by anything but its own writes: another window, a git
// pull, another project.
//
// Any workspace may hand the user a file it made, with no permission:
// workspace.files.save({ name, mime, text | base64, filters }) opens the
// desktop's Save dialog, or downloads the file in a browser, and resolves to
// { result } once the user chose ('saved', 'cancelled'; a browser says
// 'downloaded'), with no time limit. workspace.clipboard.write(text) puts text
// on the clipboard. workspace.print({ html, title, pdf }) prints a document
// of the page's own, alone, with its own @page rules, and resolves to
// { result } once its dialog closed: in the desktop app 'printed' or
// 'cancelled', or with pdf a PDF 'saved'; in a browser, which cannot tell,
// 'closed'. None of the document's scripts runs: it holds everything inline.
// Each acts from a click in the page only, as parts.pick does: the host
// refuses it unless the workspace's frame has the focus, and this client
// refuses a call made without user activation.
//
// Any workspace may ask the user to choose parts and assemblies of the project:
// workspace.parts.pick({ kinds, multiple, quantities, hint }) opens the part
// picker, from a click in the page only (the host refuses it unless the
// workspace's frame has the focus, and this client refuses a call made without
// user activation), and resolves when the user closes it, with no time limit.
// A title bar button the manifest declares with `pick` opens it too, and the
// page hears 'parts-picked' with { button, picked }. What the page was told it
// picked, it may describe with workspace.parts.describe(part), build (below)
// and, a file of the project's own, open in its tab with
// workspace.model.open({ path, exportName }), from a click as the picker is (an
// installed package's file has no tab); nothing else.
//
// What the user picked for a workspace stays the workspace's past the page: FluidCAD
// keeps it for the workspace and the document it was opened on, until the user
// removes it from the workspace's title bar, where FluidCAD lists it, or the page
// calls workspace.parts.forget(parts) (each { path, exportName }; left out, all).
// A page that starts asks workspace.parts.picked() for what it may use, and hears
// 'picks-changed' with { picked }, the whole list, when it changes by anything
// but its own pick or forget: a removal in the title bar, a picked file
// renamed (its path is the new one) or deleted (it is gone). A workspace holds at
// most 256 picks for a document: a pick past that is refused ('busy').
//
// A workspace with "scene:read" may also take a picture of the model on screen,
// workspace.model.screenshot({ width, height, view, transparent, fitToModel, hide, focus, fitTo }),
// each side 16 to 2048 whole pixels, `view` a named side such as 'iso-ftr' or
// 'top' (left out, the user's own view); it resolves to { png }, a
// 'data:image/png;base64,' URL an <img> shows as it is, and the user's view
// does not move. `hide`, `focus` and `fitTo` say what the picture is about,
// by shape ids and assembly instance ids (a solid's `shape.id` and an
// instance's `instanceId`, as a provider answers them): `hide` leaves those
// out, `focus` draws everything else faint, `fitTo` { shapes, margin } frames
// those; with any of them only the model's bodies are drawn. An id the model
// does not hold is passed over; a `fitTo` with none of its shapes in the model
// is refused ('failed'). workspace.model.screenshots({ width, height, view,
// transparent, fitToModel, shots }) draws up to 64 pictures, each side at most
// 512, each of `shots` { key, hide, focus, fitTo }, and resolves to
// { pictures }, in the order of `shots`: { key, png }, or { key, error } for
// one that could not be drawn. It waits with no time limit: a batch may take
// longer than 30 seconds. workspace.model.parameters() resolves to the
// parameters of the model on screen with the values the user sees, its
// configuration rows and the one showing, and the project's parameters.
// workspace.model.materials() resolves to the materials table the Properties
// panel picks from, each with its density and the unit it is in. None of
// them changes anything.
//
// workspace.model.build({ model, params, configuration, queries }) builds a model
// off screen, without changing what the user sees: with no `model`, the model
// on screen (it needs "scene:read") from what the user sees, `params` (values
// by parameter name) and `configuration` (a row, or 'Default') on top; with
// `model`, a part the user picked for the workspace, { path, exportName } as
// parts.pick answered it (no permission needed), from its file's own values.
// `queries` names up to 8 providers, [{ provider, args }], answered while it
// is built, so that asking them later costs nothing. The host answers a
// number at once and tells the outcome later as 'model-built'; build() waits
// for that, with no time limit (builds wait one at a time behind the user's
// work), and resolves to the outcome, { model, state, kind, unit, facts,
// complete, configuration, unusedParams, bounds, solidCount, durationMs,
// errors } ('rendered' or 'build-error') or { model, state, message }
// ('compile-error'), with model.screenshot(opts), model.screenshots(opts),
// model.parameters(), model.query(provider, args) and model.release(); the ids
// its pictures name are that build's own, the ones its queries answered (a
// build the host had to make again has new shape ids; instance ids stay). It
// rejects with an Error
// whose `code` is 'refused' (or 'cancelled') and whose message says why, or
// as the request was refused ('denied', 'bad-params', 'busy'). The asks of a
// built model wait with no time limit too: one may build it again. The page
// hears 'model-changed' with { model } when a file it was built from changes.
//
// What it says to the host, with postMessage:
//
//   { channel: 'fluidcad-frame', version: 1, type: 'hello', api: 1 }
//   { channel: 'fluidcad-frame', version: 1, type: 'request', id, token, method, params }
//
// and what it is told:
//
//   { ..., type: 'init', api, token, workspace, permissions, theme, layout, state, sessionValues, show, scene }
//   { ..., type: 'response', id, ok: true, result }
//   { ..., type: 'response', id, ok: false, error: { code, message } }
//   { ..., type: 'event', name, data }
//
// The host's side is ui/src/workspace/frame-bridge.ts, which keeps the same
// shapes: change both together. The page's types of all of this are
// workspace-client.d.ts, beside this file (published as fluidcad/workspace):
// a method or an event added here is a row there too.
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
  // The workspace API this client speaks: the engine's WORKSPACE_API_VERSION and the
  // page's FRAME_API_VERSION, kept equal by server/tests/workspace-api-version.test.ts.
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
      return Promise.reject(refusal('failed', 'This page is not in a FluidCAD workspace.'));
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
    workspace.theme = theme;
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
  // The models build() waits for, by the number the host answered: until 'model-built' tells their outcome.
  var building = {};
  // A copy of `options` with the model's number in it.
  function withModel(options, number) {
    var given = record(options);
    var params = {};
    Object.keys(given).forEach(function (key) {
      params[key] = given[key];
    });
    params.model = number;
    return params;
  }
  // A request about a model built off screen waits as long as the build does: it may have to be built again.
  function aboutModel(params) {
    return own(record(params), 'model') && record(params).model !== undefined;
  }
  // A model built off screen, as build() resolves to it: the outcome's fields, and what can be asked of it.
  function modelOf(number, outcome) {
    var made = {};
    Object.keys(outcome).forEach(function (key) {
      made[key] = outcome[key];
    });
    made.model = number;
    made.screenshot = function (options) {
      return request('model.screenshot', withModel(options, number), true);
    };
    made.screenshots = function (options) {
      return request('model.screenshots', withModel(options, number), true);
    };
    made.parameters = function () {
      return request('model.parameters', { model: number }, true);
    };
    made.query = function (provider, args) {
      var params = { provider: provider, model: number };
      if (args !== undefined) {
        params.args = args;
      }
      return request('data.query', params, true);
    };
    made.release = function () {
      return request('model.release', { model: number });
    };
    return made;
  }
  // The host told how model `data.model` was built: the build() that waits for it settles.
  function built(data) {
    var outcome = record(data);
    var number = outcome.model;
    var entry = (typeof number === 'number' && own(building, number)) ? building[number] : null;
    if (!entry) {
      return;
    }
    delete building[number];
    if (outcome.state === 'refused' || outcome.state === 'cancelled') {
      var error = refusal(outcome.state, typeof outcome.message === 'string' ? outcome.message : 'The model was not built.');
      error.model = number;
      entry.reject(error);
    } else {
      entry.resolve(modelOf(number, outcome));
    }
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
  var workspace = {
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
      return request('workspace.close');
    },
    state: store('state', 'state.set'),
    files: {
      list: function (scope, dir) {
        var params = { scope: scope };
        if (dir !== undefined && dir !== null && dir !== '') {
          params.dir = dir;
        }
        return request('files.list', params);
      },
      read: function (scope, path, options) {
        var params = { scope: scope, path: path };
        if (record(options).as !== undefined) {
          params.as = record(options).as;
        }
        return request('files.read', params);
      },
      write: function (scope, path, content) {
        var params = { scope: scope, path: path };
        // A string is the file's text; an object gives { text } or { base64 }, which the host checks.
        if (typeof content === 'string') {
          params.text = content;
        } else {
          Object.keys(record(content)).forEach(function (key) {
            params[key] = content[key];
          });
        }
        return request('files.write', params);
      },
      'delete': function (scope, path) {
        return request('files.delete', { scope: scope, path: path });
      },
      url: function (scope, path) {
        return request('files.url', { scope: scope, path: path });
      },
      // What the page hands the user. A Save dialog waits for the user, with no time limit.
      save: function (options) {
        if (!activated()) {
          return Promise.reject(refusal('denied', 'files.save saves only from a click: call it in the click\'s handler.'));
        }
        return request('files.save', options, true);
      }
    },
    session: store('session', 'session.set'),
    outputs: {
      // The Export dialog on one of the engine's outputs, with its args and the input an output that takes input writes from.
      open: function (id, options) {
        var given = record(options);
        var params = { id: id };
        if (given.args !== undefined) {
          params.args = given.args;
        }
        if (given.input !== undefined) {
          params.input = given.input;
        }
        return request('outputs.open', params);
      }
    },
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
    clipboard: {
      write: function (text) {
        if (!activated()) {
          return Promise.reject(refusal('denied', 'clipboard.write copies only from a click: call it in the click\'s handler.'));
        }
        return request('clipboard.write', { text: text });
      }
    },
    // A print dialog waits for the user, with no time limit.
    print: function (options) {
      if (!activated()) {
        return Promise.reject(refusal('denied', 'page.print prints only from a click: call it in the click\'s handler.'));
      }
      return request('page.print', options, true);
    },
    document: {
      read: function () {
        return request('document.read');
      },
      write: function (text) {
        return request('document.write', { text: text });
      }
    },
    documents: {
      create: function (options) {
        return request('documents.create', options);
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
      },
      picked: function () {
        return request('parts.picked');
      },
      forget: function (parts) {
        if (parts === undefined || parts === null) {
          return request('parts.forget', {});
        }
        // Each by its file and its export, whatever else the object holds; anything but a list the host refuses.
        var picks = Array.isArray(parts) ? parts.map(function (part) {
          var given = record(part);
          return { path: given.path, exportName: given.exportName };
        }) : parts;
        return request('parts.forget', { picks: picks });
      }
    },
    model: {
      open: function (part) {
        if (!activated()) {
          return Promise.reject(refusal('denied', 'model.open opens a file only from a click: call it in the click\'s handler.'));
        }
        // By its file and its export, whatever else the object holds.
        var given = record(part);
        var params = { path: given.path };
        if (given.exportName !== undefined) {
          params.exportName = given.exportName;
        }
        return request('model.open', params);
      },
      resetPose: function (options) {
        if (!activated()) {
          return Promise.reject(refusal('denied', 'model.resetPose moves the parts only from a click: call it in the click\'s handler.'));
        }
        // The instances to put back, when the page names some; anything but a list the host refuses.
        var given = record(options);
        return request('model.resetPose', given.instances === undefined ? {} : { instances: given.instances });
      },
      screenshot: function (options) {
        var params = options === undefined || options === null ? {} : options;
        return request('model.screenshot', params, aboutModel(params));
      },
      // Untimed: a batch of pictures may take longer than any one request.
      screenshots: function (options) {
        return request('model.screenshots', options === undefined || options === null ? {} : options, true);
      },
      parameters: function (options) {
        if (options === undefined || options === null) {
          return request('model.parameters');
        }
        return request('model.parameters', options, aboutModel(options));
      },
      materials: function () {
        return request('model.materials');
      },
      build: function (options) {
        // The host answers the number at once; the wait for the outcome is the event's, with no time limit.
        return request('model.build', options === undefined || options === null ? {} : options).then(function (answer) {
          var number = record(answer).model;
          return new Promise(function (resolve, reject) {
            building[number] = { resolve: resolve, reject: reject };
          });
        });
      }
    },
    theme: null,
    layout: { stacked: false, maximized: false }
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
    workspace.layout = record(data.layout);
    applyTheme(data.theme);
    resolveReady({
      api: data.api,
      workspace: data.workspace,
      permissions: Array.isArray(data.permissions) ? data.permissions : [],
      theme: workspace.theme,
      layout: workspace.layout,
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
      workspace.layout = record(data.data);
    } else if (data.name === 'state') {
      values.state = record(record(data.data).state);
    } else if (data.name === 'session') {
      values.session = record(record(data.data).sessionValues);
    } else if (data.name === 'model-built') {
      built(data.data);
    }
    emit(data.name, data.data);
  }
  window.fluidcad = window.fluidcad || {};
  window.fluidcad.workspace = workspace;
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
