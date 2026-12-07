"""Windows current-user DPAPI storage for the offline app's optional API key.

No machine-wide scope, and nothing is ever written in plaintext. Legacy plaintext is replaced only after
successful protect/unprotect verification; until then (review 2026-12-07) the valid legacy key is still used
and the replacement is tried again on the next read. Caller supplies validation of opaque keys.
"""
from __future__ import annotations
import ctypes
import logging
import os
from pathlib import Path
import tempfile
import threading

MAGIC = b'MotionLabKey:dpapi:1\0'
LOCK = threading.RLock()
log = logging.getLogger(__name__)
_WARNED: set[Path] = set()


class KeyProtectionError(OSError):
    def __init__(self):
        super().__init__('Windows 키 보호를 사용할 수 없습니다. 키를 다시 입력하거나 실행 전 키 파일 설정을 확인해 주세요.')


def _crypt(data: bytes, *, decrypt: bool) -> bytes:
    if os.name != 'nt':
        raise KeyProtectionError()
    from ctypes import wintypes
    class Blob(ctypes.Structure):
        _fields_ = [('size', wintypes.DWORD), ('data', ctypes.POINTER(ctypes.c_ubyte))]
    buffer = ctypes.create_string_buffer(data)
    source = Blob(len(data), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte)))
    output = Blob()
    crypt32 = ctypes.WinDLL('crypt32', use_last_error=True)
    kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
    function = crypt32.CryptUnprotectData if decrypt else crypt32.CryptProtectData
    function.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.POINTER(Blob), ctypes.c_void_p,
                        ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    function.restype = wintypes.BOOL
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    kernel32.LocalFree.restype = ctypes.c_void_p
    try:
        # UI_FORBIDDEN only: do not use CRYPTPROTECT_LOCAL_MACHINE.
        if not function(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(output)):
            raise KeyProtectionError()
        return ctypes.string_at(output.data, output.size)
    finally:
        if output.data:
            ctypes.memset(output.data, 0, output.size)
            kernel32.LocalFree(ctypes.cast(output.data, ctypes.c_void_p))
        ctypes.memset(buffer, 0, len(buffer))


def protect(data: bytes) -> bytes:
    return _crypt(data, decrypt=False)


def unprotect(data: bytes) -> bytes:
    return _crypt(data, decrypt=True)


def save(path: Path, key: str) -> None:
    with LOCK:
        plain = key.encode('ascii')
        cipher = protect(plain)
        if unprotect(cipher) != plain:
            raise KeyProtectionError()
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, temporary = tempfile.mkstemp(prefix=path.name+'.', suffix='.tmp', dir=path.parent)
        temp = Path(temporary)
        try:
            with os.fdopen(fd, 'wb') as handle:
                handle.write(MAGIC + cipher)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def read(path: Path, validate) -> tuple[str | None, bool]:
    """(valid key, unreadable saved file). Never turn a protected-file error into plaintext."""
    with LOCK:
        try:
            path = Path(path)
            if not path.is_file():
                return None, False
            if path.stat().st_size > 16384:
                return None, True
            raw = path.read_bytes()
            protected = raw.startswith(MAGIC)
            text = (unprotect(raw[len(MAGIC):]).decode('ascii') if protected else raw.decode('utf-8-sig'))
            key = validate(text)
            if not key:
                return None, True
        except (OSError, UnicodeError, ValueError):
            return None, True
        if not protected:
            # Review 2026-12-07: a failed migration (antivirus holding the temporary file, a full disk, DPAPI unavailable)
            # used to drop this valid key as "unreadable". The original file is preserved by save(), so keep using it.
            try:
                save(path, key)
            except (OSError, ValueError) as error:
                if path not in _WARNED:  # one log line per file and run (a status check reads the key several times)
                    _WARNED.add(path)
                    log.warning("Legacy API key not protected yet (%s); it stays in use and is retried on the next read.",
                                type(error).__name__)
        return key, False


def legacy(path: Path) -> bool:
    """True while a saved key is still in the old plaintext format (its migration failed so far)."""
    with LOCK:
        try:
            with Path(path).open('rb') as handle:
                head = handle.read(len(MAGIC))
        except OSError:
            return False
        return bool(head) and head != MAGIC


def delete(path: Path) -> bool:
    with LOCK:
        try:
            Path(path).unlink()
            return True
        except FileNotFoundError:
            return False
