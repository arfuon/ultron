package com.ultron.assistant;

import android.app.NotificationManager;
import android.app.SearchManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.LauncherActivityInfo;
import android.content.pm.LauncherApps;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Process;
import android.os.SystemClock;
import android.os.UserHandle;
import android.os.UserManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.KeyEvent;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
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

    public static final class AppCandidate {
        public final String label;
        public final String packageName;
        public final long userSerial;
        public final boolean isClonedProfile;

        public AppCandidate(
            String label,
            String packageName,
            long userSerial,
            boolean isClonedProfile
        ) {
            this.label = label != null ? label : "";
            this.packageName = packageName != null ? packageName : "";
            this.userSerial = userSerial;
            this.isClonedProfile = isClonedProfile;
        }
    }

    public static final class ActionResult {
        public final boolean opened;
        public final String packageName;
        public final boolean usedFallbackUrl;
        public final Intent fallbackIntent;
        public final boolean needsSimChoice;
        public final String simContactName;
        public final String simPhoneNumber;
        public final List<RidingCallManager.SimSlot> simOptions;
        public final boolean needsAppChoice;
        public final String requestedAppName;
        public final List<AppCandidate> appOptions;
        public final boolean needsContactSuggestion;
        public final String queriedContactName;
        public final String pendingContactSimHint;
        public final List<RidingCallManager.ContactMatch> contactSuggestions;
        public final boolean needsAccessibilityPermission;
        public final String statusMessage;

        public ActionResult(
            boolean opened,
            String packageName,
            boolean usedFallbackUrl,
            Intent fallbackIntent
        ) {
            this(opened, packageName, usedFallbackUrl, fallbackIntent, false, "");
        }

        public ActionResult(
            boolean opened,
            String packageName,
            boolean usedFallbackUrl,
            Intent fallbackIntent,
            boolean needsAccessibilityPermission,
            String statusMessage
        ) {
            this.opened = opened;
            this.packageName = packageName;
            this.usedFallbackUrl = usedFallbackUrl;
            this.fallbackIntent = fallbackIntent;
            this.needsSimChoice = false;
            this.simContactName = "";
            this.simPhoneNumber = "";
            this.simOptions = Collections.emptyList();
            this.needsAppChoice = false;
            this.requestedAppName = "";
            this.appOptions = Collections.emptyList();
            this.needsContactSuggestion = false;
            this.queriedContactName = "";
            this.pendingContactSimHint = "";
            this.contactSuggestions = Collections.emptyList();
            this.needsAccessibilityPermission = needsAccessibilityPermission;
            this.statusMessage = statusMessage != null ? statusMessage : "";
        }

        public static ActionResult forAccessibilityNeeded(String msg) {
            return new ActionResult(false, "", false, null, true, msg);
        }

        public static ActionResult forSystemResult(boolean ok, String msg) {
            return new ActionResult(ok, "", false, null, false, msg);
        }

        public static ActionResult forSimChoice(
            String contactName,
            String phoneNumber,
            List<RidingCallManager.SimSlot> options
        ) {
            return new ActionResult(true, contactName, phoneNumber, options);
        }

        public static ActionResult forAppChoice(
            String appName,
            List<AppCandidate> options
        ) {
            return new ActionResult(appName, options);
        }

        public static ActionResult forContactSuggestions(
            String queriedName,
            String simHint,
            List<RidingCallManager.ContactMatch> suggestions
        ) {
            return new ActionResult(queriedName, simHint, suggestions);
        }

        private ActionResult(
            boolean needsSimChoice,
            String simContactName,
            String simPhoneNumber,
            List<RidingCallManager.SimSlot> simOptions
        ) {
            this.opened = false;
            this.packageName = "";
            this.usedFallbackUrl = false;
            this.fallbackIntent = null;
            this.needsSimChoice = needsSimChoice;
            this.simContactName = simContactName != null ? simContactName : "";
            this.simPhoneNumber = simPhoneNumber != null ? simPhoneNumber : "";
            this.simOptions = simOptions != null ? simOptions : Collections.emptyList();
            this.needsAppChoice = false;
            this.requestedAppName = "";
            this.appOptions = Collections.emptyList();
            this.needsContactSuggestion = false;
            this.queriedContactName = "";
            this.pendingContactSimHint = "";
            this.contactSuggestions = Collections.emptyList();
            this.needsAccessibilityPermission = false;
            this.statusMessage = "";
        }

        private ActionResult(
            String requestedAppName,
            List<AppCandidate> appOptions
        ) {
            this.opened = false;
            this.packageName = "";
            this.usedFallbackUrl = false;
            this.fallbackIntent = null;
            this.needsSimChoice = false;
            this.simContactName = "";
            this.simPhoneNumber = "";
            this.simOptions = Collections.emptyList();
            this.needsAppChoice = true;
            this.requestedAppName = requestedAppName != null ? requestedAppName : "";
            this.appOptions = appOptions != null ? appOptions : Collections.emptyList();
            this.needsContactSuggestion = false;
            this.queriedContactName = "";
            this.pendingContactSimHint = "";
            this.contactSuggestions = Collections.emptyList();
            this.needsAccessibilityPermission = false;
            this.statusMessage = "";
        }

        private ActionResult(
            String queriedContactName,
            String pendingContactSimHint,
            List<RidingCallManager.ContactMatch> contactSuggestions
        ) {
            this.opened = false;
            this.packageName = "";
            this.usedFallbackUrl = false;
            this.fallbackIntent = null;
            this.needsSimChoice = false;
            this.simContactName = "";
            this.simPhoneNumber = "";
            this.simOptions = Collections.emptyList();
            this.needsAppChoice = false;
            this.requestedAppName = "";
            this.appOptions = Collections.emptyList();
            this.needsContactSuggestion = true;
            this.queriedContactName = queriedContactName != null ? queriedContactName : "";
            this.pendingContactSimHint = pendingContactSimHint != null ? pendingContactSimHint : "";
            this.contactSuggestions = contactSuggestions != null ? contactSuggestions : Collections.emptyList();
            this.needsAccessibilityPermission = false;
            this.statusMessage = "";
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

    private static boolean containsDualModifier(String lower) {
        return lower.matches(".*\\b(dual|clone|cloned|parallel|work|second|2nd|dusra|dusri|doosra|doosri|2)\\b.*");
    }

    private static boolean containsPrimaryModifier(String lower) {
        return lower.matches(".*\\b(main|original|primary|first|1st|pehla|pehli|1)\\b.*");
    }

    private static String stripDualModifiers(String lower) {
        return lower
            .replaceAll("\\b(dual|clone|cloned|parallel|work|second|2nd|dusra|dusri|doosra|doosri|main|original|primary|first|1st|pehla|pehli|wala|wali|app|copy|version|1|2)\\b", " ")
            .replaceAll("\\s+", " ")
            .trim();
    }

    public static List<AppCandidate> findMatchingAppCandidates(Context ctx, String appHint) {
        List<AppCandidate> matches = new ArrayList<>();
        if (ctx == null || appHint == null || appHint.trim().isEmpty()) return matches;
        String clean = appHint.trim().toLowerCase(Locale.ROOT);
        if ("what's app".equals(clean) || "whats app".equals(clean) || "what app".equals(clean)) {
            clean = "whatsapp";
        }
        String stripped = stripDualModifiers(clean);
        if (!stripped.isEmpty()) clean = stripped;
        clean = clean.replace("what's app", "whatsapp").replace("whats app", "whatsapp").trim();
        String compact = clean.replaceAll("[\\s'\\-_]+", "");
        if ("settings".equals(clean) || "camera".equals(clean)) return matches;

        PackageManager pm = ctx.getPackageManager();
        long primarySerial = -1L;

        // Gather all launchable entries across User 0 + Dual/Clone/Work profiles via LauncherApps
        List<AppCandidate> allLaunchables = new ArrayList<>();
        Set<String> seenKeys = new HashSet<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            try {
                LauncherApps la = (LauncherApps) ctx.getSystemService(Context.LAUNCHER_APPS_SERVICE);
                UserManager um = (UserManager) ctx.getSystemService(Context.USER_SERVICE);
                if (la != null && um != null) {
                    UserHandle myUser = Process.myUserHandle();
                    primarySerial = um.getSerialNumberForUser(myUser);
                    List<UserHandle> profiles = um.getUserProfiles();
                    for (UserHandle uh : profiles) {
                        long serial = um.getSerialNumberForUser(uh);
                        boolean cloned = !uh.equals(myUser);
                        List<LauncherActivityInfo> acts = la.getActivityList(null, uh);
                        for (LauncherActivityInfo info : acts) {
                            if (info == null || info.getApplicationInfo() == null) continue;
                            String pkg = info.getApplicationInfo().packageName;
                            String key = pkg + "@" + serial;
                            if (seenKeys.contains(key)) continue;
                            seenKeys.add(key);
                            CharSequence cs = info.getLabel();
                            String label = cs != null ? cs.toString().trim() : pkg;
                            allLaunchables.add(new AppCandidate(label, pkg, serial, cloned));
                        }
                    }
                }
            } catch (Exception ignored) {}
        }

        // Fallback to PackageManager if LauncherApps didn't populate User 0
        if (allLaunchables.isEmpty()) {
            try {
                Intent mainIntent = new Intent(Intent.ACTION_MAIN, null);
                mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);
                List<ResolveInfo> apps = pm.queryIntentActivities(mainIntent, 0);
                for (ResolveInfo info : apps) {
                    if (info.activityInfo == null) continue;
                    String pkg = info.activityInfo.packageName;
                    String key = pkg + "@-1";
                    if (seenKeys.contains(key)) continue;
                    seenKeys.add(key);
                    CharSequence cs = info.loadLabel(pm);
                    String label = cs != null ? cs.toString().trim() : pkg;
                    allLaunchables.add(new AppCandidate(label, pkg, -1L, false));
                }
            } catch (Exception ignored) {}
        }

        boolean explicitPkgQuery = clean.contains(".");
        String knownPkg = KNOWN_PACKAGES.get(clean);
        boolean isYtFamilyQuery = compact.equals("youtube") || compact.equals("yt")
            || compact.contains("revanced") || compact.contains("rvx") || compact.equals("vanced");
        String preferredYtPkg = isYtFamilyQuery ? resolveBestYouTubePackage(ctx) : null;

        // Collect matching candidates
        for (AppCandidate cand : allLaunchables) {
            String rawLabel = cand.label.trim();
            String lLower = rawLabel.toLowerCase(Locale.ROOT);
            String lCompact = lLower.replaceAll("[\\s'\\-_]+", "");
            String pkgLower = cand.packageName.toLowerCase(Locale.ROOT);

            boolean matched = false;
            if (explicitPkgQuery) {
                matched = pkgLower.equals(clean);
            } else if (isYtFamilyQuery && preferredYtPkg != null) {
                // Keep Boss's ReVanced preference for YouTube unless Boss has dual clones of it
                matched = pkgLower.equals(preferredYtPkg.toLowerCase(Locale.ROOT));
            } else if (knownPkg != null && pkgLower.equals(knownPkg)) {
                matched = true;
            } else if (lLower.equals(clean) || lCompact.equals(compact)) {
                matched = true;
            } else if ("whatsapp".equals(compact) && ("com.whatsapp".equals(pkgLower) || "com.whatsapp.w4b".equals(pkgLower))) {
                matched = true;
            } else if ("telegram".equals(compact) && ("org.telegram.messenger".equals(pkgLower) || "org.thunderdog.challegram".equals(pkgLower) || lLower.startsWith("telegram"))) {
                matched = true;
            } else if ("instagram".equals(compact) && (pkgLower.startsWith("com.instagram.") || lLower.equals("instagram") || lLower.startsWith("instagram "))) {
                matched = true;
            } else if ("facebook".equals(compact) && (pkgLower.equals("com.facebook.katana") || pkgLower.equals("com.facebook.lite") || lLower.equals("facebook") || lLower.equals("facebook lite"))) {
                matched = true;
            } else if (clean.length() >= 3 && (lLower.equals(clean) || lLower.startsWith(clean + " ") || lLower.startsWith(clean + " ("))) {
                // Avoid generic "google" expanding to unrelated Google Drive/Docs/Photos when exact "Google" matches
                if (!"google".equals(clean)) {
                    matched = true;
                }
            }

            if (matched) {
                matches.add(cand);
            }
        }

        if (matches.size() <= 1) return matches;

        // Friendly label disambiguation when same package appears across User 0 + Clone profile
        Map<String, Integer> pkgCount = new HashMap<>();
        for (AppCandidate c : matches) {
            Integer prev = pkgCount.get(c.packageName);
            pkgCount.put(c.packageName, prev != null ? prev + 1 : 1);
        }
        List<AppCandidate> labeled = new ArrayList<>(matches.size());
        for (AppCandidate c : matches) {
            Integer count = pkgCount.get(c.packageName);
            String finalLabel = c.label;
            if (count != null && count > 1) {
                if (c.isClonedProfile && !finalLabel.toLowerCase(Locale.ROOT).contains("dual")
                        && !finalLabel.toLowerCase(Locale.ROOT).contains("clone")) {
                    finalLabel = finalLabel + " (Dual)";
                } else if (!c.isClonedProfile && !finalLabel.toLowerCase(Locale.ROOT).contains("main")) {
                    finalLabel = finalLabel + " (Main)";
                }
            } else if (c.isClonedProfile && !finalLabel.toLowerCase(Locale.ROOT).contains("dual")) {
                finalLabel = finalLabel + " (Dual)";
            }
            labeled.add(new AppCandidate(finalLabel, c.packageName, c.userSerial, c.isClonedProfile));
        }
        return labeled;
    }

    public static boolean launchAppCandidate(Context ctx, AppCandidate candidate) {
        if (ctx == null || candidate == null || candidate.packageName.isEmpty()) return false;
        boolean allowLegacyFallback = !candidate.isClonedProfile;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP && candidate.userSerial >= 0L) {
            try {
                LauncherApps la = (LauncherApps) ctx.getSystemService(Context.LAUNCHER_APPS_SERVICE);
                UserManager um = (UserManager) ctx.getSystemService(Context.USER_SERVICE);
                if (la != null && um != null) {
                    UserHandle uh = um.getUserForSerialNumber(candidate.userSerial);
                    if (uh != null && Process.myUserHandle().equals(uh)) {
                        allowLegacyFallback = true;
                    }
                    if (uh != null) {
                        List<LauncherActivityInfo> acts = la.getActivityList(candidate.packageName, uh);
                        if (acts != null && !acts.isEmpty()) {
                            ComponentName comp = acts.get(0).getComponentName();
                            la.startMainActivity(comp, uh, null, null);
                            return true;
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
        if (allowLegacyFallback) {
            try {
                Intent launchIntent = ctx.getPackageManager().getLaunchIntentForPackage(candidate.packageName);
                if (launchIntent != null) {
                    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(launchIntent);
                    return true;
                }
            } catch (Exception ignored) {}
        }
        return false;
    }

    public static ActionResult launchApp(Context ctx, String appName, String fallbackUrl) {
        return launchAppSpecific(ctx, appName, fallbackUrl, null, -1L);
    }

    public static ActionResult launchAppSpecific(
        Context ctx,
        String appName,
        String fallbackUrl,
        String explicitPackage,
        long explicitUserSerial
    ) {
        String clean = appName != null ? appName.trim().toLowerCase(Locale.ROOT) : "";
        Intent pendingFallback = null;

        try {
            if (explicitPackage != null && !explicitPackage.trim().isEmpty()) {
                AppCandidate target = new AppCandidate(
                    appName != null ? appName : explicitPackage,
                    explicitPackage.trim(),
                    explicitUserSerial,
                    explicitUserSerial >= 0L
                );
                if (launchAppCandidate(ctx, target)) {
                    return new ActionResult(true, target.packageName, false, null);
                }
            }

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

            List<AppCandidate> candidates = findMatchingAppCandidates(ctx, clean);
            if (candidates.size() >= 2) {
                AppCandidate preselected = null;
                if (containsDualModifier(clean)) {
                    for (AppCandidate c : candidates) {
                        if (c.isClonedProfile
                                || c.label.toLowerCase(Locale.ROOT).contains("dual")
                                || c.label.toLowerCase(Locale.ROOT).contains("business")) {
                            preselected = c;
                            break;
                        }
                    }
                    if (preselected == null) preselected = candidates.get(1);
                } else if (containsPrimaryModifier(clean)) {
                    for (AppCandidate c : candidates) {
                        if (!c.isClonedProfile) {
                            preselected = c;
                            break;
                        }
                    }
                    if (preselected == null) preselected = candidates.get(0);
                }

                if (preselected != null) {
                    if (launchAppCandidate(ctx, preselected)) {
                        return new ActionResult(true, preselected.packageName, false, null);
                    }
                } else {
                    return ActionResult.forAppChoice(
                        !appName.trim().isEmpty() ? appName.trim() : clean,
                        candidates
                    );
                }
            } else if (candidates.size() == 1) {
                AppCandidate sole = candidates.get(0);
                if (launchAppCandidate(ctx, sole)) {
                    Intent fi = ctx.getPackageManager().getLaunchIntentForPackage(sole.packageName);
                    if (fi != null) fi.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    return new ActionResult(true, sole.packageName, false, fi);
                }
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
            String simHint = actionObj.optString("simHint", "");
            int simSlot = actionObj.optInt("simSlot", 0);
            RidingCallManager.ContactLookupResult lookup = RidingCallManager.findContactLookup(ctx, contactQuery);
            RidingCallManager.ContactMatch match = lookup.exactOrStrongMatch;
            if (match == null) {
                if (!lookup.suggestions.isEmpty()) {
                    return ActionResult.forContactSuggestions(contactQuery, simHint, lookup.suggestions);
                }
                return new ActionResult(false, "", false, null);
            }
            RidingCallManager.CallPlaceResult callRes = RidingCallManager.placeCallWithSimHint(
                ctx, match.phoneNumber, match.displayName, simHint, simSlot
            );
            if (callRes.needsSimChoice) {
                return ActionResult.forSimChoice(match.displayName, match.phoneNumber, callRes.simOptions);
            }
            return new ActionResult(callRes.initiated, "", callRes.usedDialerFallback, callRes.intent);
        }

        if ("riding_mode".equals(actionType)) {
            String modeAction = actionObj.optString("ridingModeAction", "activate");
            boolean enable = !"deactivate".equalsIgnoreCase(modeAction);
            AlarmStore.setRidingModeActive(ctx, enable);
            return new ActionResult(true, "", false, null);
        }

        if ("android_control".equals(actionType)) {
            JSONArray steps = actionObj.optJSONArray("androidSteps");
            if (steps != null && steps.length() > 0) {
                ActionResult last = ActionResult.forSystemResult(true, "Done");
                for (int i = 0; i < steps.length(); i++) {
                    JSONObject st = steps.optJSONObject(i);
                    if (st == null) continue;
                    last = executeAndroidControlJson(ctx, st);
                    if (last.needsAccessibilityPermission || !last.opened) {
                        return last;
                    }
                    if (i < steps.length() - 1) {
                        try { Thread.sleep(240L); } catch (InterruptedException ignored) {}
                    }
                }
                return last;
            }
            JSONObject single = actionObj.optJSONObject("androidControl");
            return executeAndroidControlJson(ctx, single);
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

    private static ActionResult toggleFlashlight(Context ctx, boolean enable) {
        try {
            CameraManager cm = (CameraManager) ctx.getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) return ActionResult.forSystemResult(false, "Flashlight service available nahi hai.");
            for (String camId : cm.getCameraIdList()) {
                CameraCharacteristics cc = cm.getCameraCharacteristics(camId);
                Boolean hasFlash = cc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                Integer facing = cc.get(CameraCharacteristics.LENS_FACING);
                if (Boolean.TRUE.equals(hasFlash) && (facing == null || facing == CameraCharacteristics.LENS_FACING_BACK)) {
                    cm.setTorchMode(camId, enable);
                    return ActionResult.forSystemResult(true, enable ? "Flashlight ON kar di, Boss!" : "Flashlight OFF kar di, Boss!");
                }
            }
            return ActionResult.forSystemResult(false, "Phone par rear flash nahi mili.");
        } catch (Exception e) {
            return ActionResult.forSystemResult(false, "Flashlight toggle nahi ho paayi.");
        }
    }

    private static ActionResult adjustSystemVolume(Context ctx, String mode, int numericPct) {
        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return ActionResult.forSystemResult(false, "Audio service unavailable.");
            int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            String m = mode != null ? mode.toLowerCase(Locale.ROOT) : "";

            if (numericPct >= 0 && numericPct <= 100) {
                int target = Math.max(0, Math.min(max, Math.round((numericPct / 100f) * max)));
                am.setStreamVolume(AudioManager.STREAM_MUSIC, target, AudioManager.FLAG_SHOW_UI);
                return ActionResult.forSystemResult(true, "Volume " + numericPct + "% set.");
            }
            if (m.contains("mute") && !m.contains("unmute")) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, AudioManager.FLAG_SHOW_UI);
                } else {
                    am.setStreamVolume(AudioManager.STREAM_MUSIC, 0, AudioManager.FLAG_SHOW_UI);
                }
                return ActionResult.forSystemResult(true, "Media mute.");
            }
            if (m.contains("unmute")) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, AudioManager.FLAG_SHOW_UI);
                }
                return ActionResult.forSystemResult(true, "Media unmuted.");
            }
            if (m.contains("max") || m.contains("full")) {
                am.setStreamVolume(AudioManager.STREAM_MUSIC, max, AudioManager.FLAG_SHOW_UI);
                return ActionResult.forSystemResult(true, "Volume full.");
            }
            if (m.contains("down") || m.contains("kam")) {
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI);
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_LOWER, 0);
                return ActionResult.forSystemResult(true, "Volume down.");
            }
            am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI);
            am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, 0);
            return ActionResult.forSystemResult(true, "Volume up.");
        } catch (Exception e) {
            return ActionResult.forSystemResult(false, "Volume change nahi ho paaya.");
        }
    }

    private static ActionResult setRingerOrDnd(Context ctx, String mode) {
        String m = mode != null ? mode.toLowerCase(Locale.ROOT) : "";
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);

            if (m.contains("dnd")) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && nm != null && !nm.isNotificationPolicyAccessGranted()) {
                    Intent i = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(i);
                    return ActionResult.forSystemResult(false, "DND ke liye Do Not Disturb access allow karein, Boss.");
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && nm != null) {
                    boolean enable = !m.contains("off") && !m.contains("disable");
                    nm.setInterruptionFilter(enable
                        ? NotificationManager.INTERRUPTION_FILTER_PRIORITY
                        : NotificationManager.INTERRUPTION_FILTER_ALL);
                    return ActionResult.forSystemResult(true, enable ? "DND ON." : "DND OFF.");
                }
            }

            if (am != null) {
                if (m.contains("silent") || m.contains("mute")) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && nm != null && !nm.isNotificationPolicyAccessGranted()) {
                        am.setRingerMode(AudioManager.RINGER_MODE_VIBRATE);
                        return ActionResult.forSystemResult(true, "Phone vibrate mode par set.");
                    }
                    am.setRingerMode(AudioManager.RINGER_MODE_SILENT);
                    return ActionResult.forSystemResult(true, "Phone silent mode.");
                }
                if (m.contains("vibrate")) {
                    am.setRingerMode(AudioManager.RINGER_MODE_VIBRATE);
                    return ActionResult.forSystemResult(true, "Phone vibrate mode.");
                }
                am.setRingerMode(AudioManager.RINGER_MODE_NORMAL);
                return ActionResult.forSystemResult(true, "Phone ring mode ON.");
            }
        } catch (Exception ignored) {}
        return ActionResult.forSystemResult(false, "Ringer mode change nahi ho paaya.");
    }

    private static ActionResult setBrightnessOrOpenDisplay(Context ctx, String mode, int numericPct) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.System.canWrite(ctx)) {
                Intent i = new Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:" + ctx.getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(i);
                return ActionResult.forSystemResult(false, "Brightness control ke liye Modify System Settings ON karein, Boss.");
            }
            Settings.System.putInt(ctx.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL);
            int cur = Settings.System.getInt(ctx.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, 128);
            int next = cur;
            String m = mode != null ? mode.toLowerCase(Locale.ROOT) : "";
            if (numericPct >= 0 && numericPct <= 100) {
                next = Math.max(10, Math.min(255, Math.round((numericPct / 100f) * 255)));
            } else if (m.contains("down") || m.contains("kam") || m.contains("low")) {
                next = Math.max(15, cur - 55);
            } else {
                next = Math.min(255, cur + 55);
            }
            Settings.System.putInt(ctx.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, next);
            return ActionResult.forSystemResult(true, "Brightness adjusted.");
        } catch (Exception e) {
            return openSystemPanel(ctx, "display");
        }
    }

    private static ActionResult openSystemPanel(Context ctx, String kind) {
        try {
            Intent intent;
            String k = kind != null ? kind.toLowerCase(Locale.ROOT) : "";
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && (k.contains("wifi") || k.contains("internet"))) {
                intent = new Intent(Settings.Panel.ACTION_INTERNET_CONNECTIVITY);
            } else if (k.contains("bluetooth")) {
                intent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
            } else if (k.contains("display")) {
                intent = new Intent(Settings.ACTION_DISPLAY_SETTINGS);
            } else if (k.contains("accessibility")) {
                intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            } else if (k.contains("location")) {
                intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            } else {
                intent = new Intent(Settings.ACTION_WIFI_SETTINGS);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            return ActionResult.forSystemResult(true, "Settings panel opened.");
        } catch (Exception e) {
            return ActionResult.forSystemResult(false, "Settings panel open nahi ho paaya.");
        }
    }

    public static ActionResult executeAndroidControlJson(Context ctx, JSONObject spec) {
        if (ctx == null || spec == null) return ActionResult.forSystemResult(false, "Empty control command.");
        String kind = spec.optString("kind", "").trim().toLowerCase(Locale.ROOT);
        String target = spec.optString("target", "").trim();
        String value = spec.optString("value", "").trim();
        String direction = spec.optString("direction", "").trim();
        int numVal = spec.optInt("numericValue", -1);

        // App/URL/Delay steps usable directly inside multi-step androidSteps sequences
        if ("open_app".equals(kind)) {
            String app = !target.isEmpty() ? target : value;
            return launchApp(ctx, app, "");
        }
        if ("open_url".equals(kind)) {
            String url = !target.isEmpty() ? target : value;
            return openUrl(ctx, url, "");
        }
        if ("wait".equals(kind)) {
            int ms = numVal > 0 ? Math.min(4000, Math.max(50, numVal)) : 700;
            try { Thread.sleep(ms); } catch (InterruptedException ignored) {}
            return ActionResult.forSystemResult(true, "Waited " + ms + "ms.");
        }

        // Hardware/system controls that work immediately without Accessibility
        if ("flashlight".equals(kind)) {
            String v = !value.isEmpty() ? value.toLowerCase(Locale.ROOT) : target.toLowerCase(Locale.ROOT);
            boolean on = !v.contains("off") && !v.contains("band");
            return toggleFlashlight(ctx, on);
        }
        if ("volume".equals(kind)) {
            return adjustSystemVolume(ctx, !value.isEmpty() ? value : target, numVal);
        }
        if ("ringer".equals(kind) || "dnd".equals(kind)) {
            return setRingerOrDnd(ctx, !value.isEmpty() ? value : kind);
        }
        if ("brightness".equals(kind)) {
            return setBrightnessOrOpenDisplay(ctx, !value.isEmpty() ? value : target, numVal);
        }
        if ("wifi_panel".equals(kind) || "bluetooth".equals(kind) || "accessibility_settings".equals(kind)) {
            return openSystemPanel(ctx, kind);
        }

        // Screen navigation, gestures, tap, scroll & text entry require Accessibility Service
        if (!UltronAccessibilityService.isServiceConnected()) {
            UltronAccessibilityService.openAccessibilitySettings(ctx);
            return ActionResult.forAccessibilityNeeded(
                "Mobile screen control ke liye ek baar Accessibility settings mein ULTRON ON kar dein, Boss!"
            );
        }

        if ("back".equals(kind) || "home".equals(kind) || "recents".equals(kind)
            || "notifications".equals(kind) || "quick_settings".equals(kind)
            || "lock".equals(kind) || "screenshot".equals(kind) || "power_dialog".equals(kind)) {
            boolean ok = UltronAccessibilityService.performGlobalNavigation(kind);
            return ActionResult.forSystemResult(ok, ok ? (kind + " executed.") : (kind + " fail hua."));
        }
        if ("scroll".equals(kind) || "swipe".equals(kind)) {
            String dir = !direction.isEmpty() ? direction : (!value.isEmpty() ? value : "down");
            boolean ok = UltronAccessibilityService.swipeDirection(dir);
            return ActionResult.forSystemResult(ok, ok ? ("Scrolled " + dir) : "Scroll fail hua.");
        }
        if ("tap_text".equals(kind) || "ui_click".equals(kind)) {
            String label = !target.isEmpty() ? target : value;
            boolean ok = UltronAccessibilityService.tapByText(label);
            return ActionResult.forSystemResult(ok, ok ? ("Tapped " + label) : ("Screen par \"" + label + "\" nahi mila, Boss."));
        }
        if ("tap_xy".equals(kind)) {
            float x = (float) spec.optDouble("x", -1);
            float y = (float) spec.optDouble("y", -1);
            boolean longPress = "long".equalsIgnoreCase(value);
            boolean ok = UltronAccessibilityService.tapAt(x, y, longPress);
            return ActionResult.forSystemResult(ok, ok ? "Tapped." : "Tap coordinates invalid.");
        }
        if ("type_text".equals(kind)) {
            String txt = !value.isEmpty() ? value : target;
            boolean ok = UltronAccessibilityService.typeTextIntoFocusedOrFirstInput(txt);
            return ActionResult.forSystemResult(ok, ok ? "Text typed." : "Screen par active input box nahi mila, Boss.");
        }

        return ActionResult.forSystemResult(false, "Unsupported Android control: " + kind);
    }
}
