package com.ali.markbook

import android.accessibilityservice.AccessibilityService
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.admin.DeviceAdminReceiver
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.view.accessibility.AccessibilityEvent
import kotlin.concurrent.thread

/** Foreground service: syncs phone usage to the laptop every 15 minutes. */
class TrackingService : Service() {
    @Volatile private var running = false
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val channelId = "markbook_tracking"
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(channelId, "Markbook tracking", NotificationManager.IMPORTANCE_LOW)
        )
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val notif: Notification = Notification.Builder(this, channelId)
            .setContentTitle("Markbook is tracking")
            .setContentText("Syncing phone activity to your laptop over Tailscale")
            .setSmallIcon(android.R.drawable.ic_menu_compass)
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(1, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(1, notif)
        }
        if (!running) {
            running = true
            thread {
                while (running) {
                    try { Usage.syncToLaptop(applicationContext) } catch (e: Exception) { }
                    try { Thread.sleep(15 * 60 * 1000L) } catch (e: InterruptedException) { break }
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() { running = false; super.onDestroy() }

    companion object {
        fun start(ctx: Context) {
            val i = Intent(ctx, TrackingService::class.java)
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
        }
    }
}

/** Sees only which app is in front (package name). Never reads screen content. */
class MarkbookAccessibilityService : AccessibilityService() {
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            val pkg = event.packageName?.toString() ?: return
            if (pkg == packageName) return
            val name = try {
                packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
            } catch (e: Exception) { pkg }
            getSharedPreferences("markbook", Context.MODE_PRIVATE).edit()
                .putString("currentApp", name)
                .putLong("currentAppSince", System.currentTimeMillis())
                .apply()
        }
    }
    override fun onInterrupt() { }
}

/** Optional: counts notifications per day. Does not store notification text. */
class MarkbookNotificationListener : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn?.packageName == packageName) return
        val prefs = getSharedPreferences("markbook", Context.MODE_PRIVATE)
        prefs.edit().putInt("notifCount", prefs.getInt("notifCount", 0) + 1).apply()
    }
}

/** Optional device admin: lets Markbook lock the screen for focus enforcement. */
class MarkbookDeviceAdmin : DeviceAdminReceiver()

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == Intent.ACTION_BOOT_COMPLETED) {
            try { TrackingService.start(context) } catch (e: Exception) { }
        }
    }
}

/** Focus blocker overlay: full-screen reminder shown over other apps (user-granted overlay permission). */
class FocusBlockerService : Service() {
    private var view: android.view.View? = null
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "stop") { stopSelf(); return START_NOT_STICKY }
        val wm = getSystemService(android.view.WindowManager::class.java)
        if (view == null && android.provider.Settings.canDrawOverlays(this)) {
            val mins = intent?.getIntExtra("minutes", 25) ?: 25
            val tv = android.widget.TextView(this).apply {
                text = "Focus time — $mins min\nMarkbook is watching. Back to work.\n\nTap to dismiss"
                setTextColor(android.graphics.Color.parseColor("#F1F5F9"))
                textSize = 22f
                gravity = android.view.Gravity.CENTER
                setBackgroundColor(android.graphics.Color.parseColor("#E60B1220"))
                setOnClickListener { stopSelf() }
            }
            val type = if (Build.VERSION.SDK_INT >= 26)
                android.view.WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else @Suppress("DEPRECATION") android.view.WindowManager.LayoutParams.TYPE_PHONE
            val lp = android.view.WindowManager.LayoutParams(
                android.view.WindowManager.LayoutParams.MATCH_PARENT,
                android.view.WindowManager.LayoutParams.MATCH_PARENT,
                type, android.view.WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                android.graphics.PixelFormat.TRANSLUCENT)
            try { wm.addView(tv, lp); view = tv } catch (e: Exception) { }
        }
        return START_NOT_STICKY
    }
    override fun onDestroy() {
        view?.let { try { getSystemService(android.view.WindowManager::class.java).removeView(it) } catch (e: Exception) { } }
        view = null; super.onDestroy()
    }
}

/** Exact-alarm receiver: focus-end / reminder notification. */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("markbook_alarms", "Markbook reminders", NotificationManager.IMPORTANCE_HIGH))
        val open = PendingIntent.getActivity(context, 1, Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        nm.notify(2, Notification.Builder(context, "markbook_alarms")
            .setContentTitle("Markbook")
            .setContentText(intent?.getStringExtra("msg") ?: "Focus session finished")
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentIntent(open).setAutoCancel(true).build())
    }
}
