"""STEP 1 dry-run: DB layer."""
import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from app.models import db

db.init_db()
# idempotent: clear leftovers from earlier runs
for t in ("videos", "jobs", "clips", "transcripts", "scenes", "exports", "edits"):
    db._conn().execute(f"DELETE FROM {t}")
db._conn().commit()
db.insert('videos', {'id': 't1', 'filename': 'demo.mp4', 'path': 'uploads/t1.mp4', 'duration': 12.5})
db.update('videos', 'id', 't1', status='ready')
v = db.get('videos', 'id', 't1')
assert v['status'] == 'ready' and v['duration'] == 12.5, v
db.insert('jobs', {'id': 'j1', 'kind': 'analyze', 'video_id': 't1', 'stage': 'test'})
assert db.count('jobs') == 1
tables = [r['name'] for r in db.query("SELECT name FROM sqlite_master WHERE type='table'")]
print('STEP1 DB OK ->', v['id'], v['status'], '| tables:', tables)
