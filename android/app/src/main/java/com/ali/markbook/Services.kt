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
import android.graphics.Color
import android.graphics.PixelFormat
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * Foreground service — automatic reporting, no manual sync:
 * - every 15 min: phone activity (screen time, unlocks, battery, permissions,
 *   current app, lock state, budgets) to laptop
 * - every 1 min: report-queue flush (offline retry), permission/battery
 *   change detection, app-limit + encouragement checks
 * - every ~10s while locked (~60s otherwise): laptop lock poll
 * Important events report immediately via ReportQueue.
 */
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
            .setContentText("Keeping your day in sync")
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
                var tick = 0
                while (running) {
                    try {
                        val ctx = applicationContext
                        // Lock poll: ~10s while locked, ~60s otherwise.
                        if (LockManager.isLocked(ctx) || tick % 6 == 0) LockManager.poll(ctx)
                        if (tick % 6 == 0) { // every ~60s
                            ReportQueue.flush(ctx)
                            Limits.check(ctx)
                            Watchers.checkPermissionChanges(ctx)
                            Watchers.checkBattery(ctx)
                        }
                        if (tick % 90 == 0) { // every ~15 min
                            Usage.syncToLaptop(ctx)
                        }
                    } catch (e: Exception) { }
                    tick++
                    try { Thread.sleep(10_000L) } catch (e: InterruptedException) { break }
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() { running = false; super.onDestroy() }

    companion object {
        fun start(ctx: Context) {
            try {
                val i = Intent(ctx, TrackingService::class.java)
                if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
            } catch (e: Exception) { /* FGS start restricted; next app open retries */ }
        }
    }
}

/** Permission + battery change reporting. */
object Watchers {
    fun checkPermissionChanges(ctx: Context) {
        val prefs = Prefs.prefs(ctx)
        val now = Admin.permissions(ctx)
        val prevRaw = prefs.getString("permSnapshot", null)
        val nowJson = JSONObject()
        now.forEach { (k, v) -> nowJson.put(k, v) }
        if (prevRaw != null && prevRaw != nowJson.toString()) {
            val prev = try { JSONObject(prevRaw) } catch (e: Exception) { JSONObject() }
            now.forEach { (k, v) ->
                if (prev.optBoolean(k, v) != v) {
                    ReportQueue.enqueue(
                        ctx, "permission-change",
                        "Permission $k turned ${if (v) "ON" else "OFF"} on phone", !v,
                        JSONObject().put("permission", k).put("granted", v)
                    )
                }
            }
        }
        prefs.edit().putString("permSnapshot", nowJson.toString()).apply()
    }

    fun checkBattery(ctx: Context) {
        val (level, charging) = Battery.level(ctx)
        if (level == null) return
        val prefs = Prefs.prefs(ctx)
        val prevCharging = prefs.getBoolean("wasCharging", charging)
        if (prevCharging != charging) {
            ReportQueue.enqueue(
                ctx, "battery",
                if (charging) "Phone plugged in ($level%)" else "Phone unplugged ($level%)",
                false, JSONObject().put("battery", level).put("charging", charging)
            )
        }
        val lowKey = "batteryLow:${Prefs.todayKey()}"
        if (level <= 20 && !charging && !prefs.getBoolean(lowKey, false)) {
            prefs.edit().putBoolean(lowKey, true).apply()
            ReportQueue.enqueue(ctx, "battery-low", "Phone battery low: $level%", true,
                JSONObject().put("battery", level))
            Admin.notify(ctx, "Markbook", "Battery $level% — plug in so tracking keeps reporting.")
        }
        prefs.edit().putBoolean("wasCharging", charging).apply()
    }
}

/**
 * App limits + encouragement.
 * Budgets: Instagram 20m, Facebook 15m, YouTube 60m (Shorts warning),
 * TikTok 10m by default; configurable in Phone section (steppers).
 * 80% warning, 100% overlay blocker with useful alternatives + 5m override.
 * Useful apps earn encouragement + XP report to laptop.
 * Honest limit: accessibility/overlay based, not Device Owner.
 */
object Limits {
    fun check(ctx: Context) {
        if (!Admin.usageGranted(ctx)) return
        val prefs = Prefs.prefs(ctx)
        val today = Prefs.todayKey()
        val (apps, _, _) = Usage.today(ctx)
        val byPkg = apps.associateBy { it.pkg }
        val currentPkg = prefs.getString("currentPkg", "") ?: ""

        // Time-wasting budgets
        Budgets.defaults.forEach { (pkg, labelDefault) ->
            val label = labelDefault.first
            val limit = Budgets.limit(ctx, pkg)
            if (limit <= 0) return@forEach
            val used = byPkg[pkg]?.minutes ?: 0
            val warnKey = "limitWarn:$pkg:$today"
            val hitKey = "limitHit:$pkg:$today"
            if (used >= limit * 0.8 && used < limit && !prefs.getBoolean(warnKey, false)) {
                prefs.edit().putBoolean(warnKey, true).apply()
                Admin.notify(
                    ctx, "Markbook limit",
                    "$label: $used of $limit min used. Wrap up — LinkedIn or German instead?"
                )
                ReportQueue.enqueue(
                    ctx, "limit-warning", "$label at $used/$limit min (80%)", false,
                    JSONObject().put("package", pkg).put("used", used).put("limit", limit)
                )
            }
            val override = Budgets.overrideUntil(ctx, pkg) > System.currentTimeMillis()
            if (used >= limit && !override) {
                if (!prefs.getBoolean(hitKey, false)) {
                    prefs.edit().putBoolean(hitKey, true).apply()
                    ReportQueue.enqueue(
                        ctx, "limit-hit", "$label daily limit hit: $used/$limit min", true,
                        JSONObject().put("package", pkg).put("used", used).put("limit", limit)
                    )
                }
                if (currentPkg == pkg && Settings.canDrawOverlays(ctx)) {
                    // Cooldown: blocker returns on re-open until override/expiry.
                    try {
                        FocusBlockerService.show(ctx, "limit", mapOf(
                            "package" to pkg, "label" to label,
                            "used" to used, "limit" to limit))
                    } catch (e: Exception) { }
                }
            }
        }

        // YouTube Shorts extra warning (accessibility-detected minutes)
        val shorts = prefs.getInt("shortsMinutes:$today", 0)
        val shortsKey = "shortsWarn:$today"
        if (shorts >= 15 && !prefs.getBoolean(shortsKey, false)) {
            prefs.edit().putBoolean(shortsKey, true).apply()
            Admin.notify(
                ctx, "Markbook — Shorts check",
                "$shorts min of YouTube Shorts today. Swap the next 10 for a German A1 video?"
            )
            ReportQueue.enqueue(ctx, "shorts-warning", "YouTube Shorts $shorts min today", true,
                JSONObject().put("shortsMinutes", shorts))
        }

        // Waste threshold (total)
        val waste = apps.filter { it.verdict == "waste" }.sumOf { it.minutes }
        listOf(60, 120).forEach { threshold ->
            val key = "waste$threshold:$today"
            if (waste >= threshold && !prefs.getBoolean(key, false)) {
                prefs.edit().putBoolean(key, true).apply()
                Admin.notify(
                    ctx, "Markbook honesty check",
                    "$waste min on time-wasting apps today. One LinkedIn article or German session flips the day.",
                    important = true
                )
                ReportQueue.enqueue(
                    ctx, "waste-threshold", "Waste apps reached $waste min today", true,
                    JSONObject().put("wasteMinutes", waste).put("threshold", threshold)
                )
            }
        }

        // Encouragement for useful apps
        Budgets.useful.forEach { (pkg, label) ->
            val used = byPkg[pkg]?.minutes ?: 0
            listOf(10, 20, 30).forEach { milestone ->
                val key = "useful:$pkg:$milestone:$today"
                if (used >= milestone && !prefs.getBoolean(key, false)) {
                    prefs.edit().putBoolean(key, true).apply()
                    Admin.notify(
                        ctx, "Markbook — good lane ✓",
                        "$label $used min today. That's career/learning time. +${milestone / 2} XP reported to laptop."
                    )
                    ReportQueue.enqueue(
                        ctx, "useful-app",
                        "$label used $used min today (+${milestone / 2} XP)", false,
                        JSONObject().put("package", pkg).put("minutes", used)
                            .put("xp", milestone / 2)
                    )
                }
            }
        }
    }
}

/**
 * Sees which app is in front (package + window title text for Shorts
 * detection). Never reads screen content (canRetrieveWindowContent=false).
 * While laptop-locked, redirects back to the lock screen except emergency
 * dialer and Android Settings (admin removal stays possible — honest limit).
 */
class MarkbookAccessibilityService : AccessibilityService() {
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString() ?: return
        if (pkg == packageName) return
        val prefs = Prefs.prefs(this)
        val name = try {
            packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
        } catch (e: Exception) { pkg }
        val titleText = (event.text?.joinToString(" ") ?: "") + " " +
            (event.contentDescription?.toString() ?: "")
        val isShorts = pkg == "com.google.android.youtube" &&
            titleText.contains("shorts", ignoreCase = true)

        // Shorts minute accumulation from foreground segments.
        val now = System.currentTimeMillis()
        val prevPkg = prefs.getString("currentPkg", "") ?: ""
        val prevSince = prefs.getLong("currentAppSince", now)
        val prevShorts = prefs.getBoolean("currentShorts", false)
        if (prevShorts && prevPkg == "com.google.android.youtube" && now > prevSince) {
            val msKey = "shortsMs:${Prefs.todayKey()}"
            val totalMs = prefs.getLong(msKey, 0L) + (now - prevSince)
            prefs.edit().putLong(msKey, totalMs)
                .putInt("shortsMinutes:${Prefs.todayKey()}", (totalMs / 60000).toInt()).apply()
        }

        prefs.edit()
            .putString("currentApp", name)
            .putString("currentPkg", pkg)
            .putBoolean("currentShorts", isShorts)
            .putLong("currentAppSince", now)
            .apply()

        // Immediate report on waste/useful app switch, throttled to 15 min per app.
        val verdict = Usage.classify(pkg, name)
        if (verdict == "waste" || Budgets.useful.containsKey(pkg)) {
            val lastKey = "appReport:$pkg"
            if (now - prefs.getLong(lastKey, 0L) > 15 * 60_000L) {
                prefs.edit().putLong(lastKey, now).apply()
                ReportQueue.enqueue(
                    this, "current-app",
                    "Phone now: $name (${if (isShorts) "YouTube Shorts" else verdict})",
                    false, JSONObject().put("package", pkg).put("verdict", verdict)
                        .put("shorts", isShorts)
                )
            }
        }

        // Limit blocker on re-open (cooldown enforcement), throttled.
        val lastLimitCheck = prefs.getLong("lastLimitCheck", 0L)
        if (now - lastLimitCheck > 60_000L) {
            prefs.edit().putLong("lastLimitCheck", now).apply()
            thread { try { Limits.check(applicationContext) } catch (e: Exception) { } }
        }

        // Laptop lock redirect.
        if (LockManager.isLocked(this)) {
            val allowed = pkg == "com.android.settings" ||
                pkg.contains("dialer") || pkg.contains("emergency") ||
                pkg == "com.android.systemui" || pkg == "com.google.android.dialer"
            if (!allowed) {
                try {
                    startActivity(Intent(this, LockActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
                } catch (e: Exception) { }
                val dpm = Admin.dpm(this)
                if (dpm.isAdminActive(Admin.adminComponent(this))) {
                    try { dpm.lockNow() } catch (e: Exception) { }
                }
            }
        }
    }
    override fun onInterrupt() { }
}

/** Optional: counts notifications per day. Does not store notification text. */
class MarkbookNotificationListener : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn?.packageName == packageName) return
        val prefs = Prefs.prefs(this)
        val today = Prefs.todayKey()
        if (prefs.getString("notifDate", "") != today) {
            prefs.edit().putString("notifDate", today).putInt("notifCount", 0).apply()
        }
        prefs.edit().putInt("notifCount", prefs.getInt("notifCount", 0) + 1).apply()
    }
}

/** Optional device admin: lock screen for laptop-unlock focus enforcement. */
class MarkbookDeviceAdmin : DeviceAdminReceiver()

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == Intent.ACTION_BOOT_COMPLETED) {
            try { TrackingService.start(context) } catch (e: Exception) { }
            ReportQueue.enqueue(context, "boot", "Phone rebooted — Markbook tracking restarted", false)
            if (LockManager.isLocked(context)) {
                try {
                    context.startActivity(Intent(context, LockActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } catch (e: Exception) { }
            }
        }
    }
}

/**
 * Overlay: focus blocker, app-limit blocker (with useful alternatives),
 * and persistent laptop-lock screen layer.
 */
class FocusBlockerService : Service() {
    private var view: View? = null
    private var handler: Handler? = null
    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        fun show(ctx: Context, mode: String, extras: Map<String, Any> = emptyMap()) {
            try {
                val i = Intent(ctx, FocusBlockerService::class.java).putExtra("mode", mode)
                extras.forEach { (k, v) ->
                    when (v) {
                        is Int -> i.putExtra(k, v)
                        is String -> i.putExtra(k, v)
                    }
                }
                if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
            } catch (e: Exception) { }
        }
        fun hide(ctx: Context) {
            try { ctx.stopService(Intent(ctx, FocusBlockerService::class.java)) } catch (e: Exception) { }
        }
    }

    private fun goForeground() {
        val channelId = "markbook_focus"
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(channelId, "Markbook focus", NotificationManager.IMPORTANCE_LOW))
        val notif = Notification.Builder(this, channelId)
            .setContentTitle("Markbook focus")
            .setContentText("Focus screen is on")
            .setSmallIcon(android.R.drawable.ic_menu_compass)
            .setOngoing(true).build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(2, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else startForeground(2, notif)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try { goForeground() } catch (e: Exception) { }
        if (intent?.action == "stop") { stopSelf(); return START_NOT_STICKY }
        if (!Settings.canDrawOverlays(this)) { stopSelf(); return START_NOT_STICKY }
        val mode = intent?.getStringExtra("mode") ?: "focus"
        val wm = getSystemService(WindowManager::class.java)
        view?.let { try { wm.removeView(it) } catch (e: Exception) { } }
        view = null

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(64, 64, 64, 64)
            setBackgroundColor(Color.parseColor("#F20B101D"))
        }
        fun title(text: String) = TextView(this).apply {
            this.text = text; textSize = 26f; gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#F1F5F9"))
            setTypeface(typeface, android.graphics.Typeface.BOLD)
        }
        fun body(text: String) = TextView(this).apply {
            this.text = text; textSize = 16f; gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#CBD5E1"))
            setPadding(0, 24, 0, 32)
        }
        fun actionBtn(label: String, primary: Boolean = false, action: () -> Unit) =
            Button(this).apply {
                text = label; textSize = 16f; minHeight = 140
                setTextColor(Color.parseColor(if (primary) "#0B101D" else "#F1F5F9"))
                background = android.graphics.drawable.GradientDrawable().apply {
                    setColor(Color.parseColor(if (primary) "#B7F04A" else "#1B2438"))
                    cornerRadius = 36f
                }
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = 24 }
                setOnClickListener { action() }
            }
        fun openUrl(url: String) {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (e: Exception) { }
            stopSelf()
        }
        fun openAppOrUrl(pkg: String, url: String) {
            val launch = packageManager.getLaunchIntentForPackage(pkg)
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                try { startActivity(launch) } catch (e: Exception) { openUrl(url) }
                stopSelf()
            } else openUrl(url)
        }
        fun goHome() {
            try {
                startActivity(Intent(Intent.ACTION_MAIN).apply {
                    addCategory(Intent.CATEGORY_HOME)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                })
            } catch (e: Exception) { }
            stopSelf()
        }

        when (mode) {
            "lock" -> {
                val mins = LockManager.minutesLeft(this)
                root.addView(title("Focus lock"))
                root.addView(body(
                    "Unlock from your laptop Markbook.\n" +
                    "Ends by itself in $mins min.\nEmergency calls always work."
                ))
                root.addView(actionBtn("Enter laptop code", primary = true) {
                    try {
                        startActivity(Intent(this, LockActivity::class.java)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
                    } catch (e: Exception) { }
                })
                root.addView(actionBtn("Emergency call") {
                    try {
                        startActivity(Intent(Intent.ACTION_DIAL)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    } catch (e: Exception) { }
                })
                // Refresh countdown / auto-dismiss on unlock or expiry.
                handler = Handler(Looper.getMainLooper())
                val tick = object : Runnable {
                    override fun run() {
                        if (!LockManager.isLocked(this@FocusBlockerService)) { stopSelf(); return }
                        handler?.postDelayed(this, 10_000L)
                    }
                }
                handler?.postDelayed(tick, 10_000L)
            }
            "limit" -> {
                val pkg = intent?.getStringExtra("package") ?: ""
                val label = intent?.getStringExtra("label") ?: "This app"
                val used = intent?.getIntExtra("used", 0) ?: 0
                val limit = intent?.getIntExtra("limit", 0) ?: 0
                root.addView(title("$label limit reached"))
                root.addView(body(
                    "$used of $limit min today.\nUse this time for something that pays you back:"
                ))
                root.addView(actionBtn("Open LinkedIn instead", primary = true) {
                    ReportQueue.enqueue(this, "limit-redirect", "$label limit → opened LinkedIn", false)
                    openAppOrUrl("com.linkedin.android", "https://www.linkedin.com/feed/")
                })
                root.addView(actionBtn("German words (Duolingo)") {
                    ReportQueue.enqueue(this, "limit-redirect", "$label limit → German/Duolingo", false)
                    openAppOrUrl("com.duolingo", "https://www.duolingo.com")
                })
                root.addView(actionBtn("Coding (GitHub)") {
                    ReportQueue.enqueue(this, "limit-redirect", "$label limit → GitHub", false)
                    openAppOrUrl("com.github.android", "https://github.com/alithecoder-hue")
                })
                root.addView(actionBtn("Coursera course") {
                    ReportQueue.enqueue(this, "limit-redirect", "$label limit → Coursera", false)
                    openAppOrUrl("org.coursera.android", "https://www.coursera.org")
                })
                root.addView(actionBtn("Close $label") { goHome() })
                root.addView(actionBtn("5 more minutes") {
                    Budgets.grantOverride(this, pkg, 5)
                    stopSelf()
                })
            }
            else -> {
                val mins = intent?.getIntExtra("minutes", 25) ?: 25
                root.addView(title("Focus time — $mins min"))
                root.addView(body("Back to work, Ali. Future you says thanks."))
                root.addView(actionBtn("Open LinkedIn instead", primary = true) {
                    openAppOrUrl("com.linkedin.android", "https://www.linkedin.com/feed/")
                })
                root.addView(actionBtn("German words") {
                    openAppOrUrl("com.duolingo", "https://www.duolingo.com")
                })
                root.addView(actionBtn("Close blocker") { stopSelf() })
            }
        }

        val type = if (Build.VERSION.SDK_INT >= 26)
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        )
        try { wm.addView(root, lp); view = root } catch (e: Exception) { stopSelf() }
        return START_STICKY
    }

    override fun onDestroy() {
        handler?.removeCallbacksAndMessages(null)
        view?.let {
            try { getSystemService(WindowManager::class.java).removeView(it) }
            catch (e: Exception) { }
        }
        view = null
        super.onDestroy()
    }
}

/** Exact-alarm receiver: focus-end / reminder notification. */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        Admin.notify(context, "Markbook", intent?.getStringExtra("msg") ?: "Focus session finished")
    }
}
