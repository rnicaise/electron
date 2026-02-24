#!/usr/bin/env python3
import json
import sys

import numpy as np
import ruptures as rpt


def _to_float_array(values, field_name):
    if not isinstance(values, list):
        raise ValueError(f"'{field_name}' doit être une liste de nombres")
    try:
        return np.asarray(values, dtype=float)
    except Exception as exc:
        raise ValueError(f"'{field_name}' contient des valeurs invalides") from exc


def _segment_stats(segment):
    if segment.size == 0:
        return {"mean": 0.0, "rms": 0.0, "peakToPeak": 0.0}
    mean = float(np.mean(segment))
    rms = float(np.sqrt(np.mean(np.square(segment))))
    peak_to_peak = float(np.max(segment) - np.min(segment))
    return {
        "mean": mean,
        "rms": rms,
        "peakToPeak": peak_to_peak,
    }


def _moving_average(signal, window):
    if window <= 1 or signal.size <= 2:
        return signal
    safe_window = max(1, min(int(window), int(signal.size)))
    kernel = np.ones(safe_window, dtype=float) / float(safe_window)
    return np.convolve(signal, kernel, mode="same")


def _enforce_min_gap(breakpoints, min_gap, protected=None):
    if min_gap <= 1 or len(breakpoints) <= 1:
        return breakpoints

    protected_set = set(protected or [])

    kept = []
    for bp in breakpoints:
        if bp in protected_set:
            if not kept or bp != kept[-1]:
                kept.append(bp)
            continue

        if not kept or (bp - kept[-1]) >= min_gap:
            kept.append(bp)

    if breakpoints and breakpoints[-1] not in kept:
        kept.append(breakpoints[-1])

    return kept


def _detect_low_energy_boundaries(signal, threshold_ratio=0.35, smooth_window=11, min_run=3):
    if signal.size < 8:
        return []

    abs_signal = np.abs(signal)
    envelope = _moving_average(abs_signal, smooth_window)

    ref_level = float(np.percentile(envelope, 75))
    if not np.isfinite(ref_level) or ref_level <= 1e-9:
        return []

    ratio = max(0.05, min(float(threshold_ratio), 0.95))
    threshold = ref_level * ratio
    low_mask = envelope <= threshold

    safe_min_run = max(2, min(int(min_run), max(2, signal.size // 2)))
    boundaries = []

    start = None
    for idx, is_low in enumerate(low_mask):
        if is_low and start is None:
            start = idx
        elif not is_low and start is not None:
            end = idx
            if (end - start) >= safe_min_run:
                if start > 0:
                    boundaries.append(int(start))
                if end < signal.size:
                    boundaries.append(int(end))
            start = None

    if start is not None:
        end = signal.size
        if (end - start) >= safe_min_run:
            if start > 0:
                boundaries.append(int(start))

    return sorted(list(dict.fromkeys(boundaries)))


def run(payload):
    if not isinstance(payload, dict):
        raise ValueError("Le payload JSON doit être un objet")

    signal = _to_float_array(payload.get("signal", []), "signal")
    if signal.size < 20:
        raise ValueError("Le signal doit contenir au moins 20 points")
    original_signal = signal

    model = str(payload.get("model", "rbf")).strip().lower() or "rbf"
    algo = str(payload.get("algo", "pelt")).strip().lower() or "pelt"

    min_size = int(payload.get("minSize", 20))
    min_size = max(2, min(min_size, max(2, signal.size // 4)))

    jump = int(payload.get("jump", 1))
    jump = max(1, jump)

    smooth_window = int(payload.get("smoothWindow", 1))
    smooth_window = max(1, min(smooth_window, max(1, signal.size // 2)))
    if smooth_window > 1:
        signal = _moving_average(signal, smooth_window)

    min_gap = int(payload.get("minGap", 1))
    min_gap = max(1, min(min_gap, max(1, signal.size // 2)))

    assist_low_energy = bool(payload.get("assistLowEnergy", True))
    low_energy_ratio = float(payload.get("lowEnergyRatio", 0.35))
    low_energy_window = int(payload.get("lowEnergyWindow", 11))
    low_energy_window = max(3, min(low_energy_window, max(3, signal.size // 2)))
    low_energy_min_run = int(payload.get("lowEnergyMinRun", max(3, min_size // 2)))
    low_energy_min_run = max(2, min(low_energy_min_run, max(2, signal.size // 2)))

    pen = float(payload.get("penalty", 10.0))
    n_bkps = int(payload.get("numBreaks", 4))
    max_breaks = max(1, (signal.size // min_size) - 1)
    n_bkps = max(1, min(n_bkps, max_breaks))
    use_penalty_for_binseg = bool(payload.get("usePenaltyForBinseg", True))

    signal_2d = signal.reshape(-1, 1)

    binseg_mode = None
    if algo == "pelt":
        detector = rpt.Pelt(model=model, min_size=min_size, jump=jump).fit(signal_2d)
        breakpoints = detector.predict(pen=pen)
    elif algo == "binseg":
        detector = rpt.Binseg(model=model, min_size=min_size, jump=jump).fit(signal_2d)
        if use_penalty_for_binseg and np.isfinite(pen) and pen > 0:
            breakpoints = detector.predict(pen=pen)
            binseg_mode = "pen"
        else:
            breakpoints = detector.predict(n_bkps=n_bkps)
            binseg_mode = "n_bkps"
    else:
        raise ValueError("algo non supporté (utilise 'pelt' ou 'binseg')")

    sanitized_bkps = [int(bp) for bp in breakpoints if int(bp) > 0 and int(bp) <= signal.size]
    sanitized_bkps = sorted(list(dict.fromkeys(sanitized_bkps)))
    raw_breakpoints_count = len(sanitized_bkps)

    assist_breakpoints = []
    if assist_low_energy:
        assist_breakpoints = _detect_low_energy_boundaries(
            original_signal,
            threshold_ratio=low_energy_ratio,
            smooth_window=low_energy_window,
            min_run=low_energy_min_run,
        )

    merged_bkps = sorted(list(dict.fromkeys([*sanitized_bkps, *assist_breakpoints])))
    sanitized_bkps = _enforce_min_gap(merged_bkps, min_gap, protected=assist_breakpoints)

    segments = []
    previous = 0
    for bp in sanitized_bkps:
        segment = original_signal[previous:bp]
        stats = _segment_stats(segment)
        segments.append(
            {
                "start": int(previous),
                "end": int(bp),
                "length": int(bp - previous),
                **stats,
            }
        )
        previous = bp

    breakpoints_without_end = [bp for bp in sanitized_bkps if bp < signal.size]

    return {
        "ok": True,
        "algo": algo,
        "model": model,
        "penalty": pen,
        "binsegMode": binseg_mode,
        "maxBreaks": int(max_breaks),
        "numBreaks": n_bkps,
        "smoothWindow": smooth_window,
        "minGap": min_gap,
        "rawBreakpointsCount": raw_breakpoints_count,
        "assistLowEnergy": assist_low_energy,
        "assistBreakpointsCount": len(assist_breakpoints),
        "lowEnergyRatio": low_energy_ratio,
        "lowEnergyWindow": low_energy_window,
        "lowEnergyMinRun": low_energy_min_run,
        "minSize": min_size,
        "jump": jump,
        "signalLength": int(signal.size),
        "breakpoints": sanitized_bkps,
        "breakpointsWithoutEnd": breakpoints_without_end,
        "segments": segments,
    }


def main():
    try:
        raw = sys.stdin.read().strip()
        payload = json.loads(raw) if raw else {}
        result = run(payload)
        print(json.dumps(result))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
