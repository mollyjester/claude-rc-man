"""The Monitor page, for administrators: what the host, each person and each workspace container
use now, the host's history, and the monitor's settings (monitor.py)."""

from __future__ import annotations

import json
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request

from rcman.audit import Record, Recorder
from rcman.identity import admin_user
from rcman.monitor import MonitorSettings, Span

router = APIRouter(prefix="/api/monitor", tags=["monitor"], dependencies=[Depends(admin_user)])


@router.get("")
def snapshot(request: Request) -> dict:
    """What is known now. ``scopes``: which of ``host``, ``people``, ``containers`` and
    ``storage`` are collected; ``usage`` and ``disk``: when each round last collected
    (``collected_at``, null before its first) and why its last run failed (``error``, null where
    it did not); ``refreshing``: whether a round is asked for or under way. ``host``,
    ``storage`` (rcman's own use of the disk, by part), ``people`` and ``containers`` are null
    for a scope that is off; any figure not known is null, never 0. CPU is a percent of one
    core. Each container's ``limits`` (``cpu_percent``, ``memory_bytes``, ``tasks``) are the
    smaller of its workspace's limit and its person's, each null where neither has one."""
    return request.app.state.monitor.snapshot()


@router.get("/history")
def history(
    request: Request,
    span: Annotated[Span, Query(description="The span to chart, ending now.")],
) -> dict:
    """The host's CPU and memory over a span, for the History card. ``points`` are in time
    order, each ``at`` (when, ISO 8601), ``cpu_percent`` and ``cpu_peak_percent`` (the average
    and the highest CPU, each a percent of the whole machine, every core counted) and
    ``memory_used_bytes`` and ``memory_peak_bytes`` (the average and the most memory in use);
    a point whose every figure is null marks a gap in the samples. ``step_seconds`` is the
    points' spacing: the width of the groups a long span is thinned into, each point at its
    group's start, or the usage interval for a span whose samples are given as they are.
    ``from`` and ``to`` bound the span, ``from`` at its first group's start;
    ``memory_total_bytes`` is the host's largest total in it, null where there are no points.
    Not audited: it changes nothing."""
    return request.app.state.monitor.history(span)


@router.get("/settings")
def settings_of(request: Request) -> dict:
    """The monitor's settings: those saved, or the defaults where none are."""
    return {"settings": request.app.state.monitor.settings().model_dump()}


@router.put("/settings")
def save(
    body: MonitorSettings,
    request: Request,
    record: Record = Depends(Recorder("monitor.settings")),
) -> dict:
    """Save the whole set of settings. Each round takes them up at once: a scope switched off is
    hidden at once, and each interval counts from that round's last run."""
    record.target = json.dumps(body.model_dump())
    request.app.state.monitor.save(body)
    return {"settings": body.model_dump()}


@router.post("/refresh", status_code=202)
def refresh(
    request: Request,
    _record: Record = Depends(Recorder("monitor.refresh")),
) -> dict:
    """Collect again at once: a round of each that is on, whatever its interval. A round under
    way, or already asked for, is joined, from this administrator or another, so no second of it
    starts. The figures come in with ``GET /api/monitor``, whose ``refreshing`` is true until
    they do; a round that fails says so in its ``error``."""
    request.app.state.monitor.refresh()
    return {"refreshing": True}
