# Weather-Aware Truck Router

A React + TypeScript + MapLibre GL and Django + DRF web application that helps a truck driver choose the safest of three routes based on arrival-time weather, cargo load weight, and travel time.

## Architecture

- **Frontend (`frontend/`)**: React, TypeScript, Vite, MapLibre GL.
  - Debounced place autocomplete (`PlaceInput`).
  - Interactive MapLibre map (`RouteMap`) rendering 3 routes, risk-colored checkpoints with detailed weather/rule popups, and a 0–48 hour corridor weather heatmap using blurred circles (`circle-blur: 1`) whose paint expression updates in-place with zero network requests.
  - Route summary cards (`RouteCard`) and plain-language recommendation banner.
- **Backend (`backend/`)**: Django + Django REST Framework (stateless, no database models).
  - `routing/risk.py`: Pure-Python risk classification, load rules, half-neighbor mileage weighting, and route ranking.
  - `routing/clients/`: Separated, protocol-typed external API clients (`PhotonGeocodingClient`, `OsrmRoutingClient`, `OpenMeteoClient`).
  - `routing/services/`: Checkpoint placement with span-duration ETA interpolation (`checkpoints.py`), corridor heatmap sampling (`heatmap.py`), and trip orchestration (`plan.py`).
  - Endpoints: `GET /api/health`, `GET /api/geocode?q=`, `POST /api/plan`.

## Assumptions

1. **No Travel ranks above Severe**: `No Travel` miles are ranked first (lowest first), before `Severe` miles, `High` miles, distance-weighted average risk, and travel time.
2. **Shared boundary values take the higher level**: Where the brief's bands overlap (e.g., `25`, `35`, `45`, `55` mph; `0.10`, `0.25`, `0.50` in/hr; `0.5`, `1.0`, `2.0` in/hr), the higher risk level applies.
3. **Wind rules use sustained wind**: Sustained 10m wind (`wind_speed_10m`) is scored; wind gusts (`wind_gusts_10m`) are displayed in checkpoint popups but not scored.
4. **Load weight means cargo**: Truck routing uses cargo load weight plus `35,000 lb` tractor tare weight as gross weight.
5. **Risk comes first and time breaks ties**: Travel time is the final tie-breaker after all risk metrics.

## Limitations

- **Routing & Geocoding Provider**: Configured with a free keyless fallback (`OsrmRoutingClient` + `PhotonGeocodingClient`) behind the `RoutingClient` / `GeocodingClient` interfaces in `backend/routing/clients/base.py`. OSRM's public driving profile does not enforce truck-specific bridge/weight restrictions; a HERE Routing v8 client can be swapped in behind `RoutingClient` if a `HERE_API_KEY` is provided.
- **Weather Forecast Horizon**: Uses Open-Meteo's 7-day hourly forecast (`forecast_days=7`). Trips whose checkpoints extend beyond the forecast window are rejected.
- **Open-Meteo Free Tier**: Responses are cached in memory for 30 minutes and retried on rate limits (`429`/`5xx`).

## Local Setup

### Backend
```bash
cd backend
python -m venv .venv
.venv\Scripts\activate  # or source .venv/bin/activate
pip install -r requirements.txt
python manage.py runserver
```

### Frontend
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173` (Vite proxies `/api` to `http://127.0.0.1:8000`).

### Tests
```bash
cd backend
.venv\Scripts\pytest.exe -v
```

## Docker / Render Deployment

Build and run the combined production image:
```bash
docker build -t weather-aware-truck-router .
docker run -p 8000:8000 -e DJANGO_SECRET_KEY=change-me -e DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1 weather-aware-truck-router
```
Or deploy directly to Render using `render.yaml`.
