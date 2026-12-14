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
import java.util.List;
import java.util.Locale;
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

    public static ContactMatch findContactByNameOrNumber(Context ctx, String query) {
        if (query == null || query.trim().isEmpty()) return null;
        String cleanQuery = stripSimPhraseFromTarget(query);
        if (cleanQuery.isEmpty()) cleanQuery = query.trim();

        // Direct phone number dial if digits
        String digitsOnly = cleanQuery.replaceAll("[^0-9+]", "");
        if (digitsOnly.length() >= 7 && digitsOnly.matches("^\\+?[0-9]{7,15}$")) {
            return new ContactMatch(cleanQuery, digitsOnly);
        }

        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CONTACTS)
                != PackageManager.PERMISSION_GRANTED) {
            return null;
        }

        String lowerQuery = cleanQuery.toLowerCase(Locale.ROOT);
        String[] queryTokens = lowerQuery.split("\\s+");

        ContactMatch exactMatch = null;
        ContactMatch startsMatch = null;
        ContactMatch tokenMatch = null;
        ContactMatch subMatch = null;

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
                } catch (Exception ignored) {}
            }
        }

        if (exactMatch != null) return exactMatch;
        if (startsMatch != null) return startsMatch;
        if (tokenMatch != null) return tokenMatch;
        return subMatch;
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
