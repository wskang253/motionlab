"""Local MotionLab record archives: verified snapshot and new-directory restore.

Shared by the offline launcher and private cloud backup tooling. No network calls.
Archive version 1 is unchanged; API keys and device choices are intentionally excluded.
"""
from __future__ import annotations
from contextlib import ExitStack, closing
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path, PurePosixPath, PureWindowsPath
import shutil
import sqlite3
import tarfile
import tempfile
import uuid

def sha(path):
    h=hashlib.sha256()
    with open(path,'rb') as f:
        for data in iter(lambda:f.read(1024**2),b''):h.update(data)
    return h.hexdigest()


def safe_relative(value,root):
    cls=PureWindowsPath if PureWindowsPath(str(root)).drive else PurePosixPath
    rel=cls(value).relative_to(cls(root))
    if '..' in rel.parts or not rel.parts:raise ValueError('Invalid stored data path')
    return Path(*rel.parts)


def snapshot(data:Path,output:Path,stored_root=None,staging:Path|None=None):
    """`staging`: where the temporary copy (hard links of the files) is made; the destination folder when not given or not
    writable. The offline launcher passes the data folder's parent (review 2026-12-07)."""
    data,output=data.resolve(),output.resolve()
    stored_root=str(stored_root or data)
    if output.exists():raise ValueError('Backup destination already exists')
    if output.is_relative_to(data):raise ValueError('Place backups outside the data directory')
    output.parent.mkdir(parents=True,exist_ok=True)
    stage_parent=Path(staging).resolve() if staging and Path(staging).is_dir() and os.access(staging,os.W_OK) else output.parent
    if stage_parent.is_relative_to(data):stage_parent=output.parent
    with tempfile.TemporaryDirectory(prefix='.snapshot-',dir=stage_parent) as temporary:
        stage=Path(temporary);os.chmod(stage,0o700)
        dbs=[data/'motionlab.sqlite3']
        if (data/'feedback/feedback.sqlite3').is_file():dbs.append(data/'feedback/feedback.sqlite3')
        files=set()
        with ExitStack() as stack:
            # Writers take a SQLite transaction before removing media. Hold it only while creating hard links.
            locks=[]
            for dbpath in dbs:
                db=stack.enter_context(closing(sqlite3.connect(dbpath,timeout=30)));locks.append(db)
                db.execute('BEGIN IMMEDIATE')
            for row in locks[0].execute('SELECT video_path,analysis_path FROM sessions'):
                for value in row:
                    if value:files.add(safe_relative(value,stored_root))
            for name in ('.signing-key','.offline-owner'):
                if (data/name).is_file():files.add(Path(name))
            for relative in files:
                source=(data/relative).resolve()
                if not source.is_relative_to(data) or not source.is_file():raise ValueError('Missing or unsafe referenced file')
                target=stage/relative;target.parent.mkdir(parents=True,exist_ok=True)
                try:os.link(source,target)
                except OSError:shutil.copyfile(source,target)
            for dbpath in dbs:
                target=stage/dbpath.relative_to(data);target.parent.mkdir(parents=True,exist_ok=True)
                with closing(sqlite3.connect(f'{dbpath.as_uri()}?mode=ro',uri=True)) as reader,closing(sqlite3.connect(target)) as writer:
                    reader.backup(writer)
                    if writer.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('Database integrity check failed')
            for db in locks:db.rollback()
        manifest={'version':1,'source_root':stored_root,'created_at':datetime.now(timezone.utc).isoformat(),
                  'files':{str(p.relative_to(stage).as_posix()):{'bytes':p.stat().st_size,'sha256':sha(p)} for p in stage.rglob('*') if p.is_file()}}
        (stage/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False),encoding='utf-8')
        partial=output.with_name(output.name+'.partial-'+uuid.uuid4().hex)
        try:
            with tarfile.open(partial,'w:gz',compresslevel=1) as tar:
                for p in sorted(stage.rglob('*')):
                    if p.is_file():tar.add(p,arcname=p.relative_to(stage).as_posix(),recursive=False)
            os.chmod(partial,0o600);os.replace(partial,output)
        finally:partial.unlink(missing_ok=True)
    return {'bytes':output.stat().st_size,'sha256':sha(output),'files':len(manifest['files'])}


def restore(archive:Path,destination:Path):
    destination=destination.resolve()
    if destination.exists():raise ValueError('Restore requires a new destination directory')
    destination.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.restore-',dir=destination.parent) as temporary:
        stage=Path(temporary)/'data';stage.mkdir(mode=0o700)
        with tarfile.open(archive,'r:gz') as tar:
            seen=set()
            for member in tar:
                name=PurePosixPath(member.name)
                if not member.isfile() or name.is_absolute() or '..' in name.parts or '\\' in member.name or ':' in member.name or member.name in seen:
                    raise ValueError('Unsafe backup member')
                seen.add(member.name)
                target=stage.joinpath(*name.parts);target.parent.mkdir(parents=True,exist_ok=True)
                with tar.extractfile(member) as source,target.open('xb') as output:shutil.copyfileobj(source,output)
        manifest=json.loads((stage/'manifest.json').read_text(encoding='utf-8'))
        if manifest.get('version')!=1 or seen!=set(manifest['files'])|{'manifest.json'}:raise ValueError('Invalid backup manifest')
        for name,entry in manifest['files'].items():
            p=stage/name
            if p.stat().st_size!=entry['bytes'] or sha(p)!=entry['sha256']:raise ValueError('Backup checksum mismatch')
        with closing(sqlite3.connect(stage/'motionlab.sqlite3')) as db:
            if db.execute('PRAGMA integrity_check').fetchone()[0]!='ok' or db.execute('PRAGMA foreign_key_check').fetchall():raise ValueError('Invalid restored database')
            for ident,video,result in db.execute('SELECT id,video_path,analysis_path FROM sessions').fetchall():
                paths=[str(destination/safe_relative(p,manifest['source_root'])) if p else None for p in (video,result)]
                db.execute('UPDATE sessions SET video_path=?,analysis_path=? WHERE id=?',(*paths,ident))
            db.execute('DELETE FROM garbage')
            db.commit()
        feedback=stage/'feedback/feedback.sqlite3'
        if feedback.is_file():
            with closing(sqlite3.connect(feedback)) as db:
                if db.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('Invalid feedback database')
        os.replace(stage,destination)
    return {'verified_files':len(manifest['files']),'restored':True}


