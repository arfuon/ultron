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
import android.telecom.TelecomManager;
import androidx.core.content.ContextCompat;
import java.util.Locale;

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
        String cleanQuery = query.trim();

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

    public static final class CallPlaceResult {
        public final boolean initiated;
        public final boolean usedDialerFallback;
        public final boolean callAlreadyActive;
        public final String resolvedName;
        public final Intent intent;

        public CallPlaceResult(
            boolean initiated,
            boolean usedDialerFallback,
            boolean callAlreadyActive,
            String resolvedName,
            Intent intent
        ) {
            this.initiated = initiated;
            this.usedDialerFallback = usedDialerFallback;
            this.callAlreadyActive = callAlreadyActive;
            this.resolvedName = resolvedName;
            this.intent = intent;
        }
    }

    @SuppressLint("MissingPermission")
    public static CallPlaceResult placeCall(Context ctx, String phoneNumber, String displayName) {
        boolean alreadyInCall = isCallInProgress(ctx);
        String cleanNumber = phoneNumber != null ? phoneNumber.replaceAll("\\s+", "") : "";
        if (cleanNumber.isEmpty()) {
            return new CallPlaceResult(false, false, alreadyInCall, displayName, null);
        }

        Uri telUri = Uri.fromParts("tel", cleanNumber, null);
        boolean canCallDirect = ContextCompat.checkSelfPermission(ctx, Manifest.permission.CALL_PHONE)
            == PackageManager.PERMISSION_GRANTED;

        Intent callIntent = new Intent(canCallDirect ? Intent.ACTION_CALL : Intent.ACTION_DIAL, telUri);
        callIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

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
