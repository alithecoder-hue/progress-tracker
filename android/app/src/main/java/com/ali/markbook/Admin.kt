package com.ali.markbook

import android.app.Activity
import android.app.AlarmManager
import android.app.AppOpsManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.widget.Toast
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.concurrent.thread

/** All admin/tracking permissions and actions. Every grant goes through
 *  Android system settings — Markbook cannot and does not bypass them. */
object Admin {
    fun adminComponent(ctx: Context) = ComponentName(ctx, MarkbookDeviceAdmin::class.java)
    fun dpm(ctx: Context) = ctx.getSystemService(DevicePolicyManager::class.java)

    fun usageGranted(ctx: Context): Boolean {
        val appOps = ctx.getSystemService(AppOpsManager::class.java)
        val mode = if (Build.VERSION.SDK_INT >= 29) {
            appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS, android.os.Process.myUid(), ctx.packageName)
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS, android.os.Process.myUid(), ctx.packageName)
        }
        return mode == AppOpsManager.MODE_ALLOWED
    }

    fun permissions(ctx: Context): Map<String, Boolean> {
        val a11y = Settings.Secure.getString(
            ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        )?.contains(ctx.packageName) == true
        val notifListener = Settings.Secure.getString(
            ctx.contentResolver, "enabled_notification_listeners"
        )?.contains(ctx.packageName) == true
        val am = ctx.getSystemService(AlarmManager::class.java)
        return linkedMapOf(
            "usage" to usageGranted(ctx),
            "accessibility" to a11y,
            "notificationListener" to notifListener,
            "deviceAdmin" to dpm(ctx).isAdminActive(adminComponent(ctx)),
            "battery" to ctx.getSystemService(PowerManager::class.java)
                .isIgnoringBatteryOptimizations(ctx.packageName),
            "overlay" to Settings.canDrawOverlays(ctx),
            "exactAlarm" to (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()),
            "notifications" to (Build.VERSION.SDK_INT < 33 ||
                ctx.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED)
        )
    }

    fun permissionsJson(ctx: Context): JSONObject {
        val obj = JSONObject()
        permissions(ctx).forEach { (k, v) -> obj.put(k, v) }
        return obj
    }

    fun grant(ctx: Context, key: String) {
        val act = ctx as? Activity
        try {
            when (key) {
                "usage" -> ctx.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
                "accessibility" -> ctx.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                "notificationListener" ->
                    ctx.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                "deviceAdmin" -> ctx.startActivity(
                    Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                        putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, adminComponent(ctx))
                        putExtra(
                            DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                            "Markbook focus lock: lock your phone on demand; unlock from your laptop."
                        )
                    })
                "battery" -> try {
                    ctx.startActivity(Intent(
                        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:${ctx.packageName}")))
                } catch (e: Exception) {
                    ctx.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                }
                "overlay" -> ctx.startActivity(Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:${ctx.packageName}")))
                "exactAlarm" -> if (Build.VERSION.SDK_INT >= 31) {
                    try {
                        ctx.startActivity(Intent(
                            Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            Uri.parse("package:${ctx.packageName}")))
                    } catch (e: Exception) {
                        ctx.startActivity(Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:${ctx.packageName}")))
                    }
                }
                "notifications" -> {
                    // Open the app's notification settings page directly so
                    // Ali can toggle it there (runtime prompt only once).
                    try {
                        ctx.startActivity(Intent(
                            Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                            putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                        })
                    } catch (e: Exception) {
                        if (Build.VERSION.SDK_INT >= 33 && act != null) {
                            act.requestPermissions(
                                arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 7)
                        }
                    }
                }
                "appInfo" -> ctx.startActivity(Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:${ctx.packageName}")))
            }
        } catch (e: Exception) {
            Toast.makeText(ctx, "Could not open Settings", Toast.LENGTH_LONG).show()
        }
    }

    fun notify(ctx: Context, title: String, body: String, important: Boolean = false) {
        try {
            // Quiet hours 21:30–09:00 for non-important; no spam (same title <30 min).
            val cal = java.util.Calendar.getInstance()
            val mins = cal.get(java.util.Calendar.HOUR_OF_DAY) * 60 + cal.get(java.util.Calendar.MINUTE)
            if (!important && (mins >= 21 * 60 + 30 || mins < 9 * 60)) return
            val prefs = Prefs.prefs(ctx)
            val dedupeKey = "notif:" + (title + "|" + body).hashCode()
            val now = System.currentTimeMillis()
            if (now - prefs.getLong(dedupeKey, 0L) < 30 * 60_000L) return
            prefs.edit().putLong(dedupeKey, now).apply()
            val nm = ctx.getSystemService(NotificationManager::class.java)
            val channel = if (important) "markbook_important" else "markbook_reminders"
            nm.createNotificationChannel(NotificationChannel(channel,
                if (important) "Markbook important" else "Markbook coach",
                if (important) NotificationManager.IMPORTANCE_HIGH else NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "Personal coach: progress, streak, deadlines, limits"
                enableVibration(true)
            })
            val open = PendingIntent.getActivity(ctx, 5,
                Intent(ctx, MainActivity::class.java).putExtra("open", "daily"),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val focus = PendingIntent.getActivity(ctx, 6,
                Intent(ctx, MainActivity::class.java).putExtra("open", "focus25"),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val logo = try {
                android.graphics.BitmapFactory.decodeResource(ctx.resources, R.mipmap.ic_launcher)
            } catch (e: Exception) { null }
            val builder = Notification.Builder(ctx, channel)
                .setContentTitle("Markbook · $title")
                .setContentText(body)
                .setStyle(Notification.BigTextStyle().bigText(body).setSummaryText("Your coach, Ali"))
                .setSmallIcon(R.mipmap.ic_launcher)
                .setColor(android.graphics.Color.parseColor("#B7F04A"))
                .setContentIntent(open).setAutoCancel(true)
                .addAction(Notification.Action.Builder(null, "Open task", open).build())
                .addAction(Notification.Action.Builder(null, "Start 25-min focus", focus).build())
            if (logo != null) builder.setLargeIcon(logo)
            nm.notify((System.currentTimeMillis() % 100000).toInt() + 10, builder.build())
        } catch (e: Exception) { }
    }

    fun scheduleAlarm(ctx: Context, minutes: Int, message: String, requestCode: Int = 3): Boolean {
        val am = ctx.getSystemService(AlarmManager::class.java)
        if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) return false
        val pi = PendingIntent.getBroadcast(
            ctx, requestCode,
            Intent(ctx, AlarmReceiver::class.java).putExtra("msg", message),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        return try {
            am.setExactAndAllowWhileIdle(
                AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + minutes * 60_000L, pi)
            true
        } catch (e: Exception) { false }
    }

    /** Admin actions from the Phone section. Returns a user-facing message. */
    fun action(ctx: Context, key: String, arg: String = ""): String {
        return try { actionInner(ctx, key, arg) }
        catch (e: Exception) { "That action is not available right now" }
    }
    private fun actionInner(ctx: Context, key: String, arg: String): String {
        val dpm = dpm(ctx)
        val admin = adminComponent(ctx)
        val adminOn = dpm.isAdminActive(admin)
        return when (key) {
            "lock-now" -> if (adminOn) {
                ReportQueue.enqueue(ctx, "lock-now", "Phone locked from admin actions", true)
                dpm.lockNow(); "Locking phone…"
            } else "Enable Device Admin first (Phone section)"
            "focus-lock-25", "focus-lock" -> {
                val mins = (arg.toIntOrNull() ?: 25).coerceIn(5, 180)
                LockManager.startFromPhone(ctx, mins, null)
                "Starting ${Fmt.dur(mins)} laptop-unlock focus lock…"
            }
            "remove-admin" -> if (adminOn) {
                dpm.removeActiveAdmin(admin)
                ReportQueue.enqueue(ctx, "admin", "Device Admin removed on phone", true)
                "Device Admin removed"
            } else "Device Admin is not active"
            "start-service" -> try {
                TrackingService.start(ctx); "Tracking started"
            } catch (e: Exception) { "Could not start tracking" }
            "stop-service" -> {
                try { ctx.stopService(Intent(ctx, TrackingService::class.java)) } catch (e: Exception) { }
                "Tracking paused"
            }
            else -> "Unknown action"
        }
    }
}

/**
 * Laptop Unlock Lock.
 * Phone locks via Device Admin lockNow + persistent lock screen (LockActivity
 * + overlay) + accessibility redirect. Unlock ONLY via laptop: 6-digit code
 * shown on laptop Markbook, or laptop Unlock button (phone polls ~10s).
 * Timed auto-expire (max 120m) is the safety exit. Emergency calls preserved.
 * Honest limit: without Device Owner this is not an absolute kiosk;
 * Device Admin can still be removed in Android Settings.
 */
object LockManager {
    fun isLocked(ctx: Context): Boolean {
        val prefs = Prefs.prefs(ctx)
        if (!prefs.getBoolean("locked", false)) return false
        val expires = prefs.getLong("lockExpiresAt", 0L)
        if (expires > 0 && System.currentTimeMillis() > expires) {
            clearLocal(ctx, "expired")
            return false
        }
        return true
    }

    fun expiresAt(ctx: Context): Long = Prefs.prefs(ctx).getLong("lockExpiresAt", 0L)

    fun expiresAtIso(ctx: Context): String? {
        val e = expiresAt(ctx)
        if (e <= 0) return null
        return SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).format(Date(e))
    }

    fun minutesLeft(ctx: Context): Int {
        val left = expiresAt(ctx) - System.currentTimeMillis()
        return if (left <= 0) 0 else ((left + 59_999) / 60_000).toInt()
    }

    /** Start lock from phone: laptop generates the code (never shown on phone). */
    fun startFromPhone(ctx: Context, minutes: Int, done: ((Boolean, String) -> Unit)?) {
        val mins = minutes.coerceIn(5, 120)
        thread {
            val r = Api.post(
                ctx, "/api/phone-lock",
                JSONObject().put("action", "start").put("minutes", mins).put("source", "phone")
            )
            if (r != null && r.optBoolean("ok", false) && r.optBoolean("active", false)) {
                enterLock(ctx, mins, parseIso(r.optString("expiresAt")))
                ReportQueue.enqueue(
                    ctx, "lock-start",
                    "Phone locked for ${Fmt.dur(mins)} — unlock only from laptop Markbook", true,
                    JSONObject().put("minutes", mins)
                )
                done?.invoke(true, "Phone locked for ${Fmt.dur(mins)}. Unlock code is on your laptop.")
            } else {
                done?.invoke(
                    false,
                    "Could not reach your laptop, so the lock did not start. Make sure Markbook is open there."
                )
            }
        }
    }

    /** Enter lock locally (laptop command or confirmed phone start). */
    fun enterLock(ctx: Context, minutes: Int, expiresAtMs: Long = 0L) {
        val expires = if (expiresAtMs > System.currentTimeMillis()) expiresAtMs
            else System.currentTimeMillis() + minutes.coerceIn(5, 120) * 60_000L
        Prefs.prefs(ctx).edit()
            .putBoolean("locked", true)
            .putLong("lockExpiresAt", expires)
            .putInt("lockMinutes", minutes)
            .apply()
        try { TrackingService.start(ctx) } catch (e: Exception) { }
        if (Settings.canDrawOverlays(ctx)) {
            try {
                FocusBlockerService.show(ctx, "lock", mapOf("minutes" to minutesLeft(ctx)))
            } catch (e: Exception) { }
        }
        // Lock screen first, then Device Admin lockNow so wake shows the lock.
        try {
            ctx.startActivity(Intent(ctx, LockActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
        } catch (e: Exception) { }
        val dpm = Admin.dpm(ctx)
        if (dpm.isAdminActive(Admin.adminComponent(ctx))) {
            try { dpm.lockNow() } catch (e: Exception) { }
        }
    }

    fun clearLocal(ctx: Context, reason: String) {
        val was = Prefs.prefs(ctx).getBoolean("locked", false)
        Prefs.prefs(ctx).edit().putBoolean("locked", false).putLong("lockExpiresAt", 0L).apply()
        try {
            FocusBlockerService.hide(ctx)
        } catch (e: Exception) { }
        if (was) {
            ReportQueue.enqueue(
                ctx, "lock-end", "Phone lock ended ($reason)", true,
                JSONObject().put("reason", reason)
            )
        }
    }

    /** Verify laptop code. Rate-limited locally and on laptop. */
    fun verifyCode(ctx: Context, code: String, done: (Boolean, String) -> Unit) {
        val prefs = Prefs.prefs(ctx)
        val blockedUntil = prefs.getLong("lockVerifyBlockedUntil", 0L)
        if (System.currentTimeMillis() < blockedUntil) {
            done(false, "Too many wrong codes. Unlock from your laptop or wait for the timer to finish.")
            return
        }
        thread {
            val r = Api.post(
                ctx, "/api/phone-lock",
                JSONObject().put("action", "verify").put("code", code.trim())
            )
            if (r != null && r.optBoolean("ok", false)) {
                prefs.edit().putInt("lockAttempts", 0).apply()
                clearLocal(ctx, "laptop-code")
                done(true, "Unlocked")
            } else if (r == null) {
                done(false, "Could not reach your laptop. Make sure Markbook is open there, then try again.")
            } else {
                val attempts = prefs.getInt("lockAttempts", 0) + 1
                val edit = prefs.edit().putInt("lockAttempts", attempts)
                if (attempts >= 5) {
                    edit.putLong("lockVerifyBlockedUntil", System.currentTimeMillis() + 5 * 60_000L)
                        .putInt("lockAttempts", 0)
                }
                edit.apply()
                ReportQueue.enqueue(
                    ctx, "unlock-attempt",
                    "Wrong laptop unlock code entered on phone (attempt $attempts)", true
                )
                done(
                    false,
                    r?.optString("error")?.ifBlank { null }
                        ?: "Wrong code. Check the code on your laptop."
                )
            }
        }
    }

    /** Poll laptop lock state. Called every ~10s while locked, ~60s otherwise. */
    fun poll(ctx: Context) {
        val r = Api.get(ctx, "/api/phone-lock") ?: return
        if (!r.optBoolean("ok", false)) return
        val active = r.optBoolean("active", false)
        val unlockRequested = r.optBoolean("unlockRequested", false)
        if (active && !isLocked(ctx)) {
            // Laptop commanded a lock.
            val mins = r.optInt("minutes", 25)
            enterLock(ctx, mins, parseIso(r.optString("expiresAt")))
            ReportQueue.enqueue(
                ctx, "lock-start", "Phone locked from laptop for ${Fmt.dur(mins)}", true,
                JSONObject().put("minutes", mins).put("source", "laptop")
            )
        } else if (!active && isLocked(ctx)) {
            clearLocal(ctx, if (unlockRequested) "laptop-unlock" else "laptop-state")
        }
    }

    private fun parseIso(iso: String?): Long {
        if (iso.isNullOrBlank()) return 0L
        val patterns = listOf(
            "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'",
            "yyyy-MM-dd'T'HH:mm:ss.SSSXXX", "yyyy-MM-dd'T'HH:mm:ssXXX",
            "yyyy-MM-dd'T'HH:mm:ss"
        )
        for (p in patterns) {
            try {
                val fmt = SimpleDateFormat(p, Locale.US)
                if (p.endsWith("'Z'")) fmt.timeZone = java.util.TimeZone.getTimeZone("UTC")
                return fmt.parse(iso)?.time ?: 0L
            } catch (e: Exception) { }
        }
        return 0L
    }
}
