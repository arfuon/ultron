package com.ultron.assistant;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Path;
import android.graphics.Rect;
import android.hardware.HardwareBuffer;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.Display;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import androidx.annotation.NonNull;
import java.io.ByteArrayOutputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Full on-screen UI control, gestures, text input, and screen vision for ULTRON on Android.
 */
public class UltronAccessibilityService extends AccessibilityService {
    private static volatile UltronAccessibilityService instance;
    private static final ExecutorService SCREENSHOT_EXEC = Executors.newSingleThreadExecutor();

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (instance == null) {
            instance = this;
        }
    }

    @Override
    public void onInterrupt() {
        // Keep service alive while enabled
    }

    @Override
    public boolean onUnbind(Intent intent) {
        instance = null;
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        instance = null;
        super.onDestroy();
    }

    public static boolean isServiceConnected() {
        return instance != null;
    }

    public static void openAccessibilitySettings(Context ctx) {
        if (ctx == null) return;
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
        } catch (Exception ignored) {}
    }

    public static boolean performGlobalNavigation(String kind) {
        UltronAccessibilityService svc = instance;
        if (svc == null || kind == null) return false;
        switch (kind.toLowerCase(Locale.ROOT)) {
            case "back":
                return svc.performGlobalAction(GLOBAL_ACTION_BACK);
            case "home":
                return svc.performGlobalAction(GLOBAL_ACTION_HOME);
            case "recents":
                return svc.performGlobalAction(GLOBAL_ACTION_RECENTS);
            case "notifications":
                return svc.performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS);
            case "quick_settings":
                return svc.performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS);
            case "power_dialog":
                return svc.performGlobalAction(GLOBAL_ACTION_POWER_DIALOG);
            case "lock":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    return svc.performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN);
                }
                return false;
            case "screenshot":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    return svc.performGlobalAction(GLOBAL_ACTION_TAKE_SCREENSHOT);
                }
                return false;
            default:
                return false;
        }
    }

    public static boolean tapAt(float x, float y, boolean longPress) {
        UltronAccessibilityService svc = instance;
        if (svc == null || x < 0f || y < 0f) return false;
        Path path = new Path();
        path.moveTo(x, y);
        long duration = longPress ? 620L : 65L;
        GestureDescription.StrokeDescription stroke =
            new GestureDescription.StrokeDescription(path, 0L, duration);
        GestureDescription gesture = new GestureDescription.Builder().addStroke(stroke).build();
        return svc.dispatchGesture(gesture, null, null);
    }

    public static boolean swipeDirection(String direction) {
        UltronAccessibilityService svc = instance;
        if (svc == null) return false;
        DisplayMetrics dm = svc.getResources().getDisplayMetrics();
        int w = Math.max(480, dm.widthPixels);
        int h = Math.max(800, dm.heightPixels);
        float cx = w * 0.5f;
        float cy = h * 0.5f;
        String dir = direction != null ? direction.toLowerCase(Locale.ROOT).trim() : "down";

        float x1 = cx;
        float y1 = cy;
        float x2 = cx;
        float y2 = cy;

        if (dir.contains("down") || dir.contains("neeche") || dir.contains("niche")) {
            // Finger swipes UP to scroll content DOWN
            y1 = h * 0.72f;
            y2 = h * 0.28f;
        } else if (dir.contains("up") || dir.contains("upar") || dir.contains("oopar")) {
            // Finger swipes DOWN to scroll content UP
            y1 = h * 0.28f;
            y2 = h * 0.72f;
        } else if (dir.contains("left") || dir.contains("baay")) {
            x1 = w * 0.82f;
            x2 = w * 0.18f;
        } else if (dir.contains("right") || dir.contains("daay")) {
            x1 = w * 0.18f;
            x2 = w * 0.82f;
        } else {
            y1 = h * 0.72f;
            y2 = h * 0.28f;
        }

        Path path = new Path();
        path.moveTo(x1, y1);
        path.lineTo(x2, y2);
        GestureDescription.StrokeDescription stroke =
            new GestureDescription.StrokeDescription(path, 0L, 320L);
        GestureDescription gesture = new GestureDescription.Builder().addStroke(stroke).build();
        return svc.dispatchGesture(gesture, null, null);
    }

    public static boolean tapByText(String query) {
        UltronAccessibilityService svc = instance;
        if (svc == null || query == null || query.trim().isEmpty()) return false;
        AccessibilityNodeInfo root = svc.getRootInActiveWindow();
        if (root == null) return false;

        String qLower = query.trim().toLowerCase(Locale.ROOT);
        AccessibilityNodeInfo exactNode = null;
        AccessibilityNodeInfo partialNode = null;

        ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        queue.add(root);
        int visited = 0;

        while (!queue.isEmpty() && visited < 260) {
            AccessibilityNodeInfo node = queue.poll();
            if (node == null) continue;
            visited++;

            if (node.isVisibleToUser()) {
                CharSequence txt = node.getText();
                CharSequence desc = node.getContentDescription();
                String combined = (!TextUtils.isEmpty(txt) ? txt.toString() : "")
                    + " "
                    + (!TextUtils.isEmpty(desc) ? desc.toString() : "");
                String cleanLower = combined.trim().toLowerCase(Locale.ROOT);

                if (!cleanLower.isEmpty()) {
                    if ((txt != null && txt.toString().trim().equalsIgnoreCase(qLower))
                        || (desc != null && desc.toString().trim().equalsIgnoreCase(qLower))) {
                        exactNode = node;
                        break;
                    }
                    if (partialNode == null && cleanLower.contains(qLower)) {
                        partialNode = node;
                    }
                }
            }

            int count = Math.min(35, node.getChildCount());
            for (int i = 0; i < count; i++) {
                AccessibilityNodeInfo ch = node.getChild(i);
                if (ch != null) queue.add(ch);
            }
        }

        AccessibilityNodeInfo chosen = exactNode != null ? exactNode : partialNode;
        if (chosen == null) return false;

        // Walk up to nearest clickable parent if node itself isn't clickable
        AccessibilityNodeInfo clickTarget = chosen;
        for (int hop = 0; hop < 4 && clickTarget != null; hop++) {
            if (clickTarget.isClickable()) {
                if (clickTarget.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                    return true;
                }
            }
            clickTarget = clickTarget.getParent();
        }

        Rect rect = new Rect();
        chosen.getBoundsInScreen(rect);
        if (rect.width() > 0 && rect.height() > 0) {
            return tapAt(rect.centerX(), rect.centerY(), false);
        }
        return false;
    }

    public static boolean typeTextIntoFocusedOrFirstInput(String text) {
        UltronAccessibilityService svc = instance;
        if (svc == null || text == null) return false;
        AccessibilityNodeInfo root = svc.getRootInActiveWindow();
        if (root == null) return false;

        AccessibilityNodeInfo target = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (target == null || !target.isEditable()) {
            ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
            queue.add(root);
            int visited = 0;
            while (!queue.isEmpty() && visited < 220) {
                AccessibilityNodeInfo node = queue.poll();
                if (node == null) continue;
                visited++;
                if (node.isVisibleToUser() && node.isEditable()) {
                    target = node;
                    break;
                }
                int count = Math.min(30, node.getChildCount());
                for (int i = 0; i < count; i++) {
                    AccessibilityNodeInfo ch = node.getChild(i);
                    if (ch != null) queue.add(ch);
                }
            }
        }

        if (target == null) return false;
        target.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        return target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
    }

    private static String captureCompressedScreenJpegBase64(UltronAccessibilityService svc) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return "";
        final String[] out = new String[] { "" };
        final CountDownLatch latch = new CountDownLatch(1);
        try {
            svc.takeScreenshot(
                Display.DEFAULT_DISPLAY,
                SCREENSHOT_EXEC,
                new AccessibilityService.TakeScreenshotCallback() {
                    @Override
                    public void onSuccess(@NonNull AccessibilityService.ScreenshotResult screenshotResult) {
                        HardwareBuffer hb = null;
                        Bitmap wrapped = null;
                        Bitmap soft = null;
                        Bitmap scaled = null;
                        try {
                            hb = screenshotResult.getHardwareBuffer();
                            if (hb != null) {
                                wrapped = Bitmap.wrapHardwareBuffer(hb, screenshotResult.getColorSpace());
                                if (wrapped != null) {
                                    soft = wrapped.copy(Bitmap.Config.ARGB_8888, false);
                                    if (soft != null) {
                                        int maxW = 540;
                                        int sw = soft.getWidth();
                                        int sh = soft.getHeight();
                                        if (sw > maxW) {
                                            int targetH = Math.max(1, Math.round(sh * ((float) maxW / sw)));
                                            scaled = Bitmap.createScaledBitmap(soft, maxW, targetH, true);
                                        } else {
                                            scaled = soft;
                                        }
                                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                                        scaled.compress(Bitmap.CompressFormat.JPEG, 64, baos);
                                        out[0] = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                                    }
                                }
                            }
                        } catch (Exception ignored) {
                        } finally {
                            if (scaled != null && scaled != soft) scaled.recycle();
                            if (soft != null) soft.recycle();
                            if (wrapped != null) wrapped.recycle();
                            if (hb != null) hb.close();
                            latch.countDown();
                        }
                    }

                    @Override
                    public void onFailure(int errorCode) {
                        latch.countDown();
                    }
                }
            );
            latch.await(1100L, TimeUnit.MILLISECONDS);
        } catch (Exception ignored) {}
        return out[0];
    }

    /**
     * Captures live UI elements + active window + optional JPEG screenshot for AI screen awareness.
     * Call from a background thread (captureCompressedScreenJpegBase64 blocks up to 1.1s on R+).
     */
    public static JSONObject captureScreenSnapshot(boolean includeImage) {
        UltronAccessibilityService svc = instance;
        if (svc == null) return null;

        try {
            DisplayMetrics dm = svc.getResources().getDisplayMetrics();
            int w = Math.max(480, dm.widthPixels);
            int h = Math.max(800, dm.heightPixels);

            AccessibilityNodeInfo root = svc.getRootInActiveWindow();
            String activePkg = "";
            List<String> textLines = new ArrayList<>();
            JSONArray uiElements = new JSONArray();

            if (root != null) {
                CharSequence pkg = root.getPackageName();
                if (pkg != null) activePkg = pkg.toString();

                ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
                queue.add(root);
                int visited = 0;

                while (!queue.isEmpty() && visited < 220 && uiElements.length() < 42) {
                    AccessibilityNodeInfo node = queue.poll();
                    if (node == null) continue;
                    visited++;

                    if (node.isVisibleToUser()) {
                        CharSequence txt = node.getText();
                        CharSequence desc = node.getContentDescription();
                        String label = !TextUtils.isEmpty(txt)
                            ? txt.toString().trim()
                            : (!TextUtils.isEmpty(desc) ? desc.toString().trim() : "");

                        if (!label.isEmpty() && textLines.size() < 36) {
                            String clipped = label.length() > 90 ? label.substring(0, 90) : label;
                            if (!textLines.contains(clipped)) textLines.add(clipped);
                        }

                        boolean interactive = node.isClickable() || node.isEditable() || node.isScrollable();
                        if (interactive && (!label.isEmpty() || node.isEditable())) {
                            Rect r = new Rect();
                            node.getBoundsInScreen(r);
                            if (r.width() >= 16 && r.height() >= 16) {
                                JSONObject el = new JSONObject();
                                String role = node.isEditable()
                                    ? "Input"
                                    : (node.isScrollable() ? "Scroll" : "Button");
                                el.put("name", !label.isEmpty() ? (label.length() > 60 ? label.substring(0, 60) : label) : role);
                                el.put("role", role);
                                el.put("x", r.centerX());
                                el.put("y", r.centerY());
                                el.put("w", r.width());
                                el.put("h", r.height());
                                uiElements.put(el);
                            }
                        }
                    }

                    int count = Math.min(30, node.getChildCount());
                    for (int i = 0; i < count; i++) {
                        AccessibilityNodeInfo ch = node.getChild(i);
                        if (ch != null) queue.add(ch);
                    }
                }
            }

            JSONObject snap = new JSONObject();
            snap.put("width", w);
            snap.put("height", h);
            snap.put("activeApp", activePkg);
            snap.put("screenText", TextUtils.join(" | ", textLines));
            snap.put("uiElements", uiElements);
            snap.put("accessibilityEnabled", true);
            if (includeImage) {
                String imgB64 = captureCompressedScreenJpegBase64(svc);
                if (!imgB64.isEmpty()) {
                    snap.put("imageBase64", imgB64);
                }
            }
            return snap;
        } catch (Exception ignored) {
            return null;
        }
    }
}
