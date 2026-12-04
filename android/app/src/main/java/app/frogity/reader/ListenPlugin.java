package app.frogity.reader;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The page's handle on {@link ListenService}: start/update/stop the "now reading" player and hear its buttons. */
@CapacitorPlugin(name = "Listen")
public class ListenPlugin extends Plugin {
    @Override
    public void load() {
        ListenService.listener = action -> {
            JSObject o = new JSObject();
            o.put("action", action);
            notifyListeners("action", o);
        };
        // headphones put on or taken off: the Listen card says where the voice is playing
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (am != null) {
            am.registerAudioDeviceCallback(new AudioDeviceCallback() {
                @Override
                public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
                    notifyListeners("output", current());
                }

                @Override
                public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
                    notifyListeners("output", current());
                }
            }, new Handler(Looper.getMainLooper()));
        }
    }

    /** Where sound goes now: headphones (by name, when they have one) before the phone's own speaker. */
    private JSObject current() {
        JSObject o = new JSObject();
        o.put("kind", "speaker");
        o.put("name", "");
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return o;
        int best = 0;
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            int t = d.getType();
            int rank = 0;
            String kind = "speaker";
            if (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || (Build.VERSION.SDK_INT >= 31 && (t == AudioDeviceInfo.TYPE_BLE_HEADSET || t == AudioDeviceInfo.TYPE_BLE_SPEAKER))) {
                rank = 3;
                kind = "bluetooth";
            } else if (t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_USB_HEADSET) {
                rank = 2;
                kind = "wired";
            } else if (t == AudioDeviceInfo.TYPE_USB_DEVICE || t == AudioDeviceInfo.TYPE_HDMI || t == AudioDeviceInfo.TYPE_LINE_ANALOG || t == AudioDeviceInfo.TYPE_LINE_DIGITAL) {
                rank = 1;
                kind = "external";
            }
            if (rank > best) {
                best = rank;
                o.put("kind", kind);
                CharSequence n = d.getProductName();
                String name = n == null ? "" : n.toString().trim();
                // a wired jack reports the phone's own model as its name: that is no help
                o.put("name", rank == 3 && !name.equals(Build.MODEL) ? name : "");
            }
        }
        return o;
    }

    @PluginMethod
    public void output(PluginCall call) {
        call.resolve(current());
    }

    private void apply(PluginCall call) {
        ListenService.title = call.getString("title", ListenService.title);
        ListenService.subtitle = call.getString("subtitle", ListenService.subtitle);
        ListenService.playing = Boolean.TRUE.equals(call.getBoolean("playing", ListenService.playing));
        FrogityWebView.listening(ListenService.playing);
        String cover = call.getString("cover");
        if (cover != null && !cover.isEmpty()) {
            try {
                byte[] raw = Base64.decode(cover, Base64.DEFAULT);
                Bitmap b = BitmapFactory.decodeByteArray(raw, 0, raw.length);
                if (b != null) ListenService.cover = b;
            } catch (Exception ignored) {
                /* no artwork */
            }
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        apply(call);
        Context c = getContext();
        ContextCompat.startForegroundService(c, new Intent(c, ListenService.class).setAction(ListenService.A_UPDATE));
        call.resolve();
    }

    @PluginMethod
    public void update(PluginCall call) {
        apply(call);
        Context c = getContext();
        Intent i = new Intent(c, ListenService.class).setAction(ListenService.A_UPDATE);
        try {
            if (ListenService.playing) ContextCompat.startForegroundService(c, i);
            else c.startService(i);
        } catch (Exception e) {
            /* Android refuses this from an app that is not on screen and not playing: the player is brought up to date the next time it is */
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Context c = getContext();
        ListenService.cover = null;
        ListenService.playing = false;
        FrogityWebView.listening(false);
        try {
            c.startService(new Intent(c, ListenService.class).setAction(ListenService.A_STOP));
        } catch (Exception e) {
            c.stopService(new Intent(c, ListenService.class));
        }
        call.resolve();
    }
}
