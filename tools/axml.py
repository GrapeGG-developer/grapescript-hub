#!/usr/bin/env python3
"""Читает packageName/versionCode/versionName/label из APK по HTTP Range.

Качает не APK целиком, а три куска: хвост zip (EOCD) → central directory →
сжатый AndroidManifest.xml. Для 80-МБ APK это ~120 КБ трафика.

Использование:
    from axml import badge_url
    info = badge_url("https://github.com/…/app.apk")
"""
import struct
import zlib
import urllib.request
import urllib.error

UA = {"User-Agent": "grapescript-agent"}


# ---------- загрузка по частям ----------
def _open(url, start=None, end=None, token=None, depth=0):
    headers = dict(UA)
    if start is not None:
        headers["Range"] = f"bytes={start}-{'' if end is None else end}"
    if token and "api.github.com" in url:
        headers["Authorization"] = f"Bearer {token}"
    if token and "api.github.com" in url:
        headers["Accept"] = "application/octet-stream"
    req = urllib.request.Request(url, headers=headers)
    try:
        return urllib.request.urlopen(req, timeout=60)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"HTTP {e.code} на {url[:80]}")


def fetch_range(url, start, end, token=None):
    """Возвращает (bytes, total_size). Идёт по редиректам вручную."""
    cur, tries = url, 0
    while tries < 5:
        tries += 1
        resp = _open(cur, start, end, token)
        # asset API отдаёт 302 на objects.githubusercontent.com
        if resp.status in (301, 302, 303, 307, 308):
            loc = resp.headers.get("Location")
            if not loc:
                break
            cur = loc
            token = None          # на CDN токен не отправляем
            continue
        data = resp.read()
        total = resp.headers.get("Content-Range", "").rsplit("/", 1)[-1]
        total = int(total) if total.isdigit() else None
        return data, total
    raise RuntimeError("слишком много редиректов")


# ---------- бинарный XML ----------
def _string_pool(buf, base):
    scount, stcount, flags, sstart, tstart = struct.unpack_from("<IIIII", buf, base + 8)
    utf8 = bool(flags & 0x100)
    out = []
    for i in range(scount):
        off = struct.unpack_from("<I", buf, base + 28 + i * 4)[0]
        p = base + sstart + off
        if utf8:
            n = buf[p]; p += 1
            if n & 0x80:
                n = ((n & 0x7F) << 8) | buf[p]; p += 1
            blen = buf[p]; p += 1
            if blen & 0x80:
                blen = ((blen & 0x7F) << 8) | buf[p]; p += 1
            out.append(buf[p:p + blen].decode("utf-8", "replace"))
        else:
            n = struct.unpack_from("<H", buf, p)[0]; p += 2
            if n & 0x8000:
                n = ((n & 0x7FFF) << 16) | struct.unpack_from("<H", buf, p)[0]; p += 2
            out.append(buf[p:p + n * 2].decode("utf-16-le", "replace"))
    return out, utf8


def parse_axml(buf):
    typ, hsize, size = struct.unpack_from("<HHI", buf, 0)
    if typ != 0x0003:
        raise ValueError("не AXML")
    strings, _ = [], False
    resmap = []
    info = {}
    pos = hsize
    while pos + 8 <= size:
        ctype, chsize, csize = struct.unpack_from("<HHI", buf, pos)
        if csize == 0:
            break
        if ctype == 0x0001:                                  # string pool
            strings, _ = _string_pool(buf, pos)
        elif ctype == 0x0180:                                # resource map
            n = (csize - chsize) // 4
            resmap = list(struct.unpack_from("<%dI" % n, buf, pos + chsize))
        elif ctype == 0x0102:                                # start element
            name_idx = struct.unpack_from("<I", buf, pos + chsize + 4)[0]
            a_start, a_size, a_count = struct.unpack_from("<HHH", buf, pos + chsize + 8)[0], \
                struct.unpack_from("<H", buf, pos + chsize + 10)[0], \
                struct.unpack_from("<H", buf, pos + chsize + 12)[0]
            tag = strings[name_idx] if name_idx < len(strings) else ""
            attrs = {}
            ap = pos + chsize + a_start
            for i in range(a_count):
                nsi, ni, raw, asz, res0, dtype, data = struct.unpack_from(
                    "<IIIHBBI", buf, ap + i * a_size)
                nm = strings[ni] if ni < len(strings) else ""
                if not nm and i < len(resmap):
                    nm = "#0x%08x" % resmap[i]
                val = strings[data] if dtype == 0x03 and data < len(strings) else data
                attrs[nm] = val
            if tag == "manifest":
                info["package"] = attrs.get("package", "")
                info["versionCode"] = attrs.get("versionCode", 0)
                info["versionName"] = attrs.get("versionName", "")
                info["compileSdk"] = attrs.get("compileSdkVersion", 0)
            elif tag == "uses-sdk":
                info["minSdk"] = attrs.get("minSdkVersion", 0)
                info["targetSdk"] = attrs.get("targetSdkVersion", 0)
            elif tag == "application" and "label" not in info:
                lbl = attrs.get("label")
                info["label"] = lbl if isinstance(lbl, str) else ""
        pos += csize
    return info


# ---------- zip по частям ----------
def size_of(url, token=None):
    """Размер файла по одному байту запроса (Range 0-0), с обходом редиректов."""
    cur, tries = url, 0
    while tries < 5:
        tries += 1
        resp = _open(cur, 0, 0, token)
        if resp.status in (301, 302, 303, 307, 308):
            cur = resp.headers.get("Location")
            if not cur:
                return None
            token = None
            continue
        cr = resp.headers.get("Content-Range", "")
        resp.read()
        if "/" in cr:
            tail = cr.rsplit("/", 1)[-1]
            if tail.isdigit():
                return int(tail)
        cl = resp.headers.get("Content-Length")
        return int(cl) if cl and cl.isdigit() else None
    return None


def _eocd(url, token=None):
    total = size_of(url, token)
    if not total:
        raise RuntimeError("не удалось узнать размер APK")
    start = max(0, total - 65536)
    data, _ = fetch_range(url, start, total - 1, token)
    i = data.rfind(b"PK\x05\x06")
    if i < 0:
        raise RuntimeError("EOCD не найден")
    cd_size, cd_off = struct.unpack_from("<II", data, i + 12)
    return total, cd_size, cd_off


def _central_dir(url, cd_off, cd_size, token=None):
    data, _ = fetch_range(url, cd_off, cd_off + cd_size - 1, token)
    entries, p = {}, 0
    while p + 46 <= len(data) and data[p:p + 4] == b"PK\x01\x02":
        method = struct.unpack_from("<H", data, p + 10)[0]
        csize = struct.unpack_from("<I", data, p + 20)[0]
        nlen = struct.unpack_from("<H", data, p + 28)[0]
        xlen = struct.unpack_from("<H", data, p + 30)[0]
        clen = struct.unpack_from("<H", data, p + 32)[0]
        loff = struct.unpack_from("<I", data, p + 42)[0]
        name = data[p + 46:p + 46 + nlen].decode("utf-8", "replace")
        entries[name] = (method, csize, loff)
        p += 46 + nlen + xlen + clen
    return entries


def _entry_bytes(url, method, csize, loff, token=None):
    head, _ = fetch_range(url, loff, loff + 29, token)
    nlen = struct.unpack_from("<H", head, 26)[0]
    xlen = struct.unpack_from("<H", head, 28)[0]
    dstart = loff + 30 + nlen + xlen
    raw, _ = fetch_range(url, dstart, dstart + csize - 1, token)
    if method == 0:
        return raw
    if method == 8:
        return zlib.decompress(raw, -15)
    raise RuntimeError(f"метод сжатия {method} не поддержан")


def badge_url(url, token=None):
    """→ dict(package, versionCode, versionName, label) или {} при неудаче."""
    try:
        total, cd_size, cd_off = _eocd(url, token)
        entries = _central_dir(url, cd_off, cd_size, token)
        if "AndroidManifest.xml" not in entries:
            return {}
        method, csize, loff = entries["AndroidManifest.xml"]
        buf = _entry_bytes(url, method, csize, loff, token)
        return parse_axml(buf)
    except Exception as e:
        return {"error": str(e)}


if __name__ == "__main__":
    import json
    import sys
    print(json.dumps(badge_url(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None),
                     ensure_ascii=False, indent=2))
