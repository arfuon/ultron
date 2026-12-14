package com.ultron.assistant;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.provider.CallLog;
import android.provider.ContactsContract;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Helper for ULTRON Riding Mode: incoming caller lookup, TelecomManager accept/decline,
 * and hands-free contact search/calling.
 */
public final class RidingCallManager {
    public static final class ContactMatch {
        public final String displayName;
        public final String phoneNumber;

        public ContactMatch(String displayName, String phoneNumber) {
            this.displayName = displayName;
            this.phoneNumber = phoneNumber;
        }
    }

    private RidingCallManager() {}

    public static String lookupIncomingCallerName(Context ctx, String incomingNumber) {
        if (incomingNumber == null || incomingNumber.trim().isEmpty()) {
            return "Unknown Caller";
        }
        String cleanNum = incomingNumber.trim();
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CONTACTS)
                != PackageManager.PERMISSION_GRANTED) {
            return cleanNum;
        }
        Cursor cursor = null;
        try {
            Uri uri = Uri.withAppendedPath(
                ContactsContract.PhoneLookup.CONTENT_FILTER_URI,
                Uri.encode(cleanNum)
            );
            cursor = ctx.getContentResolver().query(
                uri,
                new String[] { ContactsContract.PhoneLookup.DISPLAY_NAME },
                null,
                null,
                null
            );
            if (cursor != null && cursor.moveToFirst()) {
                String name = cursor.getString(0);
                if (name != null && !name.trim().isEmpty()) {
                    return name.trim();
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) {
                try {
                    cursor.close();
                } catch (Exception ignored) {}
            }
        }
        return cleanNum;
    }

    public static boolean isRecentCallQuery(String raw) {
        if (raw == null || raw.trim().isEmpty()) return false;
        String lower = raw.toLowerCase(Locale.ROOT).trim();
        return "__recent_call__".equals(lower)
            || lower.matches(".*\\b(recent(\\s*(call|number|contact|mai|mein|me|pe|par))?|last\\s*(call|number|person|dialed|missed|received|caller)?|pichl[aei]\\s*(call|number)?|dubara\\s*(call)?|doobara\\s*(call)?|wapas\\s*(call)?|call\\s*back|callback|redial|missed\\s*call)\\b.*");
    }

    public static boolean isVagueNonNameCallQuery(String raw) {
        if (raw == null || raw.trim().isEmpty()) return true;
        String stripped = raw.toLowerCase(Locale.ROOT)
            .replaceAll("\\b(recent|last|latest|pichla|pichli|pichle|dubara|doobara|wapas|back|missed|dialed|outgoing|incoming|received|kisi|koi|somebody|someone|anybody|anyone|person|people|contact|number|phone|call|mein|mai|me|pe|par|se|ko|ka|ki|ke|lagao|laga|karo|kro|kardo|krdo|kar|do|de)\\b", " ")
            .replaceAll("\\s+", " ")
            .trim();
        return stripped.length() < 2;
    }

    @SuppressLint("MissingPermission")
    public static ContactMatch findRecentCallContact(Context ctx, String hint) {
        if (ctx == null) return null;
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CALL_LOG)
                != PackageManager.PERMISSION_GRANTED) {
            return null;
        }
        String lowerHint = hint != null ? hint.toLowerCase(Locale.ROOT) : "";
        int desiredType = -1;
        if (lowerHint.contains("missed")) {
            desiredType = CallLog.Calls.MISSED_TYPE;
        } else if (lowerHint.contains("dial") || lowerHint.contains("outgoing")) {
            desiredType = CallLog.Calls.OUTGOING_TYPE;
        } else if (lowerHint.contains("received") || lowerHint.contains("incoming")) {
            desiredType = CallLog.Calls.INCOMING_TYPE;
        }

        Cursor cursor = null;
        ContactMatch anyLatest = null;
        try {
            cursor = ctx.getContentResolver().query(
                CallLog.Calls.CONTENT_URI,
                new String[] {
                    CallLog.Calls.NUMBER,
                    CallLog.Calls.CACHED_NAME,
                    CallLog.Calls.TYPE
                },
                null,
                null,
                CallLog.Calls.DATE + " DESC"
            );
            if (cursor != null) {
                int scanned = 0;
                while (cursor.moveToNext() && scanned < 25) {
                    scanned++;
                    String num = cursor.getString(0);
                    String cachedName = cursor.getString(1);
                    int type = cursor.getInt(2);
                    if (num == null) continue;
                    String cleanNum = num.trim();
                    if (cleanNum.isEmpty() || "-1".equals(cleanNum) || "-2".equals(cleanNum) || "-3".equals(cleanNum)) {
                        continue;
                    }
                    String resolved = (cachedName != null && !cachedName.trim().isEmpty())
                        ? cachedName.trim()
                        : lookupIncomingCallerName(ctx, cleanNum);
                    ContactMatch cm = new ContactMatch(resolved, cleanNum);
                    if (anyLatest == null) anyLatest = cm;
                    if (desiredType == -1 || type == desiredType) {
                        return cm;
                    }
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) {
                try { cursor.close(); } catch (Exception ignoredToo) {}
            }
        }
        return anyLatest;
    }

    public static final class ContactLookupResult {
        public final ContactMatch exactOrStrongMatch;
        public final List<ContactMatch> suggestions;

        public ContactLookupResult(ContactMatch exactOrStrongMatch, List<ContactMatch> suggestions) {
            this.exactOrStrongMatch = exactOrStrongMatch;
            this.suggestions = suggestions != null ? suggestions : Collections.emptyList();
        }
    }

    private static final class ScoredContact {
        final ContactMatch match;
        final double score;

        ScoredContact(ContactMatch match, double score) {
            this.match = match;
            this.score = score;
        }
    }

    public static String normalizeHinglishPhonetic(String s) {
        if (s == null) return "";
        String p = s.toLowerCase(Locale.ROOT)
            .replaceAll("[^a-z0-9\\s]", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (p.isEmpty()) return "";
        // Common Hindi/Indian English STT consonant & vowel equivalences
        p = p.replaceAll("bh", "b")
            .replaceAll("ph", "f")
            .replaceAll("gh", "g")
            .replaceAll("kh", "k")
            .replaceAll("th", "t")
            .replaceAll("dh", "d")
            .replaceAll("sh", "s")
            .replaceAll("zh", "z");
        // Word-end diphthongs ("bhav" / "bhau" / "bhao" -> "bo")
        p = p.replaceAll("(au|av|aw|ao)\\b", "o")
            .replaceAll("aa+", "a")
            .replaceAll("ee+|ii+", "i")
            .replaceAll("oo+|uu+", "u")
            .replaceAll("ae|ai|ay", "e")
            .replaceAll("w", "v")
            .replaceAll("q", "k")
            .replaceAll("z", "j");
        p = p.replaceAll("([a-z])\\1+", "$1");
        return p.trim();
    }

    private static int levenshteinDistance(String a, String b) {
        int n = a.length();
        int m = b.length();
        if (n == 0) return m;
        if (m == 0) return n;
        int[] prev = new int[m + 1];
        int[] curr = new int[m + 1];
        for (int j = 0; j <= m; j++) prev[j] = j;
        for (int i = 1; i <= n; i++) {
            curr[0] = i;
            char ca = a.charAt(i - 1);
            for (int j = 1; j <= m; j++) {
                int cost = (ca == b.charAt(j - 1)) ? 0 : 1;
                curr[j] = Math.min(
                    Math.min(curr[j - 1] + 1, prev[j] + 1),
                    prev[j - 1] + cost
                );
            }
            int[] tmp = prev;
            prev = curr;
            curr = tmp;
        }
        return prev[m];
    }

    private static double stringSimilarity(String a, String b) {
        if (a == null || b == null) return 0.0;
        if (a.isEmpty() && b.isEmpty()) return 1.0;
        int maxLen = Math.max(a.length(), b.length());
        if (maxLen == 0) return 0.0;
        return 1.0 - ((double) levenshteinDistance(a, b) / (double) maxLen);
    }

    private static double computeContactSimilarity(String query, String candidateName) {
        String qRaw = query.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9\\s]", " ").replaceAll("\\s+", " ").trim();
        String cRaw = candidateName.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9\\s]", " ").replaceAll("\\s+", " ").trim();
        if (qRaw.isEmpty() || cRaw.isEmpty()) return 0.0;

        String qPhon = normalizeHinglishPhonetic(qRaw);
        String cPhon = normalizeHinglishPhonetic(cRaw);

        String qCompact = qRaw.replaceAll("\\s+", "");
        String cCompact = cRaw.replaceAll("\\s+", "");
        String qPhonCompact = qPhon.replaceAll("\\s+", "");
        String cPhonCompact = cPhon.replaceAll("\\s+", "");

        if (!qPhonCompact.isEmpty() && qPhonCompact.equals(cPhonCompact)) {
            return 0.98;
        }

        double bestWhole = Math.max(
            stringSimilarity(qCompact, cCompact),
            stringSimilarity(qPhonCompact, cPhonCompact)
        );

        String[] qTokens = qRaw.split("\\s+");
        String[] cTokens = cRaw.split("\\s+");
        double tokenSum = 0.0;
        int validTokens = 0;
        for (String qt : qTokens) {
            if (qt.length() < 2) continue;
            validTokens++;
            String qtPhon = normalizeHinglishPhonetic(qt);
            double bestTok = 0.0;
            for (String ct : cTokens) {
                if (ct.length() < 2) continue;
                String ctPhon = normalizeHinglishPhonetic(ct);
                double simRaw = stringSimilarity(qt, ct);
                double simPhon = (!qtPhon.isEmpty() && qtPhon.equals(ctPhon))
                    ? 0.97
                    : stringSimilarity(qtPhon, ctPhon);
                double bestHere = Math.max(simRaw, simPhon);
                if (bestHere > bestTok) bestTok = bestHere;
            }
            tokenSum += bestTok;
        }
        double tokenAvg = validTokens > 0 ? (tokenSum / validTokens) : 0.0;
        return Math.max(bestWhole, tokenAvg * 0.96);
    }

    private static List<ContactMatch> findFuzzySuggestions(List<ContactMatch> candidates, String query) {
        if (candidates == null || candidates.isEmpty() || query == null || query.trim().length() < 2) {
            return Collections.emptyList();
        }
        List<ScoredContact> scored = new ArrayList<>();
        Set<String> seenKeys = new HashSet<>();
        for (ContactMatch cm : candidates) {
            double score = computeContactSimilarity(query, cm.displayName);
            if (score >= 0.56) {
                String numKey = cm.phoneNumber.replaceAll("[^0-9+]", "");
                String dedupKey = cm.displayName.toLowerCase(Locale.ROOT) + "|" + numKey;
                if (seenKeys.contains(dedupKey)) continue;
                seenKeys.add(dedupKey);
                scored.add(new ScoredContact(cm, score));
            }
        }
        Collections.sort(scored, new Comparator<ScoredContact>() {
            @Override
            public int compare(ScoredContact a, ScoredContact b) {
                return Double.compare(b.score, a.score);
            }
        });
        List<ContactMatch> top = new ArrayList<>();
        Set<String> seenNames = new HashSet<>();
        for (ScoredContact sc : scored) {
            String nKey = sc.match.displayName.toLowerCase(Locale.ROOT);
            if (seenNames.contains(nKey)) continue;
            seenNames.add(nKey);
            top.add(sc.match);
            if (top.size() >= 3) break;
        }
        return top;
    }

    public static ContactMatch findContactByNameOrNumber(Context ctx, String query) {
        return findContactLookup(ctx, query).exactOrStrongMatch;
    }

    public static ContactLookupResult findContactLookup(Context ctx, String query) {
        if (query == null || query.trim().isEmpty()) {
            return new ContactLookupResult(null, null);
        }
        if (isRecentCallQuery(query)) {
            return new ContactLookupResult(findRecentCallContact(ctx, query), null);
        }
        String cleanQuery = stripSimPhraseFromTarget(query);
        if (cleanQuery.isEmpty()) cleanQuery = query.trim();
        if (isRecentCallQuery(cleanQuery)) {
            return new ContactLookupResult(findRecentCallContact(ctx, cleanQuery), null);
        }
        if (isVagueNonNameCallQuery(cleanQuery)) {
            return new ContactLookupResult(null, null);
        }

        String digitsOnly = cleanQuery.replaceAll("[^0-9+]", "");
        if (digitsOnly.length() >= 7 && digitsOnly.matches("^\\+?[0-9]{7,15}$")) {
            return new ContactLookupResult(new ContactMatch(cleanQuery, digitsOnly), null);
        }

        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CONTACTS)
                != PackageManager.PERMISSION_GRANTED) {
            return new ContactLookupResult(null, null);
        }

        String lowerQuery = cleanQuery.toLowerCase(Locale.ROOT);
        String[] queryTokens = lowerQuery.split("\\s+");

        ContactMatch exactMatch = null;
        ContactMatch startsMatch = null;
        ContactMatch tokenMatch = null;
        ContactMatch subMatch = null;
        List<ContactMatch> allCandidates = new ArrayList<>();

        Cursor cursor = null;
        try {
            cursor = ctx.getContentResolver().query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                new String[] {
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER
                },
                null,
                null,
                ContactsContract.CommonDataKinds.Phone.TIMES_CONTACTED + " DESC"
            );
            if (cursor != null) {
                while (cursor.moveToNext()) {
                    String name = cursor.getString(0);
                    String number = cursor.getString(1);
                    if (name == null || number == null) continue;
                    String trimmedName = name.trim();
                    String trimmedNum = number.trim();
                    if (trimmedName.isEmpty() || trimmedNum.isEmpty()) continue;

                    String lowerName = trimmedName.toLowerCase(Locale.ROOT);
                    ContactMatch match = new ContactMatch(trimmedName, trimmedNum);
                    allCandidates.add(match);

                    if (lowerName.equals(lowerQuery)) {
                        exactMatch = match;
                        break;
                    }
                    if (startsMatch == null && lowerName.startsWith(lowerQuery)) {
                        startsMatch = match;
                    }
                    if (tokenMatch == null && queryTokens.length > 0) {
                        boolean allPresent = true;
                        for (String t : queryTokens) {
                            if (t.length() >= 2 && !lowerName.contains(t)) {
                                allPresent = false;
                                break;
                            }
                        }
                        if (allPresent) tokenMatch = match;
                    }
                    if (subMatch == null && lowerName.contains(lowerQuery)) {
                        subMatch = match;
                    }
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) {
                try {
                    cursor.close();
                } catch (Exception ignoredToo) {}
            }
        }

        if (exactMatch != null) return new ContactLookupResult(exactMatch, null);
        if (startsMatch != null) return new ContactLookupResult(startsMatch, null);
        if (tokenMatch != null) return new ContactLookupResult(tokenMatch, null);
        if (subMatch != null) return new ContactLookupResult(subMatch, null);
        return new ContactLookupResult(null, findFuzzySuggestions(allCandidates, cleanQuery));
    }

    public static boolean isCallInProgress(Context ctx) {
        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            int mode = am.getMode();
            return mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION;
        } catch (Exception ignored) {
            return false;
        }
    }

    public static final class SimSlot {
        public final int slotIndex; // 1-based (1, 2)
        public final String label;  // e.g. "SIM 1 (Jio)"
        public final String carrierName;
        public final PhoneAccountHandle handle;

        public SimSlot(int slotIndex, String label, String carrierName, PhoneAccountHandle handle) {
            this.slotIndex = slotIndex;
            this.label = label;
            this.carrierName = carrierName != null ? carrierName : "";
            this.handle = handle;
        }
    }

    public static final class CallPlaceResult {
        public final boolean initiated;
        public final boolean usedDialerFallback;
        public final boolean callAlreadyActive;
        public final String resolvedName;
        public final Intent intent;
        public final boolean needsSimChoice;
        public final List<SimSlot> simOptions;

        public CallPlaceResult(
            boolean initiated,
            boolean usedDialerFallback,
            boolean callAlreadyActive,
            String resolvedName,
            Intent intent
        ) {
            this(initiated, usedDialerFallback, callAlreadyActive, resolvedName, intent, false, null);
        }

        public CallPlaceResult(
            boolean initiated,
            boolean usedDialerFallback,
            boolean callAlreadyActive,
            String resolvedName,
            Intent intent,
            boolean needsSimChoice,
            List<SimSlot> simOptions
        ) {
            this.initiated = initiated;
            this.usedDialerFallback = usedDialerFallback;
            this.callAlreadyActive = callAlreadyActive;
            this.resolvedName = resolvedName;
            this.intent = intent;
            this.needsSimChoice = needsSimChoice;
            this.simOptions = simOptions != null ? simOptions : Collections.emptyList();
        }
    }

    @SuppressLint("MissingPermission")
    @SuppressWarnings("deprecation")
    public static List<SimSlot> getAvailableSims(Context ctx) {
        List<SimSlot> result = new ArrayList<>();
        if (ctx == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return result;
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_PHONE_STATE)
                != PackageManager.PERMISSION_GRANTED) {
            return result;
        }
        try {
            TelecomManager tm = (TelecomManager) ctx.getSystemService(Context.TELECOM_SERVICE);
            if (tm == null) return result;
            List<PhoneAccountHandle> handles = tm.getCallCapablePhoneAccounts();
            if (handles == null || handles.isEmpty()) return result;

            List<SubscriptionInfo> activeSubs = null;
            try {
                SubscriptionManager sm =
                    (SubscriptionManager) ctx.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE);
                if (sm != null) {
                    activeSubs = sm.getActiveSubscriptionInfoList();
                }
            } catch (Exception ignored) {}

            for (int i = 0; i < handles.size(); i++) {
                PhoneAccountHandle handle = handles.get(i);
                if (handle == null) continue;
                PhoneAccount acct = null;
                try {
                    acct = tm.getPhoneAccount(handle);
                } catch (Exception ignored) {}
                String acctLabel = (acct != null && acct.getLabel() != null)
                    ? acct.getLabel().toString().trim()
                    : "";
                String shortDesc = (acct != null && acct.getShortDescription() != null)
                    ? acct.getShortDescription().toString().trim()
                    : "";

                SubscriptionInfo matchedSub = null;
                String handleId = handle.getId() != null ? handle.getId() : "";
                if (activeSubs != null && !activeSubs.isEmpty()) {
                    for (SubscriptionInfo sub : activeSubs) {
                        String subIdStr = String.valueOf(sub.getSubscriptionId());
                        String iccId = sub.getIccId() != null ? sub.getIccId() : "";
                        if (subIdStr.equals(handleId)
                                || (!iccId.isEmpty() && handleId.contains(iccId))) {
                            matchedSub = sub;
                            break;
                        }
                    }
                    if (matchedSub == null && activeSubs.size() == handles.size()) {
                        matchedSub = activeSubs.get(i);
                    }
                }

                int slotNum = (matchedSub != null && matchedSub.getSimSlotIndex() >= 0)
                    ? matchedSub.getSimSlotIndex() + 1
                    : (i + 1);

                String carrier = "";
                if (matchedSub != null) {
                    CharSequence disp = matchedSub.getDisplayName();
                    CharSequence car = matchedSub.getCarrierName();
                    if (car != null && !car.toString().trim().isEmpty()) {
                        carrier = car.toString().trim();
                    } else if (disp != null && !disp.toString().trim().isEmpty()) {
                        carrier = disp.toString().trim();
                    }
                }
                if (carrier.isEmpty()) {
                    carrier = !acctLabel.isEmpty() ? acctLabel : shortDesc;
                }
                carrier = carrier.replaceAll("(?i)^sim\\s*[12]\\s*[-:|()]?\\s*", "").trim();

                String fullLabel = !carrier.isEmpty()
                    ? "SIM " + slotNum + " (" + carrier + ")"
                    : "SIM " + slotNum;
                result.add(new SimSlot(slotNum, fullLabel, carrier, handle));
            }

            Collections.sort(result, new Comparator<SimSlot>() {
                @Override
                public int compare(SimSlot a, SimSlot b) {
                    return Integer.compare(a.slotIndex, b.slotIndex);
                }
            });
        } catch (Exception ignored) {}
        return result;
    }

    public static String extractSimHint(String text) {
        if (text == null || text.trim().isEmpty()) return "";
        String lower = text.toLowerCase(Locale.ROOT);
        if (lower.matches(".*\\b(sim\\s*1|sim1|sim\\s*one|first\\s*sim|1st\\s*sim|pehla\\s*sim|pehli\\s*sim|sim\\s*pehla|sim\\s*pehli)\\b.*")) {
            return "sim 1";
        }
        if (lower.matches(".*\\b(sim\\s*2|sim2|sim\\s*two|second\\s*sim|2nd\\s*sim|dusra\\s*sim|dusri\\s*sim|doosra\\s*sim|doosri\\s*sim|sim\\s*dusra|sim\\s*dusri)\\b.*")) {
            return "sim 2";
        }
        Matcher carrierMatcher = Pattern
            .compile("\\b(jio|airtel|vodafone|bsnl|mtnl|idea)\\b", Pattern.CASE_INSENSITIVE)
            .matcher(lower);
        if (carrierMatcher.find()) {
            return carrierMatcher.group(1).toLowerCase(Locale.ROOT);
        }
        if (lower.matches(".*\\bvi\\s*(?:sim|se|number)\\b.*")) {
            return "vi";
        }
        return "";
    }

    public static String stripSimPhraseFromTarget(String raw) {
        if (raw == null) return "";
        return raw
            .replaceAll("(?i)\\b(?:from|via|using|through|se)?\\s*(?:sim\\s*[12one two]+|(?:first|1st|second|2nd|pehla|pehli|dusra|dusri|doosra|doosri)\\s*sim)\\s*(?:se|from|via)?\\b", " ")
            .replaceAll("(?i)\\b(?:jio|airtel|vodafone|bsnl|mtnl|idea|vi)\\s*(?:sim)?\\s*(?:se|from|via)\\b", " ")
            .replaceAll("(?i)\\b(?:sim\\s*1|sim\\s*2|sim1|sim2)\\b", " ")
            .replaceAll("\\s+", " ")
            .trim();
    }

    public static SimSlot matchRequestedSim(List<SimSlot> sims, String simHint) {
        if (sims == null || sims.isEmpty() || simHint == null || simHint.trim().isEmpty()) {
            return null;
        }
        String norm = simHint.toLowerCase(Locale.ROOT).trim();
        if (norm.equals("1") || norm.equals("one") || norm.equals("ek")
                || norm.contains("sim 1") || norm.contains("sim1")
                || norm.contains("first") || norm.contains("1st")
                || norm.contains("pehla") || norm.contains("pehli")) {
            for (SimSlot s : sims) {
                if (s.slotIndex == 1) return s;
            }
            return sims.get(0);
        }
        if (norm.equals("2") || norm.equals("two") || norm.equals("do")
                || norm.contains("sim 2") || norm.contains("sim2")
                || norm.contains("second") || norm.contains("2nd")
                || norm.contains("dusra") || norm.contains("dusri")
                || norm.contains("doosra") || norm.contains("doosri")) {
            for (SimSlot s : sims) {
                if (s.slotIndex == 2) return s;
            }
            if (sims.size() >= 2) return sims.get(1);
        }
        SimSlot carrierMatch = null;
        int matchCount = 0;
        for (SimSlot s : sims) {
            String hay = (s.carrierName + " " + s.label).toLowerCase(Locale.ROOT);
            if (!norm.isEmpty() && hay.contains(norm)) {
                carrierMatch = s;
                matchCount++;
            } else {
                String[] words = norm.split("\\s+");
                for (String w : words) {
                    if (w.length() >= 2 && hay.contains(w)) {
                        carrierMatch = s;
                        matchCount++;
                        break;
                    }
                }
            }
        }
        return matchCount == 1 ? carrierMatch : null;
    }

    public static CallPlaceResult placeCall(Context ctx, String phoneNumber, String displayName) {
        return placeCallWithSimHint(ctx, phoneNumber, displayName, null, 0);
    }

    @SuppressLint("MissingPermission")
    public static CallPlaceResult placeCallWithSimHint(
        Context ctx,
        String phoneNumber,
        String displayName,
        String simHint,
        int explicitSimSlot
    ) {
        boolean alreadyInCall = isCallInProgress(ctx);
        String cleanNumber = phoneNumber != null ? phoneNumber.replaceAll("\\s+", "") : "";
        if (cleanNumber.isEmpty()) {
            return new CallPlaceResult(false, false, alreadyInCall, displayName, null);
        }

        List<SimSlot> sims = getAvailableSims(ctx);
        PhoneAccountHandle selectedHandle = null;

        if (explicitSimSlot >= 1 && !sims.isEmpty()) {
            for (SimSlot s : sims) {
                if (s.slotIndex == explicitSimSlot) {
                    selectedHandle = s.handle;
                    break;
                }
            }
            if (selectedHandle == null && explicitSimSlot <= sims.size()) {
                selectedHandle = sims.get(explicitSimSlot - 1).handle;
            }
        } else if (simHint != null && !simHint.trim().isEmpty()) {
            SimSlot matched = matchRequestedSim(sims, simHint);
            if (matched != null) {
                selectedHandle = matched.handle;
            } else if (sims.size() >= 2) {
                return new CallPlaceResult(false, false, alreadyInCall, displayName, null, true, sims);
            }
        } else if (sims.size() >= 2) {
            return new CallPlaceResult(false, false, alreadyInCall, displayName, null, true, sims);
        } else if (sims.size() == 1) {
            selectedHandle = sims.get(0).handle;
        }

        Uri telUri = Uri.fromParts("tel", cleanNumber, null);
        boolean canCallDirect = ContextCompat.checkSelfPermission(ctx, Manifest.permission.CALL_PHONE)
            == PackageManager.PERMISSION_GRANTED;

        Intent callIntent = new Intent(canCallDirect ? Intent.ACTION_CALL : Intent.ACTION_DIAL, telUri);
        callIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (selectedHandle != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            callIntent.putExtra(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, selectedHandle);
        }

        try {
            ctx.startActivity(callIntent);
            return new CallPlaceResult(true, !canCallDirect, alreadyInCall, displayName, callIntent);
        } catch (Exception ignored) {
            return new CallPlaceResult(false, !canCallDirect, alreadyInCall, displayName, callIntent);
        }
    }

    @SuppressLint("MissingPermission")
    @SuppressWarnings("deprecation")
    public static boolean acceptIncomingCall(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.ANSWER_PHONE_CALLS)
                != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        try {
            TelecomManager tm = (TelecomManager) ctx.getSystemService(Context.TELECOM_SERVICE);
            if (tm == null) return false;
            tm.acceptRingingCall();
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    @SuppressLint("MissingPermission")
    @SuppressWarnings("deprecation")
    public static boolean declineIncomingCall(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false;
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.ANSWER_PHONE_CALLS)
                != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        try {
            TelecomManager tm = (TelecomManager) ctx.getSystemService(Context.TELECOM_SERVICE);
            if (tm == null) return false;
            return tm.endCall();
        } catch (Exception ignored) {
            return false;
        }
    }
}
