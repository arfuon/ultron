package com.ultron.assistant;

import android.app.SearchManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.KeyEvent;
import java.net.URLEncoder;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONObject;

/**
 * Shared native Android launcher & media playback helper used by both
 * UltronAlarmPlugin (foreground bridge) and BackgroundListenService (background ear).
 */
public final class DeviceActionExecutor {
    private static final String[] REVANCED_YT_PACKAGES = new String[] {
        "app.revanced.android.youtube",
        "app.rvx.android.youtube",
        "com.vanced.android.youtube"
    };

    private static final String[] REVANCED_YTM_PACKAGES = new String[] {
        "app.revanced.android.apps.youtube.music",
        "app.rvx.android.apps.youtube.music"
    };

    private static final String STOCK_YT_PKG = "com.google.android.youtube";
    private static final String STOCK_YTM_PKG = "com.google.android.apps.youtube.music";

    private static final Map<String, String> KNOWN_PACKAGES = new HashMap<>();
    static {
        KNOWN_PACKAGES.put("spotify", "com.spotify.music");
        KNOWN_PACKAGES.put("whatsapp", "com.whatsapp");
        KNOWN_PACKAGES.put("whatsapp business", "com.whatsapp.w4b");
        KNOWN_PACKAGES.put("instagram", "com.instagram.android");
        KNOWN_PACKAGES.put("insta", "com.instagram.android");
        KNOWN_PACKAGES.put("chrome", "com.android.chrome");
        KNOWN_PACKAGES.put("brave", "com.brave.browser");
        KNOWN_PACKAGES.put("gmail", "com.google.android.gm");
        KNOWN_PACKAGES.put("maps", "com.google.android.apps.maps");
        KNOWN_PACKAGES.put("google maps", "com.google.android.apps.maps");
        KNOWN_PACKAGES.put("jiosaavn", "com.jio.media.jiobeats");
        KNOWN_PACKAGES.put("saavn", "com.jio.media.jiobeats");
        KNOWN_PACKAGES.put("wynk", "com.bsbportal.music");
        KNOWN_PACKAGES.put("gaana", "com.gaana");
        KNOWN_PACKAGES.put("amazon music", "com.amazon.mp3");
        KNOWN_PACKAGES.put("apple music", "com.apple.android.music");
        KNOWN_PACKAGES.put("telegram", "org.telegram.messenger");
        KNOWN_PACKAGES.put("telegram x", "org.thunderdog.challegram");
        KNOWN_PACKAGES.put("gpay", "com.google.android.apps.nbu.paisa.user");
        KNOWN_PACKAGES.put("google pay", "com.google.android.apps.nbu.paisa.user");
        KNOWN_PACKAGES.put("phonepe", "com.phonepe.app");
        KNOWN_PACKAGES.put("paytm", "net.one97.paytm");
        KNOWN_PACKAGES.put("flipkart", "com.flipkart.android");
        KNOWN_PACKAGES.put("amazon", "in.amazon.mShop.android.shopping");
        KNOWN_PACKAGES.put("mx player", "com.mxtech.videoplayer.ad");
        KNOWN_PACKAGES.put("vlc", "org.videolan.vlc");
        KNOWN_PACKAGES.put("discord", "com.discord");
        KNOWN_PACKAGES.put("netflix", "com.netflix.mediaclient");
        KNOWN_PACKAGES.put("hotstar", "in.startv.hotstar");
        KNOWN_PACKAGES.put("jiohotstar", "in.startv.hotstar");
        KNOWN_PACKAGES.put("x", "com.twitter.android");
        KNOWN_PACKAGES.put("twitter", "com.twitter.android");
        KNOWN_PACKAGES.put("reddit", "com.reddit.frontpage");
        KNOWN_PACKAGES.put("chatgpt", "com.openai.chatgpt");
    }

    public static final class ActionResult {
        public final boolean opened;
        public final String packageName;
        public final boolean usedFallbackUrl;
        public final Intent fallbackIntent;

        public ActionResult(
            boolean opened,
            String packageName,
            boolean usedFallbackUrl,
            Intent fallbackIntent
        ) {
            this.opened = opened;
            this.packageName = packageName;
            this.usedFallbackUrl = usedFallbackUrl;
            this.fallbackIntent = fallbackIntent;
        }
    }

    private DeviceActionExecutor() {}

    private static boolean isLaunchable(PackageManager pm, String pkg) {
        return pkg != null && !pkg.isEmpty() && pm.getLaunchIntentForPackage(pkg) != null;
    }

    public static String resolveBestYouTubePackage(Context ctx) {
        PackageManager pm = ctx.getPackageManager();
        for (String pkg : REVANCED_YT_PACKAGES) {
            if (isLaunchable(pm, pkg)) return pkg;
        }
        String labelScan = scanLabelForKeywords(ctx, new String[] { "revanced" }, new String[] { "music" });
        if (labelScan != null) return labelScan;
        String rvxScan = scanLabelForKeywords(ctx, new String[] { "rvx" }, new String[] { "music" });
        if (rvxScan != null) return rvxScan;
        String vancedScan = scanLabelForKeywords(ctx, new String[] { "vanced", "youtube" }, new String[] { "music" });
        if (vancedScan != null) return vancedScan;
        if (isLaunchable(pm, STOCK_YT_PKG)) return STOCK_YT_PKG;
        return null;
    }

    public static String resolveBestYtMusicPackage(Context ctx) {
        PackageManager pm = ctx.getPackageManager();
        for (String pkg : REVANCED_YTM_PACKAGES) {
            if (isLaunchable(pm, pkg)) return pkg;
        }
        String labelScan = scanLabelForKeywords(ctx, new String[] { "revanced", "music" }, new String[0]);
        if (labelScan != null) return labelScan;
        if (isLaunchable(pm, STOCK_YTM_PKG)) return STOCK_YTM_PKG;
        return null;
    }

    private static boolean isAnyYouTubePackage(String pkg) {
        if (pkg == null) return false;
        if (STOCK_YT_PKG.equals(pkg)) return true;
        for (String p : REVANCED_YT_PACKAGES) {
            if (p.equals(pkg)) return true;
        }
        return pkg.contains("revanced") && pkg.contains("youtube") && !pkg.contains("music");
    }

    private static String scanLabelForKeywords(
        Context ctx,
        String[] requiredTokens,
        String[] excludedTokens
    ) {
        try {
            PackageManager pm = ctx.getPackageManager();
            Intent mainIntent = new Intent(Intent.ACTION_MAIN, null);
            mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> apps = pm.queryIntentActivities(mainIntent, 0);
            for (ResolveInfo info : apps) {
                CharSequence cs = info.loadLabel(pm);
                String label = cs != null ? cs.toString().toLowerCase(Locale.ROOT) : "";
                String pkg = info.activityInfo != null ? info.activityInfo.packageName.toLowerCase(Locale.ROOT) : "";
                String hay = label + " " + pkg;
                boolean ok = true;
                for (String req : requiredTokens) {
                    if (!hay.contains(req)) {
                        ok = false;
                        break;
                    }
                }
                if (!ok) continue;
                for (String ex : excludedTokens) {
                    if (hay.contains(ex)) {
                        ok = false;
                        break;
                    }
                }
                if (ok && info.activityInfo != null) {
                    return info.activityInfo.packageName;
                }
            }
        } catch (Exception ignored) {}
        return null;
    }

    public static String resolvePackageName(Context ctx, String appHint) {
        if (appHint == null || appHint.trim().isEmpty()) return null;
        String clean = appHint.trim().toLowerCase(Locale.ROOT);
        String compact = clean.replaceAll("[\\s'\\-_]+", "");
        PackageManager pm = ctx.getPackageManager();

        if (clean.contains(".") && isLaunchable(pm, clean)) {
            return clean;
        }

        // Handle voice STT variants like "what's app" / "whats app"
        if ("whatsapp".equals(compact)) {
            if (isLaunchable(pm, "com.whatsapp")) return "com.whatsapp";
        }

        // YouTube Music & ReVanced Music
        if (compact.contains("ytmusic") || compact.contains("youtubemusic")
                || compact.contains("revancedmusic") || compact.contains("rvxmusic")) {
            return resolveBestYtMusicPackage(ctx);
        }

        // YouTube & YouTube ReVanced / RVX ("baki sab youtube jaisa hi revanced mai")
        if (compact.equals("youtube") || compact.equals("yt")
                || compact.contains("revanced") || compact.contains("rvx")
                || compact.equals("vanced")) {
            return resolveBestYouTubePackage(ctx);
        }

        String known = KNOWN_PACKAGES.get(clean);
        if (known != null && isLaunchable(pm, known)) {
            return known;
        }

        // Dynamic installed launcher scan for any custom app installed on phone
        try {
            Intent mainIntent = new Intent(Intent.ACTION_MAIN, null);
            mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> apps = pm.queryIntentActivities(mainIntent, 0);
            String startsPkg = null;
            String tokenPkg = null;
            String subPkg = null;
            String[] words = clean.split("\\s+");

            for (ResolveInfo info : apps) {
                if (info.activityInfo == null) continue;
                CharSequence cs = info.loadLabel(pm);
                if (cs == null) continue;
                String label = cs.toString().toLowerCase(Locale.ROOT).trim();
                String labelCompact = label.replaceAll("[\\s\\-_]+", "");
                String pkg = info.activityInfo.packageName;

                if (label.equals(clean) || labelCompact.equals(compact)) {
                    return pkg;
                }
                if (startsPkg == null && (label.startsWith(clean) || labelCompact.startsWith(compact))) {
                    startsPkg = pkg;
                }
                if (tokenPkg == null && words.length > 0) {
                    boolean allMatch = true;
                    for (String w : words) {
                        if (w.length() >= 2 && !label.contains(w)) {
                            allMatch = false;
                            break;
                        }
                    }
                    if (allMatch) tokenPkg = pkg;
                }
                if (subPkg == null && (label.contains(clean) || (labelCompact.length() >= 3 && compact.contains(labelCompact)))) {
                    subPkg = pkg;
                }
            }
            if (startsPkg != null) return startsPkg;
            if (tokenPkg != null) return tokenPkg;
            return subPkg;
        } catch (Exception ignored) {}
        return null;
    }

    public static ActionResult launchApp(Context ctx, String appName, String fallbackUrl) {
        String clean = appName != null ? appName.trim().toLowerCase(Locale.ROOT) : "";
        Intent pendingFallback = null;

        try {
            if ("settings".equals(clean)) {
                Intent stIntent = new Intent(Settings.ACTION_SETTINGS);
                stIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                pendingFallback = stIntent;
                ctx.startActivity(stIntent);
                return new ActionResult(true, "", false, stIntent);
            }
            if ("camera".equals(clean)) {
                Intent camIntent = new Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA);
                camIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                pendingFallback = camIntent;
                ctx.startActivity(camIntent);
                return new ActionResult(true, "", false, camIntent);
            }

            String pkg = resolvePackageName(ctx, clean);
            if (pkg != null) {
                Intent launchIntent = ctx.getPackageManager().getLaunchIntentForPackage(pkg);
                if (launchIntent != null) {
                    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    pendingFallback = launchIntent;
                    ctx.startActivity(launchIntent);
                    return new ActionResult(true, pkg, false, launchIntent);
                }
            }

            if (fallbackUrl != null && !fallbackUrl.isEmpty()) {
                return openUrl(ctx, fallbackUrl, appName);
            }
        } catch (Exception ignored) {}

        return new ActionResult(false, "", false, pendingFallback);
    }

    public static ActionResult openUrl(Context ctx, String url, String appHint) {
        if (url == null || url.trim().isEmpty()) {
            return new ActionResult(false, "", false, null);
        }
        String cleanUrl = url.trim();
        if (!cleanUrl.contains("://") && cleanUrl.contains(".")) {
            cleanUrl = "https://" + cleanUrl;
        }
        Intent viewIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(cleanUrl));
        viewIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        String targetPkg = null;
        String lowerUrl = cleanUrl.toLowerCase(Locale.ROOT);
        if (lowerUrl.contains("music.youtube.com")) {
            targetPkg = resolveBestYtMusicPackage(ctx);
        } else if (lowerUrl.contains("youtube.com") || lowerUrl.contains("youtu.be")) {
            targetPkg = resolveBestYouTubePackage(ctx);
        } else if (appHint != null && !appHint.trim().isEmpty()) {
            String candidate = resolvePackageName(ctx, appHint);
            if (candidate != null) {
                Intent probe = new Intent(Intent.ACTION_VIEW, Uri.parse(cleanUrl));
                probe.setPackage(candidate);
                if (probe.resolveActivity(ctx.getPackageManager()) != null) {
                    targetPkg = candidate;
                }
            }
        }

        if (targetPkg != null) {
            try {
                Intent targeted = new Intent(Intent.ACTION_VIEW, Uri.parse(cleanUrl));
                targeted.setPackage(targetPkg);
                targeted.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (targeted.resolveActivity(ctx.getPackageManager()) != null) {
                    ctx.startActivity(targeted);
                    return new ActionResult(true, targetPkg, false, targeted);
                }
            } catch (Exception ignored) {
                // Try vnd.youtube fallback below for YouTube / ReVanced packages
            }
            if (isAnyYouTubePackage(targetPkg)) {
                try {
                    String vid = Uri.parse(cleanUrl).getQueryParameter("v");
                    if (vid != null && !vid.isEmpty()) {
                        Intent vndIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("vnd.youtube:" + vid));
                        vndIntent.setPackage(targetPkg);
                        vndIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        ctx.startActivity(vndIntent);
                        return new ActionResult(true, targetPkg, false, vndIntent);
                    }
                } catch (Exception ignored) {}
            }
        }

        try {
            ctx.startActivity(viewIntent);
            return new ActionResult(true, targetPkg != null ? targetPkg : "", false, viewIntent);
        } catch (Exception ignored) {
            return new ActionResult(false, targetPkg != null ? targetPkg : "", false, viewIntent);
        }
    }

    public static ActionResult playMedia(
        Context ctx,
        String query,
        String appName,
        String fallbackUrl
    ) {
        String cleanQuery = query != null ? query.trim() : "";
        String pkg = resolvePackageName(ctx, appName);
        if (pkg == null && (appName == null || appName.trim().isEmpty())) {
            // Default music/video queries to ReVanced / YouTube if installed
            pkg = resolveBestYouTubePackage(ctx);
        }

        Intent lastAttempted = null;

        try {
            // Exact YouTube / Music watch URL -> open directly inside ReVanced / YouTube
            if (fallbackUrl != null && !fallbackUrl.isEmpty()
                    && (fallbackUrl.contains("watch?v=")
                        || fallbackUrl.contains("list=")
                        || fallbackUrl.contains("youtu.be/"))) {
                ActionResult watchRes = openUrl(ctx, fallbackUrl, appName);
                if (watchRes.opened) {
                    return watchRes;
                }
                lastAttempted = watchRes.fallbackIntent;
            }

            if (isAnyYouTubePackage(pkg) && !cleanQuery.isEmpty()) {
                try {
                    Intent viewSearch = new Intent(
                        Intent.ACTION_VIEW,
                        Uri.parse("https://www.youtube.com/results?search_query=" + URLEncoder.encode(cleanQuery, "UTF-8"))
                    );
                    viewSearch.setPackage(pkg);
                    viewSearch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    if (viewSearch.resolveActivity(ctx.getPackageManager()) != null) {
                        lastAttempted = viewSearch;
                        ctx.startActivity(viewSearch);
                        return new ActionResult(true, pkg, false, viewSearch);
                    }
                } catch (Exception ignored) {}

                Intent ytIntent = new Intent(Intent.ACTION_SEARCH);
                ytIntent.setPackage(pkg);
                ytIntent.putExtra(SearchManager.QUERY, cleanQuery);
                ytIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (ytIntent.resolveActivity(ctx.getPackageManager()) != null) {
                    lastAttempted = ytIntent;
                    ctx.startActivity(ytIntent);
                    return new ActionResult(true, pkg, false, ytIntent);
                }
            }

            if (!cleanQuery.isEmpty()) {
                Intent mediaIntent = new Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH);
                mediaIntent.putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*");
                mediaIntent.putExtra(SearchManager.QUERY, cleanQuery);
                if (pkg != null) {
                    mediaIntent.setPackage(pkg);
                }
                mediaIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (mediaIntent.resolveActivity(ctx.getPackageManager()) != null) {
                    lastAttempted = mediaIntent;
                    ctx.startActivity(mediaIntent);
                    return new ActionResult(true, pkg != null ? pkg : "", false, mediaIntent);
                }
            }

            if (fallbackUrl != null && !fallbackUrl.isEmpty()) {
                ActionResult webRes = openUrl(ctx, fallbackUrl, appName);
                if (webRes.opened) {
                    return new ActionResult(true, webRes.packageName, true, webRes.fallbackIntent);
                }
                lastAttempted = webRes.fallbackIntent;
            }

            if (pkg != null) {
                Intent launchIntent = ctx.getPackageManager().getLaunchIntentForPackage(pkg);
                if (launchIntent != null) {
                    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    lastAttempted = launchIntent;
                    ctx.startActivity(launchIntent);
                    return new ActionResult(true, pkg, false, launchIntent);
                }
            }
        } catch (Exception ignored) {}

        return new ActionResult(false, pkg != null ? pkg : "", false, lastAttempted);
    }

    public static boolean dispatchMediaKey(Context ctx, String mediaCommand, boolean onlyIfActive) {
        if (mediaCommand == null || mediaCommand.trim().isEmpty()) return false;
        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            if (onlyIfActive && !am.isMusicActive()) return false;

            int keyCode;
            switch (mediaCommand.trim().toLowerCase(Locale.ROOT)) {
                case "next":
                    keyCode = KeyEvent.KEYCODE_MEDIA_NEXT;
                    break;
                case "previous":
                    keyCode = KeyEvent.KEYCODE_MEDIA_PREVIOUS;
                    break;
                case "pause":
                    keyCode = KeyEvent.KEYCODE_MEDIA_PAUSE;
                    break;
                case "play":
                    keyCode = KeyEvent.KEYCODE_MEDIA_PLAY;
                    break;
                default:
                    return false;
            }
            long now = SystemClock.uptimeMillis();
            am.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, keyCode, 0));
            am.dispatchMediaKeyEvent(new KeyEvent(now, now + 20, KeyEvent.ACTION_UP, keyCode, 0));
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    public static ActionResult executeDeviceActionJson(Context ctx, JSONObject actionObj) {
        if (actionObj == null) return new ActionResult(false, "", false, null);
        String actionType = actionObj.optString("actionType", "open_url");
        String targetName = actionObj.optString("targetName", "");
        String appHint = actionObj.optString("appHint", "");
        String url = actionObj.optString("url", "");
        String query = actionObj.optString("query", "");
        String mediaCommand = actionObj.optString("mediaCommand", "");

        if ("media_control".equals(actionType)) {
            boolean dispatched = dispatchMediaKey(ctx, !mediaCommand.isEmpty() ? mediaCommand : query, false);
            return new ActionResult(dispatched, "", false, null);
        }

        if ("call_contact".equals(actionType)) {
            String contactQuery = actionObj.optString("contactQuery", !query.isEmpty() ? query : targetName);
            RidingCallManager.ContactMatch match = RidingCallManager.findContactByNameOrNumber(ctx, contactQuery);
            if (match == null) {
                return new ActionResult(false, "", false, null);
            }
            RidingCallManager.CallPlaceResult callRes = RidingCallManager.placeCall(ctx, match.phoneNumber, match.displayName);
            return new ActionResult(callRes.initiated, "", callRes.usedDialerFallback, callRes.intent);
        }

        if ("riding_mode".equals(actionType)) {
            String modeAction = actionObj.optString("ridingModeAction", "activate");
            boolean enable = !"deactivate".equalsIgnoreCase(modeAction);
            AlarmStore.setRidingModeActive(ctx, enable);
            return new ActionResult(true, "", false, null);
        }

        if ("play_music".equals(actionType) && "next".equals(mediaCommand)) {
            if (dispatchMediaKey(ctx, "next", true)) {
                return new ActionResult(true, "", false, null);
            }
        }

        String fallbackUrl = url;
        if (fallbackUrl.isEmpty()) {
            try {
                String qText = !query.isEmpty() ? query : targetName;
                String enc = URLEncoder.encode(qText, "UTF-8");
                String lowerApp = (appHint.isEmpty() ? targetName : appHint).toLowerCase(Locale.ROOT);
                if ("play_music".equals(actionType)) {
                    if (lowerApp.contains("spotify")) {
                        fallbackUrl = qText.isEmpty()
                            ? "https://open.spotify.com/"
                            : "https://open.spotify.com/search/" + enc;
                    } else if (lowerApp.contains("music")) {
                        fallbackUrl = qText.isEmpty()
                            ? "https://music.youtube.com/"
                            : "https://music.youtube.com/search?q=" + enc;
                    } else {
                        fallbackUrl = qText.isEmpty()
                            ? "https://www.youtube.com/"
                            : "https://www.youtube.com/results?search_query=" + enc;
                    }
                } else if ("search_web".equals(actionType)) {
                    if (lowerApp.contains("youtube") || lowerApp.contains("revanced")) {
                        fallbackUrl = "https://www.youtube.com/results?search_query=" + enc;
                    } else if (lowerApp.contains("amazon")) {
                        fallbackUrl = "https://www.amazon.in/s?k=" + enc;
                    } else {
                        fallbackUrl = "https://www.google.com/search?q=" + enc;
                    }
                } else if ("open_url".equals(actionType)) {
                    if (lowerApp.contains("music.youtube") || lowerApp.contains("youtube music") || lowerApp.contains("yt music")) {
                        fallbackUrl = "https://music.youtube.com/";
                    } else if (lowerApp.contains("youtube") || lowerApp.contains("revanced")) {
                        fallbackUrl = "https://www.youtube.com/";
                    } else if (lowerApp.contains("spotify")) {
                        fallbackUrl = "https://open.spotify.com/";
                    } else if (lowerApp.contains("maps")) {
                        fallbackUrl = "https://maps.google.com/";
                    } else if (lowerApp.contains("github")) {
                        fallbackUrl = "https://github.com/";
                    } else if (lowerApp.contains("technowiz")) {
                        fallbackUrl = "https://technowiz.dev/";
                    } else if (lowerApp.contains("google")) {
                        fallbackUrl = "https://www.google.com/";
                    } else if (targetName.contains(".") && !targetName.contains(" ")) {
                        fallbackUrl = "https://" + targetName.trim();
                    }
                }
            } catch (Exception ignored) {}
        }

        if ("open_app".equals(actionType)) {
            return launchApp(ctx, !appHint.isEmpty() ? appHint : targetName, fallbackUrl);
        }
        if ("play_music".equals(actionType)) {
            return playMedia(ctx, !query.isEmpty() ? query : targetName, appHint, fallbackUrl);
        }
        return openUrl(ctx, fallbackUrl, appHint);
    }
}
