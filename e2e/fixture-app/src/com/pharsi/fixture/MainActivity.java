package com.pharsi.fixture;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;

/**
 * Minimal notification source for the Message capture E2E flow.
 *
 * Posts one normal notification with fixed id and finishes without showing UI.
 * Optional string extras: "title" and "text".
 */
public class MainActivity extends Activity {
  private static final String CHANNEL_ID = "fixture_alerts";
  private static final String CHANNEL_NAME = "Fixture alerts";
  private static final int NOTIFICATION_ID = 1001;
  private static final String DEFAULT_TITLE = "Bank Alert";
  private static final String DEFAULT_TEXT =
      "Your account XXXX1234 has been debited Rs. 1,250 at Test Merchant on 2026-12-21.";

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    Intent intent = getIntent();
    String title = readExtra(intent, "title", DEFAULT_TITLE);
    String text = readExtra(intent, "text", DEFAULT_TEXT);
    NotificationManager manager =
        (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
    if (manager != null) {
      ensureChannel(manager);
      Notification.Builder builder =
          Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
              ? new Notification.Builder(this, CHANNEL_ID)
              : new Notification.Builder(this);
      Intent contentIntent = new Intent(this, MainActivity.class);
      contentIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
      PendingIntent contentPendingIntent =
          PendingIntent.getActivity(
              this,
              0,
              contentIntent,
              PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
      builder
          .setSmallIcon(android.R.drawable.ic_dialog_info)
          .setContentTitle(title)
          .setContentText(text)
          .setStyle(new Notification.BigTextStyle().bigText(text))
          .setContentIntent(contentPendingIntent)
          .setAutoCancel(true)
          .setOnlyAlertOnce(false)
          .setCategory(Notification.CATEGORY_STATUS)
          .setVisibility(Notification.VISIBILITY_PRIVATE);
      manager.notify(NOTIFICATION_ID, builder.build());
    }
    finish();
  }

  private static String readExtra(Intent intent, String key, String fallback) {
    if (intent == null) {
      return fallback;
    }
    String value = intent.getStringExtra(key);
    return value == null || value.isEmpty() ? fallback : value;
  }

  private static void ensureChannel(NotificationManager manager) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return;
    }
    if (manager.getNotificationChannel(CHANNEL_ID) != null) {
      return;
    }
    NotificationChannel channel =
        new NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_DEFAULT);
    channel.setDescription("Fixture notifications for Pharsi E2E tests.");
    manager.createNotificationChannel(channel);
  }
}
