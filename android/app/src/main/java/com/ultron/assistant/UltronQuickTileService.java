package com.ultron.assistant;

import android.app.PendingIntent;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;
import androidx.annotation.RequiresApi;

@RequiresApi(api = Build.VERSION_CODES.N)
public class UltronQuickTileService extends TileService {
    @Override
    public void onStartListening() {
        super.onStartListening();
        Tile tile = getQsTile();
        if (tile != null) {
            tile.setState(Tile.STATE_ACTIVE);
            tile.setLabel("Ask ULTRON");
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                tile.setSubtitle("Tap to Speak");
            }
            tile.setIcon(Icon.createWithResource(this, R.mipmap.ic_launcher));
            tile.updateTile();
        }
    }

    @Override
    public void onClick() {
        super.onClick();
        Intent launch = new Intent(this, MainActivity.class);
        launch.setAction(MainActivity.ACTION_QUICK_LISTEN);
        launch.putExtra(MainActivity.EXTRA_QUICK_LISTEN, true);
        launch.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
            | Intent.FLAG_ACTIVITY_SINGLE_TOP
            | Intent.FLAG_ACTIVITY_CLEAR_TOP
        );

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            PendingIntent pi = PendingIntent.getActivity(
                this,
                4410,
                launch,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            startActivityAndCollapse(pi);
        } else {
            @SuppressWarnings("deprecation")
            boolean dummy = true;
            if (dummy) {
                startActivityAndCollapse(launch);
            }
        }
    }
}
