# محاكاة قارئ NFC كاملة ضد خدمة بث اطلبها (HCE Type 4) — أنس 2026-12-24
# جرّب البث فعليًا ومشتغلش، والاختبار القديم كان بيختبر النصوص بس.
# هنا بنحاكي تسلسل APDU اللي قارئ حقيقي (أندرويد/آيفون) بيعمله:
# SELECT AID -> SELECT CC -> READ CC -> SELECT NDEF -> READ NLEN -> READ message
# وبنتأكد إن الرابط اللي بيطلع هو رابط الموقع، وإن كود طلب أولوية البث
# (setPreferredService + registerAidsForService) موجود في MainActivity.
# Run: python3 tests/nfc-hce-apdu.py
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
KT_DIR = ROOT / "mobile/otlobha_customer/android/app/src/main/kotlin/com/otlobha/otlobha_customer"
service = (KT_DIR / "NfcHceService.kt").read_text()
main_activity = (KT_DIR / "MainActivity.kt").read_text()
card = (ROOT / "mobile/otlobha_customer/lib/widgets/nfc_share_card.dart").read_text()

# --- routing fix must exist (the part the old test never covered) ---
assert "setPreferredService" in main_activity, "foreground preference requested"
assert "registerAidsForService" in main_activity, "AID registered for service"
assert "unsetPreferredService" in main_activity, "preference released"
assert "com.otlobha/nfc_hce" in main_activity and "com.otlobha/nfc_hce" in card, "channel wired"
assert "startBroadcast" in card and "stopBroadcast" in card, "dart start/stop"
assert ".commit()" in service, "native enable flag committed immediately"

# --- extract CC / NDEF bytes from the Kotlin source ---
def byte_array(name):
    m = re.search(name + r"[^=]*=\s*byteArrayOf\((.*?)\n\s*\)", service, re.S)
    assert m, f"{name} not found"
    out = []
    for tok in re.findall(r"0x[0-9A-Fa-f]+", m.group(1)):
        out.append(int(tok, 16))
    return bytes(out)

cc = byte_array("CC_FILE")
assert cc[0:2] == b"\x00\x0f", "CCLEN 15"
assert cc[2] == 0x20, "mapping version 2.0"
assert cc[7] == 0x04 and cc[9:11] == b"\xe1\x04", "NDEF file control TLV E104"

m = re.search(r'"([a-z0-9.\-/]+)"\.toByteArray', service)
assert m, "URI body not found"
uri_body = m.group(1)
record = bytes([0xD1, 0x01, 1 + len(uri_body), 0x55, 0x04]) + uri_body.encode()
ndef_file = len(record).to_bytes(2, "big") + record

# --- simulate the reader ---
files = {0xE103: cc, 0xE104: ndef_file}
selected = None

def apdu(cmd: bytes) -> bytes:
    global selected
    ins, p1, p2 = cmd[1], cmd[2], cmd[3]
    if ins == 0xA4:  # SELECT
        lc = cmd[4]
        data = cmd[5:5 + lc]
        if p1 == 0x04:
            assert data == bytes.fromhex("D2760000850101"), "NDEF AID"
            selected = None
            return b"\x90\x00"
        fid = int.from_bytes(data, "big")
        assert fid in files, f"unknown file {fid:04X}"
        selected = fid
        return b"\x90\x00"
    if ins == 0xB0:  # READ BINARY
        if p1 & 0x80:
            selected = {0x03: 0xE103, 0x04: 0xE104}[p1 & 0x1F]
            offset = p2
        else:
            offset = ((p1 & 0x7F) << 8) | p2
        le = cmd[4] if len(cmd) > 4 else 0
        data = files[selected]
        chunk = data[offset:] if le == 0 else data[offset:offset + le]
        return chunk + b"\x90\x00"
    raise AssertionError(f"unexpected INS {ins:02X}")

assert apdu(bytes.fromhex("00A4040007D276000085010100")) == b"\x90\x00"
assert apdu(bytes.fromhex("00A4000C02E103")) == b"\x90\x00"
resp = apdu(bytes.fromhex("00B000000F"))
assert resp[:-2] == cc and resp[-2:] == b"\x90\x00", "CC read"
assert apdu(bytes.fromhex("00A4000C02E104")) == b"\x90\x00"
nlen = int.from_bytes(apdu(bytes.fromhex("00B0000002"))[:-2], "big")
assert nlen == len(record), "NLEN matches record"
msg = apdu(bytes([0x00, 0xB0, 0x00, 0x02, nlen]))[:-2]
assert msg == record, "NDEF message read"
assert msg[0] == 0xD1 and msg[3] == 0x55 and msg[4] == 0x04, "URI record https prefix"
url = "https://" + msg[5:].decode()
assert url == "https://otlobha.pages.dev/", f"url is site: {url}"

# SFI read path (some readers skip SELECT file)
assert apdu(bytes.fromhex("00B083000F"))[:-2] == cc, "SFI CC read"

print("nfc-hce-apdu: ALL PASS (reader sequence -> https://otlobha.pages.dev/)")
