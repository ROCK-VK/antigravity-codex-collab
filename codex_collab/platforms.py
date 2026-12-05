"""Official local CLI discovery and Windows manual proxy inheritance."""

import os
import shutil
import subprocess
import time
from pathlib import Path
from urllib.parse import urlsplit


_CODEX_CACHE: tuple[float, str | None] = (0.0, None)
_DIAGNOSE_CACHE: tuple[float, dict[str, str | None] | None] = (0.0, None)
_CACHE_TTL_SECONDS = 60.0


def find_codex(force: bool = False):
    global _CODEX_CACHE
    now = time.monotonic()
    cached_at, cached_path = _CODEX_CACHE
    if not force and now - cached_at < _CACHE_TTL_SECONDS:
        if cached_path is None or Path(cached_path).is_file():
            return cached_path

    found = None
    if executable := shutil.which('codex.exe' if os.name == 'nt' else 'codex'):
        found = executable
    elif os.name == 'nt':
        local = Path(os.environ.get('LOCALAPPDATA') or Path.home())
        recommended = local / 'Programs' / 'OpenAI' / 'Codex' / 'bin' / 'codex.exe'
        if recommended.is_file():
            found = str(recommended)
        else:
            shell = shutil.which('powershell.exe')
            if shell:
                try:
                    output = subprocess.run(
                        [shell, '-NoProfile', '-NonInteractive', '-Command',
                         '(Get-AppxPackage -Name OpenAI.Codex).InstallLocation'],
                        capture_output=True, text=True, timeout=7,
                        creationflags=subprocess.CREATE_NO_WINDOW, check=True,
                    ).stdout
                    for line in output.splitlines():
                        executable = Path(line.strip()) / 'app' / 'resources' / 'codex.exe'
                        if executable.is_absolute() and executable.is_file():
                            found = str(executable)
                            break
                except (OSError, subprocess.SubprocessError):
                    pass
    else:
        for candidate in (
            Path('/Applications/Codex.app/Contents/Resources/codex'),
            Path('/opt/homebrew/bin/codex'),
            Path('/usr/local/bin/codex'),
            Path.home() / '.local' / 'bin' / 'codex',
        ):
            if candidate.is_file():
                found = str(candidate)
                break
    _CODEX_CACHE = (now, found)
    return found


def find_agy():
    if exe := shutil.which('agy.exe' if os.name == 'nt' else 'agy'):
        return exe
    if os.name == 'nt':
        local = Path(os.environ.get('LOCALAPPDATA') or Path.home())
        cand = local / 'agy' / 'bin' / 'agy.exe'
        return str(cand) if cand.is_file() else None
    for cand in (
        Path.home() / '.local' / 'bin' / 'agy',
        Path('/opt/homebrew/bin/agy'),
        Path('/usr/local/bin/agy'),
    ):
        if cand.is_file():
            return str(cand)
    return None


def manual_proxy_environment(server, bypass, inherited):
    fields = server.split(';')
    if '=' in server:
        endpoints = dict(entry.strip().split('=', 1) for entry in fields if '=' in entry)
    else:
        endpoints = {'http': server, 'https': server}
    present = {key.upper() for key in inherited}
    result = {}
    for scheme in ('http', 'https'):
        key = scheme.upper() + '_PROXY'
        endpoint = endpoints.get(scheme, '').strip()
        if key in present or not endpoint:
            continue
        proxy = endpoint if '://' in endpoint else 'http://' + endpoint
        try:
            parsed = urlsplit(proxy)
            if (parsed.scheme in {'http', 'https'} and parsed.hostname and parsed.port
                    and parsed.username is None and parsed.password is None and not parsed.query and not parsed.fragment
                    and parsed.path in {'', '/'}):
                result[key] = proxy
        except ValueError:
            continue
    if result and 'NO_PROXY' not in present:
        exclusions = [value.strip() for value in bypass.split(';') if value.strip() and value.strip() != '<local>']
        result['NO_PROXY'] = ','.join(['localhost', '127.0.0.1', '::1', *exclusions])
    return result


def windows_proxy_defaults(inherited):
    if os.name != 'nt':
        return {}
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Microsoft\Windows\CurrentVersion\Internet Settings') as key:
            if not winreg.QueryValueEx(key, 'ProxyEnable')[0]:
                return {}
            server = winreg.QueryValueEx(key, 'ProxyServer')[0]
            try:
                bypass = winreg.QueryValueEx(key, 'ProxyOverride')[0]
            except FileNotFoundError:
                bypass = ''
    except OSError:
        return {}
    return manual_proxy_environment(server, bypass, inherited) if isinstance(server, str) and isinstance(bypass, str) else {}


def diagnose(force: bool = False):
    global _DIAGNOSE_CACHE
    now = time.monotonic()
    cached_at, cached_val = _DIAGNOSE_CACHE
    if not force and cached_val is not None and now - cached_at < _CACHE_TTL_SECONDS:
        return dict(cached_val)
    if os.name == 'nt':
        local = Path(os.environ.get('LOCALAPPDATA') or Path.home())
        app_path = str(p) if (p := local / 'Programs' / 'antigravity' / 'Antigravity.exe').is_file() else None
    else:
        mac_app = Path('/Applications/Antigravity.app')
        app_path = str(mac_app) if mac_app.exists() else None
    result = {
        'Codex CLI': find_codex(force=force),
        'Antigravity CLI': find_agy(),
        'Antigravity App': app_path,
    }
    _DIAGNOSE_CACHE = (now, result)
    return dict(result)
