"""Local catalogue: records the cataloguer created or approved. Stored in a JSON file."""
import json
import os
import threading
import time
import uuid

PATH = os.environ.get("UCA_LOCAL_DB") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "local_catalogue.json")
_lock = threading.Lock()
MAX_RECORDS = 5000


def _load():
    try:
        with open(PATH, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except (OSError, ValueError):
        return []


def _save(records):
    tmp = PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(records, f, ensure_ascii=False, indent=1)
    os.replace(tmp, PATH)


def _norm(text):
    import re
    return re.sub(r"[^a-z0-9]+", " ", str(text or "").lower()).strip()


def _identity(rec):
    return (_norm(rec.get("title")), _norm((rec.get("author_name") or [""])[0]))


def all_records():
    with _lock:
        return _load()


def search(query):
    q = _norm(query)
    if not q:
        return []
    words = q.split()
    hits = []
    for rec in all_records():
        hay = _norm(" ".join([rec.get("title", ""), " ".join(rec.get("author_name", [])),
                              " ".join(rec.get("isbn", []))]))
        if all(w in hay for w in words):
            hits.append(rec)
    return hits


def add(rec):
    """Insert or replace (same title + first author). Returns the stored record."""
    with _lock:
        records = _load()
        rec = dict(rec)
        ident = _identity(rec)
        for i, old in enumerate(records):
            if _identity(old) == ident:
                rec["id"] = old["id"]
                rec["created_at"] = old.get("created_at")
                rec["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
                records[i] = rec
                _save(records)
                return rec
        if len(records) >= MAX_RECORDS:
            raise ValueError("The local catalogue is full.")
        rec["id"] = uuid.uuid4().hex[:12]
        rec["created_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
        records.append(rec)
        _save(records)
        return rec


def delete(rec_id):
    with _lock:
        records = _load()
        kept = [r for r in records if r.get("id") != rec_id]
        if len(kept) == len(records):
            return False
        _save(kept)
        return True
