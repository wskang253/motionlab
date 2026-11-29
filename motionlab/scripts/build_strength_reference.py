"""Create anonymous aggregates from public-domain OpenPowerlifting IPF 2503 CSV.
Download separately; this script only reads an explicit local CSV. Never uses Strength Level data.
"""
import argparse
import csv
import hashlib
import json
from pathlib import Path
from datetime import date

def build(source: Path, target: Path):
    raw = source.read_bytes()
    rows = list(csv.DictReader(raw.decode('utf-8').splitlines()))
    rows = [r for r in rows if r['Event'] == 'SBD' and r['Equipment'] == 'Raw' and r['Division'] == 'Open'
            and r['TotalKg'] and float(r['TotalKg']) > 0]
    groups = []
    for sex, category in sorted({(r['Sex'], r['WeightClassKg']) for r in rows}):
        group = [r for r in rows if r['Sex'] == sex and r['WeightClassKg'] == category]
        groups.append({'sex': sex, 'class': category, 'n': len(group), **{
            ex: sorted(float(r[col]) for r in group if r[col] and float(r[col]) > 0)
            for ex, col in [('squat', 'Best3SquatKg'), ('bench_press', 'Best3BenchKg'),
                            ('deadlift', 'Best3DeadliftKg'), ('total', 'TotalKg')]}})
    data = {'meet': '2025 IPF 세계 오픈 클래식 파워리프팅 선수권', 'date': '2025-06-08 ~ 2025-06-15',
            'updated': date.today().isoformat(), 'source': 'https://gitlab.com/openpowerlifting/opl-data/-/tree/main/meet-data/ipf/2503',
            'official': 'https://www.powerlifting.sport/championships/results/2025/world-open-classic-powerlifting-championships-2025',
            'license': 'https://openpowerlifting.gitlab.io/opl-csv/introduction.html',
            'sha256': hashlib.sha256(raw).hexdigest(), 'groups': groups}
    target.write_text(json.dumps(data, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print(f'{len(rows)} valid Open/Raw/SBD totals; {len(groups)} sex/weight-class groups; no names or birth dates exported')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('source', type=Path); parser.add_argument('target', type=Path)
    args = parser.parse_args(); build(args.source, args.target)
