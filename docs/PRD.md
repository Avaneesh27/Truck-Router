# Weather-Aware Truck Routing: PRD

## Goal and scope

Build a React + Django web app that helps a truck driver choose the safest of three routes, based on weather at the time of arrival, load weight and travel time. Budget: 16 work hours. Correctness and clarity come before extra features.

Scoring: 40% routing, weather, risk and recommendation; 40% UI, map and heatmap performance; 15% code quality; 5% documentation and walkthrough.

Out of scope: accounts, saved trips, live GPS, traffic alerts, hours-of-service rest breaks, and a custom routing engine.

## Inputs and outputs

Inputs:
- Origin and destination, with autocomplete
- Departure date and time, in the origin's local time
- Load weight in lb (0 to 80,000)
- Checkpoint interval: 10, 25 (default) or 50 miles

Outputs:
- Three routes on one map, with the recommended one highlighted
- Checkpoints colored by risk, each showing mile marker, local ETA, wind, gusts, rain, snow, level and the rule that set it
- A card per route: distance, duration, arrival, No Travel, Severe and High miles, average risk
- A plain-language reason for the recommendation
- A corridor weather heatmap with a slider from hour 0 to 48 after departure

## Risk rules

Levels are `0 Low`, `1 Moderate`, `2 High`, `3 Severe`, `4 No Travel`. A checkpoint takes the worst of wind, rain, snow and load rules.

| Condition | Low | Moderate | High | Severe | No Travel |
| --- | --- | --- | --- | --- | --- |
| Wind (mph) | below 25 | 25 to below 35 | 35 to below 45 | 45 to below 55 | 55 and above |
| Rain (in/hr) | below 0.10 | 0.10 to below 0.25 | 0.25 to below 0.50 | 0.50 to 1.00 | above 1.00 |
| Snow (in/hr) | below 0.5 | 0.5 to below 1.0 | 1.0 to below 2.0 | 2.0 to 3.0 | above 3.0 |

Load rules:
- Wind 45 to below 55 mph with load above 30,000 lb is No Travel.
- Wind 35 to below 45 mph with load above 40,000 lb is Severe.

## Recommendation

Sort routes by these values, lowest first:
1. No Travel miles
2. Severe miles
3. High miles
4. Distance-weighted average risk
5. Travel time

Each checkpoint covers half the distance to each neighbor, so risk miles add up to the route length. Round miles to 0.1 and average risk to 0.01 before comparing. If every route has No Travel miles, say that no route is safe at this departure time and advise delaying. Still show the ranking.

## Assumptions to state in the README

- No Travel ranks above Severe, since the brief's list omits it.
- Shared boundary values take the higher level where the brief's bands overlap.
- Wind rules use sustained wind. Gusts are shown but not scored.
- Load weight means cargo. Truck routing uses cargo plus 35,000 lb as gross weight.
- Risk comes first and time breaks ties, following the brief's priority order.

## Technical design

| Part | Choice |
| --- | --- |
| Frontend | React, TypeScript, Vite, MapLibre GL |
| Backend | Django, Django REST Framework, no database models needed |
| Routing and geocoding | HERE Routing v8 (truck mode) and HERE search |
| Weather | Open-Meteo hourly forecast |
| Hosting | One Docker image on Render, Django serving the built React app |

### Routing
- Request truck mode with two alternatives, gross weight in kg, departure time, and per-span length and duration.
- If fewer than three distinct routes return, request more through via points offset to either side of the midpoint.
- Reject near-duplicates and detours over 1.4 times the fastest duration. If three still cannot be found, show what exists and say why.
- HERE's free plan may ask for a payment card. Check this and the current limits before starting. Keep routing behind one interface so the provider can be swapped.

### Weather
- Place checkpoints at the origin, every interval, and the destination. Compute each ETA from span durations, not average speed.
- Request mph and inch units and UTC timestamps. Use rain plus showers for rain, and snowfall for snow. Pick the hour containing the ETA, allowing for precipitation being the preceding hour's total.
- Batch coordinates, cache for 30 minutes, and retry on rate limits. Open-Meteo's free tier is non-commercial, and shared hosts can hit limits early.
- Reject trips that end beyond the forecast range. Missing data is never treated as Low.

### API
- `GET /api/geocode?q=` returns place suggestions.
- `POST /api/plan` takes the inputs and returns routes, checkpoints, summaries, the recommendation and the heatmap data.
- `GET /api/health` returns status.

### Heatmap
- Sample points along all routes and about 25 miles to each side, deduplicated and capped at 300.
- Return all 49 hours in the plan response. Moving the slider makes no network requests.
- Draw blurred circles colored by risk level. A density heatmap layer would make overlapping points look riskier than they are.
- Store each hour as a feature property and change only the paint expression when the slider moves.

## Acceptance criteria

- Unit tests cover every threshold boundary, both load rules, mileage totals, ranking tie-breaks and ETA interpolation.
- A long trip such as Chicago to Denver returns results in under 10 seconds on a warm server.
- The slider stays smooth, with no visible stutter.
- Loading, empty and error states are clear, and the layout works on a phone.
- API keys stay on the server and out of Git.
