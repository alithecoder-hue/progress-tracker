package com.ali.markbook

import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.BatteryManager
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/** Human duration: "2 hours 25 mins", never raw minutes. */
object Fmt {
    fun dur(m: Int): String {
        val v = maxOf(0, m); val h = v / 60; val mm = v % 60
        if (h == 0) return "$mm " + if (mm == 1) "min" else "mins"
        if (mm == 0) return "$h " + if (h == 1) "hour" else "hours"
        return "$h " + (if (h == 1) "hour " else "hours ") + "$mm " + if (mm == 1) "min" else "mins"
    }
}

object Prefs {
    fun prefs(ctx: Context) = ctx.getSharedPreferences("markbook", Context.MODE_PRIVATE)
    fun host(ctx: Context): String = prefs(ctx).getString("host", "100.91.30.63") ?: "100.91.30.63"
    fun port(ctx: Context): Int = prefs(ctx).getInt("port", 17321)
    fun cleanHost(raw: String): String = raw.trim()
        .removePrefix("http://").removePrefix("https://")
        .substringBefore("/").substringBefore(":").trim()
    fun save(ctx: Context, host: String, port: Int) {
        prefs(ctx).edit().putString("host", cleanHost(host))
            .putInt("port", if (port in 1..65535) port else 17321).apply()
    }
    fun base(ctx: Context) = "http://${host(ctx)}:${port(ctx)}"
    fun todayKey(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
}

object Api {
    /** error: null | "timeout" | "unreachable" | "http:<code>" | "bad-response" */
    data class Result(val json: JSONObject?, val error: String?) {
        val ok get() = json != null && error == null
    }
    fun get(ctx: Context, path: String): JSONObject? = request(ctx, "GET", path, null).json
    fun post(ctx: Context, path: String, body: JSONObject): JSONObject? =
        request(ctx, "POST", path, body).json

    fun request(ctx: Context, method: String, path: String, body: JSONObject?,
                retries: Int = 2): Result {
        var last = Result(null, "unreachable")
        for (attempt in 0..retries) {
            last = once(ctx, method, path, body)
            if (last.ok) return last
            // Only retry transient network failures, never HTTP errors.
            if (last.error != "timeout" && last.error != "unreachable") return last
            if (attempt < retries) try { Thread.sleep(700L * (attempt + 1)) } catch (e: Exception) { }
        }
        return last
    }

    private fun once(ctx: Context, method: String, path: String, body: JSONObject?): Result {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(Prefs.base(ctx) + path).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = 4000
                readTimeout = 6000
                setRequestProperty("Content-Type", "application/json")
                val tok = Prefs.prefs(ctx).getString("linkToken", "") ?: ""
                if (tok.isNotEmpty()) setRequestProperty("x-markbook-token", tok)
                if (body != null) doOutput = true
            }
            if (body != null) OutputStreamWriter(conn.outputStream).use { it.write(body.toString()) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = if (stream == null) "" else
                BufferedReader(InputStreamReader(stream)).use { it.readText() }
            when {
                code !in 200..299 -> Result(null, "http:$code")
                text.isBlank() -> Result(JSONObject(), null)
                else -> try { Result(JSONObject(text), null) }
                        catch (e: Exception) { Result(null, "bad-response") }
            }
        } catch (e: java.net.SocketTimeoutException) {
            Result(null, "timeout")
        } catch (e: Exception) {
            Result(null, "unreachable")
        } finally {
            conn?.disconnect()
        }
    }

    /** True when a VPN (Tailscale) is up with a 100.64.0.0/10 address. */
    fun tailscaleUp(ctx: Context): Boolean {
        return try {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE)
                as android.net.ConnectivityManager
            cm.allNetworks.any { net ->
                val caps = cm.getNetworkCapabilities(net)
                val vpn = caps?.hasTransport(
                    android.net.NetworkCapabilities.TRANSPORT_VPN) == true
                val addr = cm.getLinkProperties(net)?.linkAddresses
                    ?.map { it.address.hostAddress ?: "" } ?: emptyList()
                vpn && addr.any { ip ->
                    val parts = ip.split(".").mapNotNull { it.toIntOrNull() }
                    parts.size == 4 && parts[0] == 100 && parts[1] in 64..127
                }
            }
        } catch (e: Exception) { false }
    }
}

/**
 * Automatic reporting queue. Events are sent immediately when the laptop is
 * reachable over Tailscale; otherwise they queue on-device and retry.
 * No manual sync needed.
 */
object ReportQueue {
    private const val KEY = "reportQueue"

    private val prefsLock = Any()
    @Volatile private var flushing = false

    fun enqueue(ctx: Context, type: String, message: String, important: Boolean, data: JSONObject? = null) {
      synchronized(prefsLock) {
        val prefs = Prefs.prefs(ctx)
        val arr = try { JSONArray(prefs.getString(KEY, "[]")) } catch (e: Exception) { JSONArray() }
        arr.put(
            JSONObject()
                .put("type", type)
                .put("message", message)
                .put("important", important)
                .put("at", SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).format(Date()))
                .put("data", data ?: JSONObject())
        )
        // Keep the newest 200 queued reports.
        val trimmed = JSONArray()
        for (i in maxOf(0, arr.length() - 200) until arr.length()) trimmed.put(arr.get(i))
        prefs.edit().putString(KEY, trimmed.toString()).apply()
      }
        Thread { flush(ctx.applicationContext) }.start()
    }

    fun size(ctx: Context): Int = try {
        JSONArray(Prefs.prefs(ctx).getString(KEY, "[]")).length()
    } catch (e: Exception) { 0 }

    /** Returns number of reports delivered. Single-flight; never blocks enqueue. */
    fun flush(ctx: Context): Int {
        synchronized(prefsLock) { if (flushing) return 0; flushing = true }
        try {
            val prefs = Prefs.prefs(ctx)
            val arr = synchronized(prefsLock) {
                try { JSONArray(prefs.getString(KEY, "[]")) } catch (e: Exception) { JSONArray() }
            }
            if (arr.length() == 0) return 0
            var sent = 0
            val remaining = JSONArray()
            for (i in 0 until arr.length()) {
                val item = arr.optJSONObject(i) ?: continue
                if (remaining.length() > 0) { remaining.put(item); continue }
                val r = Api.post(ctx, "/api/phone-report", item)
                if (r != null && r.optBoolean("ok", false)) sent++ else remaining.put(item)
            }
            synchronized(prefsLock) {
                // Preserve anything enqueued while we were sending.
                val now = try { JSONArray(prefs.getString(KEY, "[]")) } catch (e: Exception) { JSONArray() }
                val merged = JSONArray()
                for (i in 0 until remaining.length()) merged.put(remaining.get(i))
                for (i in arr.length() until now.length()) merged.put(now.get(i))
                prefs.edit().putString(KEY, merged.toString()).apply()
            }
            return sent
        } finally {
            synchronized(prefsLock) { flushing = false }
        }
    }
}

object Battery {
    fun level(ctx: Context): Pair<Int?, Boolean> {
        return try {
            val intent = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
            val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
            val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
            val charging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
                status == BatteryManager.BATTERY_STATUS_FULL
            Pair(if (level >= 0 && scale > 0) level * 100 / scale else null, charging)
        } catch (e: Exception) { Pair(null, false) }
    }
}

data class AppUse(val name: String, val pkg: String, val minutes: Int, val verdict: String)

/** Daily app limits. Editable ONLY on laptop Markbook; phone is read-only. */
object Budgets {
    // package -> (label, default minutes)
    val defaults = linkedMapOf(
        "com.instagram.android" to Pair("Instagram", 20),
        "com.facebook.katana" to Pair("Facebook", 15),
        "com.google.android.youtube" to Pair("YouTube (Shorts watch)", 60),
        "com.zhiliaoapp.musically" to Pair("TikTok", 10)
    )
    val useful = linkedMapOf(
        "com.linkedin.android" to "LinkedIn",
        "com.duolingo" to "Duolingo",
        "org.coursera.android" to "Coursera",
        "com.github.android" to "GitHub",
        "com.chess" to "Chess"
    )

    @Volatile private var limitCache: Map<String, Int>? = null

    /** Cached limits for the instant foreground check (no prefs read per event). */
    fun limit(ctx: Context, pkg: String): Int {
        val cache = limitCache ?: defaults.keys.associateWith {
            Prefs.prefs(ctx).getInt("budget:$it", defaults[it]?.second ?: 0)
        }.also { limitCache = it }
        return cache[pkg] ?: 0
    }

    /** Apply limits received from laptop Markbook (the only editor). */
    fun applyFromLaptop(ctx: Context, limits: JSONObject) {
        val e = Prefs.prefs(ctx).edit()
        defaults.keys.forEach { pkg ->
            if (limits.has(pkg)) e.putInt("budget:$pkg", limits.optInt(pkg, defaults[pkg]!!.second).coerceIn(0, 600))
        }
        // Clear any legacy phone-granted override: no increases on phone.
        defaults.keys.forEach { e.remove("overrideUntil:$it").remove("overrideDay:$it") }
        e.apply(); limitCache = null
    }

    fun toJson(ctx: Context): JSONArray {
        val arr = JSONArray()
        defaults.forEach { (pkg, labelDefault) ->
            arr.put(
                JSONObject().put("package", pkg).put("label", labelDefault.first)
                    .put("minutes", limit(ctx, pkg))
                    .put("installed", isInstalled(ctx, pkg))
            )
        }
        return arr
    }

    fun isInstalled(ctx: Context, pkg: String): Boolean = try {
        ctx.packageManager.getPackageInfo(pkg, 0); true
    } catch (e: Exception) { false }
}

object Usage {
    fun hasAccess(ctx: Context): Boolean {
        val usm = ctx.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val end = System.currentTimeMillis()
        val stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, end - 60_000, end)
        return !stats.isNullOrEmpty()
    }

    fun classify(pkg: String, name: String): String {
        val s = (pkg + " " + name).lowercase()
        return when {
            listOf("duolingo", "anki", "coursera", "udemy", "khan", "leetcode", "github",
                "chess", "kindle", "notion", "wikipedia", "ted.android",
                "linkedin").any { s.contains(it) } -> "learning"
            listOf("instagram", "tiktok", "facebook", "snapchat", "twitter", "reddit",
                "shorts", "reels", "pubg", "freefire").any { s.contains(it) } -> "waste"
            listOf("whatsapp", "telegram", "gmail", "outlook", "zoom", "meet",
                "calendar", "jazzcash", "easypaisa").any { s.contains(it) } -> "productive"
            else -> "neutral"
        }
    }

    @Volatile private var cacheAt = 0L
    @Volatile private var cache: Triple<List<AppUse>, Int, Int>? = null

    fun today(ctx: Context): Triple<List<AppUse>, Int, Int> {
        val hit = cache
        if (hit != null && System.currentTimeMillis() - cacheAt < 30_000L) return hit
        val fresh = computeToday(ctx)
        cache = fresh; cacheAt = System.currentTimeMillis()
        return fresh
    }

    private fun computeToday(ctx: Context): Triple<List<AppUse>, Int, Int> {
        val usm = ctx.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
        }
        val start = cal.timeInMillis
        val end = System.currentTimeMillis()
        val pm = ctx.packageManager
        val map = HashMap<String, Long>()
        try {
            // Aggregate clips to [start, end]; raw daily buckets overcount yesterday.
            val stats = usm.queryAndAggregateUsageStats(start, end)
            stats?.values?.forEach { st ->
                if (st.totalTimeInForeground > 0 && st.packageName != ctx.packageName) {
                    map[st.packageName] = (map[st.packageName] ?: 0L) + st.totalTimeInForeground
                }
            }
        } catch (e: Exception) { /* permission not granted yet */ }
        var unlocks = 0
        try {
            val events = usm.queryEvents(start, end)
            val ev = UsageEvents.Event()
            while (events.hasNextEvent()) {
                events.getNextEvent(ev)
                if (ev.eventType == UsageEvents.Event.KEYGUARD_HIDDEN) unlocks++
            }
        } catch (e: Exception) { /* ignore */ }
        val apps = map.entries.map { (pkg, ms) ->
            val name = try {
                pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
            } catch (e: PackageManager.NameNotFoundException) { pkg.substringAfterLast('.') }
            AppUse(name, pkg, (ms / 60000).toInt(), classify(pkg, name))
        }.filter { it.minutes >= 1 }.sortedByDescending { it.minutes }
        return Triple(apps, apps.sumOf { it.minutes }, unlocks)
    }

    fun minutesFor(ctx: Context, pkg: String): Int =
        today(ctx).first.firstOrNull { it.pkg == pkg }?.minutes ?: 0

    /**
     * Real-time minutes for ONE package, bypassing the 30s today() cache.
     * UsageStats only finalises a foreground segment when the app leaves the
     * foreground, so add the still-running segment (currentAppSince) when
     * this package is the one currently in front. Used by instant blocking.
     */
    fun minutesForFresh(ctx: Context, pkg: String, now: Long = System.currentTimeMillis()): Int {
        val usm = ctx.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
        }
        var ms = 0L
        try {
            val stats = usm.queryAndAggregateUsageStats(cal.timeInMillis, now)
            ms = stats?.get(pkg)?.totalTimeInForeground ?: 0L
        } catch (e: Exception) { return minutesFor(ctx, pkg) }
        val prefs = Prefs.prefs(ctx)
        if (prefs.getString("currentPkg", "") == pkg) {
            val since = prefs.getLong("currentAppSince", now)
            val segStart = maxOf(since, cal.timeInMillis)
            // Ignore stale segment clocks (reboot / accessibility restart).
            if (now > segStart && now - since < 12 * 3600_000L) ms += (now - segStart)
        }
        return (ms / 60000).toInt()
    }

    fun payload(ctx: Context): JSONObject {
        val (apps, total, unlocks) = today(ctx)
        val arr = JSONArray()
        apps.take(12).forEach { a ->
            arr.put(JSONObject().put("name", a.name).put("package", a.pkg)
                .put("minutes", a.minutes).put("verdict", a.verdict))
        }
        val prefs = Prefs.prefs(ctx)
        val (battery, charging) = Battery.level(ctx)
        return JSONObject()
            .put("date", Prefs.todayKey())
            .put("device", android.os.Build.MODEL ?: "Android phone")
            .put("screenMinutes", total)
            .put("unlocks", unlocks)
            .put("learningMinutes", apps.filter { it.verdict == "learning" || it.verdict == "productive" }.sumOf { it.minutes })
            .put("wasteMinutes", apps.filter { it.verdict == "waste" }.sumOf { it.minutes })
            .put("topApps", arr)
            .put("currentApp", prefs.getString("currentApp", "") ?: "")
            .put("currentSite", prefs.getString("currentSite", "") ?: "")
            .put("currentWork", prefs.getString("currentWork", "") ?: "")
            .put("notificationsToday", if (prefs.getString("notifDate", "") == Prefs.todayKey()) prefs.getInt("notifCount", 0) else 0)
            .put("battery", battery ?: JSONObject.NULL)
            .put("charging", charging)
            .put("permissions", Admin.permissionsJson(ctx))
            .put("lock", JSONObject()
                .put("active", LockManager.isLocked(ctx))
                .put("expiresAt", LockManager.expiresAtIso(ctx) ?: JSONObject.NULL))
            .put("budgets", Budgets.toJson(ctx))
            .put("shortsMinutes", prefs.getInt("shortsMinutes:${Prefs.todayKey()}", 0))
    }

    /** Automatic report to laptop. Returns true if accepted. */
    fun syncToLaptop(ctx: Context): Boolean {
        val r = Api.post(ctx, "/api/phone-activity", payload(ctx)) ?: return false
        // Pull laptop-set limits (read-only on phone) on every sync.
        try {
            val prog = Api.request(ctx, "GET", "/api/progress", null, retries = 0)
            val limits = prog.json?.optJSONObject("state")?.optJSONObject("phoneLimits")
            if (limits != null) Budgets.applyFromLaptop(ctx, limits)
        } catch (e: Exception) { }
        return r.optBoolean("ok", false)
    }
}

/** Markbook Link discovery: UDP broadcast on same Wi-Fi, laptop replies. */
object LinkDiscovery {
    fun discover(ctx: Context, timeoutMs: Int = 2500): String? {
        var sock: java.net.DatagramSocket? = null
        return try {
            sock = java.net.DatagramSocket().apply {
                broadcast = true; soTimeout = timeoutMs
            }
            val msg = "MARKBOOK_DISCOVER".toByteArray()
            // Global + common subnet broadcasts (some routers drop global).
            listOf("255.255.255.255", "192.168.1.255", "192.168.0.255",
                "10.0.0.255", "172.16.0.255").forEach { addr ->
                try { sock.send(java.net.DatagramPacket(msg, msg.size,
                    java.net.InetAddress.getByName(addr), 17323)) } catch (e: Exception) { }
            }
            val buf = ByteArray(2048)
            val pkt = java.net.DatagramPacket(buf, buf.size)
            sock.receive(pkt)
            val json = JSONObject(String(pkt.data, 0, pkt.length))
            if (json.optString("app") != "markbook") return null
            val host = pkt.address.hostAddress ?: return null
            Prefs.save(ctx, host, json.optInt("port", 17321))
            host
        } catch (e: Exception) { null } finally { try { sock?.close() } catch (e: Exception) { } }
    }

    /** Pair once with the code shown on the laptop. Stores token privately. */
    fun pair(ctx: Context, code: String): Pair<Boolean, String> {
        // Try discovered LAN first, then current saved address (Tailscale).
        discover(ctx)
        val body = JSONObject().put("code", code.trim().uppercase())
            .put("device", android.os.Build.MODEL ?: "Android phone")
        val r = Api.request(ctx, "POST", "/api/pair", body, retries = 1)
        val token = r.json?.optString("token", "") ?: ""
        return if (r.ok && token.isNotEmpty()) {
            Prefs.prefs(ctx).edit().putString("linkToken", token).apply()
            Pair(true, "Paired — this phone will reconnect automatically.")
        } else if (r.error == "http:403") {
            Pair(false, "Wrong code. Check the code in Markbook Settings on your laptop.")
        } else {
            Pair(false, "Laptop not found. Same Wi-Fi as laptop, Markbook open there, then try again.")
        }
    }

    fun paired(ctx: Context): Boolean =
        (Prefs.prefs(ctx).getString("linkToken", "") ?: "").isNotEmpty()
}

/** Relay fallback (away from home): queue messages via own relay server.
 *  Relay URL + pairing code set once; payloads opaque to relay. */
object Relay {
    fun configured(ctx: Context): Boolean =
        (Prefs.prefs(ctx).getString("relayUrl", "") ?: "").isNotEmpty() &&
        (Prefs.prefs(ctx).getString("linkCode", "") ?: "").isNotEmpty()

    fun send(ctx: Context, type: String, message: String): Boolean {
        if (!configured(ctx)) return false
        val prefs = Prefs.prefs(ctx)
        val url = (prefs.getString("relayUrl", "") ?: "").trimEnd('/')
        val code = prefs.getString("linkCode", "") ?: ""
        return try {
            val conn = (URL("$url/send").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"; connectTimeout = 5000; readTimeout = 7000
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Authorization", "Bearer $code")
                doOutput = true
            }
            val body = JSONObject()
                .put("id", java.util.UUID.randomUUID().toString())
                .put("to", "laptop")
                .put("payload", JSONObject().put("type", type).put("message", message)
                    .put("activity", Usage.payload(ctx)))
            OutputStreamWriter(conn.outputStream).use { it.write(body.toString()) }
            conn.responseCode in 200..299
        } catch (e: Exception) { false }
    }
}
