// Run by gjs: one WebKitGTK page driven by JSON lines on stdin,
// { id, url } to open a page or { id, code } to run an async function body in it.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import WebKit from 'gi://WebKit?version=6.0';

Gtk.init();
const loop = GLib.MainLoop.new(null, false);
const view = new WebKit.WebView({ network_session: WebKit.NetworkSession.new_ephemeral() });
const window = new Gtk.Window({ child: view, default_width: 800, default_height: 600 });
window.present();

const say = (message) => print(JSON.stringify(message));
let opening = null;
view.connect('load-changed', (_, event) => {
  if (event === WebKit.LoadEvent.FINISHED && opening !== null) {
    say({ id: opening });
    opening = null;
  }
});
say({ id: 'ready', version: [WebKit.get_major_version(), WebKit.get_minor_version(), WebKit.get_micro_version()].join('.') });

const input = new Gio.DataInputStream({ base_stream: Gio.UnixInputStream.new(0, false) });
const next = () => input.read_line_async(GLib.PRIORITY_DEFAULT, null, (stream, result) => {
  const [line] = stream.read_line_finish_utf8(result);
  if (line === null) {
    loop.quit();
    return;
  }
  const { id, url, code } = JSON.parse(line);
  if (url) {
    opening = id;
    view.load_uri(url);
  } else {
    view.call_async_javascript_function(code, -1, null, null, null, null, (_, answer) => {
      try {
        say({ id, value: view.call_async_javascript_function_finish(answer).to_string() });
      } catch (error) {
        say({ id, error: error.message });
      }
    });
  }
  next();
});
next();
loop.run();
