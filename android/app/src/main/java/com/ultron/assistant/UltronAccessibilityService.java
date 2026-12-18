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
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Full on-screen UI control, gestures, container-row text extraction, text input,
 * and screen vision for ULTRON on Android.
 */
public class UltronAccessibilityService extends AccessibilityService {
    private static volatile UltronAccessibilityService instance;
    private static final ExecutorService SCREENSHOT_EXEC = Executors.newSingleThreadExecutor();
    private static final Pattern ORDINAL_PATTERN = Pattern.compile(
        "^(?:the\\s*)?(?:(1st|first|pehla|pehli|top)|(2nd|second|dusra|dusri|doosra|doosri)|(3rd|third|teesra|teesri)|(4th|fourth|chautha|chauthi))\\b",
        Pattern.CASE_INSENSITIVE
    );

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
    public void onInterrupt() {}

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
        long duration = longPress ? 620L : 70L;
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
        String dir = direction != null ? direction.toLowerCase(Locale.ROOT).trim() : "down";

        float x1 = cx;
        float y1 = h * 0.5f;
        float x2 = cx;
        float y2 = h * 0.5f;

        if (dir.contains("down") || dir.contains("neeche") || dir.contains("niche")) {
            y1 = h * 0.72f;
            y2 = h * 0.28f;
        } else if (dir.contains("up") || dir.contains("upar") || dir.contains("oopar")) {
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

    /**
     * Collects readable child labels inside clickable ViewGroup rows (e.g., WhatsApp chats, YouTube cards).
     */
    private static String collectNodeCompositeLabel(AccessibilityNodeInfo rootNode) {
        if (rootNode == null) return "";
        CharSequence ownTxt = rootNode.getText();
        CharSequence ownDesc = rootNode.getContentDescription();
        String direct = (!TextUtils.isEmpty(ownTxt) ? ownTxt.toString().trim() : "")
            + (!TextUtils.isEmpty(ownDesc) ? " " + ownDesc.toString().trim() : "");
        direct = direct.trim();
        if (!direct.isEmpty()) return direct;

        List<String> parts = new ArrayList<>();
        ArrayDeque<AccessibilityNodeInfo> q = new ArrayDeque<>();
        int rootKids = Math.min(20, rootNode.getChildCount());
        for (int i = 0; i < rootKids; i++) {
            AccessibilityNodeInfo ch = rootNode.getChild(i);
            if (ch != null) q.add(ch);
        }
        int seen = 0;
        while (!q.isEmpty() && seen < 24 && parts.size() < 4) {
            AccessibilityNodeInfo n = q.poll();
            if (n == null) continue;
            seen++;
            if (n.isVisibleToUser()) {
                CharSequence t = n.getText();
                CharSequence d = n.getContentDescription();
                String s = !TextUtils.isEmpty(t)
                    ? t.toString().trim()
                    : (!TextUtils.isEmpty(d) ? d.toString().trim() : "");
                if (!s.isEmpty() && !parts.contains(s)) {
                    parts.add(s.length() > 36 ? s.substring(0, 36) : s);
                }
            }
            int kc = Math.min(12, n.getChildCount());
            for (int j = 0; j < kc; j++) {
                AccessibilityNodeInfo sub = n.getChild(j);
                if (sub != null) q.add(sub);
            }
        }
        return TextUtils.join(" • ", parts);
    }

    private static boolean clickNodeOrAncestorOrBounds(AccessibilityNodeInfo node) {
        if (node == null) return false;
        AccessibilityNodeInfo cur = node;
        for (int hop = 0; hop < 5 && cur != null; hop++) {
            if (cur.isClickable()) {
                if (cur.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                    return true;
                }
            }
            cur = cur.getParent();
        }
        Rect rect = new Rect();
        node.getBoundsInScreen(rect);
        if (rect.width() > 4 && rect.height() > 4) {
            return tapAt(rect.centerX(), rect.centerY(), false);
        }
        return false;
    }

    private static boolean tapNthContentRow(AccessibilityNodeInfo root, int oneBasedIndex) {
        UltronAccessibilityService svc = instance;
        if (svc == null || root == null || oneBasedIndex < 1) return false;
        DisplayMetrics dm = svc.getResources().getDisplayMetrics();
        int screenH = Math.max(800, dm.heightPixels);
        int screenW = Math.max(480, dm.widthPixels);

        List<AccessibilityNodeInfo> contentRows = new ArrayList<>();
        ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        queue.add(root);
        int visited = 0;

        while (!queue.isEmpty() && visited < 280) {
            AccessibilityNodeInfo node = queue.poll();
            if (node == null) continue;
            visited++;

            if (node.isVisibleToUser() && node.isClickable() && !node.isEditable()) {
                Rect r = new Rect();
                node.getBoundsInScreen(r);
                // Content row/card heuristic: reasonably wide & positioned below top status/header bar (> 16% screen height)
                boolean inBodyArea = r.top >= screenH * 0.14 && r.bottom <= screenH * 0.90;
                boolean rowSized = r.width() >= screenW * 0.42 && r.height() >= 90;
                if (inBodyArea && rowSized) {
                    String lbl = collectNodeCompositeLabel(node);
                    if (!lbl.isEmpty()) {
                        contentRows.add(node);
                    }
                }
            }

            int count = Math.min(35, node.getChildCount());
            for (int i = 0; i < count; i++) {
                AccessibilityNodeInfo ch = node.getChild(i);
                if (ch != null) queue.add(ch);
            }
        }

        if (contentRows.size() >= oneBasedIndex) {
            return clickNodeOrAncestorOrBounds(contentRows.get(oneBasedIndex - 1));
        }
        return false;
    }

    public static boolean tapByText(String query) {
        UltronAccessibilityService svc = instance;
        if (svc == null || query == null || query.trim().isEmpty()) return false;
        AccessibilityNodeInfo root = svc.getRootInActiveWindow();
        if (root == null) return false;

        String trimmed = query.trim();
        String qLower = trimmed.toLowerCase(Locale.ROOT);

        // Handle ordinal requests like "1st chat", "first video", "pehli chat", "2nd row"
        Matcher ordM = ORDINAL_PATTERN.matcher(qLower);
        if (ordM.find()) {
            int idx = ordM.group(1) != null ? 1 : ordM.group(2) != null ? 2 : ordM.group(3) != null ? 3 : 4;
            if (tapNthContentRow(root, idx)) {
                return true;
            }
        }

        AccessibilityNodeInfo exactNode = null;
        AccessibilityNodeInfo partialNode = null;

        ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        queue.add(root);
        int visited = 0;

        while (!queue.isEmpty() && visited < 300) {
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

                if (cleanLower.isEmpty() && node.isClickable()) {
                    cleanLower = collectNodeCompositeLabel(node).toLowerCase(Locale.ROOT);
                }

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
        return clickNodeOrAncestorOrBounds(chosen);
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
            while (!queue.isEmpty() && visited < 240) {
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
        target.performAction(AccessibilityNodeInfo.ACTION_CLICK);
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

                while (!queue.isEmpty() && visited < 280 && uiElements.length() < 48) {
                    AccessibilityNodeInfo node = queue.poll();
                    if (node == null) continue;
                    visited++;

                    if (node.isVisibleToUser()) {
                        CharSequence txt = node.getText();
                        CharSequence desc = node.getContentDescription();
                        String directLabel = !TextUtils.isEmpty(txt)
                            ? txt.toString().trim()
                            : (!TextUtils.isEmpty(desc) ? desc.toString().trim() : "");

                        if (!directLabel.isEmpty() && textLines.size() < 42) {
                            String clipped = directLabel.length() > 90 ? directLabel.substring(0, 90) : directLabel;
                            if (!textLines.contains(clipped)) textLines.add(clipped);
                        }

                        boolean interactive = node.isClickable() || node.isEditable();
                        if (interactive) {
                            String effectiveLabel = !directLabel.isEmpty()
                                ? directLabel
                                : collectNodeCompositeLabel(node);
                            if (!effectiveLabel.isEmpty() || node.isEditable()) {
                                Rect r = new Rect();
                                node.getBoundsInScreen(r);
                                if (r.width() >= 20 && r.height() >= 20) {
                                    JSONObject el = new JSONObject();
                                    String role = node.isEditable()
                                        ? "Input"
                                        : (r.width() >= w * 0.42 && r.height() >= 90 ? "ListRow" : "Button");
                                    el.put("name", !effectiveLabel.isEmpty()
                                        ? (effectiveLabel.length() > 75 ? effectiveLabel.substring(0, 75) : effectiveLabel)
                                        : role);
                                    el.put("role", role);
                                    el.put("x", r.centerX());
                                    el.put("y", r.centerY());
                                    el.put("w", r.width());
                                    el.put("h", r.height());
                                    uiElements.put(el);
                                }
                            }
                        }
                    }

                    int count = Math.min(35, node.getChildCount());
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
