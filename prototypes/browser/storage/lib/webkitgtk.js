// gjs -m webkitgtk.js <url> <profile directory or "private">
// One page in the WebKitGTK installed on this machine, with a data store on
// disk or an ephemeral one. It closes when the page's title becomes "done".
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import WebKit from 'gi://WebKit?version=6.0';
import system from 'system';

// WebKitGTK builds these but leaves them off. Apple's builds turn them on.
const FEATURES = ['FileSystem', 'FileSystemHandleSerialization', 'FileSystemWritableStream', 'StorageAPI', 'StorageAPIEstimate'];

const [url, profile] = system.programArgs;
Gtk.init();
const network = profile === 'private'
  ? WebKit.NetworkSession.new_ephemeral()
  : WebKit.NetworkSession.new(`${profile}/data`, `${profile}/cache`);
const view = new WebKit.WebView({ network_session: network });
const settings = view.get_settings();
const features = WebKit.Settings.get_all_features();
for (let i = 0; i < features.get_length(); i++) {
  if (FEATURES.includes(features.get(i).get_identifier())) {
    settings.set_feature_enabled(features.get(i), true);
  }
}
print(`WebKitGTK ${WebKit.get_major_version()}.${WebKit.get_minor_version()}.${WebKit.get_micro_version()}`);
const window = new Gtk.Window({ child: view, default_width: 800, default_height: 600 });
const loop = GLib.MainLoop.new(null, false);
view.connect('notify::title', () => { if (view.title === 'done') { loop.quit(); } });
view.connect('permission-request', (_view, request) => { print(`permission request: ${request}`); return false; });
window.present();
view.load_uri(url);
loop.run();
