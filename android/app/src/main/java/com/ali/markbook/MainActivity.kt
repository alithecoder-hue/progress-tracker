package com.ali.markbook

import android.app.Activity
import android.app.AlertDialog
import android.app.AppOpsManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import kotlin.concurrent.thread

class MainActivity : Activity() {
    private val bg = Color.parseColor("#0B1220")
    private val card = Color.parseColor("#111C30")
    private val ink = Color.parseColor("#F1F5F9")
    private val muted = Color.parseColor("#94A3B8")
    private val accent = Color.parseColor("#84CC16")
    private val red = Color.parseColor("#F87171")

    private lateinit var content: LinearLayout
    private var summary: JSONObject? = null
    private var tab = "dashboard"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 7)
        }
        try { TrackingService.start(this) } catch (e: Exception) { }

        // Edge-to-edge safe: keep content clear of status/navigation bars & cutouts
        window.setDecorFitsSystemWindows(false)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(bg)
            setOnApplyWindowInsetsListener { v, insets ->
                val bars = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                insets
            }
        }
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(18), dp(16), dp(18), dp(8))
        }
        header.addView(tv("Markbook", 26f, ink, true).apply {
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        header.addView(btn("Sync") { syncAll() })
        root.addView(header)

        val scroll = ScrollView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(8), dp(16), dp(24))
        }
        scroll.addView(content)
        root.addView(scroll)

        val nav = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.parseColor("#0F172A"))
            setPadding(dp(6), dp(4), dp(6), dp(6))
        }
        listOf("dashboard" to "Home", "tasks" to "Tasks", "phone" to "Phone", "settings" to "Setup")
            .forEach { (key, label) ->
                nav.addView(Button(this).apply {
                    text = label
                    textSize = 14f
                    minHeight = dp(52)
                    setPadding(dp(4), dp(10), dp(4), dp(10))
                    setTextColor(if (key == tab) accent else muted)
                    background = null
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                    setOnClickListener { tab = key; render(); recreateNav(nav) }
                })
            }
        root.addView(nav)
        setContentView(root)
        render()
        syncAll()
    }

    private fun recreateNav(nav: LinearLayout) {
        val labels = listOf("dashboard", "tasks", "phone", "settings")
        for (i in 0 until nav.childCount) {
            (nav.getChildAt(i) as? Button)?.setTextColor(
                if (labels.getOrNull(i) == tab) accent else muted)
        }
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun tv(text: String, size: Float = 15f, color: Int = ink, bold: Boolean = false) =
        TextView(this).apply {
            this.text = text; textSize = size; setTextColor(color)
            includeFontPadding = true
            setSingleLine(false)
            if (bold) setTypeface(typeface, Typeface.BOLD)
            setLineSpacing(0f, 1.25f)
        }

    private fun cardBox(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable().apply {
            setColor(card); cornerRadius = dp(16).toFloat()
            setStroke(1, Color.parseColor("#1E293B"))
        }
        setPadding(dp(16), dp(14), dp(16), dp(14))
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(12) }
    }

    private fun btn(label: String, action: () -> Unit) = Button(this).apply {
        text = label
        setTextColor(Color.parseColor("#0B1220"))
        background = GradientDrawable().apply {
            setColor(accent); cornerRadius = dp(12).toFloat()
        }
        textSize = 15f
        minHeight = dp(48)
        setPadding(dp(16), dp(10), dp(16), dp(10))
        setOnClickListener { action() }
    }

    private fun ghostBtn(label: String, action: () -> Unit) = Button(this).apply {
        text = label
        setTextColor(ink)
        background = GradientDrawable().apply {
            setColor(Color.parseColor("#1E293B")); cornerRadius = dp(12).toFloat()
        }
        textSize = 15f
        minHeight = dp(48)
        setPadding(dp(16), dp(10), dp(16), dp(10))
        setOnClickListener { action() }
    }

    private fun row(vararg views: View) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        views.forEach { addView(it) }
    }

    private fun spacer(h: Int = 8) = View(this).apply {
        layoutParams = LinearLayout.LayoutParams(1, dp(h))
    }

    private fun toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_LONG).show()

    private fun syncAll() {
        thread {
            val s = Api.get(this, "/api/summary")
            val phoneOk = try { Usage.syncToLaptop(this) } catch (e: Exception) { false }
            runOnUiThread {
                if (s != null && s.optBoolean("ok", false)) {
                    summary = s
                    toast(if (phoneOk) "Synced with laptop ✓" else "Laptop reached; phone summary not accepted yet")
                } else {
                    toast("Laptop not reachable — check Tailscale + Markbook running (${Prefs.base(this)})")
                }
                render()
            }
        }
    }

    private fun render() {
        content.removeAllViews()
        when (tab) {
            "tasks" -> renderTasks()
            "phone" -> renderPhone()
            "settings" -> renderSettings()
            else -> renderDashboard()
        }
    }

    private fun renderDashboard() {
        val s = summary
        val urgent = s?.optJSONArray("urgent")
        if (urgent != null && urgent.length() > 0) {
            val u = urgent.optJSONObject(0)
            content.addView(cardBox().apply {
                addView(tv("⚠ IMPORTANT", 12f, red, true))
                addView(tv(u.optString("title"), 19f, ink, true))
                addView(tv("Due ${u.optString("due")} · ${u.optString("level")}", 14f, muted))
            })
        }
        val daily = s?.optJSONObject("daily")
        val done = daily?.optInt("done", 0) ?: 0
        val total = daily?.optInt("total", 0) ?: 0
        content.addView(cardBox().apply {
            addView(tv("Today", 13f, muted, true))
            addView(tv(
                if (s == null) "Not synced yet — tap Sync" else "$done / $total tasks done",
                24f, ink, true))
            addView(tv(
                "Momentum ${s?.optInt("momentum", 0) ?: 0} · Streak ${s?.optInt("streak", 0) ?: 0} days · " +
                "Focus ${s?.optInt("focusMinutesToday", 0) ?: 0} min · Points ${s?.optInt("totalPoints", 0) ?: 0}",
                14f, muted))
            val now = s?.optJSONObject("now")
            if (now != null) addView(tv(
                "Laptop now: ${now.optString("app")} — ${now.optString("category")} (${now.optString("verdict")})",
                14f, accent))
        })

        val weekly = s?.optJSONObject("weeklyReport")
        val days = weekly?.optJSONArray("days")
        content.addView(cardBox().apply {
            addView(tv("Last 7 days — tasks done", 15f, ink, true))
            val chart = BarChartView(this@MainActivity).apply {
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(170))
            }
            val vals = mutableListOf<Float>(); val labs = mutableListOf<String>()
            if (days != null) for (i in 0 until days.length()) {
                val d = days.optJSONObject(i)
                vals.add(d.optInt("done", 0).toFloat())
                labs.add(d.optString("date").takeLast(2))
            }
            chart.setData(vals, labs)
            addView(chart)
            addView(tv("Consistency heat map", 15f, ink, true))
            val heat = HeatMapView(this@MainActivity).apply {
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(150))
            }
            val ratios = mutableListOf<Float>()
            if (days != null) for (i in 0 until days.length()) {
                ratios.add(days.optJSONObject(i).optDouble("ratio", 0.0).toFloat())
            }
            heat.ratios = ratios
            addView(heat)
        })

        val (apps, totalMin, unlocks) = Usage.today(this)
        val learning = apps.filter { it.verdict == "learning" || it.verdict == "productive" }.sumOf { it.minutes }
        val waste = apps.filter { it.verdict == "waste" }.sumOf { it.minutes }
        content.addView(cardBox().apply {
            addView(tv("Phone today", 15f, ink, true))
            addView(tv(
                if (!Usage.hasAccess(this@MainActivity))
                    "Grant Usage Access in Setup so Markbook can track phone apps."
                else "Screen ${totalMin / 60}h ${totalMin % 60}m · Unlocks $unlocks · " +
                     "Learning ${learning}m · Waste ${waste}m",
                15f, muted))
            apps.take(5).forEach { a ->
                addView(tv("• ${a.name} — ${a.minutes}m (${a.verdict})", 14f, ink))
            }
        })

        content.addView(cardBox().apply {
            addView(tv("One-line journal", 15f, ink, true))
            val input = EditText(this@MainActivity).apply {
                hint = s?.optString("journalToday")?.ifBlank { "Today I…" } ?: "Today I…"
                setTextColor(ink); setHintTextColor(muted)
            }
            addView(input)
            addView(btn("Save journal to laptop") {
                val text = input.text.toString().trim()
                if (text.isEmpty()) { toast("Write something first"); return@btn }
                thread {
                    val r = Api.post(this@MainActivity, "/api/journal",
                        JSONObject().put("text", text))
                    runOnUiThread {
                        toast(if (r?.optBoolean("ok") == true) "Journal saved ✓" else "Could not reach laptop")
                    }
                }
            })
            addView(spacer())
            addView(row(
                btn("Focus 25m") { postFocus(25) },
                spacer(8).apply { layoutParams = LinearLayout.LayoutParams(dp(8), 1) },
                ghostBtn("Focus 45m") { postFocus(45) }
            ))
        })
    }

    private fun postFocus(minutes: Int) {
        thread {
            val r = Api.post(this, "/api/focus", JSONObject().put("minutes", minutes))
            runOnUiThread {
                toast(if (r?.optBoolean("ok") == true) "Focus $minutes min logged ✓" else "Could not reach laptop")
                if (r?.optBoolean("ok") == true) syncAll()
            }
        }
    }

    private fun renderTasks() {
        val tasks = summary?.optJSONArray("tasks")
        if (tasks == null) {
            content.addView(cardBox().apply {
                addView(tv("No tasks yet", 18f, ink, true))
                addView(tv("Tap Sync. Phone and laptop must both be on Tailscale, Markbook open on laptop.", 14f, muted))
            })
            return
        }
        listOf("daily", "weekly", "monthly", "yearly").forEach { level ->
            val items = (0 until tasks.length()).map { tasks.optJSONObject(it) }
                .filter { it.optString("level") == level }
            if (items.isEmpty()) return@forEach
            content.addView(tv(level.replaceFirstChar { it.uppercase() }, 18f, ink, true).apply {
                setPadding(0, dp(10), 0, dp(8))
            })
            items.forEach { t ->
                val status = t.optString("status", "open")
                content.addView(cardBox().apply {
                    addView(tv(
                        (if (status == "done") "✓ " else if (status == "skipped") "↷ " else "○ ") +
                            t.optString("title"),
                        16f, if (status == "open") ink else muted, status == "open"))
                    val meta = listOf(t.optString("category"),
                        if (t.optString("due").isNotBlank() && !t.isNull("due")) "due ${t.optString("due")}" else "")
                        .filter { it.isNotBlank() }.joinToString(" · ")
                    if (meta.isNotBlank()) addView(tv(meta, 13f, muted))
                    if (status == "open") {
                        addView(spacer(6))
                        addView(row(
                            btn("Done") { taskAction("/api/complete", t) },
                            View(this@MainActivity).apply {
                                layoutParams = LinearLayout.LayoutParams(dp(8), 1) },
                            ghostBtn("Skip") { skipTask(t) }
                        ))
                    } else {
                        addView(spacer(6))
                        addView(ghostBtn("Undo") { taskAction("/api/undo", t) })
                    }
                })
            }
        }
    }

    private fun taskAction(path: String, task: JSONObject, extra: JSONObject? = null) {
        thread {
            val body = JSONObject().put("task", task.optString("id"))
            extra?.keys()?.forEach { k -> body.put(k, extra.get(k)) }
            val r = Api.post(this, path, body)
            runOnUiThread {
                toast(if (r?.optBoolean("ok") == true) "Saved to laptop ✓" else "Could not reach laptop")
                syncAll()
            }
        }
    }

    private fun skipTask(task: JSONObject) {
        val input = EditText(this).apply { hint = "Reason (required)" }
        AlertDialog.Builder(this)
            .setTitle("Skip: ${task.optString("title")}")
            .setView(input)
            .setPositiveButton("Skip") { _, _ ->
                val reason = input.text.toString().trim()
                if (reason.isEmpty()) toast("Reason required")
                else taskAction("/api/skip", task, JSONObject().put("reason", reason))
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun renderPhone() {
        val (apps, totalMin, unlocks) = Usage.today(this)
        val prefs = getSharedPreferences("markbook", Context.MODE_PRIVATE)
        content.addView(cardBox().apply {
            addView(tv("Phone tracking", 18f, ink, true))
            addView(tv(
                "Screen today: ${totalMin / 60}h ${totalMin % 60}m · Unlocks: $unlocks\n" +
                "Current app: ${prefs.getString("currentApp", "—")}\n" +
                "Notifications today: ${prefs.getInt("notifCount", 0)}\n" +
                "Data stays on your phone + laptop (Tailscale only).",
                14f, muted))
            addView(spacer())
            addView(btn("Send phone summary to laptop now") {
                thread {
                    val ok = Usage.syncToLaptop(this@MainActivity)
                    runOnUiThread { toast(if (ok) "Phone summary sent ✓" else "Laptop not reachable") }
                }
            })
        })
        content.addView(tv("Top apps today", 18f, ink, true).apply { setPadding(0, dp(6), 0, dp(8)) })
        if (!Usage.hasAccess(this)) {
            content.addView(cardBox().apply {
                addView(tv("Usage Access not granted yet. Open Setup → Usage Access, allow Markbook.", 14f, red))
            })
        }
        apps.take(15).forEach { a ->
            content.addView(cardBox().apply {
                addView(row(
                    tv(a.name, 16f, ink, true).apply {
                        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f) },
                    tv("${a.minutes}m", 16f, accent, true)
                ))
                addView(tv("${a.verdict} · ${a.pkg}", 12f, muted))
            })
        }
        content.addView(cardBox().apply {
            addView(tv("Focus lock (Device Admin)", 16f, ink, true))
            addView(tv("If Device Admin is enabled in Setup, this locks the screen immediately — use it when you catch yourself scrolling.", 14f, muted))
            addView(spacer())
            addView(ghostBtn("Lock screen now") {
                val dpm = getSystemService(DevicePolicyManager::class.java)
                val admin = ComponentName(this@MainActivity, MarkbookDeviceAdmin::class.java)
                if (dpm.isAdminActive(admin)) dpm.lockNow()
                else toast("Enable Device Admin in Setup first")
            })
        })
    }

    private fun usageAccessGranted(): Boolean {
        val appOps = getSystemService(AppOpsManager::class.java)
        val mode = if (Build.VERSION.SDK_INT >= 29) {
            appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                android.os.Process.myUid(), packageName)
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                android.os.Process.myUid(), packageName)
        }
        return mode == AppOpsManager.MODE_ALLOWED
    }

    private fun permRow(title: String, desc: String, granted: Boolean, action: () -> Unit): LinearLayout =
        cardBox().apply {
            addView(row(
                tv(title, 16f, ink, true).apply {
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f) },
                tv(if (granted) "✓ ON" else "OFF", 14f, if (granted) accent else red, true)
            ))
            addView(tv(desc, 13f, muted))
            addView(spacer(6))
            addView(ghostBtn(if (granted) "Open settings" else "Grant") { action() })
        }

    private fun renderSettings() {
        content.addView(tv("Connection", 18f, ink, true).apply { setPadding(0, dp(4), 0, dp(8)) })
        content.addView(cardBox().apply {
            addView(tv("Laptop Tailscale IP + port. Default is your laptop: 100.91.30.63 : 17321. " +
                "Phone must be signed into the same Tailscale account.", 13f, muted))
            val hostInput = EditText(this@MainActivity).apply {
                setText(Prefs.host(this@MainActivity)); setTextColor(ink)
            }
            val portInput = EditText(this@MainActivity).apply {
                setText(Prefs.port(this@MainActivity).toString()); setTextColor(ink)
                inputType = android.text.InputType.TYPE_CLASS_NUMBER
            }
            addView(hostInput); addView(portInput)
            addView(btn("Save + test connection") {
                Prefs.save(this@MainActivity, hostInput.text.toString(),
                    portInput.text.toString().toIntOrNull() ?: 17321)
                syncAll()
            })
        })

        content.addView(tv("Tracking permissions", 18f, ink, true).apply { setPadding(0, dp(10), 0, dp(8)) })
        content.addView(tv(
            "Android requires you to approve each one in system settings. Markbook cannot bypass this, " +
            "and never sends data anywhere except your laptop over Tailscale.", 13f, muted).apply {
                setPadding(0, 0, 0, dp(10)) })

        content.addView(permRow("1. Usage Access",
            "Screen time per app + unlocks. The core of phone tracking.",
            usageAccessGranted()) {
            startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
        })
        val a11yOn = Settings.Secure.getString(contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)?.contains(packageName) == true
        content.addView(permRow("2. Accessibility — app tracking",
            "Sees which app is in front (name only, never screen content) for live current-app tracking.",
            a11yOn) {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        })
        val notifOn = Settings.Secure.getString(contentResolver,
            "enabled_notification_listeners")?.contains(packageName) == true
        content.addView(permRow("3. Notification access (optional)",
            "Counts notifications per day. Notification text is not stored.",
            notifOn) {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        })
        val dpm = getSystemService(DevicePolicyManager::class.java)
        val admin = ComponentName(this, MarkbookDeviceAdmin::class.java)
        content.addView(permRow("4. Device Admin — focus lock (optional)",
            "Lets Markbook lock the screen when you ask (focus enforcement). You can remove it anytime in Android settings.",
            dpm.isAdminActive(admin)) {
            startActivity(Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, admin)
                putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                    "Markbook focus lock: lock screen on demand to stop scrolling.")
            })
        })
        val pm = getSystemService(PowerManager::class.java)
        content.addView(permRow("5. Battery — unrestricted",
            "Stops Android killing background tracking/sync.",
            pm.isIgnoringBatteryOptimizations(packageName)) {
            try {
                startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:$packageName")))
            } catch (e: Exception) {
                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            }
        })
        // 6. Overlay (focus blocker)
        content.addView(permRow("6. Display over other apps — focus blocker",
            "Lets Markbook show a full-screen focus reminder over distracting apps. Tap test after granting.",
            Settings.canDrawOverlays(this)) {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:$packageName")))
        })
        content.addView(cardBox().apply {
            addView(tv("Test focus blocker", 16f, ink, true))
            addView(tv("Shows the blocker overlay for a 25-min focus session. Tap it to dismiss.", 13f, muted))
            addView(spacer(6))
            addView(row(
                btn("Show blocker") {
                    if (Settings.canDrawOverlays(this@MainActivity)) {
                        startService(Intent(this@MainActivity, FocusBlockerService::class.java)
                            .putExtra("minutes", 25)); toast("Blocker shown — tap it to dismiss")
                    } else toast("Grant overlay permission (6) first")
                },
                spacer(8).apply { layoutParams = LinearLayout.LayoutParams(dp(8), 1) },
                ghostBtn("Hide blocker") {
                    startService(Intent(this@MainActivity, FocusBlockerService::class.java)
                        .setAction("stop")); toast("Blocker hidden")
                }
            ))
        })
        // 7. Exact alarm
        val am = getSystemService(android.app.AlarmManager::class.java)
        val exactOn = if (Build.VERSION.SDK_INT >= 31) am.canScheduleExactAlarms() else true
        content.addView(permRow("7. Exact alarms — reminders",
            "Focus-end and deadline reminders at the exact minute, even in Doze.",
            exactOn) {
            if (Build.VERSION.SDK_INT >= 31) {
                try { startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                    Uri.parse("package:$packageName"))) }
                catch (e: Exception) { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:$packageName"))) }
            } else toast("Already allowed on this Android version")
        })
        content.addView(cardBox().apply {
            addView(tv("Test exact alarm", 16f, ink, true))
            addView(tv("Schedules a reminder 1 minute from now.", 13f, muted))
            addView(spacer(6))
            addView(btn("Remind me in 1 minute") {
                val pi = android.app.PendingIntent.getBroadcast(this@MainActivity, 3,
                    Intent(this@MainActivity, AlarmReceiver::class.java)
                        .putExtra("msg", "Test reminder — exact alarms work ✓"),
                    android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT)
                try {
                    if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms())
                        toast("Grant exact alarm permission (7) first")
                    else {
                        am.setExactAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP,
                            System.currentTimeMillis() + 60_000, pi)
                        toast("Reminder set for 1 minute ✓")
                    }
                } catch (e: Exception) { toast("Alarm failed: ${e.message}") }
            })
        })
        // 8. Notifications
        val notifGranted = if (Build.VERSION.SDK_INT >= 33)
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) ==
                android.content.pm.PackageManager.PERMISSION_GRANTED else true
        content.addView(permRow("8. Notifications",
            "Tracking status, reminders, sync alerts.",
            notifGranted) {
            if (Build.VERSION.SDK_INT >= 33)
                requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 7)
            else toast("Already allowed on this Android version")
        })
        // Admin actions (all device-admin policies usable)
        content.addView(tv("Admin actions", 18f, ink, true).apply { setPadding(0, dp(10), 0, dp(8)) })
        content.addView(cardBox().apply {
            val adminOn = dpm.isAdminActive(admin)
            addView(tv(if (adminOn) "Device Admin active ✓" else "Device Admin not active — grant (4) above",
                15f, if (adminOn) accent else red, true))
            addView(tv("Policies: force lock, password quality, watch login attempts, camera control. " +
                "Password quality now: " + (if (adminOn) dpm.getPasswordQuality(admin).toString() else "—") +
                " · Failed password attempts: " + (if (adminOn) dpm.currentFailedPasswordAttempts.toString() else "—"),
                13f, muted))
            addView(spacer(6))
            addView(row(
                btn("Lock now") {
                    if (dpm.isAdminActive(admin)) dpm.lockNow()
                    else toast("Enable Device Admin (4) first")
                },
                spacer(8).apply { layoutParams = LinearLayout.LayoutParams(dp(8), 1) },
                ghostBtn("Focus lock 25m") {
                    if (Settings.canDrawOverlays(this@MainActivity))
                        startService(Intent(this@MainActivity, FocusBlockerService::class.java)
                            .putExtra("minutes", 25))
                    val pi = android.app.PendingIntent.getBroadcast(this@MainActivity, 4,
                        Intent(this@MainActivity, AlarmReceiver::class.java)
                            .putExtra("msg", "25-min focus finished. Well done ✓"),
                        android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT)
                    try {
                        if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms())
                            am.setExactAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP,
                                System.currentTimeMillis() + 25 * 60_000, pi)
                    } catch (e: Exception) { }
                    toast("Focus 25m started — blocker + end reminder set")
                }
            ))
            addView(spacer(6))
            addView(row(
                ghostBtn("Camera: disable") {
                    if (dpm.isAdminActive(admin)) { dpm.setCameraDisabled(admin, true); toast("Camera disabled by admin") }
                    else toast("Enable Device Admin (4) first")
                },
                spacer(8).apply { layoutParams = LinearLayout.LayoutParams(dp(8), 1) },
                ghostBtn("Camera: enable") {
                    if (dpm.isAdminActive(admin)) { dpm.setCameraDisabled(admin, false); toast("Camera enabled") }
                    else toast("Enable Device Admin (4) first")
                }
            ))
            addView(spacer(6))
            addView(ghostBtn("Remove Device Admin") {
                if (dpm.isAdminActive(admin)) { dpm.removeActiveAdmin(admin); toast("Device Admin removed"); render() }
                else toast("Device Admin is not active")
            })
        })
        content.addView(cardBox().apply {
            addView(tv("Background tracking service", 16f, ink, true))
            addView(tv("Runs with a permanent notification, syncs phone summary to laptop every 15 minutes, restarts after reboot.", 13f, muted))
            addView(spacer(6))
            addView(btn("Start tracking service") {
                try { TrackingService.start(this@MainActivity); toast("Tracking started ✓") }
                catch (e: Exception) { toast("Could not start: ${e.message}") }
            })
        })
    }

    override fun onResume() {
        super.onResume()
        if (::content.isInitialized) render()
    }
}
