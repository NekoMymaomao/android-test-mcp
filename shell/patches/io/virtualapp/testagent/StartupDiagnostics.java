package io.virtualapp.testagent;

import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import com.lody.virtual.client.core.VirtualCore;
import com.lody.virtual.client.ipc.ServiceManagerNative;
import com.lody.virtual.server.interfaces.IActivityManager;
import com.lody.virtual.server.interfaces.IAppManager;

/** One engine request per process, including across Activity recreation. */
public final class StartupDiagnostics {
    public static final int IDLE = 0, RUNNING = 1, READY = 2, FAILED = 3;
    private static final String TAG = "VAStartup";
    private static volatile int state = IDLE;
    private static volatile String failure;
    private static volatile boolean initializationFailed;
    private static volatile String phase = "not started";
    private static Thread worker;

    private StartupDiagnostics() {}

    public static synchronized void recordFailure(String at, Throwable error) {
        failure = at + ":\n" + Log.getStackTraceString(error);
        phase = at;
        state = FAILED;
        Log.e(TAG, at, error);
        LogRing.push("E", TAG, failure);
    }

    public static synchronized void recordInitializationFailure(String at, Throwable error) {
        initializationFailed = true;
        recordFailure(at, error);
    }

    public static synchronized void begin() {
        if (initializationFailed) return;
        if (worker != null && worker.isAlive()) return;
        if (state == READY) return;
        if (!VirtualCore.get().isStartup()) {
            if (failure == null) {
                recordFailure("VirtualCore.startup", new IllegalStateException("Core initialization did not complete"));
            }
            return;
        }
        failure = null;
        state = RUNNING;
        worker = new Thread(() -> {
            try {
                phase = "loading native engine";
                System.loadLibrary("va++");
                phase = "starting engine provider";
                Log.i(TAG, phase);
                VirtualCore.get().waitForEngine();
                requireBinder(IAppManager.class.getName());
                requireBinder(IActivityManager.class.getName());
                phase = "engine services ready";
                Log.i(TAG, phase);
                LogRing.push("I", TAG, phase);
                state = READY;
            } catch (Throwable error) {
                recordFailure(phase, error);
            }
        }, "va-engine-startup");
        worker.start();
    }

    private static void requireBinder(String name) {
        phase = "checking " + name;
        IBinder binder = ServiceManagerNative.getService(name);
        if (binder == null || !binder.isBinderAlive() || !binder.pingBinder()) {
            throw new IllegalStateException("Engine service unavailable: " + name);
        }
    }

    public static int state() { return state; }

    public static String report(String reason) {
        String abi = Build.VERSION.SDK_INT >= 21
                ? java.util.Arrays.toString(Build.SUPPORTED_ABIS) : Build.CPU_ABI;
        return reason + "\nAndroid " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT
                + ")\nDevice: " + Build.MANUFACTURER + " " + Build.MODEL
                + "\nABI: " + abi + "\nCore initialized: " + VirtualCore.get().isStartup()
                + "\nPhase: " + phase + (failure == null ? "" : "\n" + failure);
    }
}
