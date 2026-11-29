"""Workout log rules: input validation, analysis-derived metrics, statistics, dummy data.

Metrics copied from an analysis are RTMPose estimates (tempo, joint angle, tracking
confidence); they are never a posture score. Dummy entries carry source='demo'.
"""
from __future__ import annotations

import hashlib
import json
import math
import random
from datetime import date, datetime, timedelta, timezone
from typing import Any

SEOUL = timezone(timedelta(hours=9), "Asia/Seoul")  # Korea has no daylight saving time
EXERCISES = ("squat", "bench_press", "deadlift")
PRIMARY_JOINT = {"squat": "knee", "bench_press": "elbow", "deadlift": "hip"}
MAX_RANGE_DAYS = 400
DEFAULT_RANGE_DAYS = 42
FIELDS = ("date", "exercise", "sets", "reps", "weight_kg", "duration_minutes", "rpe", "memo", "session_id")
AUTO_OWNED = ("date", "exercise", "reps", "session_id")
DEMO_MEMO = "더미 데이터 · 화면 확인용 예시 기록 (실제 분석 아님)"


def seoul_today() -> date:
    return datetime.now(SEOUL).date()


def seoul_date(iso: str) -> str:
    moment = datetime.fromisoformat(iso)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(SEOUL).date().isoformat()


def _josa(word: str, with_final: str, without_final: str) -> str:
    """Korean particle for the label's last syllable (은/는, 을/를, 이/가); non-Hangul endings get both forms."""
    last = word[-1:] or " "
    if "가" <= last <= "힣":
        return word + (with_final if (ord(last) - 0xAC00) % 28 else without_final)
    return f"{word}{with_final}({without_final})"


def parse_date(value, label: str = "날짜") -> date:
    if not isinstance(value, str) or len(value) != 10:
        raise ValueError(f"{_josa(label, '은', '는')} YYYY-MM-DD 형식이어야 합니다.")
    try:
        parsed = date.fromisoformat(value)
    except ValueError as error:
        raise ValueError(f"{_josa(label, '은', '는')} YYYY-MM-DD 형식이어야 합니다.") from error
    if not 2000 <= parsed.year <= 2100:
        raise ValueError(f"{_josa(label, '이', '가')} 허용 범위를 벗어났습니다.")
    return parsed


def date_range(start: str | None, end: str | None, today: date) -> tuple[date, date]:
    last = parse_date(end, "종료일") if end else today
    first = parse_date(start, "시작일") if start else last - timedelta(days=DEFAULT_RANGE_DAYS - 1)
    if first > last:
        raise ValueError("시작일이 종료일보다 늦습니다.")
    if (last - first).days + 1 > MAX_RANGE_DAYS:
        raise ValueError(f"조회 기간은 최대 {MAX_RANGE_DAYS}일입니다.")
    return first, last


def _number(value, label: str, low: float, high: float, *, integer: bool = False, nullable: bool = True):
    if value is None:
        if nullable:
            return None
        raise ValueError(f"{_josa(label, '을', '를')} 입력해 주세요.")
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{_josa(label, '은', '는')} 숫자여야 합니다.")
    if integer and float(value) != int(value):
        raise ValueError(f"{_josa(label, '은', '는')} 정수여야 합니다.")
    if not low <= value <= high:
        raise ValueError(f"{_josa(label, '은', '는')} {low:g}~{high:g} 범위여야 합니다.")
    return int(value) if integer else round(float(value), 2)


def clean_entry(data, *, partial: bool) -> dict[str, Any]:
    """Validate a create (partial=False) or PATCH body; returns only provided fields."""
    if not isinstance(data, dict):
        raise ValueError("요청 형식이 올바르지 않습니다.")
    unknown = set(data) - set(FIELDS)
    if unknown:
        raise ValueError(f"알 수 없는 항목입니다: {', '.join(sorted(unknown))}")
    if not partial:
        for required in ("date", "exercise", "sets", "reps"):
            if required not in data:
                raise ValueError(f"{required} 항목이 필요합니다.")
    clean: dict[str, Any] = {}
    if "date" in data:
        clean["date"] = parse_date(data["date"]).isoformat()
    if "exercise" in data:
        if data["exercise"] not in EXERCISES:
            raise ValueError("운동 종목은 squat, bench_press, deadlift 중 하나여야 합니다.")
        clean["exercise"] = data["exercise"]
    if "sets" in data:
        clean["sets"] = _number(data["sets"], "세트 수", 1, 50, integer=True, nullable=False)
    if "reps" in data:
        clean["reps"] = _number(data["reps"], "세트당 반복 수", 0, 500, integer=True, nullable=False)
    if "weight_kg" in data:
        clean["weight_kg"] = _number(data["weight_kg"], "중량", 0, 1000)
    if "duration_minutes" in data:
        clean["duration_minutes"] = _number(data["duration_minutes"], "운동 시간", 0, 600)
    if "rpe" in data:
        clean["rpe"] = _number(data["rpe"], "RPE", 1, 10)
    if "memo" in data:
        memo = data["memo"] if data["memo"] is not None else ""
        if not isinstance(memo, str) or len(memo) > 500:
            raise ValueError("메모는 500자 이하로 입력해 주세요.")
        clean["memo"] = memo.strip()
    if "session_id" in data:
        value = data["session_id"]
        if value is not None and (not isinstance(value, str) or not 1 <= len(value) <= 64):
            raise ValueError("연결할 분석 기록 형식이 올바르지 않습니다.")
        clean["session_id"] = value
    return clean


def _finite(values) -> list[float]:
    return [float(v) for v in values if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)]


def metrics_from_analysis(analysis: dict[str, Any], exercise: str) -> dict[str, Any]:
    """Summarise one completed analysis; keys without data are omitted (e.g. 0 repetitions)."""
    joint = PRIMARY_JOINT.get(exercise)
    metrics: dict[str, Any] = {"primary_joint": joint} if joint else {}
    reps = [rep for rep in analysis.get("repetitions") or [] if isinstance(rep, dict)]
    durations = _finite(rep.get("duration") for rep in reps)
    if durations:
        metrics["avg_rep_seconds"] = round(sum(durations) / len(durations), 2)
    for bound in ("min", "max"):
        values = _finite((rep.get("metrics") or {}).get(f"{bound}_{joint}_angle") for rep in reps
                         if isinstance(rep.get("metrics"), dict))
        if values:
            metrics[f"{bound}_angle"] = round(sum(values) / len(values), 1)
    tracking = _finite([analysis.get("valid_frame_ratio")])
    if tracking:
        metrics["tracking"] = round(min(1., max(0., tracking[0])), 4)
    return metrics


def public_entry(row: dict[str, Any]) -> dict[str, Any]:
    metrics = json.loads(row["metrics"]) if row.get("metrics") else None
    session = None
    if row.get("s_id"):
        session = {"id": row["s_id"], "title": row["s_title"], "status": row["s_status"],
                   "rep_count": row["s_rep_count"], "duration_seconds": row["s_duration_seconds"],
                   "input_type": row["s_input_type"]}
    rounded = lambda value: None if value is None else round(float(value), 2)
    return {"id": row["id"], "date": row["date"], "exercise": row["exercise"], "sets": int(row["sets"]),
            "reps": int(row["reps"]), "weight_kg": rounded(row["weight_kg"]),
            "duration_minutes": rounded(row["duration_minutes"]), "rpe": rounded(row["rpe"]),
            "memo": row["memo"] or "", "session_id": row["session_id"], "source": row["source"],
            "metrics": metrics, "created_at": row["created_at"], "updated_at": row["updated_at"], "session": session}


def _streak_runs(days: list[date]) -> list[tuple[date, int]]:
    runs: list[tuple[date, int]] = []
    for day in sorted(set(days)):
        if runs and runs[-1][0] + timedelta(days=1) == day:
            runs[-1] = (day, runs[-1][1] + 1)
        else:
            runs.append((day, 1))
    return runs


def current_streak(days: list[date], today: date) -> int:
    runs = _streak_runs([d for d in days if d <= today])
    if runs and runs[-1][0] >= today - timedelta(days=1):
        return runs[-1][1]
    return 0


def compute_stats(entries: list[dict[str, Any]], first: date, last: date, today: date,
                  all_days: list[date]) -> dict[str, Any]:
    """entries: public entries within [first, last]; all_days: every workout date of the owner."""
    volume = lambda e: e["sets"] * e["reps"] * (e["weight_kg"] or 0)
    daily_map: dict[str, dict[str, Any]] = {}
    day = first
    while day <= last:
        daily_map[day.isoformat()] = {"date": day.isoformat(), "sets": 0, "reps": 0, "volume_kg": 0.,
                                      "exercises": [], "entries": 0}
        day += timedelta(days=1)
    weekly_map: dict[str, dict[str, Any]] = {}
    week = first - timedelta(days=first.weekday())
    while week <= last:
        weekly_map[week.isoformat()] = {"week_start": week.isoformat(), "days": 0, "sets": 0, "reps": 0,
                                        "volume_kg": 0.}
        week += timedelta(days=7)
    exercise_map: dict[str, dict[str, Any]] = {}
    exercise_days: dict[str, set[str]] = {}
    for entry in entries:
        item = daily_map.get(entry["date"])
        if item is None:
            continue
        item["sets"] += entry["sets"]
        item["reps"] += entry["sets"] * entry["reps"]
        item["volume_kg"] += volume(entry)
        item["entries"] += 1
        if entry["exercise"] not in item["exercises"]:
            item["exercises"].append(entry["exercise"])
        stat = exercise_map.setdefault(entry["exercise"], {"exercise": entry["exercise"], "days": 0, "sets": 0,
                                       "reps": 0, "volume_kg": 0., "best_weight_kg": None, "est_1rm_kg": None,
                                       "strength_demo": False})
        exercise_days.setdefault(entry["exercise"], set()).add(entry["date"])
        stat["sets"] += entry["sets"]
        stat["reps"] += entry["sets"] * entry["reps"]
        stat["volume_kg"] += volume(entry)
    for item in daily_map.values():
        item["volume_kg"] = round(item["volume_kg"], 1)
        item["exercises"].sort(key=EXERCISES.index)
        if item["entries"]:
            weekly = weekly_map[(date.fromisoformat(item["date"]) - timedelta(
                days=date.fromisoformat(item["date"]).weekday())).isoformat()]
            weekly["days"] += 1
            weekly["sets"] += item["sets"]
            weekly["reps"] += item["reps"]
            weekly["volume_kg"] += item["volume_kg"]
    for weekly in weekly_map.values():
        weekly["volume_kg"] = round(weekly["volume_kg"], 1)
    # Heaviest weight and Epley 1RM only from lifts (weight and at least one rep). Real entries win: dummy lifts count only when
    # the range has no real lift for that exercise, and then strength_demo is true (the stats screen marks it '더미').
    lifts: dict[str, list[dict[str, Any]]] = {}
    for entry in entries:
        if entry["date"] in daily_map and (entry["weight_kg"] or 0) > 0 and entry["reps"] > 0:
            lifts.setdefault(entry["exercise"], []).append(entry)
    for name, items in lifts.items():
        real = [e for e in items if e["source"] != "demo"]
        use = real or items
        stat = exercise_map[name]
        stat["best_weight_kg"] = max(e["weight_kg"] for e in use)
        stat["est_1rm_kg"] = max(e["weight_kg"] * (1 + e["reps"] / 30) for e in use)
        stat["strength_demo"] = not real
    by_exercise = []
    for name in EXERCISES:
        if name in exercise_map:
            stat = exercise_map[name]
            stat["days"] = len(exercise_days[name])
            stat["volume_kg"] = round(stat["volume_kg"], 1)
            # Half up like the stats screen's Math.round (round() is half-even: 67.5 kg x 3 would give 74.2 here and 74.3 there).
            for key in ("best_weight_kg", "est_1rm_kg"):
                stat[key] = None if stat[key] is None else math.floor(stat[key] * 10 + .5) / 10
            by_exercise.append(stat)
    active = [date.fromisoformat(item["date"]) for item in daily_map.values() if item["entries"]]
    runs = _streak_runs(active)
    trends = []
    for entry in sorted(entries, key=lambda e: (e["date"], e["created_at"])):
        metrics = entry["metrics"]
        if metrics:
            trends.append({"date": entry["date"], "exercise": entry["exercise"],
                           "avg_rep_seconds": metrics.get("avg_rep_seconds"), "min_angle": metrics.get("min_angle"),
                           "tracking": metrics.get("tracking"), "source": entry["source"]})
    summary = {"workout_days": len(active), "total_sets": sum(i["sets"] for i in daily_map.values()),
               "total_reps": sum(i["reps"] for i in daily_map.values()),
               "total_volume_kg": round(sum(volume(e) for e in entries if e["date"] in daily_map), 1),
               "current_streak": current_streak(all_days, today),
               "longest_streak": max((run[1] for run in runs), default=0),
               "analyzed_sessions": len({e["session_id"] for e in entries if e["session_id"]}),
               "demo_entries": sum(1 for e in entries if e["source"] == "demo")}
    return {"range": {"from": first.isoformat(), "to": last.isoformat()}, "summary": summary,
            "daily": list(daily_map.values()), "by_exercise": by_exercise,
            "weekly": list(weekly_map.values()), "trends": trends}


DEMO_PLAN = {  # start/end weight range, reps range, tempo, primary-angle bottom range
    "squat": {"start": (45, 60), "gain": (25, 40), "floor": 40, "cap": 100, "angle": (70, 110), "top": (160, 175)},
    "bench_press": {"start": (30, 40), "gain": (15, 25), "floor": 30, "cap": 80, "angle": (60, 100), "top": (155, 172)},
    "deadlift": {"start": (60, 80), "gain": (30, 50), "floor": 60, "cap": 140, "angle": (50, 90), "top": (160, 176)},
}
DEMO_DAYS = (("squat", "bench_press"), ("deadlift",), ("squat", "bench_press"), ("deadlift", "bench_press"))


def demo_entries(seed: str, weeks: int, today: date) -> list[dict[str, Any]]:
    """Deterministic plausible dummy log for one account, ending today (no future dates)."""
    rng = random.Random(int(hashlib.sha256(f"motionlab-demo:{seed}:{weeks}".encode()).hexdigest()[:16], 16))
    plan = {name: {"start": rng.uniform(*p["start"]), "gain": rng.uniform(*p["gain"])} for name, p in DEMO_PLAN.items()}
    monday = today - timedelta(days=today.weekday()) - timedelta(weeks=weeks - 1)
    entries = []
    for week in range(weeks):
        offsets = [0, 2, 4] + ([5] if rng.random() < .45 else [])
        for slot, offset in enumerate(offsets):
            day = monday + timedelta(weeks=week, days=offset + (1 if rng.random() < .15 and offset + 1 not in offsets else 0))
            if day > today:
                continue
            for exercise in DEMO_DAYS[(week + slot) % len(DEMO_DAYS)]:
                spec, progress = DEMO_PLAN[exercise], week / max(weeks - 1, 1)
                weight = plan[exercise]["start"] + plan[exercise]["gain"] * progress + rng.uniform(-2.5, 2.5)
                weight = max(spec["floor"], min(spec["cap"], round(weight / 2.5) * 2.5))
                reps = rng.randint(3, 6) if rng.random() < .35 else rng.randint(6, 10)
                sets = rng.randint(3, 5)
                bottom_low, bottom_high = spec["angle"]
                bottom = rng.uniform(bottom_low, bottom_high) - 6 * progress
                metrics = {"primary_joint": PRIMARY_JOINT[exercise],
                           "avg_rep_seconds": round(rng.uniform(1.8, 3.5), 2),
                           "min_angle": round(float(max(bottom_low, min(bottom_high, bottom))), 1),
                           "max_angle": round(rng.uniform(*spec["top"]), 1),
                           "tracking": round(rng.uniform(.75, .98), 4)}
                entries.append({"date": day.isoformat(), "exercise": exercise, "sets": sets, "reps": reps,
                                "weight_kg": float(weight), "duration_minutes": float(rng.randint(8, 25)),
                                "rpe": float(rng.choice((6, 6.5, 7, 7.5, 8, 8.5, 9))), "memo": DEMO_MEMO,
                                "metrics": metrics})
    return entries
