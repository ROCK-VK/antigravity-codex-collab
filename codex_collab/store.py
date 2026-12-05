"""Lightweight SQLite store for plugin tasks, events, and cached official metadata."""

import json
import os
import sqlite3
import time
from pathlib import Path


TERMINAL_STATES = frozenset({'completed', 'failed', 'cancelled', 'interrupted'})


def _pid_alive(pid: int | None) -> bool:
    if not isinstance(pid, int) or pid <= 0:
        return False
    if pid == os.getpid():
        return True
    if os.name == 'nt':
        import ctypes
        kernel32 = ctypes.windll.kernel32
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        STILL_ACTIVE = 259
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return False
        try:
            code = ctypes.c_ulong()
            if kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
                return code.value == STILL_ACTIVE
            return False
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


class CollabStore:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.data_dir / 'state.sqlite3', timeout=6, autocommit=True)
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.executescript('''
            CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, state TEXT, data TEXT);
            CREATE INDEX IF NOT EXISTS tasks_state ON tasks(state);
            CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, task_id TEXT, time REAL, phase TEXT);
            CREATE INDEX IF NOT EXISTS events_task ON events(task_id);
            CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, data TEXT);
        ''')

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.db.close()

    def close(self):
        self.db.close()

    def save_task(self, task: dict) -> None:
        self.db.execute(
            'INSERT INTO tasks VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state, data=excluded.data',
            (task['id'], task['state'], json.dumps(task, ensure_ascii=False)),
        )

    def get_task(self, task_id: str) -> dict:
        row = self.db.execute('SELECT data FROM tasks WHERE id=?', (task_id,)).fetchone()
        if row is None:
            raise ValueError(f'任务不存在：{task_id}')
        return json.loads(row[0])

    def list_tasks(self, limit: int = 80) -> list[dict]:
        rows = self.db.execute('SELECT data FROM tasks ORDER BY rowid DESC LIMIT ?', (limit,)).fetchall()
        return [json.loads(row[0]) for row in rows]

    def add_event(self, task_id: str, phase: str) -> None:
        self.db.execute('INSERT INTO events(task_id, time, phase) VALUES(?,?,?)', (task_id, time.time(), phase))

    def list_events(self, task_id: str, limit: int = 100) -> list[dict]:
        rows = self.db.execute(
            'SELECT time, phase FROM events WHERE task_id=? ORDER BY seq DESC LIMIT ?', (task_id, limit)
        ).fetchall()
        return [{'time': row[0], 'phase': row[1]} for row in reversed(rows)]

    def set_meta(self, key: str, value) -> None:
        self.db.execute('INSERT OR REPLACE INTO meta VALUES (?,?)', (key, json.dumps(value, ensure_ascii=False)))

    def get_meta(self, key: str, default=None):
        row = self.db.execute('SELECT data FROM meta WHERE key=?', (key,)).fetchone()
        return json.loads(row[0]) if row else default

    def recover_abandoned(self) -> int:
        rows = self.db.execute("SELECT data FROM tasks WHERE state IN ('running', 'cancelling')").fetchall()
        count = 0
        for (raw,) in rows:
            task = json.loads(raw)
            owner_pid = task.get('owner_pid')
            if owner_pid and owner_pid != os.getpid() and _pid_alive(owner_pid):
                continue
            task['state'] = 'interrupted'
            task['phase'] = 'server_restarted'
            task['updated'] = time.time()
            task['termination_confirmed'] = False
            self.save_task(task)
            self.add_event(task['id'], 'server_restarted')
            count += 1
        return count
