package com.otlobha.otlobha_customer

import android.content.Context
import android.nfc.cardemulation.HostApduService
import android.os.Bundle

/**
 * «شارك اطلبها بـNFC» موبايل لموبايل (أنس 2026-12-24):
 * الموبايل يتصرف كتاج NFC من النوع الرابع (HCE) فيه رابط الموقع،
 * فموبايل صاحبك (أندرويد أو آيفون) يقرأه ويفتح اطلبها على طول.
 *
 * البث ما بيشتغلش إلا لما المستخدم يدوس «ابدأ البث بـNFC» في «حسابي»:
 * Flutter بيكتب علم التفعيل ووقت الانتهاء في SharedPreferences،
 * والخدمة دي بتتحقق منهم قبل ما ترد على أي قارئ.
 */
class NfcHceService : HostApduService() {

    private var selectedFile: Int = FILE_NONE

    override fun processCommandApdu(commandApdu: ByteArray?, extras: Bundle?): ByteArray {
        if (commandApdu == null || !isBroadcastEnabled()) {
            return SW_FILE_NOT_FOUND
        }
        if (commandApdu.size < 4) return SW_WRONG_LENGTH

        val ins = commandApdu[1].toInt() and 0xFF
        return when (ins) {
            INS_SELECT -> handleSelect(commandApdu)
            INS_READ_BINARY -> handleReadBinary(commandApdu)
            INS_UPDATE_BINARY -> SW_COMMAND_NOT_ALLOWED
            else -> SW_INS_NOT_SUPPORTED
        }
    }

    override fun onDeactivated(reason: Int) {
        selectedFile = FILE_NONE
    }

    private fun isBroadcastEnabled(): Boolean = isBroadcastEnabled(this)

    private fun handleSelect(apdu: ByteArray): ByteArray {
        val p1 = apdu[2].toInt() and 0xFF
        val lc = if (apdu.size > 4) apdu[4].toInt() and 0xFF else 0
        if (apdu.size < 5 + lc) return SW_WRONG_LENGTH
        val data = apdu.copyOfRange(5, 5 + lc)

        // SELECT by AID (P1=0x04): NDEF application D2760000850101
        if (p1 == 0x04) {
            return if (data.contentEquals(NDEF_AID)) {
                selectedFile = FILE_NONE
                SW_OK
            } else {
                SW_FILE_NOT_FOUND
            }
        }
        // SELECT by file id (P1=0x00): CC file E103 / NDEF file E104
        if (p1 == 0x00 && data.size == 2) {
            val fileId = ((data[0].toInt() and 0xFF) shl 8) or (data[1].toInt() and 0xFF)
            return when (fileId) {
                FILE_CC, FILE_NDEF -> {
                    selectedFile = fileId
                    SW_OK
                }
                else -> SW_FILE_NOT_FOUND
            }
        }
        return SW_FILE_NOT_FOUND
    }

    private fun handleReadBinary(apdu: ByteArray): ByteArray {
        // بعض القراء بيقرأوا بـShort File ID في P1 (بت 8 مضبوط) من غير SELECT ملف.
        val p1 = apdu[2].toInt() and 0xFF
        if (p1 and 0x80 != 0) {
            selectedFile = when (p1 and 0x1F) {
                0x03 -> FILE_CC
                0x04 -> FILE_NDEF
                else -> return SW_FILE_NOT_FOUND
            }
        }
        val file = when (selectedFile) {
            FILE_CC -> CC_FILE
            FILE_NDEF -> NDEF_FILE
            else -> return SW_FILE_NOT_FOUND
        }
        val offset = if (p1 and 0x80 != 0) {
            apdu[3].toInt() and 0xFF
        } else {
            ((apdu[2].toInt() and 0x7F) shl 8) or (apdu[3].toInt() and 0xFF)
        }
        val le = if (apdu.size > 4) apdu[4].toInt() and 0xFF else 0
        if (offset >= file.size) return SW_WRONG_OFFSET
        val length = if (le == 0) file.size - offset else minOf(le, file.size - offset)
        return file.copyOfRange(offset, offset + length) + SW_OK
    }

    companion object {
        const val NDEF_AID_HEX = "D2760000850101"

        private const val PREFS_NAME = "FlutterSharedPreferences"
        private const val KEY_ENABLED = "flutter.nfc_hce_enabled"
        private const val KEY_UNTIL = "flutter.nfc_hce_until"

        /** التفعيل من الكود الأصلي مباشرة وبـcommit فوري، مش انتظار كتابة Flutter. */
        fun setBroadcastEnabled(context: Context, enabled: Boolean, untilMs: Long) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_ENABLED, enabled)
                .putString(KEY_UNTIL, untilMs.toString())
                .commit()
        }

        fun isBroadcastEnabled(context: Context): Boolean {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            if (!prefs.getBoolean(KEY_ENABLED, false)) return false
            val until = prefs.getString(KEY_UNTIL, "0")?.toLongOrNull() ?: 0L
            return System.currentTimeMillis() < until
        }

        private const val FILE_NONE = 0
        private const val FILE_CC = 0xE103
        private const val FILE_NDEF = 0xE104

        private const val INS_SELECT = 0xA4
        private const val INS_READ_BINARY = 0xB0
        private const val INS_UPDATE_BINARY = 0xD6

        private val SW_OK = byteArrayOf(0x90.toByte(), 0x00)
        private val SW_FILE_NOT_FOUND = byteArrayOf(0x6A.toByte(), 0x82.toByte())
        private val SW_WRONG_LENGTH = byteArrayOf(0x67.toByte(), 0x00)
        private val SW_WRONG_OFFSET = byteArrayOf(0x6B.toByte(), 0x00)
        private val SW_COMMAND_NOT_ALLOWED = byteArrayOf(0x69.toByte(), 0x86.toByte())
        private val SW_INS_NOT_SUPPORTED = byteArrayOf(0x6D.toByte(), 0x00)

        private val NDEF_AID = byteArrayOf(
            0xD2.toByte(), 0x76, 0x00, 0x00, 0x85.toByte(), 0x01, 0x01,
        )

        // Capability Container: CCLEN=000F, mapping v2.0, MLe=003B, MLc=0034,
        // NDEF file control TLV: file E104, max 00FF bytes, read free, write none.
        private val CC_FILE = byteArrayOf(
            0x00, 0x0F, 0x20, 0x00, 0x3B, 0x00, 0x34,
            0x04, 0x06, 0xE1.toByte(), 0x04, 0x00, 0xFF.toByte(), 0x00, 0xFF.toByte(),
        )

        // NDEF file: NLEN (2 bytes) + one URI record for https://otlobha.pages.dev/
        // Record: D1 01 13 55 04 + "otlobha.pages.dev/" (0x04 = https:// prefix)
        private val NDEF_MESSAGE: ByteArray =
            byteArrayOf(0xD1.toByte(), 0x01, 0x13, 0x55, 0x04) +
                "otlobha.pages.dev/".toByteArray(Charsets.US_ASCII)

        private val NDEF_FILE: ByteArray =
            byteArrayOf(
                (NDEF_MESSAGE.size shr 8).toByte(),
                (NDEF_MESSAGE.size and 0xFF).toByte(),
            ) + NDEF_MESSAGE
    }
}
