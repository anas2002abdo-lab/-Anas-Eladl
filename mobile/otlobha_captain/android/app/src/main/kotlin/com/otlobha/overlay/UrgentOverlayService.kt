package com.otlobha.overlay

import android.app.Activity
import android.app.Notification
import android.app.PendingIntent
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TableLayout
import android.widget.TableRow
import android.widget.TextView
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Receives the urgent-order broadcast from the Dart FCM background handler
 * and starts the floating overlay service. The app itself is NOT opened:
 * it only opens after the user swipes «اسحب لفتح الطلب» on the overlay. */
class UrgentOverlayReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
            !Settings.canDrawOverlays(context)
        ) {
            return
        }
        val serviceIntent = Intent(context, UrgentOverlayService::class.java)
        intent.extras?.let { serviceIntent.putExtras(it) }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(serviceIntent)
            } else {
                context.startService(serviceIntent)
            }
        } catch (_: Exception) {
            try {
                context.startService(serviceIntent)
            } catch (_: Exception) {
            }
        }
    }
}

class UrgentOverlayService : Service() {
    private var windowManager: WindowManager? = null
    private var rootView: View? = null
    private var mediaPlayer: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private val handler = Handler(Looper.getMainLooper())
    private var payloadJson: String = ""
    private var finished = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        finished = false
        payloadJson = intent?.getStringExtra("payload_json") ?: ""
        acquireWakeLock()
        startForegroundWithNotification(intent)
        showOverlay(intent)
        startSoundAndVibration()
        handler.removeCallbacksAndMessages(null)
        handler.postDelayed({ finishAlert(openApp = false) }, 60_000L)
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        cleanup()
        super.onDestroy()
    }

    private fun dp(value: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        value.toFloat(),
        resources.displayMetrics,
    ).toInt()

    private fun startForegroundWithNotification(intent: Intent?) {
        val channelId = "otlobha_urgent_wake_v2_channel"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(NotificationManager::class.java)
            if (manager.getNotificationChannel(channelId) == null) {
                manager.createNotificationChannel(
                    NotificationChannel(
                        channelId,
                        "نافذة الطلب العاجل",
                        NotificationManager.IMPORTANCE_HIGH,
                    ).apply {
                        description = "نافذة عائمة لطلب جديد في اطلبها"
                        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                        setSound(null, null)
                        enableVibration(false)
                    },
                )
            }
        }
        val iconId = resources.getIdentifier("ic_launcher", "mipmap", packageName)
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, channelId)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        val wakeIntent = Intent(this, UrgentWakeActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val wakePending = PendingIntent.getActivity(
            this, 9483, wakeIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = builder
            .setContentTitle(intent?.getStringExtra("title") ?: "طلب جديد في اطلبها")
            .setContentText("اسحب لفتح الطلب")
            .setSmallIcon(if (iconId != 0) iconId else android.R.drawable.ic_dialog_alert)
            .setOngoing(true)
            .setCategory(Notification.CATEGORY_CALL)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setFullScreenIntent(wakePending, true)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                // FOREGROUND_SERVICE_TYPE_SHORT_SERVICE = 2048; the alert
                // lives at most 60 seconds, well inside the short-service cap.
                startForeground(9482, notification, 2048)
            } else {
                startForeground(9482, notification)
            }
        } catch (_: Exception) {
            try {
                startForeground(9482, notification)
            } catch (_: Exception) {
            }
        }
    }

    private fun rounded(color: Int, radiusDp: Int): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(color)
            cornerRadius = dp(radiusDp).toFloat()
        }

    private fun gradient(colors: IntArray, radiusDp: Int): GradientDrawable =
        GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, colors).apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(radiusDp).toFloat()
        }

    private fun text(
        value: String,
        sizeSp: Float,
        color: Int,
        bold: Boolean = false,
        gravity: Int = Gravity.START,
    ): TextView = TextView(this).apply {
        text = value
        textSize = sizeSp
        setTextColor(color)
        this.gravity = gravity
        if (bold) typeface = Typeface.DEFAULT_BOLD
        includeFontPadding = true
    }

    private fun detailCell(label: String, value: String): LinearLayout =
        LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(10), dp(6), dp(10), dp(6))
            addView(text(label, 12f, Color.parseColor("#64748B")))
            addView(
                text(
                    value.ifBlank { "—" },
                    17f,
                    Color.parseColor("#0F172A"),
                    bold = true,
                ),
            )
        }

    private fun showOverlay(intent: Intent?) {
        removeOverlay()
        val roleLabel = intent?.getStringExtra("role_label") ?: "طلب جديد"
        val title = intent?.getStringExtra("title") ?: "طلب جديد في اطلبها"
        val orderNumber = intent?.getStringExtra("order_number") ?: ""
        val zone = intent?.getStringExtra("zone_name") ?: ""
        val items = intent?.getStringExtra("items_count") ?: ""
        val payment = intent?.getStringExtra("payment_method") ?: ""
        val orderTime = intent?.getStringExtra("order_time")?.takeIf { it.isNotBlank() }
            ?: SimpleDateFormat("hh:mm a", Locale("ar")).format(Date())

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            background = rounded(Color.WHITE, 28)
            elevation = dp(16).toFloat()
            clipToOutline = true
        }

        // Header: red gradient, brand + role + close.
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(18), dp(14), dp(10), dp(14))
            background = gradient(
                intArrayOf(Color.parseColor("#7F1517"), Color.parseColor("#A92224")),
                0,
            )
        }
        header.addView(
            text("🛵 اطلبها", 23f, Color.WHITE, bold = true),
        )
        header.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
        header.addView(
            text(roleLabel, 16f, Color.parseColor("#FDE68A"), bold = true),
        )
        val close = text("✕", 22f, Color.WHITE, bold = true, gravity = Gravity.CENTER).apply {
            setPadding(dp(14), dp(4), dp(10), dp(4))
            setOnClickListener { finishAlert(openApp = false) }
        }
        header.addView(close)
        card.addView(header)

        // Title + order number.
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(14), dp(18), dp(4))
        }
        body.addView(
            text(title, 19f, Color.parseColor("#0F172A"), bold = true, gravity = Gravity.CENTER),
        )
        if (orderNumber.isNotBlank()) {
            body.addView(
                text(
                    "رقم الطلب: #$orderNumber",
                    14f,
                    Color.parseColor("#A92224"),
                    bold = true,
                    gravity = Gravity.CENTER,
                ),
            )
        }

        // 2x2 details grid like the reference image.
        val table = TableLayout(this).apply {
            isStretchAllColumns = true
            setPadding(0, dp(8), 0, dp(4))
        }
        val row1 = TableRow(this)
        row1.addView(detailCell("🕐 وقت الطلب:", orderTime))
        row1.addView(detailCell("📍 منطقة الطلب:", zone))
        val row2 = TableRow(this)
        row2.addView(
            detailCell(
                "🛒 عدد الأصناف:",
                if (items.isBlank()) "" else "$items أصناف",
            ),
        )
        row2.addView(detailCell("💳 طريقة الدفع:", payment))
        table.addView(row1)
        table.addView(row2)
        body.addView(table)
        card.addView(body)

        // Swipe bar: red gradient, yellow thumb, «اسحب لفتح الطلب».
        val swipe = FrameLayout(this).apply {
            background = gradient(
                intArrayOf(Color.parseColor("#A92224"), Color.parseColor("#7F1517")),
                999,
            )
        }
        val swipeParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(68),
        ).apply {
            setMargins(dp(16), dp(10), dp(16), dp(18))
        }
        val swipeLabel = text(
            "اسحب لفتح الطلب",
            19f,
            Color.WHITE,
            bold = true,
            gravity = Gravity.CENTER,
        )
        swipe.addView(
            swipeLabel,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            ),
        )
        val thumb = text(
            "»",
            30f,
            Color.parseColor("#7F1517"),
            bold = true,
            gravity = Gravity.CENTER,
        ).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#FACC15"))
            }
        }
        val thumbParams = FrameLayout.LayoutParams(dp(58), dp(58)).apply {
            gravity = Gravity.CENTER_VERTICAL or Gravity.LEFT
            leftMargin = dp(5)
        }
        swipe.addView(thumb, thumbParams)

        var downX = 0f
        var drag = 0f
        swipe.setOnTouchListener { view, event ->
            val maxDrag = (view.width - dp(58) - dp(10)).coerceAtLeast(1).toFloat()
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.rawX
                    drag = 0f
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    drag = (event.rawX - downX).coerceIn(0f, maxDrag)
                    thumb.translationX = drag
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (drag >= maxDrag * 0.62f) {
                        finishAlert(openApp = true)
                    } else {
                        thumb.animate().translationX(0f).setDuration(180).start()
                        drag = 0f
                    }
                    true
                }
                else -> false
            }
        }
        card.addView(swipe, swipeParams)

        val wm = getSystemService(WindowManager::class.java)
        windowManager = wm
        val displayWidth = resources.displayMetrics.widthPixels
        val params = WindowManager.LayoutParams(
            displayWidth - dp(24),
            WindowManager.LayoutParams.WRAP_CONTENT,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            } else {
                @Suppress("DEPRECATION")
                WindowManager.LayoutParams.TYPE_PHONE
            },
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
                @Suppress("DEPRECATION")
                WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            y = dp(48)
        }
        try {
            wm.addView(card, params)
            rootView = card
        } catch (_: Exception) {
            finishAlert(openApp = false)
        }
    }

    private fun startSoundAndVibration() {
        try {
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            if (uri != null) {
                mediaPlayer?.release()
                mediaPlayer = MediaPlayer().apply {
                    setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ALARM)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build(),
                    )
                    setDataSource(this@UrgentOverlayService, uri)
                    isLooping = true
                    prepare()
                    start()
                }
            }
        } catch (_: Exception) {
        }
        try {
            vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                getSystemService(VibratorManager::class.java)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(VIBRATOR_SERVICE) as? Vibrator
            }
            val pattern = longArrayOf(0, 500, 160, 500, 160, 700)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator?.vibrate(VibrationEffect.createWaveform(pattern, 0))
            } else {
                @Suppress("DEPRECATION")
                vibrator?.vibrate(pattern, 0)
            }
        } catch (_: Exception) {
        }
    }

    private fun acquireWakeLock() {
        try {
            val pm = getSystemService(POWER_SERVICE) as PowerManager
            wakeLock?.release()
            @Suppress("DEPRECATION")
            wakeLock = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK or
                    PowerManager.ACQUIRE_CAUSES_WAKEUP or
                    PowerManager.ON_AFTER_RELEASE,
                "otlobha:urgent-overlay",
            ).apply {
                setReferenceCounted(false)
                acquire(65_000L)
            }
        } catch (_: Exception) {
        }
    }

    private fun finishAlert(openApp: Boolean) {
        if (finished) return
        finished = true
        handler.removeCallbacksAndMessages(null)
        if (openApp) {
            // Hand the payload to the Flutter side through the same storage
            // shared_preferences uses, then open the app. This is the first
            // moment the app itself comes to the front.
            try {
                if (payloadJson.isNotBlank()) {
                    getSharedPreferences("FlutterSharedPreferences", MODE_PRIVATE)
                        .edit()
                        .putString("flutter.otlobha_urgent_open_payload", payloadJson)
                        .apply()
                }
            } catch (_: Exception) {
            }
            try {
                val launch = packageManager.getLaunchIntentForPackage(packageName)
                if (launch != null) {
                    launch.addFlags(
                        Intent.FLAG_ACTIVITY_NEW_TASK or
                            Intent.FLAG_ACTIVITY_CLEAR_TOP or
                            Intent.FLAG_ACTIVITY_SINGLE_TOP,
                    )
                    startActivity(launch)
                }
            } catch (_: Exception) {
            }
        }
        cleanup()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun removeOverlay() {
        val view = rootView ?: return
        rootView = null
        try {
            windowManager?.removeView(view)
        } catch (_: Exception) {
        }
    }

    private fun cleanup() {
        removeOverlay()
        try {
            mediaPlayer?.stop()
        } catch (_: Exception) {
        }
        try {
            mediaPlayer?.release()
        } catch (_: Exception) {
        }
        mediaPlayer = null
        try {
            vibrator?.cancel()
        } catch (_: Exception) {
        }
        vibrator = null
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
        wakeLock = null
    }
}

/** Transparent activity launched by the full-screen intent: turns the
 * screen on and shows over the lock screen like a call, then finishes.
 * The floating window itself carries the swipe; the app stays closed. */
class UrgentWakeActivity : Activity() {
    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }
        @Suppress("DEPRECATION")
        window.addFlags(
            WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
                WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD,
        )
        Handler(Looper.getMainLooper()).postDelayed({ finish() }, 400L)
    }
}
