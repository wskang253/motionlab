"""Public API shapes. Analysis content is produced only by the inference engine."""

import os
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Exercise = Literal["squat", "bench_press", "deadlift"]
# Upload choice: "auto" (종목 자동 인식) is stored as is until the analysis recognises the exercise.
ExerciseChoice = Literal["squat", "bench_press", "deadlift", "auto"]
InputType = Literal["upload", "webcam"]


class PlateOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    plate_mm: float = Field(default=450, ge=50, le=1000)
    load_kg: float | None = Field(default=None, gt=0, le=1000)
    height_cm: float | None = Field(default=None, ge=50, le=250)


class Session(BaseModel):
    model_config = ConfigDict(extra="ignore")
    plate_options: PlateOptions | None = None
    id: str
    title: str
    exercise: ExerciseChoice
    exercise_detection: dict | None = None  # automatic recognition result; None when the user chose the exercise
    input_type: InputType
    status: Literal["queued", "processing", "needs_selection", "completed", "failed", "cancelled"]
    progress: float = 0
    stage: str = "분석 대기"
    created_at: str
    duration_seconds: float = 0
    rep_count: int | None = None
    error: str | None = None
    quality: float | None = None
    filename: str
    analyzer: Literal["local"] | None = None  # analysed by the user's local helper (내 PC 분석 도우미)
    generation: int = 0


class Reference(BaseModel):
    model_config = ConfigDict(extra="ignore")
    plate_options: PlateOptions | None = None
    id: str
    title: str
    exercise: ExerciseChoice
    exercise_detection: dict | None = None
    status: str
    created_at: str
    rep_count: int | None = None
    duration_seconds: float = 0
    progress: float = 0
    stage: str = "분석 대기"
    error: str | None = None
    analyzer: Literal["local"] | None = None
    generation: int = 0


class ExerciseChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    exercise: Exercise


class TicketRequest(BaseModel):
    exercise: Exercise


class TargetChoice(BaseModel):
    candidate: int = Field(ge=0, le=9)


class FeedbackGoal(BaseModel):
    model_config = ConfigDict(extra="forbid")
    goal: Literal["comparison", "consistency", "tempo"] = "comparison"


class ApiKeyBody(BaseModel):
    """OpenAI API key typed into the offline app (stored only in the PC's data folder, never echoed)."""
    model_config = ConfigDict(extra="forbid")
    key: str = Field(min_length=1, max_length=4096)


class ReferenceLink(BaseModel):
    reference_id: str | None = Field(default=None, min_length=1, max_length=64)


class UploadTicketRequest(BaseModel):
    exercise: Exercise
    filename: str = Field(min_length=1, max_length=255)
    bytes: int = Field(gt=0, le=int(os.getenv("MAX_RAW_UPLOAD_MB", "300")) * 1024 * 1024)  # media.MAX_RAW_UPLOAD_BYTES
    title: str = Field(default="", max_length=120)
    input_type: InputType = "upload"
    kind: Literal["session", "reference"] = "session"
    request_key: str | None = Field(default=None, max_length=128)
    plate_options: PlateOptions | None = None


class FrameRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["frame"]
    timestamp: float = Field(ge=0, le=60)
    image: str = Field(min_length=1, max_length=1_500_000)
