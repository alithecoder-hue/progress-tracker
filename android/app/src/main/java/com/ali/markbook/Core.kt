package com.ali.markbook

import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.pm.PackageManager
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

object Prefs {
    fun host(ctx: Context): String =
        ctx.getSharedPreferences("markbook", Context.MODE_PRIVATE)
            .getString("host", "100.91.30.63") ?: "100.91.30.63"
    fun port(ctx: Context): Int =
        ctx.getSharedPreferences("markbook", Context.MODE_PRIVATE).getInt("port", 17321)
    fun save(ctx: Context, host: String, port: Int) {
        ctx.getSharedPreferences("markbook", Context.MODE_PRIVATE).edit()
            .putString("host", host.trim()).putInt("port", port).apply()
    }
    fun base(ctx: Context) = "http://${host(ctx)}:${port(ctx)}"
}

object Api {
    fun get(ctx: Context, path: String): JSONObject? = request(ctx, "GET", path, null)
    fun post(ctx: Context, path: String, body: JSONObject): JSONObject? = request(ctx, "POST", path, body)

    private fun request(ctx: Context, method: String, path: String, body: JSONObject?): JSONObject? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(Prefs.base(ctx) + path).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = 6000
                readTimeout = 8000
                setRequestProperty("Content-Type", "application/json")
                if (body != null) doOutput = true
            }
            if (body != null) {
                OutputStreamWriter(conn.outputStream).use { it.write(body.toString()) }
            }
            val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
            if (stream == null) null else {
                val text = BufferedReader(InputStreamReader(stream)).use { it.readText() }
                if (text.isBlank()) JSONObject() else JSONObject(text)
            }
        } catch (e: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }
}

data class AppUse(val name: String, val pkg: String, val minutes: Int, val verdict: String)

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
                "chess", "kindle", "notion", "docs", "drive", "wikipedia", "ted").any { s.contains(it) } -> "learning"
            listOf("instagram", "tiktok", "facebook", "snapchat", "twitter", "reddit",
                "youtube", "shorts", "reels", "game", "pubg", "freefire").any { s.contains(it) } -> "waste"
            listOf("whatsapp", "telegram", "gmail", "outlook", "linkedin", "zoom", "meet",
                "calendar", "bank", "jazzcash", "easypaisa").any { s.contains(it) } -> "productive"
            else -> "neutral"
        }
    }

    fun today(ctx: Context): Triple<List<AppUse>, Int, Int> {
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
            val stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, start, end)
            stats?.forEach { st ->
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

    fun payload(ctx: Context): JSONObject {
        val (apps, total, unlocks) = today(ctx)
        val arr = JSONArray()
        apps.take(12).forEach { a ->
            arr.put(JSONObject().put("name", a.name).put("package", a.pkg)
                .put("minutes", a.minutes).put("verdict", a.verdict))
        }
        val prefs = ctx.getSharedPreferences("markbook", Context.MODE_PRIVATE)
        return JSONObject()
            .put("date", SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date()))
            .put("device", android.os.Build.MODEL ?: "Android phone")
            .put("screenMinutes", total)
            .put("unlocks", unlocks)
            .put("learningMinutes", apps.filter { it.verdict == "learning" || it.verdict == "productive" }.sumOf { it.minutes })
            .put("wasteMinutes", apps.filter { it.verdict == "waste" }.sumOf { it.minutes })
            .put("topApps", arr)
            .put("currentApp", prefs.getString("currentApp", "") ?: "")
            .put("notificationsToday", prefs.getInt("notifCount", 0))
    }

    /** Returns true if laptop accepted the phone summary. */
    fun syncToLaptop(ctx: Context): Boolean {
        val r = Api.post(ctx, "/api/phone-activity", payload(ctx)) ?: return false
        return r.optBoolean("ok", false)
    }
}
