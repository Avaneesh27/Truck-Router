"""Thin DRF API views for health, geocoding, and trip planning."""
from __future__ import annotations

import json
import math
import queue
import threading
from typing import Any, Iterator

from django.http import StreamingHttpResponse
from rest_framework import status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from routing.clients import ExternalAPIError, PhotonGeocodingClient
from routing.services import PlanValidationError, TripPlanRequest, build_trip_plan


class HealthView(APIView):
    """Health check endpoint."""

    def get(self, request: Request) -> Response:
        return Response({"status": "ok"})


class GeocodeView(APIView):
    """Place autocomplete endpoint."""

    throttle_scope = "geocode"

    def get(self, request: Request) -> Response:
        q = str(request.query_params.get("q", "")).strip()
        if len(q) < 2:
            return Response({"suggestions": []})
        if len(q) > 120:
            return Response({"error": "Query must be 120 characters or fewer."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            suggestions = PhotonGeocodingClient().suggest(q, limit=5)
        except ExternalAPIError as exc:
            return Response({"error": exc.message}, status=exc.status_code)

        return Response(
            {
                "suggestions": [
                    {
                        "label": s.label,
                        "lat": s.lat,
                        "lon": s.lon,
                        "country_code": s.country_code,
                        "place_type": s.place_type,
                    }
                    for s in suggestions
                ]
            }
        )


def _parse_point(data: Any, field_name: str) -> tuple[float, float, str]:
    if not isinstance(data, dict):
        raise PlanValidationError(f"{field_name} must be an object with lat, lon, and label.")
    try:
        lat = float(data["lat"])
        lon = float(data["lon"])
    except (KeyError, TypeError, ValueError) as exc:
        raise PlanValidationError(f"{field_name} must include numeric lat and lon.") from exc
    if not (math.isfinite(lat) and math.isfinite(lon)):
        raise PlanValidationError(f"{field_name} coordinates must be finite numbers.")
    if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lon <= 180.0):
        raise PlanValidationError(f"{field_name} coordinates are out of valid geographic range.")
    label = str(data.get("label") or f"{lat:.4f}, {lon:.4f}")[:200]
    return lat, lon, label


def _build_plan_request(body: Any) -> TripPlanRequest:
    if not isinstance(body, dict):
        raise PlanValidationError("Request body must be a JSON object.")
    o_lat, o_lon, o_label = _parse_point(body.get("origin"), "origin")
    d_lat, d_lon, d_label = _parse_point(body.get("destination"), "destination")
    departure_local = str(body.get("departure_time") or "").strip()
    if not departure_local:
        raise PlanValidationError("departure_time is required.")
    load_lb = float(body.get("load_lb", 0))
    interval_miles = int(body.get("interval_miles", 25))
    return TripPlanRequest(
        origin_lat=o_lat,
        origin_lon=o_lon,
        origin_label=o_label,
        destination_lat=d_lat,
        destination_lon=d_lon,
        destination_label=d_label,
        departure_local=departure_local,
        load_lb=load_lb,
        interval_miles=interval_miles,
    )


class PlanView(APIView):
    """Trip planning endpoint returning routes, checkpoints, recommendation, and 49h heatmap."""

    throttle_scope = "plan"

    def post(self, request: Request) -> Response | StreamingHttpResponse:
        try:
            req = _build_plan_request(request.data)
        except (PlanValidationError, ValueError, TypeError) as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        if request.query_params.get("stream") == "1":
            return self._stream_plan(req)

        try:
            result = build_trip_plan(req)
        except (PlanValidationError, ValueError, TypeError) as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except ExternalAPIError as exc:
            return Response({"error": exc.message}, status=exc.status_code)

        return Response(result, status=status.HTTP_200_OK)

    def _stream_plan(self, req: TripPlanRequest) -> StreamingHttpResponse:
        events: queue.Queue[str | None] = queue.Queue()

        def worker() -> None:
            try:
                res = build_trip_plan(
                    req,
                    on_progress=lambda step: events.put(json.dumps({"step": step}) + "\n"),
                )
                events.put(json.dumps({"result": res}) + "\n")
            except (PlanValidationError, ValueError, TypeError) as exc:
                events.put(json.dumps({"error": str(exc), "status": 400}) + "\n")
            except ExternalAPIError as exc:
                events.put(json.dumps({"error": exc.message, "status": exc.status_code}) + "\n")
            finally:
                events.put(None)

        threading.Thread(target=worker, daemon=True).start()

        def generate() -> Iterator[str]:
            while True:
                item = events.get()
                if item is None:
                    break
                yield item

        return StreamingHttpResponse(generate(), content_type="application/x-ndjson")
