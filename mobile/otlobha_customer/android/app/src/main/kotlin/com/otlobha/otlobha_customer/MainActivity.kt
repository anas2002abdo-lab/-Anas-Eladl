package com.otlobha.otlobha_customer

import android.content.ComponentName
import android.nfc.NfcAdapter
import android.nfc.cardemulation.CardEmulation
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/**
 * بث NFC موبايل لموبايل (إصلاح 2026-12-24):
 * أنس جرّب البث فعليًا ومشتغلش. السبب الأقوى إن التطبيق كان بيكتب علم
 * التفعيل بس، من غير ما يطلب من أندرويد توجيه بث NDEF لخدمته وهو في
 * الواجهة؛ فلو في تطبيق محفظة/خدمة افتراضية مسجلة نفس الـAID على
 * الموبايل، البث بيروح لها وخدمتنا ما بتتندهش أصلًا.
 *
 * هنا عند «ابدأ البث»: نكتب العلم من الكود الأصلي مباشرة (commit فوري)،
 * نسجّل الـAID لخدمتنا، ونطلب setPreferredService طول ما التطبيق في
 * الواجهة، ونعيد الطلب في onResume لو نافذة البث لسه شغالة.
 */
class MainActivity : FlutterActivity() {

    private val hceComponent: ComponentName
        get() = ComponentName(this, NfcHceService::class.java)

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, NFC_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "startBroadcast" -> {
                        val minutes = call.argument<Int>("minutes") ?: 2
                        result.success(startBroadcast(minutes))
                    }
                    "stopBroadcast" -> {
                        stopBroadcast()
                        result.success(true)
                    }
                    else -> result.notImplemented()
                }
            }
    }

    override fun onResume() {
        super.onResume()
        // أندرويد ما بيحفظش أولوية الواجهة؛ لو البث لسه في نافذته نعيد طلبها.
        if (NfcHceService.isBroadcastEnabled(this)) {
            requestForegroundPreference()
        }
    }

    override fun onPause() {
        // الأولوية للواجهة بس؛ نسيبها لما التطبيق يخرج من الواجهة.
        runCatching {
            val adapter = NfcAdapter.getDefaultAdapter(this)
            if (adapter != null) {
                CardEmulation.getInstance(adapter).unsetPreferredService(this)
            }
        }
        super.onPause()
    }

    private fun startBroadcast(minutes: Int): Map<String, Boolean> {
        val until = System.currentTimeMillis() + minutes * 60_000L
        NfcHceService.setBroadcastEnabled(this, true, until)

        var registered = false
        var preferred = false
        var isDefault = false
        val adapter = NfcAdapter.getDefaultAdapter(this)
        if (adapter != null) {
            val emulation = CardEmulation.getInstance(adapter)
            registered = runCatching {
                emulation.registerAidsForService(
                    hceComponent,
                    CardEmulation.CATEGORY_OTHER,
                    listOf(NfcHceService.NDEF_AID_HEX),
                )
            }.getOrDefault(false)
            preferred = requestForegroundPreference()
            isDefault = runCatching {
                emulation.isDefaultServiceForCategory(
                    hceComponent,
                    CardEmulation.CATEGORY_OTHER,
                )
            }.getOrDefault(false)
        }
        return mapOf(
            "registered" to registered,
            "preferred" to preferred,
            "isDefault" to isDefault,
        )
    }

    private fun stopBroadcast() {
        NfcHceService.setBroadcastEnabled(this, false, 0L)
        runCatching {
            val adapter = NfcAdapter.getDefaultAdapter(this)
            if (adapter != null) {
                CardEmulation.getInstance(adapter).unsetPreferredService(this)
            }
        }
    }

    private fun requestForegroundPreference(): Boolean {
        val adapter = NfcAdapter.getDefaultAdapter(this) ?: return false
        return runCatching {
            CardEmulation.getInstance(adapter).setPreferredService(this, hceComponent)
        }.getOrDefault(false)
    }

    companion object {
        private const val NFC_CHANNEL = "com.otlobha/nfc_hce"
    }
}
