"""Measure person-selection requests on the existing team test membership; no count accuracy claim."""
import argparse
from collections import Counter
import csv
import hashlib
import json
from pathlib import Path
import sys
import time
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from app.inference import get_engine
from app.selection import scan_people

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--membership',type=Path,required=True);parser.add_argument('--dataset',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True);args=parser.parse_args()
    if args.output.exists():raise ValueError('Refusing to overwrite an earlier evaluation')
    rows=list(csv.DictReader(args.membership.open(encoding='utf-8-sig')))
    engine=get_engine();engine.ensure_loaded();started=time.perf_counter();results=[]
    for index,row in enumerate(rows):
        path=(args.dataset/row['key']).resolve()
        if not path.is_relative_to(args.dataset.resolve()):raise ValueError('Invalid membership path')
        began=time.perf_counter();entry={'key':row['key'],'exercise':row['type'],'plate_eligible':row['plate_eligible']=='True'}
        if not path.is_file():entry['error']='missing_video'
        else:
            try:
                found=scan_people(path,engine)
                entry.update(needs_selection=found is not None,candidates=len(found['candidates']) if found else 1)
            except Exception as error:entry['error']=type(error).__name__
        entry['seconds']=round(time.perf_counter()-began,3);results.append(entry)
        if (index+1)%10==0:print(f'Scanned {index+1}/{len(rows)}',flush=True)
    summary={}
    for key,subset in [('all',results),('plate_eligible',[r for r in results if r['plate_eligible']]),
                       *[(e,[r for r in results if r['exercise']==e]) for e in sorted({r['exercise'] for r in results})]]:
        summary[key]={'total':len(subset),'needs_selection':sum(bool(r.get('needs_selection')) for r in subset),'errors':sum('error' in r for r in subset)}
    args.output.parent.mkdir(parents=True,exist_ok=True)
    args.output.write_text(json.dumps({'model_version':engine.model_version,'membership_sha256':hashlib.sha256(args.membership.read_bytes()).hexdigest(),
        'seconds':round(time.perf_counter()-started,2),'summary':summary,'videos':results},ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(summary),flush=True)

if __name__=='__main__':main()
