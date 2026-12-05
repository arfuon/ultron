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
}
