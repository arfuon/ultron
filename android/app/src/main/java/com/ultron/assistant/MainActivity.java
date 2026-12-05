package com.ultron.assistant;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(UltronAlarmPlugin.class);
        super.onCreate(savedInstanceState);
        handleAnswerIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleAnswerIntent(intent);
    }

    private void handleAnswerIntent(Intent intent) {
        if (intent == null) return;
        String reminderJson = intent.getStringExtra(IncomingCallActivity.EXTRA_ANSWERED_REMINDER_JSON);
        if (reminderJson == null || reminderJson.isEmpty()) return;

        AlarmStore.setPendingAnswer(this, reminderJson);
        if (getBridge() != null && getBridge().getWebView() != null) {
            final String quoted = JSONObject.quote(reminderJson);
            getBridge().getWebView().post(() ->
                getBridge().getWebView().evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('ultron-open-call-json', { detail: " + quoted + " }));",
                    null
                )
            );
        }
    }
}
