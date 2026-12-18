package com.ali.markbook

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import kotlin.concurrent.thread

/**
 * Persistent laptop-unlock lock screen.
 * Shows exact Markbook logo, countdown, laptop-code entry, emergency call.
 * Back is consumed; home/recents are redirected by accessibility service.
 * Honest limit: not Device Owner kiosk — Settings/admin removal stays possible.
 */
class LockActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var countdown: TextView
    private lateinit var codeInput: EditText
    @Volatile private var polling = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (android.os.Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true)
        if (android.os.Build.VERSION.SDK_INT >= 27) setTurnScreenOn(true)
        window.addFlags(
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
                WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
        )
        val bg = Color.parseColor("#0B101D")
        val ink = Color.parseColor("#F1F5F9")
        val muted = Color.parseColor("#94A3B8")
        val lime = Color.parseColor("#B7F04A")
        fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(bg)
            setPadding(dp(28), dp(28), dp(28), dp(28))
            if (android.os.Build.VERSION.SDK_INT >= 30) setOnApplyWindowInsetsListener { v, insets ->
                val bars = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                v.setPadding(dp(28) + bars.left, dp(28) + bars.top,
                    dp(28) + bars.right, dp(28) + bars.bottom)
                WindowInsets.CONSUMED
            }
        }
        // Exact Markbook logo (same build/icon.png as web/Electron app).
        root.addView(ImageView(this).apply {
            setImageResource(R.drawable.splash_logo)
            layoutParams = LinearLayout.LayoutParams(dp(96), dp(96)).apply {
                bottomMargin = dp(18)
            }
        })
        root.addView(TextView(this).apply {
            text = "Markbook Lock"
            textSize = 30f; setTextColor(ink); gravity = Gravity.CENTER
            setTypeface(typeface, Typeface.BOLD)
        })
        countdown = TextView(this).apply {
            textSize = 16f; setTextColor(muted); gravity = Gravity.CENTER
            setPadding(0, dp(12), 0, dp(20))
            setLineSpacing(0f, 1.3f)
        }
        root.addView(countdown)
        codeInput = EditText(this).apply {
            hint = "6-digit code from laptop"
            inputType = InputType.TYPE_CLASS_NUMBER
            gravity = Gravity.CENTER
            textSize = 24f
            setTextColor(ink)
            setHintTextColor(muted)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#111C30"))
                cornerRadius = dp(16).toFloat()
                setStroke(1, Color.parseColor("#2B3852"))
            }
            setPadding(dp(16), dp(14), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(12) }
        }
        root.addView(codeInput)
        root.addView(Button(this).apply {
            text = "Unlock with laptop code"
            textSize = 17f; minHeight = dp(56)
            setTextColor(Color.parseColor("#0B101D"))
            background = GradientDrawable().apply {
                setColor(lime); cornerRadius = dp(16).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(12) }
            setOnClickListener {
                val code = codeInput.text.toString().trim()
                if (code.length != 6) {
                    Toast.makeText(this@LockActivity, "Enter the 6-digit code shown on your laptop", Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                isEnabled = false
                LockManager.verifyCode(this@LockActivity, code) { ok, msg ->
                    runOnUiThread {
                        isEnabled = true
                        Toast.makeText(this@LockActivity, msg, Toast.LENGTH_LONG).show()
                        if (ok) finish()
                    }
                }
            }
        })
        root.addView(Button(this).apply {
            text = "Emergency call"
            textSize = 16f; minHeight = dp(52)
            setTextColor(ink)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#1B2438")); cornerRadius = dp(16).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener {
                try {
                    startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:")))
                } catch (e: Exception) { }
            }
        })
        root.addView(TextView(this).apply {
            text = "Unlock only from laptop Markbook: code above, or laptop Unlock button " +
                "(phone checks every ~10 seconds). Timed auto-expire is the safety exit."
            textSize = 13f; setTextColor(muted); gravity = Gravity.CENTER
            setPadding(0, dp(18), 0, 0)
            setLineSpacing(0f, 1.3f)
        })
        setContentView(root)
        root.requestApplyInsets()
        updateCountdown()
        startPolling()
    }

    private fun updateCountdown() {
        val mins = LockManager.minutesLeft(this)
        countdown.text = "Phone locked.\nGet the unlock code from your laptop Markbook.\n" +
            "Auto-expires in ${Fmt.dur(mins)}."
    }

    private fun startPolling() {
        if (polling) return
        polling = true
        thread {
            while (polling) {
                try {
                    LockManager.poll(applicationContext)
                    if (!LockManager.isLocked(applicationContext)) {
                        runOnUiThread {
                            Toast.makeText(this, "Unlocked from laptop ✓", Toast.LENGTH_LONG).show()
                            finish()
                        }
                        break
                    }
                    runOnUiThread { updateCountdown() }
                } catch (e: Exception) { }
                try { Thread.sleep(10_000L) } catch (e: InterruptedException) { break }
            }
            polling = false
        }
    }

    override fun onResume() {
        super.onResume()
        if (!LockManager.isLocked(this)) { finish(); return }
        updateCountdown()
        startPolling()
    }

    @Deprecated("Lock screen consumes back")
    override fun onBackPressed() {
        Toast.makeText(this, "Locked — unlock from your laptop Markbook", Toast.LENGTH_SHORT).show()
    }

    override fun onDestroy() {
        polling = false
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }
}
