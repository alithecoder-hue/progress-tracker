package com.ali.markbook

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.view.View

/** Simple animated bar chart (no chart library). */
class BarChartView(ctx: Context) : View(ctx) {
    private val d = resources.displayMetrics.density
    private val sp = resources.displayMetrics.scaledDensity
    var values: List<Float> = emptyList()
    var labels: List<String> = emptyList()
    var barColor: Int = Color.parseColor("#84CC16")
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var anim = 0f

    fun setData(v: List<Float>, l: List<String>) {
        values = v; labels = l; anim = 0f
        animate().cancel()
        val start = System.currentTimeMillis()
        post(object : Runnable {
            override fun run() {
                anim = ((System.currentTimeMillis() - start) / 700f).coerceIn(0f, 1f)
                invalidate()
                if (anim < 1f) postDelayed(this, 16)
            }
        })
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (values.isEmpty()) {
            paint.color = Color.parseColor("#94A3B8"); paint.textSize = 14f * sp
            canvas.drawText("No data yet — sync with laptop", 16f * d, height / 2f, paint)
            return
        }
        val max = (values.maxOrNull() ?: 1f).coerceAtLeast(1f)
        val slot = width.toFloat() / values.size
        val barW = slot * 0.55f
        val base = height - 22f * d
        values.forEachIndexed { i, v ->
            val h = (base - 18f * d) * (v / max) * anim
            paint.color = barColor
            val left = i * slot + (slot - barW) / 2
            canvas.drawRoundRect(RectF(left, base - h, left + barW, base), 5f * d, 5f * d, paint)
            paint.color = Color.parseColor("#CBD5E1"); paint.textSize = 12f * sp
            paint.textAlign = Paint.Align.CENTER
            canvas.drawText(v.toInt().toString(), left + barW / 2, base - h - 5f * d, paint)
            paint.color = Color.parseColor("#94A3B8"); paint.textSize = 11f * sp
            canvas.drawText(labels.getOrNull(i) ?: "", left + barW / 2, height - 6f * d, paint)
        }
        paint.textAlign = Paint.Align.LEFT
    }
}

/** GitHub-style consistency heat map from daily ratios 0..1. */
class HeatMapView(ctx: Context) : View(ctx) {
    private val d = resources.displayMetrics.density
    private val sp = resources.displayMetrics.scaledDensity
    var ratios: List<Float> = emptyList()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (ratios.isEmpty()) {
            paint.color = Color.parseColor("#94A3B8"); paint.textSize = 14f * sp
            canvas.drawText("Consistency map appears after sync", 16f * d, height / 2f, paint)
            return
        }
        val cols = 14
        val gap = 4f * d
        val cell = (width.toFloat() / cols) - gap
        ratios.takeLast(cols * 4).forEachIndexed { i, r ->
            val col = i % cols; val row = i / cols
            paint.color = when {
                r >= 0.9f -> Color.parseColor("#65A30D")
                r >= 0.6f -> Color.parseColor("#84CC16")
                r >= 0.3f -> Color.parseColor("#3F6212")
                r > 0f -> Color.parseColor("#365314")
                else -> Color.parseColor("#1E293B")
            }
            val x = col * (cell + gap); val y = row * (cell + gap)
            canvas.drawRoundRect(RectF(x, y, x + cell, y + cell), 4f * d, 4f * d, paint)
        }
    }
}
