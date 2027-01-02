package com.myjourney.app;

import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.view.View;
import android.webkit.WebView;
import androidx.annotation.NonNull;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsAnimationCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.List;
import java.util.Locale;

public class MainActivity extends BridgeActivity {
    private static final int MIN_SUPPORTED_WEBVIEW_VERSION = 66;
    private static final int WEBVIEW_VERSION_WITH_SAFE_AREA_FIX = 140;
    private static final String UNSUPPORTED_WEBVIEW_PAGE = "webview-unsupported.html";

    private boolean pendingImePrepare = false;
    private int activeImeAnimations = 0;
    private int lastPushedKbPx = -1;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Register plugins first, then let the bridge start.
        registerPlugin(GooglePlayBillingPlugin.class);
        super.onCreate(savedInstanceState);
        if (enforceWebViewFloor()) {
            return;
        }
        setupKeyboardSyncedInsets();
    }

    private boolean enforceWebViewFloor() {
        if (bridge == null || bridge.getWebView() == null) {
            return false;
        }
        PackageInfo info = resolveWebViewPackageInfo();
        if (info == null || "com.huawei.webview".equals(info.packageName)) {
            return false;
        }
        int major = parseMajorVersion(info.versionName);
        if (major > 0 && major < MIN_SUPPORTED_WEBVIEW_VERSION) {
            WebView webView = bridge.getWebView();
            String currentUrl = webView.getUrl();
            if (currentUrl == null || !currentUrl.contains(UNSUPPORTED_WEBVIEW_PAGE)) {
                String errorUrl = bridge.getErrorUrl();
                if (errorUrl == null || errorUrl.trim().isEmpty()) {
                    errorUrl = bridge.getScheme() + ":/" + "/" + bridge.getHost() + "/" + UNSUPPORTED_WEBVIEW_PAGE;
                }
                errorUrl = errorUrl + (errorUrl.contains("?") ? "&" : "?") + "wv=" + major;
                webView.stopLoading();
                webView.loadUrl(errorUrl);
            }
            return true;
        }
        return false;
    }

    private void setupKeyboardSyncedInsets() {
        final View decorView = getWindow() != null ? getWindow().getDecorView() : null;
        final WebView webView = bridge != null ? bridge.getWebView() : null;
        if (decorView == null || webView == null) {
            return;
        }

        final Runnable clearStalePrepare = () -> {
            if (pendingImePrepare && activeImeAnimations == 0) {
                pendingImePrepare = false;
                WindowInsetsCompat rootInsets = ViewCompat.getRootWindowInsets(webView);
                if (rootInsets != null) {
                    pushRootKbInset(decorView, webView, rootInsets, true);
                }
            }
        };

        // Re-apply safe area flags and initial --kb-inset once page DOM commits.
        bridge.addWebViewListener(new WebViewListener() {
            @Override
            public void onPageCommitVisible(WebView view, String url) {
                super.onPageCommitVisible(view, url);
                ViewCompat.requestApplyInsets(decorView);
            }
        });

        // Preserve Capacitor SystemBars' status bar and nav bar inset handling while
        // preventing discrete IME padding on the DecorView/WebView.
        ViewCompat.setOnApplyWindowInsetsListener(decorView, (v, insets) -> {
            Insets systemBarsInsets = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            boolean passthrough = isWebViewSafeAreaPassthroughSupported();

            WindowInsetsCompat outInsets;
            if (passthrough) {
                v.setPadding(0, 0, 0, 0);
                outInsets = new WindowInsetsCompat.Builder(insets)
                    .setInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                        Insets.of(
                            systemBarsInsets.left,
                            systemBarsInsets.top,
                            systemBarsInsets.right,
                            systemBarsInsets.bottom
                        )
                    )
                    .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                    .setVisible(WindowInsetsCompat.Type.ime(), false)
                    .build();
                injectSafeAreaCss(webView, systemBarsInsets);
            } else {
                v.setPadding(
                    systemBarsInsets.left,
                    systemBarsInsets.top,
                    systemBarsInsets.right,
                    systemBarsInsets.bottom
                );
                outInsets = new WindowInsetsCompat.Builder(insets)
                    .setInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                        Insets.NONE
                    )
                    .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                    .setVisible(WindowInsetsCompat.Type.ime(), false)
                    .build();
                injectSafeAreaCss(webView, Insets.NONE);
            }

            if (!pendingImePrepare && activeImeAnimations == 0) {
                pushRootKbInset(v, webView, insets, true);
            }

            return outInsets;
        });

        ViewCompat.setWindowInsetsAnimationCallback(
            webView,
            new WindowInsetsAnimationCompat.Callback(WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_STOP) {
                @Override
                public void onPrepare(@NonNull WindowInsetsAnimationCompat animation) {
                    if ((animation.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0) {
                        pendingImePrepare = true;
                        webView.removeCallbacks(clearStalePrepare);
                        webView.post(clearStalePrepare);
                    }
                }

                @NonNull
                @Override
                public WindowInsetsAnimationCompat.BoundsCompat onStart(
                    @NonNull WindowInsetsAnimationCompat animation,
                    @NonNull WindowInsetsAnimationCompat.BoundsCompat bounds
                ) {
                    if ((animation.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0) {
                        pendingImePrepare = false;
                        activeImeAnimations += 1;
                    }
                    return bounds;
                }

                @NonNull
                @Override
                public WindowInsetsCompat onProgress(
                    @NonNull WindowInsetsCompat insets,
                    @NonNull List<WindowInsetsAnimationCompat> runningAnimations
                ) {
                    if (!hasImeAnimation(runningAnimations)) {
                        return insets;
                    }
                    int imeBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
                    int insetsNavBottom = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars()).bottom;
                    int unappliedDecorPad = Math.min(decorView.getPaddingBottom(), insetsNavBottom);
                    int kbPx = toCssPx(Math.max(0, imeBottom - unappliedDecorPad));
                    pushKbInsetToWebView(webView, kbPx, false);
                    return insets;
                }

                @Override
                public void onEnd(@NonNull WindowInsetsAnimationCompat animation) {
                    if ((animation.getTypeMask() & WindowInsetsCompat.Type.ime()) == 0) {
                        return;
                    }
                    pendingImePrepare = false;
                    activeImeAnimations = Math.max(0, activeImeAnimations - 1);
                    if (activeImeAnimations == 0) {
                        WindowInsetsCompat rootInsets = ViewCompat.getRootWindowInsets(webView);
                        if (rootInsets != null) {
                            pushRootKbInset(decorView, webView, rootInsets, true);
                        }
                    }
                }
            }
        );
    }

    private void pushRootKbInset(View decorView, WebView webView, WindowInsetsCompat insets, boolean force) {
        boolean imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime());
        int imeBottom = imeVisible ? insets.getInsets(WindowInsetsCompat.Type.ime()).bottom : 0;
        int navBottom = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars()).bottom;
        int appliedOutside = Math.min(decorView.getPaddingBottom(), navBottom);
        int kbPx = toCssPx(Math.max(0, imeBottom - appliedOutside));
        pushKbInsetToWebView(webView, kbPx, force);
    }

    private boolean hasImeAnimation(List<WindowInsetsAnimationCompat> runningAnimations) {
        if (runningAnimations == null) {
            return false;
        }
        for (int i = 0; i < runningAnimations.size(); i++) {
            WindowInsetsAnimationCompat anim = runningAnimations.get(i);
            if (anim != null && (anim.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0) {
                return true;
            }
        }
        return false;
    }

    private int toCssPx(int rawPx) {
        if (rawPx <= 0) {
            return 0;
        }
        float density = getResources().getDisplayMetrics().density;
        if (density <= 0f) {
            density = 1f;
        }
        return Math.max(0, Math.round(rawPx / density));
    }

    private PackageInfo resolveWebViewPackageInfo() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                PackageInfo info = WebView.getCurrentWebViewPackage();
                if (info != null) {
                    return info;
                }
            }
            PackageManager pm = getPackageManager();
            String[] packages = {
                "com.google.android.webview",
                "com.android.chrome",
                "com.android.webview",
                "com.amazon.webview.chromium"
            };
            for (String pkg : packages) {
                try {
                    PackageInfo info = pm.getPackageInfo(pkg, 0);
                    if (info != null && parseMajorVersion(info.versionName) > 0) {
                        return info;
                    }
                } catch (Exception ignoredPkg) {
                    // Try next known WebView provider package.
                }
            }
        } catch (Exception ignored) {
            // Ignore when WebView provider lookup fails.
        }
        return null;
    }

    private int parseMajorVersion(String versionName) {
        if (versionName == null) {
            return 0;
        }
        try {
            String trimmed = versionName.trim();
            if (trimmed.isEmpty()) {
                return 0;
            }
            String[] segments = trimmed.split("\\.");
            if (segments.length > 0 && !segments[0].isEmpty()) {
                return Integer.parseInt(segments[0]);
            }
        } catch (Exception ignored) {
            // Non-numeric version segment.
        }
        return 0;
    }

    private boolean isWebViewSafeAreaPassthroughSupported() {
        PackageInfo info = resolveWebViewPackageInfo();
        if (info == null || "com.huawei.webview".equals(info.packageName)) {
            return false;
        }
        return parseMajorVersion(info.versionName) >= WEBVIEW_VERSION_WITH_SAFE_AREA_FIX;
    }

    private void injectSafeAreaCss(WebView webView, Insets systemBarsInsets) {
        float density = getResources().getDisplayMetrics().density;
        if (density <= 0f) {
            density = 1f;
        }
        int topPx = (int) (systemBarsInsets.top / density);
        int rightPx = (int) (systemBarsInsets.right / density);
        int bottomPx = (int) (systemBarsInsets.bottom / density);
        int leftPx = (int) (systemBarsInsets.left / density);

        String script = String.format(
            Locale.US,
            "try{var r=document.documentElement;if(r){r.dataset.nativeKbInset='1';r.style.setProperty('--safe-area-inset-top','%dpx');r.style.setProperty('--safe-area-inset-right','%dpx');r.style.setProperty('--safe-area-inset-bottom','%dpx');r.style.setProperty('--safe-area-inset-left','%dpx');}}catch(e){}",
            topPx,
            rightPx,
            bottomPx,
            leftPx
        );
        runOnUiThreadCompat(webView, () -> webView.evaluateJavascript(script, null));
    }

    private void pushKbInsetToWebView(WebView webView, int kbPx, boolean force) {
        if (!force && kbPx == lastPushedKbPx) {
            return;
        }
        lastPushedKbPx = kbPx;
        String script = "document.documentElement.style.setProperty('--kb-inset','" + kbPx + "px')";
        runOnUiThreadCompat(webView, () -> webView.evaluateJavascript(script, null));
    }

    private void runOnUiThreadCompat(View view, Runnable action) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            action.run();
        } else {
            view.post(action);
        }
    }
}
