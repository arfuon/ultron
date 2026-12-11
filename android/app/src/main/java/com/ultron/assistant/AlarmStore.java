package com.ultron.assistant;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class AlarmStore {
    private static final String PREFS_NAME = "ultron_native_alarms";
    private static final String KEY_ALARMS = "alarms_json";
    private static final String KEY_PENDING_ANSWER = "pending_answer_json";
    private static final String KEY_PENDING_AUTH_URL = "pending_auth_handoff_url";
    private static final String KEY_RINGTONE_MODE = "ringtone_mode";
    private static final String KEY_CUSTOM_URI = "custom_ringtone_uri";
    private static final String KEY_CUSTOM_NAME = "custom_ringtone_name";
    private static final String KEY_BG_LISTEN_ACTIVE = "bg_listen_active";
    private static final String KEY_PENDING_BG_COMMAND = "pending_bg_command";
    private static final String KEY_PENDING_LAUNCH_ACTION = "pending_launch_action";
    private static final String KEY_PENDING_BG_HISTORY = "pending_bg_history_json";
    private static final String KEY_RIDING_MODE_ACTIVE = "riding_mode_active";
    private static final String KEY_BG_CHAT_HISTORY = "bg_chat_history_json";
    private static final String KEY_BG_WEB_SESSION = "bg_web_session_json";
    private static final String KEY_BG_INTERACTION_ID = "bg_interaction_id";
    private static final String KEY_BG_MEDIA_HISTORY = "bg_media_history_json";
    private static final String KEY_BG_VOICE_GENDER = "bg_voice_gender";
    private static final String KEY_PG13_ENABLED = "pg13_enabled";
    private static final String KEY_WAKE_WORD = "bg_wake_word";

    public static final String RINGTONE_MODE_PHONE = "phone";
    public static final String RINGTONE_MODE_ULTRON = "ultron";
    public static final String RINGTONE_MODE_CUSTOM = "custom";

    private AlarmStore() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static synchronized List<JSONObject> getAlarms(Context context) {
        String raw = prefs(context).getString(KEY_ALARMS, "[]");
        List<JSONObject> list = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj != null && obj.has("id")) {
                    list.add(obj);
                }
            }
        } catch (JSONException ignored) {}
        return list;
    }

    public static synchronized void saveAlarms(Context context, List<JSONObject> alarms) {
        JSONArray arr = new JSONArray();
        for (JSONObject obj : alarms) {
            arr.put(obj);
        }
        prefs(context).edit().putString(KEY_ALARMS, arr.toString()).apply();
    }

    public static synchronized void upsertAlarm(Context context, JSONObject alarm) {
        String id = alarm.optString("id", "");
        if (id.isEmpty()) return;
        List<JSONObject> current = getAlarms(context);
        List<JSONObject> next = new ArrayList<>();
        boolean replaced = false;
        for (JSONObject item : current) {
            if (id.equals(item.optString("id", ""))) {
                next.add(alarm);
                replaced = true;
            } else {
                next.add(item);
            }
        }
        if (!replaced) {
            next.add(alarm);
        }
        saveAlarms(context, next);
    }

    public static synchronized void removeAlarm(Context context, String id) {
        if (id == null || id.isEmpty()) return;
        List<JSONObject> current = getAlarms(context);
        List<JSONObject> next = new ArrayList<>();
        for (JSONObject item : current) {
            if (!id.equals(item.optString("id", ""))) {
                next.add(item);
            }
        }
        saveAlarms(context, next);
    }

    public static synchronized void setPendingAnswer(Context context, String reminderJson) {
        if (reminderJson == null || reminderJson.isEmpty()) return;
        prefs(context).edit().putString(KEY_PENDING_ANSWER, reminderJson).apply();
    }

    public static synchronized String consumePendingAnswer(Context context) {
        SharedPreferences p = prefs(context);
        String val = p.getString(KEY_PENDING_ANSWER, null);
        if (val != null) {
            p.edit().remove(KEY_PENDING_ANSWER).apply();
        }
        return val;
    }

    public static synchronized void setPendingAuthHandoff(Context context, String url) {
        if (url == null || url.isEmpty()) return;
        prefs(context).edit().putString(KEY_PENDING_AUTH_URL, url).apply();
    }

    public static synchronized String consumePendingAuthHandoff(Context context) {
        SharedPreferences p = prefs(context);
        String val = p.getString(KEY_PENDING_AUTH_URL, null);
        if (val != null) {
            p.edit().remove(KEY_PENDING_AUTH_URL).apply();
        }
        return val;
    }

    public static synchronized void setRingtoneConfig(
        Context context,
        String mode,
        String customUri,
        String customName
    ) {
        SharedPreferences.Editor ed = prefs(context).edit();
        String safeMode =
            RINGTONE_MODE_ULTRON.equals(mode)
                ? RINGTONE_MODE_ULTRON
                : RINGTONE_MODE_CUSTOM.equals(mode)
                    ? RINGTONE_MODE_CUSTOM
                    : RINGTONE_MODE_PHONE;
        ed.putString(KEY_RINGTONE_MODE, safeMode);
        if (customUri != null) {
            ed.putString(KEY_CUSTOM_URI, customUri);
        }
        if (customName != null) {
            ed.putString(KEY_CUSTOM_NAME, customName);
        }
        ed.apply();
    }

    public static synchronized String getRingtoneMode(Context context) {
        return prefs(context).getString(KEY_RINGTONE_MODE, RINGTONE_MODE_PHONE);
    }

    public static synchronized String getCustomRingtoneUri(Context context) {
        return prefs(context).getString(KEY_CUSTOM_URI, "");
    }

    public static synchronized String getCustomRingtoneName(Context context) {
        return prefs(context).getString(KEY_CUSTOM_NAME, "");
    }

    public static synchronized void setBgListenActive(Context context, boolean active) {
        prefs(context).edit().putBoolean(KEY_BG_LISTEN_ACTIVE, active).apply();
    }

    public static synchronized boolean isBgListenActive(Context context) {
        return prefs(context).getBoolean(KEY_BG_LISTEN_ACTIVE, false);
    }

    public static synchronized void setPendingBgCommand(Context context, String cmd) {
        prefs(context).edit().putString(KEY_PENDING_BG_COMMAND, cmd != null ? cmd : "").apply();
    }

    public static synchronized String consumePendingBgCommand(Context context) {
        SharedPreferences p = prefs(context);
        if (!p.contains(KEY_PENDING_BG_COMMAND)) return null;
        String val = p.getString(KEY_PENDING_BG_COMMAND, "");
        p.edit().remove(KEY_PENDING_BG_COMMAND).apply();
        return val;
    }

    public static synchronized void setPendingLaunchAction(Context context, String action) {
        if (action == null || action.isEmpty()) return;
        prefs(context).edit().putString(KEY_PENDING_LAUNCH_ACTION, action).apply();
    }

    public static synchronized String consumePendingLaunchAction(Context context) {
        SharedPreferences p = prefs(context);
        String val = p.getString(KEY_PENDING_LAUNCH_ACTION, null);
        if (val != null) {
            p.edit().remove(KEY_PENDING_LAUNCH_ACTION).apply();
        }
        return val;
    }

    public static synchronized void appendPendingBgHistory(Context context, JSONObject entry) {
        if (entry == null) return;
        SharedPreferences p = prefs(context);
        String raw = p.getString(KEY_PENDING_BG_HISTORY, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            arr.put(entry);
            while (arr.length() > 15) {
                arr.remove(0);
            }
            p.edit().putString(KEY_PENDING_BG_HISTORY, arr.toString()).apply();
        } catch (JSONException ignored) {}
    }

    public static synchronized String consumePendingBgHistory(Context context) {
        SharedPreferences p = prefs(context);
        if (!p.contains(KEY_PENDING_BG_HISTORY)) return "[]";
        String val = p.getString(KEY_PENDING_BG_HISTORY, "[]");
        p.edit().remove(KEY_PENDING_BG_HISTORY).apply();
        return val != null ? val : "[]";
    }

    public static synchronized void setRidingModeActive(Context context, boolean active) {
        prefs(context).edit().putBoolean(KEY_RIDING_MODE_ACTIVE, active).apply();
    }

    public static synchronized boolean isRidingModeActive(Context context) {
        return prefs(context).getBoolean(KEY_RIDING_MODE_ACTIVE, false);
    }

    public static synchronized void setBgVoiceGender(Context context, String gender) {
        String safe = "female".equalsIgnoreCase(gender) ? "female" : "male";
        prefs(context).edit().putString(KEY_BG_VOICE_GENDER, safe).apply();
    }

    public static synchronized String getBgVoiceGender(Context context) {
        String g = prefs(context).getString(KEY_BG_VOICE_GENDER, "male");
        return "female".equalsIgnoreCase(g) ? "female" : "male";
    }

    public static synchronized void setPg13Enabled(Context context, boolean enabled) {
        prefs(context).edit().putBoolean(KEY_PG13_ENABLED, enabled).apply();
    }

    public static synchronized boolean isPg13Enabled(Context context) {
        return prefs(context).getBoolean(KEY_PG13_ENABLED, true);
    }

    public static synchronized String normalizeWakeWord(String raw) {
        if (raw == null) return "Ultron";
        String cleaned = raw
            .replaceAll("(?i)\\b(?:hey|hi|hello|ok|okay|suno|oye)\\s+", "")
            .replaceAll("[^\\p{L}\\p{N}\\s-]", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (cleaned.length() > 28) cleaned = cleaned.substring(0, 28).trim();
        return cleaned.length() < 2 ? "Ultron" : cleaned;
    }

    public static synchronized void setWakeWord(Context context, String wakeWord) {
        prefs(context).edit().putString(KEY_WAKE_WORD, normalizeWakeWord(wakeWord)).apply();
    }

    public static synchronized String getWakeWord(Context context) {
        return normalizeWakeWord(prefs(context).getString(KEY_WAKE_WORD, "Ultron"));
    }

    public static synchronized void appendBgChatTurn(Context context, String userText, String assistantText) {
        SharedPreferences p = prefs(context);
        try {
            JSONArray arr = new JSONArray(p.getString(KEY_BG_CHAT_HISTORY, "[]"));
            if (userText != null && !userText.trim().isEmpty()) {
                JSONObject u = new JSONObject();
                u.put("role", "user");
                u.put("text", userText.trim());
                arr.put(u);
            }
            if (assistantText != null && !assistantText.trim().isEmpty()) {
                JSONObject a = new JSONObject();
                a.put("role", "assistant");
                a.put("text", assistantText.trim());
                arr.put(a);
            }
            while (arr.length() > 10) {
                arr.remove(0);
            }
            p.edit().putString(KEY_BG_CHAT_HISTORY, arr.toString()).apply();
        } catch (JSONException ignored) {}
    }

    public static synchronized JSONArray getBgChatHistory(Context context) {
        try {
            return new JSONArray(prefs(context).getString(KEY_BG_CHAT_HISTORY, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    public static synchronized void setBgWebSession(Context context, JSONObject session) {
        SharedPreferences p = prefs(context);
        if (session == null) {
            p.edit().remove(KEY_BG_WEB_SESSION).apply();
        } else {
            p.edit().putString(KEY_BG_WEB_SESSION, session.toString()).apply();
        }
    }

    public static synchronized JSONObject getBgWebSession(Context context) {
        String raw = prefs(context).getString(KEY_BG_WEB_SESSION, null);
        if (raw == null || raw.trim().isEmpty()) return null;
        try {
            return new JSONObject(raw);
        } catch (JSONException e) {
            return null;
        }
    }

    public static synchronized void setBgInteractionId(Context context, String id) {
        SharedPreferences p = prefs(context);
        if (id == null || id.trim().isEmpty()) return;
        p.edit().putString(KEY_BG_INTERACTION_ID, id.trim()).apply();
    }

    public static synchronized String getBgInteractionId(Context context) {
        return prefs(context).getString(KEY_BG_INTERACTION_ID, "");
    }

    public static synchronized void recordBgMedia(Context context, JSONObject deviceAction) {
        if (deviceAction == null) return;
        String type = deviceAction.optString("actionType", "");
        if (!"play_music".equals(type)) return;
        SharedPreferences p = prefs(context);
        try {
            JSONArray arr = new JSONArray(p.getString(KEY_BG_MEDIA_HISTORY, "[]"));
            JSONObject item = new JSONObject();
            item.put("id", "bg_m_" + System.currentTimeMillis());
            item.put("title", deviceAction.optString("targetName", "Track"));
            item.put("query", deviceAction.optString("query", deviceAction.optString("targetName", "")));
            item.put("appHint", deviceAction.optString("appHint", "youtube"));
            item.put("url", deviceAction.optString("url", ""));
            item.put("kind", "music");
            item.put("playedAtIso", String.valueOf(System.currentTimeMillis()));

            JSONArray next = new JSONArray();
            next.put(item);
            for (int i = 0; i < arr.length() && next.length() < 10; i++) {
                next.put(arr.get(i));
            }
            p.edit().putString(KEY_BG_MEDIA_HISTORY, next.toString()).apply();
        } catch (JSONException ignored) {}
    }

    public static synchronized JSONArray getBgMediaHistory(Context context) {
        try {
            return new JSONArray(prefs(context).getString(KEY_BG_MEDIA_HISTORY, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }
}
