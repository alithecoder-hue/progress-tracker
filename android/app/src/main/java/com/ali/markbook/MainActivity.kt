package com.ali.markbook

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.speech.RecognizerIntent
import android.speech.tts.TextToSpeech
import android.view.ViewGroup
import android.view.WindowInsets
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale
import kotlin.concurrent.thread

/**
 * Exact Markbook v4 frontend in a WebView (assets/markbook generated from
 * renderer/ by android/tools/build-web-assets.py) + native bridge for
 * admin/tracking/lock/auto-report. Not a native imitation.
 */
class MainActivity : Activity() {
    private var pendingOpen: String? = null
    @Volatile private var ttsFailed = false
    private lateinit var web: WebView
    private var tts: TextToSpeech? = null
    @Volatile private var ttsReady = false
    @Volatile private var pendingSpeak: Pair<String, String>? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    @Volatile private var safeTopPx = 0
    @Volatile private var safeBottomPx = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7)
        }
        pendingOpen = intent?.getStringExtra("open")
        try { TrackingService.start(this) } catch (e: Exception) { }
        tts = TextToSpeech(this) { status ->
            if (status == TextToSpeech.SUCCESS) {
                ttsReady = true
                pendingSpeak?.let { (text, lang) -> speakNow(text, lang) }
                pendingSpeak = null
            } else {
                ttsFailed = true
                pendingSpeak = null
                runOnUiThread { Toast.makeText(this,
                    "Speech is unavailable on this phone", Toast.LENGTH_LONG).show() }
            }
        }

        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false)
        web = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundColor(android.graphics.Color.parseColor("#0B101D"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = true
                allowContentAccess = true
                @Suppress("DEPRECATION")
                allowFileAccessFromFileURLs = true
                @Suppress("DEPRECATION")
                allowUniversalAccessFromFileURLs = true
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                mediaPlaybackRequiresUserGesture = false
                loadWithOverviewMode = true
                useWideViewPort = true
                builtInZoomControls = false
                displayZoomControls = false
                setSupportZoom(false)
                textZoom = 100
            }
            addJavascriptInterface(Bridge(), "AndroidMarkbook")
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    injectSafeAreaVars()
                    handlePendingOpen()
                }
                override fun shouldOverrideUrlLoading(
                    view: WebView?, request: WebResourceRequest?
                ): Boolean {
                    val url = request?.url?.toString() ?: return false
                    if (url.startsWith("file:///android_asset/")) return false
                    // Direct-link buttons open external apps/browser.
                    openExternal(url)
                    return true
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onJsConfirm(
                    view: WebView?, url: String?, message: String?,
                    result: android.webkit.JsResult?
                ): Boolean {
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("Markbook")
                        .setMessage(message)
                        .setPositiveButton("Yes") { _, _ -> result?.confirm() }
                        .setNegativeButton("Cancel") { _, _ -> result?.cancel() }
                        .setOnCancelListener { result?.cancel() }
                        .show()
                    return true
                }
                override fun onJsAlert(
                    view: WebView?, url: String?, message: String?,
                    result: android.webkit.JsResult?
                ): Boolean {
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("Markbook")
                        .setMessage(message)
                        .setPositiveButton("OK") { _, _ -> result?.confirm() }
                        .show()
                    return true
                }
                override fun onPermissionRequest(request: PermissionRequest?) {
                    // Microphone for voice (user already tapped Talk to Markbook).
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) ==
                        PackageManager.PERMISSION_GRANTED) {
                        request?.grant(request.resources)
                    } else {
                        requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 8)
                        request?.deny()
                    }
                }
                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    fileCallback?.onReceiveValue(null)
                    fileCallback = filePathCallback
                    return try {
                        val intent = fileChooserParams?.createIntent()
                            ?: Intent(Intent.ACTION_GET_CONTENT).apply { type = "*/*" }
                        startActivityForResult(intent, 42)
                        true
                    } catch (e: Exception) {
                        fileCallback = null
                        false
                    }
                }
            }
            loadUrl("file:///android_asset/markbook/index.html")
        }
        // Edge-to-edge fix (Ali screenshot 14 Dec): padding on a WebView is
        // ignored by its content, so the header slid under the status bar.
        // Pad a native container around the WebView instead: header sits
        // fully below status bar/cutout, bottom nav above gesture bar.
        val root = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundColor(android.graphics.Color.parseColor("#0B101D"))
            // First-frame fallback before insets dispatch, so no clipped flash.
            setPadding(0, systemBarHeight("status_bar_height"), 0,
                systemBarHeight("navigation_bar_height"))
            if (Build.VERSION.SDK_INT >= 30) setOnApplyWindowInsetsListener { v, insets ->
                val bars = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                val top = if (bars.top > 0) bars.top
                    else systemBarHeight("status_bar_height")
                safeTopPx = top
                safeBottomPx = bars.bottom
                v.setPadding(bars.left, top, bars.right, bars.bottom)
                injectSafeAreaVars()
                WindowInsets.CONSUMED
            }
            addView(web)
        }
        setContentView(root)
        root.requestApplyInsets()

        if (LockManager.isLocked(this)) {
            startActivity(Intent(this, LockActivity::class.java))
        }
        // Immediate auto-report on open + queue flush.
        thread {
            try {
                Usage.syncToLaptop(applicationContext)
                ReportQueue.flush(applicationContext)
            } catch (e: Exception) { }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        pendingOpen = intent.getStringExtra("open")
        handlePendingOpen()
    }

    /** Notification actions: Open task -> Daily tab; Start focus -> 25-min focus. */
    private fun handlePendingOpen() {
        val action = pendingOpen ?: return
        if (!::web.isInitialized) return
        pendingOpen = null
        val js = when (action) {
            "daily" -> "var b=document.querySelector('[data-go=\"daily\"]');if(b)b.click();"
            "focus25" -> "var f=document.getElementById('focusBtn');if(f&&f.textContent.indexOf('Focusing')<0)f.click();"
            else -> return
        }
        web.postDelayed({ web.evaluateJavascript(js, null) }, 600)
    }

    private fun systemBarHeight(name: String): Int {
        val id = resources.getIdentifier(name, "dimen", "android")
        return if (id > 0) resources.getDimensionPixelSize(id) else 0
    }

    /** Expose real insets to CSS (env(safe-area-inset-*) is unreliable in
     *  Android WebView). Container padding is authoritative; these vars let
     *  the exact-artifact CSS know the true safe area in CSS px. */
    private fun injectSafeAreaVars() {
        if (!::web.isInitialized) return
        val density = resources.displayMetrics.density
        val topCss = (safeTopPx / density).toInt()
        val bottomCss = (safeBottomPx / density).toInt()
        runOnUiThread {
            web.evaluateJavascript(
                "document.documentElement.style.setProperty('--mb-safe-top','" +
                    topCss + "px');" +
                    "document.documentElement.style.setProperty('--mb-safe-bottom','" +
                    bottomCss + "px');",
                null
            )
        }
    }

    private fun speakNow(text: String, lang: String) {
        try {
            val engine = tts ?: return
            val locale = if (lang.startsWith("de")) Locale.GERMANY else Locale.US
            var result = engine.setLanguage(locale)
            if (result == TextToSpeech.LANG_MISSING_DATA ||
                result == TextToSpeech.LANG_NOT_SUPPORTED) {
                // German voice pack missing: fall back so Ali still hears it,
                // and tell him honestly how to get the German voice.
                result = engine.setLanguage(Locale.US)
                runOnUiThread { Toast.makeText(this,
                    "German voice not installed — speaking with English voice. " +
                    "Install German in Settings > Text-to-speech.",
                    Toast.LENGTH_LONG).show() }
            }
            engine.setSpeechRate(if (lang.startsWith("de")) 0.82f else 1.0f)
            engine.setPitch(1.0f)
            val params = android.os.Bundle().apply {
                putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f)
                putInt(TextToSpeech.Engine.KEY_PARAM_STREAM,
                    android.media.AudioManager.STREAM_MUSIC)
            }
            val spoken = engine.speak(text, TextToSpeech.QUEUE_FLUSH, params,
                "markbook-" + System.currentTimeMillis())
            if (spoken == TextToSpeech.ERROR) {
                runOnUiThread { Toast.makeText(this,
                    "Could not speak aloud — check media volume",
                    Toast.LENGTH_LONG).show() }
            }
        } catch (e: Exception) {
            runOnUiThread { Toast.makeText(this,
                "Could not speak aloud — check media volume",
                Toast.LENGTH_LONG).show() }
        }
    }

    private fun openExternal(url: String) {
        // Known hosts open in their app first, then browser.
        val pkg = when {
            url.contains("duolingo.com") -> "com.duolingo"
            url.contains("linkedin.com") -> "com.linkedin.android"
            url.contains("coursera.org") -> "org.coursera.android"
            url.contains("github.com") -> "com.github.android"
            url.contains("youtube.com") -> "com.google.android.youtube"
            url.contains("instagram.com") -> "com.instagram.android"
            url.contains("facebook.com") -> "com.facebook.katana"
            url.contains("tiktok.com") -> "com.zhiliaoapp.musically"
            url.contains("chess.com") -> "com.chess"
            else -> null
        }
        if (pkg != null && openApp(pkg, url)) return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (e: Exception) {
            Toast.makeText(this, "No app found to open that link", Toast.LENGTH_LONG).show()
        }
    }

    /** Launch installed app by package; fallback deep link, Play Store, web. */
    private fun openApp(pkg: String, fallbackUrl: String): Boolean {
        // Specific deep link (search/course/feed): let the app/browser
        // resolve the exact URL instead of dumping Ali on the home screen.
        try {
            val uri = Uri.parse(fallbackUrl)
            val specific = (uri.path?.length ?: 0) > 1 || uri.query != null
            if (specific) {
                startActivity(Intent(Intent.ACTION_VIEW, uri)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return true
            }
        } catch (e: Exception) { }
        val launch = packageManager.getLaunchIntentForPackage(pkg)
        if (launch != null) {
            return try {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                startActivity(launch); true
            } catch (e: Exception) { false }
        }
        // Not installed: web version first (works immediately), no dead end.
        return try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(fallbackUrl))); true
        } catch (e: Exception) {
            try {
                startActivity(Intent(Intent.ACTION_VIEW,
                    Uri.parse("market://details?id=" + pkg))); true
            } catch (e2: Exception) {
                Toast.makeText(this, "App not installed and link could not open",
                    Toast.LENGTH_LONG).show(); false
            }
        }
    }

    private fun js(script: String) {
        runOnUiThread { if (::web.isInitialized) web.evaluateJavascript(script, null) }
    }
    private fun jsString(s: String): String = JSONObject.quote(s)

    inner class Bridge {
        @JavascriptInterface
        fun getBaseUrl(): String = Prefs.base(this@MainActivity)

        @JavascriptInterface
        fun storageGet(key: String): String =
            Prefs.prefs(this@MainActivity).getString("web:$key", "") ?: ""

        @JavascriptInterface
        fun storageSet(key: String, value: String) {
            Prefs.prefs(this@MainActivity).edit().putString("web:$key", value).apply()
        }

        @JavascriptInterface
        fun storageRemove(key: String) {
            Prefs.prefs(this@MainActivity).edit().remove("web:$key").apply()
        }

        @JavascriptInterface
        fun queueSize(): Int = ReportQueue.size(this@MainActivity)

        @JavascriptInterface
        fun getStatusJson(): String {
            val ctx = this@MainActivity
            val (apps, total, unlocks) = Usage.today(ctx)
            val appsArr = JSONArray()
            apps.take(15).forEach { a ->
                appsArr.put(JSONObject().put("name", a.name).put("package", a.pkg)
                    .put("minutes", a.minutes).put("verdict", a.verdict))
            }
            val usefulArr = JSONArray()
            Budgets.useful.forEach { (pkg, label) ->
                usefulArr.put(JSONObject().put("package", pkg).put("label", label)
                    .put("minutes", apps.firstOrNull { it.pkg == pkg }?.minutes ?: 0)
                    .put("installed", Budgets.isInstalled(ctx, pkg)))
            }
            val (battery, charging) = Battery.level(ctx)
            val prefs = Prefs.prefs(ctx)
            return JSONObject()
                .put("host", Prefs.host(ctx))
                .put("port", Prefs.port(ctx))
                .put("permissions", Admin.permissionsJson(ctx))
                .put("queue", ReportQueue.size(ctx))
                .put("battery", battery ?: JSONObject.NULL)
                .put("charging", charging)
                .put("currentApp", prefs.getString("currentApp", "") ?: "")
                .put("currentPkg", prefs.getString("currentPkg", "") ?: "")
                .put("notificationsToday", if (prefs.getString("notifDate", "") == Prefs.todayKey()) prefs.getInt("notifCount", 0) else 0)
                .put("shortsMinutes", prefs.getInt("shortsMinutes:${Prefs.todayKey()}", 0))
                .put("budgets", Budgets.toJson(ctx))
                .put("useful", usefulArr)
                .put("lock", JSONObject()
                    .put("active", LockManager.isLocked(ctx))
                    .put("minutesLeft", LockManager.minutesLeft(ctx))
                    .put("expiresAt", LockManager.expiresAtIso(ctx) ?: JSONObject.NULL))
                .put("usage", JSONObject()
                    .put("screenMinutes", total)
                    .put("unlocks", unlocks)
                    .put("learningMinutes", apps.filter {
                        it.verdict == "learning" || it.verdict == "productive"
                    }.sumOf { it.minutes })
                    .put("wasteMinutes", apps.filter { it.verdict == "waste" }.sumOf { it.minutes })
                    .put("apps", appsArr))
                .toString()
        }

        @JavascriptInterface
        fun saveConnection(host: String, port: Int) {
            Prefs.save(this@MainActivity, host, port)
            ReportQueue.enqueue(
                this@MainActivity, "connection",
                "Laptop address set to $host:$port on phone", false)
            thread {
                try {
                    Usage.syncToLaptop(applicationContext)
                    ReportQueue.flush(applicationContext)
                } catch (e: Exception) { }
            }
        }

        /** Connection self-test: reachable / sync / reporting, human reasons.
         *  Result delivered to window.__mbConnTest(jsonString). */
        @JavascriptInterface
        fun pairPhone(code: String) {
            thread {
                val (ok, msg) = LinkDiscovery.pair(applicationContext, code)
                if (ok) {
                    Prefs.prefs(applicationContext).edit()
                        .putString("linkCode", code.trim().uppercase()).apply()
                    try { Usage.syncToLaptop(applicationContext) } catch (e: Exception) { }
                }
                js("window.__mbPairResult && window.__mbPairResult(" +
                    JSONObject.quote(JSONObject().put("ok", ok).put("message", msg).toString()) + ")")
            }
        }

        @JavascriptInterface
        fun discoverLaptop() {
            thread {
                val host = LinkDiscovery.discover(applicationContext)
                js("window.__mbDiscover && window.__mbDiscover(" +
                    JSONObject.quote(host ?: "") + ")")
            }
        }

        @JavascriptInterface
        fun testConnection() {
            thread {
                val ctx = applicationContext
                fun reason(err: String?): String = when {
                    err == null -> ""
                    !Api.tailscaleUp(ctx) ->
                        "Tailscale is off on this phone. Open Tailscale, sign in with the same account as your laptop, and switch it on."
                    err == "timeout" ->
                        "Laptop did not answer. Make sure Markbook is open on the laptop and Tailscale is on there too."
                    err == "unreachable" ->
                        "Cannot reach that address. Check the laptop address below matches Tailscale on your laptop."
                    err.startsWith("http:") ->
                        "Laptop answered but refused. Pull the latest Markbook on the laptop and reopen it."
                    else -> "Unexpected reply from laptop. Pull the latest Markbook and reopen it."
                }
                var ping = Api.request(ctx, "GET", "/api/ping", null, retries = 0)
                if (!ping.ok) { // same Wi-Fi? find laptop automatically
                    LinkDiscovery.discover(ctx)
                    ping = Api.request(ctx, "GET", "/api/ping", null, retries = 1)
                }
                val reachable = ping.ok && ping.json?.optBoolean("ok") == true
                var syncOk = false; var syncErr: String? = ping.error
                var reportOk = false; var reportErr: String? = ping.error
                if (reachable) {
                    val prog = Api.request(ctx, "GET", "/api/progress", null, retries = 1)
                    syncOk = prog.ok; syncErr = prog.error
                    reportOk = try { Usage.syncToLaptop(ctx) } catch (e: Exception) { false }
                    if (!reportOk) reportErr = "http:503"
                    if (reportOk) try { ReportQueue.flush(ctx) } catch (e: Exception) { }
                }
                val out = JSONObject()
                    .put("tailscale", Api.tailscaleUp(ctx))
                    .put("reachable", reachable)
                    .put("sync", syncOk)
                    .put("reporting", reportOk)
                    .put("host", Prefs.host(ctx)).put("port", Prefs.port(ctx))
                    .put("reason", when {
                        reachable && syncOk && reportOk -> ""
                        !reachable -> reason(ping.error)
                        !syncOk -> reason(syncErr)
                        else -> reason(reportErr)
                    })
                js("window.__mbConnTest && window.__mbConnTest(" +
                    JSONObject.quote(out.toString()) + ")")
            }
        }

        @JavascriptInterface
        fun syncNow() {
            thread {
                val ok = try { Usage.syncToLaptop(applicationContext) } catch (e: Exception) { false }
                val sent = try { ReportQueue.flush(applicationContext) } catch (e: Exception) { 0 }
                runOnUiThread {
                    Toast.makeText(
                        this@MainActivity,
                        if (ok) "Synced with your laptop"
                        else "Laptop not reachable — will sync automatically",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }

        @JavascriptInterface
        fun reportEvent(type: String, message: String, important: String) {
            ReportQueue.enqueue(
                this@MainActivity, type, message, important == "true")
        }

        @JavascriptInterface
        fun grantPermission(key: String) {
            runOnUiThread { Admin.grant(this@MainActivity, key) }
        }

        @JavascriptInterface
        fun adminAction(key: String, arg: String) {
            runOnUiThread {
                val msg = Admin.action(this@MainActivity, key, arg)
                Toast.makeText(this@MainActivity, msg, Toast.LENGTH_LONG).show()
            }
        }

        @JavascriptInterface
        fun setBudget(pkg: String, minutes: Int): String =
            "App limits can only be changed on your laptop Markbook."

        @JavascriptInterface
        fun openExternal(url: String) {
            runOnUiThread { this@MainActivity.openExternal(url) }
        }

        @JavascriptInterface
        fun openApp(pkg: String, fallbackUrl: String) {
            runOnUiThread { this@MainActivity.openApp(pkg, fallbackUrl) }
        }

        @JavascriptInterface
        fun notify(title: String, body: String) {
            Admin.notify(this@MainActivity, title, body)
        }

        @JavascriptInterface
        fun speak(text: String, lang: String) {
            if (ttsFailed) {
                runOnUiThread { Toast.makeText(this@MainActivity,
                    "Speech unavailable — install a text-to-speech engine in Settings",
                    Toast.LENGTH_LONG).show() }
                return
            }
            if (!ttsReady) {
                pendingSpeak = Pair(text, lang)
                runOnUiThread { Toast.makeText(this@MainActivity,
                    "Preparing voice…", Toast.LENGTH_SHORT).show() }
                return
            }
            runOnUiThread { speakNow(text, lang) }
        }

        @JavascriptInterface
        fun startVoice() {
            runOnUiThread {
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) !=
                    PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 8)
                    js("window.__markbookVoiceResult && window.__markbookVoiceResult('', 'Allow microphone, then tap Talk again.')")
                    return@runOnUiThread
                }
                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                        RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
                    putExtra(RecognizerIntent.EXTRA_PROMPT, "Talk to Markbook")
                }
                try {
                    startActivityForResult(intent, 43)
                } catch (e: Exception) {
                    js("window.__markbookVoiceResult && window.__markbookVoiceResult('', 'Speech recognition unavailable on this phone.')")
                }
            }
        }

        @JavascriptInterface
        fun startPhoneLock(minutes: Int) {
            LockManager.startFromPhone(this@MainActivity, minutes) { ok, msg ->
                js("window.__markbookLockResult && window.__markbookLockResult($ok, ${jsString(msg)})")
            }
        }

        @JavascriptInterface
        fun verifyPhoneLock(code: String) {
            LockManager.verifyCode(this@MainActivity, code) { ok, msg ->
                js("window.__markbookLockResult && window.__markbookLockResult($ok, ${jsString(msg)})")
            }
        }

        @JavascriptInterface
        fun saveTextFile(name: String, text: String) {
            thread {
                val safeName = name.replace(Regex("[^A-Za-z0-9._-]"), "_")
                var saved = false
                try {
                    if (Build.VERSION.SDK_INT >= 29) {
                        val values = ContentValues().apply {
                            put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                            put(MediaStore.Downloads.MIME_TYPE, "text/plain")
                            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                        }
                        val uri = contentResolver.insert(
                            MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        if (uri != null) {
                            contentResolver.openOutputStream(uri)?.use {
                                it.write(text.toByteArray(Charsets.UTF_8))
                            }
                            saved = true
                        }
                    } else {
                        @Suppress("DEPRECATION")
                        val dir = Environment.getExternalStoragePublicDirectory(
                            Environment.DIRECTORY_DOWNLOADS)
                        dir.mkdirs()
                        File(dir, safeName).writeText(text)
                        saved = true
                    }
                } catch (e: Exception) { }
                runOnUiThread {
                    Toast.makeText(
                        this@MainActivity,
                        if (saved) "Saved to Downloads" else "Could not save the file",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }
    }

    @Deprecated("Activity result for voice/file chooser")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == 42) {
            val uri = if (resultCode == RESULT_OK) data?.data else null
            fileCallback?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
            fileCallback = null
        } else if (requestCode == 43) {
            val text = if (resultCode == RESULT_OK) {
                data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
            } else null
            if (!text.isNullOrBlank()) {
                js("window.__markbookVoiceResult && window.__markbookVoiceResult(${jsString(text)}, '')")
            } else {
                js("window.__markbookVoiceResult && window.__markbookVoiceResult('', 'Did not catch that. Try again.')")
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (LockManager.isLocked(this)) {
            startActivity(Intent(this, LockActivity::class.java))
            return
        }
        // Refresh permission/budget UI if Phone section is open; auto-report.
        if (::web.isInitialized) {
            web.evaluateJavascript(
                "if(window.__markbookReal&&window.__markbookReal.load)window.__markbookReal.load();",
                null
            )
        }
        thread {
            try {
                ReportQueue.flush(applicationContext)
                Limits.check(applicationContext)
            } catch (e: Exception) { }
        }
    }

    @Deprecated("WebView back navigation")
    override fun onBackPressed() {
        if (!::web.isInitialized) { super.onBackPressed(); return }
        web.evaluateJavascript(
            "(function(){return window.__markbookBack ? String(window.__markbookBack()) : 'false'})()"
        ) { result ->
            if (result == null || !result.contains("true")) {
                @Suppress("DEPRECATION") super.onBackPressed()
            }
        }
    }

    override fun onDestroy() {
        try { tts?.stop(); tts?.shutdown() } catch (e: Exception) { }
        if (::web.isInitialized) web.destroy()
        super.onDestroy()
    }
}
