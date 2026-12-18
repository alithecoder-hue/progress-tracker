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
        try { return onStartCommandInner(intent, flags, startId) }
        catch (e: Exception) { return START_STICKY }
    }
    private fun onStartCommandInner(intent: Intent?, flags: Int, startId: Int): Int {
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
                            Watchers.morningAndWeekly(ctx)
                        }
                        if (tick % 90 == 0) { // every ~15 min
                            Usage.syncToLaptop(ctx)
                        }
                    } catch (e: Exception) { }
                    tick++
                    // Battery-safe: slower tick when battery low & unplugged.
                    val (lvl, charging) = Battery.level(applicationContext)
                    val sleepMs = if (lvl != null && lvl < 20 && !charging) 30_000L else 10_000L
                    try { Thread.sleep(sleepMs) } catch (e: InterruptedException) { break }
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

    fun morningAndWeekly(ctx: Context) {
        val prefs = Prefs.prefs(ctx); val today = Prefs.todayKey()
        val cal = java.util.Calendar.getInstance()
        val hour = cal.get(java.util.Calendar.HOUR_OF_DAY)
        if (hour == 9 && prefs.getString("morningPlan", "") != today) {
            prefs.edit().putString("morningPlan", today).apply()
            val day = ((System.currentTimeMillis() - 1797552000000L) / 86400000L).toInt() + 1
            Admin.notify(ctx, "Morning plan, Ali",
                "Coursera Day $day/182: 1-hour session first. Then YouTube, German 20 min, coding. One win before phone scrolling.", true)
        }
        if (cal.get(java.util.Calendar.DAY_OF_WEEK) == java.util.Calendar.SUNDAY && hour == 20 &&
            prefs.getString("weeklyReport", "") != today) {
            prefs.edit().putString("weeklyReport", today).apply()
            Admin.notify(ctx, "Weekly report card",
                "Sunday review is ready in Markbook: streak, Coursera hours, GitHub, LinkedIn, waste time. 5 minutes, honest numbers.", true)
        }
    }
}

/**
 * App limits + encouragement.
 * Budgets: Instagram 20m, Facebook 15m, YouTube 60m (Shorts warning),
 * TikTok 10m by default; configurable in Phone section (steppers).
 * 80% warning, 100% overlay blocker, useful alternatives only — no override on phone.
 * Useful apps earn encouragement + XP report to laptop.
 * Honest limit: accessibility/overlay based, not Device Owner.
 */
object Limits {
    /** Pure block decision (unit-testable): block only at/over limit, never on override/no-limit. */
    fun shouldBlock(usedMinutes: Int, limitMinutes: Int): Boolean =
        limitMinutes > 0 && usedMinutes >= limitMinutes

    private val instantExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()
    @Volatile private var lastInstantPkg = ""
    @Volatile private var lastInstantAt = 0L

    /**
     * INSTANT block check, called the moment a limited app comes to the
     * foreground (accessibility window event) — target well under 1s:
     * cached limit -> fresh UsageStats for that one package -> overlay now.
     * No 60s throttle, no 30s usage cache. Deduped only against the same
     * package re-firing within 800ms (window-event bursts), never delayed.
     * Returns true if a block was shown.
     */
    fun checkForegroundNow(ctx: Context, pkg: String, isShorts: Boolean = false): Boolean {
        if (!Budgets.defaults.containsKey(pkg)) return false
        // Sleep protection: waste apps blocked 23:30–05:00.
        val cal = java.util.Calendar.getInstance()
        val mins = cal.get(java.util.Calendar.HOUR_OF_DAY) * 60 + cal.get(java.util.Calendar.MINUTE)
        if ((mins >= 23 * 60 + 30 || mins < 5 * 60) && Budgets.limit(ctx, pkg) > 0) {
            val label = Budgets.defaults[pkg]?.first ?: pkg
            if (Settings.canDrawOverlays(ctx)) FocusBlockerService.show(ctx, "limit",
                mapOf("package" to pkg, "label" to "$label · sleep protection", "used" to 0, "limit" to 0))
            return true
        }
        val now = System.currentTimeMillis()
        if (pkg == lastInstantPkg && now - lastInstantAt < 800L) return false
        lastInstantPkg = pkg; lastInstantAt = now
        instantExecutor.execute {
            try { checkForegroundBlocking(ctx.applicationContext, pkg, isShorts) }
            catch (e: Exception) { }
        }
        return true
    }

    private fun checkForegroundBlocking(ctx: Context, pkg: String, isShorts: Boolean) {
        if (!Admin.usageGranted(ctx)) return
        val limit = Budgets.limit(ctx, pkg)
        val used = Usage.minutesForFresh(ctx, pkg)
        val label = Budgets.defaults[pkg]?.first ?: pkg
        // Shorts: instant warning the moment Shorts opens past 15 mins today.
        if (isShorts) {
            val prefs = Prefs.prefs(ctx)
            val shorts = prefs.getInt("shortsMinutes:${Prefs.todayKey()}", 0)
            val key = "shortsWarn:${Prefs.todayKey()}"
            if (shorts >= 15 && !prefs.getBoolean(key, false)) {
                prefs.edit().putBoolean(key, true).apply()
                Admin.notify(ctx, "Markbook — Shorts check",
                    "${Fmt.dur(shorts)} of YouTube Shorts today. Swap the next 10 mins for a German A1 video?")
                ReportQueue.enqueue(ctx, "shorts-warning",
                    "YouTube Shorts ${Fmt.dur(shorts)} today (instant)", true,
                    JSONObject().put("shortsMinutes", shorts))
            }
        }
        if (!shouldBlock(used, limit)) return // under limit: never false-block
        val prefs = Prefs.prefs(ctx)
        val hitKey = "limitHit:$pkg:${Prefs.todayKey()}"
        if (!prefs.getBoolean(hitKey, false)) {
            prefs.edit().putBoolean(hitKey, true).apply()
            ReportQueue.enqueue(ctx, "limit-hit",
                "$label daily limit hit: ${Fmt.dur(used)} of ${Fmt.dur(limit)} (instant block)", true,
                JSONObject().put("package", pkg).put("used", used).put("limit", limit))
        }
        // Re-verify still foreground: queued stale checks must not block another app.
        if (Prefs.prefs(ctx).getString("currentPkg", "") != pkg) return
        if (Settings.canDrawOverlays(ctx)) {
            FocusBlockerService.show(ctx, "limit", mapOf(
                "package" to pkg, "label" to label, "used" to used, "limit" to limit))
        }
    }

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
                    "$label: ${Fmt.dur(used)} of ${Fmt.dur(limit)} used. Wrap up — LinkedIn or German instead?"
                )
                ReportQueue.enqueue(
                    ctx, "limit-warning", "$label at ${Fmt.dur(used)} of ${Fmt.dur(limit)} (80%)", false,
                    JSONObject().put("package", pkg).put("used", used).put("limit", limit)
                )
            }
            if (used >= limit) {
                if (!prefs.getBoolean(hitKey, false)) {
                    prefs.edit().putBoolean(hitKey, true).apply()
                    ReportQueue.enqueue(
                        ctx, "limit-hit", "$label daily limit hit: ${Fmt.dur(used)} of ${Fmt.dur(limit)}", true,
                        JSONObject().put("package", pkg).put("used", used).put("limit", limit)
                    )
                }
                if (currentPkg == pkg && Settings.canDrawOverlays(ctx)) {
                    // Blocker returns instantly on every re-open; no phone override.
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
                "${Fmt.dur(shorts)} of YouTube Shorts today. Swap the next 10 mins for a German A1 video?"
            )
            ReportQueue.enqueue(ctx, "shorts-warning", "YouTube Shorts ${Fmt.dur(shorts)} today", true,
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
                    "${Fmt.dur(waste)} on time-wasting apps today. One LinkedIn article or German session flips the day.",
                    important = true
                )
                ReportQueue.enqueue(
                    ctx, "waste-threshold", "Waste apps reached ${Fmt.dur(waste)} today", true,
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
                        "$label ${Fmt.dur(used)} today. That's career/learning time. +${milestone / 2} XP reported to laptop."
                    )
                    ReportQueue.enqueue(
                        ctx, "useful-app",
                        "$label used ${Fmt.dur(used)} today (+${milestone / 2} XP)", false,
                        JSONObject().put("package", pkg).put("minutes", used)
                            .put("xp", milestone / 2)
                    )
                }
            }
        }
    }
}


/**
 * Phone website/work detection. Honest Android limits: accessibility gives
 * foreground package + window title (page title in browsers); full URL/page
 * content is NOT read (canRetrieveWindowContent=false, no snooping, no
 * passwords). Work is classified from title/app like the laptop classifier.
 */
object SiteDetector {
    val browsers = setOf(
        "com.android.chrome", "org.mozilla.firefox", "com.brave.browser",
        "com.microsoft.emmx", "com.opera.browser", "com.sec.android.app.sbrowser",
        "com.duckduckgo.mobile.android"
    )
    // keyword -> (site label, work label, verdict, matching task title, auto-complete minutes)
    private val rules = listOf(
        Rule(listOf("coursera"), "Coursera", "Coursera lesson", "learning", "Coursera course session", 25),
        Rule(listOf("studio.youtube", "youtube studio", "channel dashboard", "channel analytics"), "YouTube Studio", "Channel management", "productive", "YouTube video", 15),
        Rule(listOf("github"), "GitHub", "Coding / GitHub", "learning", "GitHub push + README update", 15),
        Rule(listOf("linkedin"), "LinkedIn", "LinkedIn / career", "productive", "One LinkedIn/GitHub small action", 10),
        Rule(listOf("duolingo"), "Duolingo", "German practice", "learning", "German 20 min", 15),
        Rule(listOf("german a1", "deutsch lernen", "german course"), "German course", "German learning", "learning", "German 20 min", 20),
        Rule(listOf("leetcode", "codeforces", "hackerrank"), "Coding practice", "Coding practice", "learning", "Coding practice 45 min", 25),
        Rule(listOf("stackoverflow", "developer.mozilla", "mdn"), "Dev docs", "Coding research", "learning", "Coding practice 45 min", 20),
        Rule(listOf("chess.com", "lichess"), "Chess", "Chess game", "learning", "Chess game", 10),
        Rule(listOf("instagram", "facebook", "tiktok", "snapchat", "reddit"), "Social", "Social scrolling", "waste", null, 0),
        // Shorts are waste and never count toward the random-video task.
        Rule(listOf("youtube shorts", "shorts"), "YouTube Shorts", "Shorts scrolling", "waste", null, 0),
        // Long-form YouTube 15+ mins auto-completes the daily random video.
        Rule(listOf("youtube"), "YouTube", "Random video watching", "learning", "Random video (15-30 min)", 15)
    )
    data class Rule(val keys: List<String>, val site: String, val work: String,
                    val verdict: String, val task: String?, val autoMins: Int)
    data class Hit(val site: String, val work: String, val verdict: String,
                   val task: String?, val autoMins: Int, val isBrowser: Boolean)

    fun classify(pkg: String, title: String, appName: String): Hit? {
        val hay = (pkg + " " + title + " " + appName).lowercase()
        val rule = rules.firstOrNull { r -> r.keys.any { hay.contains(it) } } ?: return null
        return Hit(rule.site, rule.work, rule.verdict, rule.task, rule.autoMins, pkg in browsers)
    }

    /** Finalise previous site segment, start new one, report + auto-complete. */
    fun onForeground(ctx: Context, pkg: String, title: String, appName: String) {
        val prefs = Prefs.prefs(ctx)
        val now = System.currentTimeMillis()
        val prevSite = prefs.getString("currentSite", "") ?: ""
        val prevSince = prefs.getLong("currentSiteSince", now)
        val hitEarly = classify(pkg, title, appName)
        if (prevSite.isNotEmpty() && now > prevSince && hitEarly?.site != prevSite) {
            val mins = ((now - prevSince) / 60000).toInt()
            if (mins >= 1) {
                val key = "siteMins:${Prefs.todayKey()}:$prevSite"
                val total = prefs.getInt(key, 0) + mins
                prefs.edit().putInt(key, total).apply()
                val prevWork = prefs.getString("currentWork", prevSite) ?: prevSite
                val prevVerdict = prefs.getString("currentSiteVerdict", "neutral") ?: "neutral"
                val prevTask = prefs.getString("currentSiteTask", "") ?: ""
                val prevAuto = prefs.getInt("currentSiteAutoMins", 0)
                ReportQueue.enqueue(ctx, "website-activity",
                    "Phone: $prevWork on $prevSite — ${Fmt.dur(mins)} ($prevVerdict), ${Fmt.dur(total)} today",
                    false, JSONObject().put("site", prevSite).put("work", prevWork)
                        .put("verdict", prevVerdict).put("minutes", mins).put("totalToday", total))
                // Auto-complete matching task once threshold reached (idempotent opId).
                if (prevTask.isNotEmpty() && prevAuto > 0 && total >= prevAuto) {
                    val doneKey = "siteAutoDone:${Prefs.todayKey()}:$prevSite"
                    if (!prefs.getBoolean(doneKey, false)) {
                        thread {
                            try {
                                val r = Api.post(ctx, "/api/complete", JSONObject()
                                    .put("title", prevTask)
                                    .put("opId", "phone-site-${Prefs.todayKey()}-$prevSite")
                                    .put("via", "phone-website-detection"))
                                // Mark done only on success; offline retries next segment.
                                if (r != null && r.optBoolean("ok", false))
                                    prefs.edit().putBoolean(doneKey, true).apply()
                            } catch (e: Exception) { }
                        }
                    }
                }
            }
        }
        val hit = classify(pkg, title, appName)
        // Same site: keep the segment clock running (window events inside
        // one site must not truncate minutes to zero).
        val sameSite = hit != null && hit.site == prevSite
        prefs.edit()
            .putString("currentSite", hit?.site ?: "")
            .putString("currentWork", hit?.work ?: "")
            .putString("currentSiteVerdict", hit?.verdict ?: "")
            .putString("currentSiteTask", hit?.task ?: "")
            .putInt("currentSiteAutoMins", hit?.autoMins ?: 0)
            .putLong("currentSiteSince", if (sameSite) prevSince else now)
            .apply()
        if (hit != null && hit.site != prevSite) {
            ReportQueue.enqueue(ctx, "website-opened",
                "Phone opened ${hit.site}: ${hit.work} (${hit.verdict})", false,
                JSONObject().put("site", hit.site).put("work", hit.work)
                    .put("verdict", hit.verdict).put("browser", hit.isBrowser))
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
    private val pollHandler = Handler(Looper.getMainLooper())
    private var pollRunnable: Runnable? = null

    private fun startLimitPoll(pkg: String, isShorts: Boolean) {
        stopLimitPoll()
        val r = object : Runnable {
            override fun run() {
                // Stop if user left the limited app.
                val current = Prefs.prefs(this@MarkbookAccessibilityService)
                    .getString("currentPkg", "")
                if (current != pkg) return
                Limits.checkForegroundNow(applicationContext, pkg, isShorts)
                pollHandler.postDelayed(this, 3_000L)
            }
        }
        pollRunnable = r
        pollHandler.postDelayed(r, 3_000L)
    }

    private fun stopLimitPoll() {
        pollRunnable?.let { pollHandler.removeCallbacks(it) }
        pollRunnable = null
    }

    override fun onDestroy() { stopLimitPoll(); super.onDestroy() }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString() ?: return
        if (pkg == packageName) return
        // Keyboard/systemui windows are not real foreground switches.
        if (pkg == "com.android.systemui" || pkg.contains("inputmethod") ||
            pkg.contains("keyboard")) return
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

        // Only restart the foreground segment clock on a real app/Shorts
        // switch — internal window events inside the same app must not
        // reset it, or instant usage would under-count mid-session.
        val segmentStart = if (prevPkg == pkg && prevShorts == isShorts) prevSince else now
        prefs.edit()
            .putString("currentApp", name)
            .putString("currentPkg", pkg)
            .putBoolean("currentShorts", isShorts)
            .putLong("currentAppSince", segmentStart)
            .apply()

        SiteDetector.onForeground(applicationContext, pkg, titleText, name)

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

        // INSTANT limit block: check right now on foreground open/re-open,
        // not minutes later. Then a light 3s poll ONLY while a limited app
        // stays in front (catches crossing the limit mid-session); the poll
        // stops the moment any other app comes forward — no battery drain.
        Limits.checkForegroundNow(applicationContext, pkg, isShorts)
        if (Budgets.defaults.containsKey(pkg)) startLimitPoll(pkg, isShorts)
        else {
            stopLimitPoll()
            // Leaving a limited app: take the limit overlay down.
            if (FocusBlockerService.showingMode == "limit" &&
                !LockManager.isLocked(this)) FocusBlockerService.hide(applicationContext)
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
        @Volatile var showingMode: String = ""
        @Volatile var showingPkg: String = ""
        fun show(ctx: Context, mode: String, extras: Map<String, Any> = emptyMap()) {
            val pkg = extras["package"] as? String ?: ""
            if (mode == "limit" && showingMode == "limit" && showingPkg == pkg) return
            showingMode = mode; showingPkg = pkg
            try {
                val i = Intent(ctx, FocusBlockerService::class.java).putExtra("mode", mode)
                extras.forEach { (k, v) ->
                    when (v) {
                        is Int -> i.putExtra(k, v)
                        is String -> i.putExtra(k, v)
                    }
                }
                if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
            } catch (e: Exception) { showingMode = ""; showingPkg = "" }
        }
        fun hide(ctx: Context) {
            showingMode = ""; showingPkg = ""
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
                    "Ends by itself in ${Fmt.dur(mins)}.\nEmergency calls always work."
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
                    if (limit <= 0) "Sleep protection is on (11:30 PM – 5:00 AM).\nRest now — tomorrow starts fresh."
                    else "${Fmt.dur(used)} of ${Fmt.dur(limit)} today.\nUse this time for something that pays you back:"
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
                root.addView(body("Limits can only be changed on your laptop Markbook."))
            }
            else -> {
                val mins = intent?.getIntExtra("minutes", 25) ?: 25
                root.addView(title("Focus time — ${Fmt.dur(mins)}"))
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
        showingMode = ""; showingPkg = ""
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
