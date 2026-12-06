package com.ultron.assistant;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final String APP_ORIGIN = "https://ultron-seven-beta.vercel.app";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(UltronAlarmPlugin.class);
        super.onCreate(savedInstanceState);
        handleIncomingIntent(getIntent(), false);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent, true);
    }

    private void handleIncomingIntent(Intent intent, boolean isWarmNewIntent) {
        if (intent == null) return;

        // 1. Handle Google OAuth handoff deep link: com.ultron.assistant://auth?token=...&returnTo=...
        Uri data = intent.getData();
        if (data != null && "com.ultron.assistant".equals(data.getScheme()) && "auth".equals(data.getHost())) {
            String token = data.getQueryParameter("token");
            String returnTo = data.getQueryParameter("returnTo");
            if (token != null && !token.isEmpty()) {
                String safeReturn = (returnTo != null && returnTo.startsWith("/")) ? returnTo : "/google";
                final String handoffUrl =
                    APP_ORIGIN +
                    "/api/auth/google/handoff?token=" + Uri.encode(token) +
                    "&returnTo=" + Uri.encode(safeReturn);
                if (isWarmNewIntent && getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().post(() ->
                        getBridge().getWebView().loadUrl(handoffUrl)
                    );
                } else {
                    AlarmStore.setPendingAuthHandoff(this, handoffUrl);
                }
            }
            return;
        }

        // 3. Handle Background Wake-Word Command from BackgroundListenService
        if (intent.hasExtra(BackgroundListenService.EXTRA_BG_COMMAND)) {
            String bgCmd = intent.getStringExtra(BackgroundListenService.EXTRA_BG_COMMAND);
            if (isWarmNewIntent && getBridge() != null && getBridge().getWebView() != null) {
                AlarmStore.consumePendingBgCommand(this);
                final String quotedCmd = JSONObject.quote(bgCmd != null ? bgCmd : "");
                getBridge().getWebView().post(() ->
                    getBridge().getWebView().evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('ultron-bg-voice-command', { detail: { command: " + quotedCmd + " } }));",
                        null
                    )
                );
            } else {
                AlarmStore.setPendingBgCommand(this, bgCmd);
            }
            return;
        }

        // 2. Handle Answered Call deep payload from IncomingCallActivity
        String reminderJson = intent.getStringExtra(IncomingCallActivity.EXTRA_ANSWERED_REMINDER_JSON);
        if (reminderJson == null || reminderJson.isEmpty()) return;

        AlarmStore.setPendingAnswer(this, reminderJson);
        if (isWarmNewIntent && getBridge() != null && getBridge().getWebView() != null) {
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
