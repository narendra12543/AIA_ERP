package in.avenautomation.aven360;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private void ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;

        NotificationChannel general = new NotificationChannel(
            "aven360_general",
            "AVEN360 Workspace Alerts",
            NotificationManager.IMPORTANCE_HIGH
        );
        general.setDescription("Approvals, direct messages, mentions, and ERP reminders.");
        general.enableVibration(true);
        nm.createNotificationChannel(general);

        NotificationChannel calls = new NotificationChannel(
            "aven360_calls",
            "AVEN360 Calls & Meetings",
            NotificationManager.IMPORTANCE_HIGH
        );
        calls.setDescription("Incoming AVEN360 Google Meet & call notifications.");
        calls.enableVibration(true);
        nm.createNotificationChannel(calls);
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AvenNativeBridgePlugin.class);
        super.onCreate(savedInstanceState);
        ensureNotificationChannels();
    }
}
