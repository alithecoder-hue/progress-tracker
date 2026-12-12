// Markbook Widget layer keeper.
// GNOME on Wayland does not let normal apps put a window below everything,
// but a Shell extension can: Meta.Window.make_below() pins the Markbook
// widget just above the wallpaper, under every normal window, on all
// workspaces, while clicks on it still work.
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

export default class MarkbookWidgetExtension extends Extension {
    enable() {
        this._ids = [];
        const fix = (win) => {
            try {
                if (!win) return;
                const title = win.get_title() || '';
                const wmClass = win.get_wm_class() || '';
                if (title.includes('Markbook Widget') || title.includes('Markbook Home') || wmClass.toLowerCase().includes('markbook-home')) {
                    win.make_below();
                    win.lower();
                    win.stick();
                    win.skip_taskbar = true;
                }
            } catch (e) { /* window may already be gone */ }
        };
        this._fix = fix;
        // Existing windows
        global.get_window_actors().forEach(actor => fix(actor.get_meta_window()));
        // New windows (widget restarts, app restarts)
        this._ids.push(global.display.connect('window-created', (_d, win) => {
            fix(win);
            const id = win.connect('notify::title', () => fix(win));
            win.connect('unmanaged', () => { try { win.disconnect(id); } catch (e) {} });
            // Title may arrive a moment after creation
            setTimeout(() => fix(win), 500);
            setTimeout(() => fix(win), 2000);
        }));
        // Re-assert periodically in case something raises it
        this._timer = setInterval(() => {
            global.get_window_actors().forEach(actor => fix(actor.get_meta_window()));
        }, 1000);
    }

    disable() {
        if (this._timer) clearInterval(this._timer);
        this._timer = null;
        (this._ids || []).forEach(id => { try { global.display.disconnect(id); } catch (e) {} });
        this._ids = [];
    }
}
