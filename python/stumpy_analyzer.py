#!/usr/bin/env python3
import json
import math
import sys

import numpy as np
import stumpy


def _to_float_array(values, field_name):
    if not isinstance(values, list):
        raise ValueError(f"'{field_name}' doit être une liste de nombres")
    try:
        return np.asarray(values, dtype=float)
    except Exception as exc:
        raise ValueError(f"'{field_name}' contient des valeurs invalides") from exc


def _sanitize_profile(values):
    result = []
    for value in values:
        numeric_value = float(value)
        if math.isfinite(numeric_value):
            result.append(numeric_value)
        else:
            result.append(None)
    return result


def _sanitize_index(value):
    try:
        numeric_value = int(value)
    except Exception:
        return None
    return numeric_value if numeric_value >= 0 else None


def _prune_overlaps(indices, min_gap):
    if indices.size == 0:
        return []
    sorted_indices = np.sort(indices.astype(int))
    kept = []
    last_kept = None
    for idx in sorted_indices:
        if last_kept is None or (idx - last_kept) >= min_gap:
            kept.append(int(idx))
            last_kept = int(idx)
    return kept


def run(payload):
    if not isinstance(payload, dict):
        raise ValueError("Le payload JSON doit être un objet")

    if "series" in payload:
        left_series = _to_float_array(payload["series"], "series")
        right_series = None
    else:
        left_series = _to_float_array(payload.get("left", []), "left")
        right_raw = payload.get("right")
        right_series = _to_float_array(right_raw, "right") if right_raw is not None else None

    if left_series.size < 3:
        raise ValueError("La série doit contenir au moins 3 points")

    requested_window = int(payload.get("windowSize", 50))
    max_window = left_series.size - 1
    if max_window < 2:
        raise ValueError("La série est trop courte pour calculer une matrice profil")

    window_size = max(2, min(requested_window, max_window))

    if right_series is None:
        profile_matrix = stumpy.stump(left_series, m=window_size)
    else:
        if right_series.size < window_size + 1:
            raise ValueError("La série 'right' est trop courte pour la fenêtre demandée")
        profile_matrix = stumpy.stump(left_series, m=window_size, T_B=right_series)

    profile_values = profile_matrix[:, 0].astype(float)
    nearest_indices = profile_matrix[:, 1]
    finite_mask = np.isfinite(profile_values)
    top_k = int(payload.get("topK", 3))
    top_k = max(1, min(top_k, 10))

    if finite_mask.any():
        finite_indices = np.where(finite_mask)[0]
        best_idx = int(finite_indices[np.argmin(profile_values[finite_mask])])
        best_distance = float(profile_values[best_idx])

        sorted_candidates = finite_indices[np.argsort(profile_values[finite_indices])]
        candidate_limit = min(60, sorted_candidates.size)
        min_gap = max(1, window_size // 2)

        motif_candidates = []
        for left_idx in sorted_candidates[:candidate_limit]:
            right_idx = _sanitize_index(nearest_indices[left_idx])
            if right_idx is None:
                continue

            left_window = left_series[left_idx : left_idx + window_size]
            if left_window.size != window_size:
                continue

            if right_series is None:
                right_window = left_window
            else:
                right_window = right_series[right_idx : right_idx + window_size]
                if right_window.size != window_size:
                    continue

            seed_distance = float(profile_values[left_idx])
            threshold = float(max(seed_distance * 1.5, 2.0))

            left_distance_profile = stumpy.mass(left_window, left_series).astype(float)
            left_occ_indices = np.where(
                np.isfinite(left_distance_profile) & (left_distance_profile <= threshold)
            )[0]
            left_occurrences = _prune_overlaps(left_occ_indices, min_gap)

            right_distance_profile = stumpy.mass(right_window, right_series if right_series is not None else left_series).astype(float)
            right_occ_indices = np.where(
                np.isfinite(right_distance_profile) & (right_distance_profile <= threshold)
            )[0]
            right_occurrences = _prune_overlaps(right_occ_indices, min_gap)

            left_occurrence_count = len(left_occurrences)
            right_occurrence_count = len(right_occurrences)
            occurrence_count = left_occurrence_count
            if occurrence_count <= 0:
                continue

            motif_candidates.append(
                {
                    "leftIndex": int(left_idx),
                    "rightIndex": int(right_idx),
                    "distance": seed_distance,
                    "threshold": threshold,
                    "occurrenceCount": int(occurrence_count),
                    "leftOccurrenceCount": int(left_occurrence_count),
                    "rightOccurrenceCount": int(right_occurrence_count),
                    "leftOccurrences": left_occurrences,
                    "rightOccurrences": right_occurrences,
                }
            )

        motif_candidates.sort(key=lambda item: (-item["occurrenceCount"], item["distance"]))
        top_motifs = []
        for candidate in motif_candidates:
            is_overlap = any(abs(candidate["leftIndex"] - kept["leftIndex"]) < min_gap for kept in top_motifs)
            if is_overlap:
                continue
            top_motifs.append(candidate)
            if len(top_motifs) >= top_k:
                break

        for rank, motif in enumerate(top_motifs, start=1):
            motif["rank"] = rank
    else:
        best_idx = None
        best_distance = None
        top_motifs = []

    return {
        "ok": True,
        "windowSize": window_size,
        "profile": _sanitize_profile(profile_values),
        "motifIndex": best_idx,
        "motifDistance": best_distance,
        "topMotifs": top_motifs,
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
