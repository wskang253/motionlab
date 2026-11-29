from __future__ import annotations
import math
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import numpy as np
from app.counter import ExerciseCounter, SIDES, joint_angle
from app.inference import PoseEngine, PoseResult, ModelUnavailable


def pose_for_angle(exercise: str, degrees: float, aspect: float = 1.0):
    """Geometric unit-test fixture, never used by application inference."""
    points = np.zeros((17, 3), dtype=float)
    points[:, :2] = (.4, .4)
    points[:, 2] = .1
    metric = {"squat": "knee", "bench_press": "elbow", "deadlift": "hip"}[exercise]
    a, b, c = SIDES["left"][metric]
    radians = math.radians(degrees)
    points[a] = (.5, .3, .95)
    points[b] = (.5, .5, .95)
    points[c] = (.5 + .2 * math.sin(radians) / aspect, .5 - .2 * math.cos(radians), .95)
    return points


def feed(counter, values, start=0., delta=.1):
    outputs = []
    for n, value in enumerate(values):
        points = None if value is None else pose_for_angle(counter.exercise, value, counter.aspect_ratio)
        outputs.append(counter.update(points, round(start + n * delta, 6)))
    return outputs


class CounterTests(unittest.TestCase):
    def test_all_exercises_count_only_closed_cycle(self):
        for exercise in ("squat", "bench_press"):
            with self.subTest(exercise=exercise):
                counter = ExerciseCounter(exercise)
                frames = feed(counter, [175] * 4 + [135] * 5 + [90] * 5 + [135] * 5 + [175] * 5)
                self.assertEqual(counter.rep_count, 1)
                self.assertEqual(frames[-1]["rep_count"], 1)
                rep = counter.repetitions[0]
                self.assertGreaterEqual(rep["duration"], .6)
                self.assertEqual([p["name"] for p in rep["phases"]], ["lowering", "bottom", "rising"])
                self.assertEqual(rep["start"], rep["phases"][0]["start"])
                self.assertEqual(rep["end"], rep["phases"][-1]["end"])
                for a, b in zip(rep["phases"], rep["phases"][1:]):
                    self.assertEqual(a["end"], b["start"])

    def test_partial_and_initial_bottom_do_not_count(self):
        counter = ExerciseCounter("squat")
        feed(counter, [100] * 5 + [130] * 5 + [175] * 5 + [130] * 5 + [175] * 5)
        self.assertEqual(counter.rep_count, 0)
        self.assertGreaterEqual(counter.partial_reps, 1)

    def test_static_jitter_cannot_create_rep(self):
        counter = ExerciseCounter("squat")
        feed(counter, [175] * 5 + [154, 152, 156, 153, 155, 154] * 10)
        self.assertEqual(counter.rep_count, 0)

    def test_tracking_gap_aborts_active_cycle(self):
        counter = ExerciseCounter("bench_press")
        outputs = feed(counter, [175] * 5 + [130] * 5 + [90] * 5 + [None] * 7 + [130] * 5 + [175] * 5)
        self.assertEqual(counter.rep_count, 0)
        self.assertTrue(any(frame["phase"] == "untracked" for frame in outputs))
        self.assertGreater(counter.partial_reps, 0)

    def test_confidence_gate(self):
        counter = ExerciseCounter("deadlift")
        points = pose_for_angle("deadlift", 90)
        points[:, 2] = .2
        result = counter.update(points, 0)
        self.assertEqual(result["phase"], "untracked")
        self.assertEqual(result["angles"], {})
        self.assertEqual(counter.valid_frames, 0)

    def test_aspect_ratio_corrects_normalized_coordinates(self):
        counter = ExerciseCounter("squat", aspect_ratio=16 / 9)
        frame = counter.update(pose_for_angle("squat", 95, 16 / 9), 0)
        self.assertAlmostEqual(frame["angles"]["knee"], 95, places=2)

    def test_timestamp_validation_and_long_gap(self):
        counter = ExerciseCounter("squat")
        counter.update(pose_for_angle("squat", 175), 0)
        with self.assertRaises(ValueError):
            counter.update(pose_for_angle("squat", 175), 0)
        with self.assertRaises(ValueError):
            counter.update(None, float("nan"))

    def test_holds_do_not_inflate_count(self):
        counter = ExerciseCounter("deadlift")
        sequence = [90] * 5 + [135] * 4 + [175] * 20 + [135] * 4 + [90] * 5
        feed(counter, sequence * 2)
        self.assertEqual(counter.rep_count, 2)

    def test_joint_angle_zero_length_is_invalid(self):
        self.assertIsNone(joint_angle((0, 0), (0, 0), (1, 1)))

    def test_deadlift_counts_first_floor_started_rep_and_three_closed_cycles(self):
        counter=ExerciseCounter("deadlift")
        cycle=[90]*5+[135]*5+[175]*5+[135]*5+[90]*5
        feed(counter,cycle*3)
        self.assertEqual(counter.rep_count,3)
        for rep in counter.repetitions:
            self.assertEqual([p['name'] for p in rep['phases']],['rising','lockout','lowering'])
            self.assertEqual(rep['start'],rep['phases'][0]['start'])
            self.assertEqual(rep['end'],rep['phases'][-1]['end'])
            for a,b in zip(rep['phases'],rep['phases'][1:]):self.assertEqual(a['end'],b['start'])

    def test_deadlift_requires_lockout_and_return_to_floor(self):
        for sequence in ([90]*5+[135]*5+[90]*5,[90]*5+[135]*5+[175]*15,[175]*5+[135]*5+[90]*5):
            counter=ExerciseCounter('deadlift');feed(counter,sequence)
            self.assertEqual(counter.rep_count,0)

    def test_deadlift_gap_cannot_complete_an_unobserved_cycle(self):
        counter=ExerciseCounter('deadlift')
        feed(counter,[90]*5+[135]*5+[175]*5+[None]*8+[135]*5+[90]*5)
        self.assertEqual(counter.rep_count,0)

    def test_deadlift_floor_jitter_cannot_count(self):
        counter=ExerciseCounter('deadlift')
        feed(counter,[90]*5+[110,115,122,120,118,124,116]*8)
        self.assertEqual(counter.rep_count,0)


def front_squat(hip_height: float):
    """Front-view squat fixture: hip `hip_height` above the ankle, knee nearly straight in the image whatever the depth."""
    points = np.zeros((17, 3), dtype=float)
    points[:, :2] = (.4, .4)
    points[:, 2] = .1
    for hip, knee, ankle, x in ((11, 13, 15, .45), (12, 14, 16, .55)):
        points[ankle] = (x, .9, .95)
        points[hip] = (x, .9 - hip_height, .95)
        points[knee] = (x + .02, .9 - hip_height / 2, .95)
    return points


def feed_heights(counter, heights, start=0., delta=.1):
    for n, value in enumerate(heights):
        counter.update(None if value is None else front_squat(value), round(start + n * delta, 6))


class SquatHeightTests(unittest.TestCase):
    def test_front_view_squat_counts_from_hip_height(self):
        counter = ExerciseCounter("squat")
        feed_heights(counter, ([.6] * 5 + [.5] * 3 + [.3] * 4 + [.5] * 3) * 3 + [.6] * 5)
        self.assertEqual(counter.rep_count, 3)
        rep = counter.repetitions[0]
        self.assertEqual([p["name"] for p in rep["phases"]], ["lowering", "bottom", "rising"])
        self.assertAlmostEqual(rep["metrics"]["min_hip_height"], .5, places=2)
        self.assertGreater(rep["metrics"]["min_knee_angle"], 150)  # the knee angle alone would never reach the bottom

    def test_quarter_squat_and_jitter_do_not_count(self):
        counter = ExerciseCounter("squat")
        feed_heights(counter, [.6] * 5 + ([.5] * 4 + [.6] * 4) * 3 + [.6, .58, .57, .59] * 10)
        self.assertEqual(counter.rep_count, 0)
        self.assertGreaterEqual(counter.partial_reps, 1)

    def test_squat_seen_standing_counts_a_rep_whose_descent_was_lost(self):
        counter = ExerciseCounter("squat")
        feed_heights(counter, [.6] * 5 + [.5] * 2 + [None] * 7 + [.3] * 4 + [.5] * 2 + [.6] * 3)
        self.assertEqual(counter.rep_count, 1)
        self.assertEqual(counter.partial_reps, 1)

    def test_squat_starting_at_the_bottom_does_not_count_the_first_rise(self):
        counter = ExerciseCounter("squat")
        feed_heights(counter, [.3] * 4 + [.5] * 2 + [.6] * 5)  # the first frame is its own reference, so this is "standing up"
        self.assertEqual(counter.rep_count, 0)

    def test_squat_needs_hip_and_ankle(self):
        counter = ExerciseCounter("squat")
        points = front_squat(.6)
        points[[15, 16], 2] = .2
        frame = counter.update(points, 0)
        self.assertEqual((frame["phase"], frame["tracking_reason"], counter.valid_frames), ("untracked", "low_joint_confidence", 0))


class ModelStateTests(unittest.TestCase):
    def test_missing_model_is_explicit_and_does_not_download(self):
        with tempfile.TemporaryDirectory() as directory:
            engine = PoseEngine(Path(directory))
            self.assertFalse(engine.ensure_loaded())
            self.assertFalse(engine.ready)
            self.assertIn("미설치", engine.status())
            with self.assertRaises(ModelUnavailable):
                engine.infer_frame(np.zeros((100, 100, 3), dtype=np.uint8))


class VideoAnalysisTests(unittest.TestCase):
    def test_media_time_and_duration_are_not_processing_walltime(self):
        import cv2
        from app.analysis import analyze_video
        class Engine:
            model_version = "unit-test-only"
            def ensure_loaded(self): return True
            def estimate(self, image, tracker=None): return PoseResult(pose_for_angle("squat", 175))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "test.avi"
            writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 10., (64, 64))
            self.assertTrue(writer.isOpened())
            for _ in range(20):
                writer.write(np.zeros((64, 64, 3), dtype=np.uint8))
            writer.release()
            with patch("app.analysis.get_engine", return_value=Engine()), patch("app.analysis.lift_frames", return_value=("unavailable", "unit test")):
                result = analyze_video(path, "squat")
            self.assertAlmostEqual(result["duration_seconds"], 2., places=2)
            times = [frame["time"] for frame in result["frames"]]
            self.assertAlmostEqual(times[0], 0., places=2)
            self.assertAlmostEqual(times[-1], 1.9, places=2)
            self.assertTrue(all(b > a for a, b in zip(times, times[1:])))
            self.assertEqual(result["rep_count"], 0)

    def test_cancel_releases_video(self):
        import cv2
        from app.analysis import analyze_video, AnalysisCancelled
        class Engine:
            def ensure_loaded(self): return True
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "test.avi"
            writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 10., (64, 64))
            writer.write(np.zeros((64, 64, 3), dtype=np.uint8))
            writer.release()
            with patch("app.analysis.get_engine", return_value=Engine()):
                with self.assertRaises(AnalysisCancelled):
                    analyze_video(path, "squat", is_cancelled=lambda: True)
            path.unlink()  # Windows would fail if the decoder still held the file.


if __name__ == "__main__":
    unittest.main()
