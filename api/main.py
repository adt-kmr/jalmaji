"""Aquora Intelligence API (FastAPI).

Run from the repository root:

    uvicorn api.main:app --reload --port 8000

Interactive docs at http://localhost:8000/docs
"""

from __future__ import annotations

import hmac
import json
import logging
import os
import re
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from starlette.exceptions import HTTPException

from aquora import __version__

from .routers import intelligence, sites
from .state import PRODUCTION, state

API_KEY = os.getenv("ML_API_KEY", "")
MAX_BODY = 1_000_000
if PRODUCTION and len(API_KEY) < 32:
    raise RuntimeError("ML_API_KEY (32+ characters) is required when AQUORA_ENV=production")

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO").upper(), format="%(message)s")
log = logging.getLogger("aquora.api")
_requests: dict[tuple[str, int], list[float]] = {}

app = FastAPI(
    title="Aquora Intelligence API",
    version=__version__,
    docs_url=None if PRODUCTION else "/docs",
    redoc_url=None,
    openapi_url=None if PRODUCTION else "/openapi.json",
    description=(
        "Water-quality intelligence for Cameroon and Africa: satellite + climate chemistry prediction, "
        "a transparent Water Quality Index, the explainable Aquora Safety Score, anomaly detection and "
        "crisis-aware water allocation. Decision support only — confirm with laboratory tests."
    ),
)

origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["GET", "POST"], allow_headers=["Content-Type"])


def _error(status: int, code: str, message: str, request: Request, details: object = None) -> JSONResponse:
    # `detail` is what earlier clients read; `code` and `request_id` are additions
    rid = getattr(request.state, "request_id", None)
    return JSONResponse({"detail": details if details is not None else message, "code": code, "request_id": rid}, status)


@app.exception_handler(HTTPException)
async def _http_error(request: Request, exc: HTTPException) -> JSONResponse:
    return _error(exc.status_code, f"HTTP_{exc.status_code}", str(exc.detail), request)


@app.exception_handler(RequestValidationError)
async def _invalid(request: Request, exc: RequestValidationError) -> JSONResponse:
    details = [{"loc": list(e["loc"]), "msg": e["msg"], "type": e["type"]} for e in exc.errors()[:20]]
    return _error(422, "VALIDATION_ERROR", "invalid request", request, details)


@app.middleware("http")
async def guard(request: Request, call_next):
    given = request.headers.get("x-request-id", "")
    request.state.request_id = rid = given if re.fullmatch(r"[\w-]{8,64}", given) else str(uuid.uuid4())
    start = time.perf_counter()
    length = request.headers.get("content-length", "0")
    if request.method == "POST" and (not length.isdigit() or int(length) > MAX_BODY or "content-length" not in request.headers):
        response = _error(413, "TOO_LARGE", "request body too large or of unknown length", request)
    elif API_KEY and request.url.path.startswith(("/v1", "/metrics")) and not hmac.compare_digest(
        request.headers.get("x-api-key", "").encode(), API_KEY.encode()
    ):
        response = _error(401, "UNAUTHENTICATED", "missing or wrong API key", request)
    else:
        try:
            response = await call_next(request)
        except Exception:
            log.exception("unhandled error request_id=%s", rid)
            response = _error(500, "INTERNAL", "server error", request)
    took = time.perf_counter() - start
    route = request.scope.get("route")
    path = getattr(route, "path", "unmatched")
    stat = _requests.setdefault((path, response.status_code), [0, 0.0])
    stat[0] += 1
    stat[1] += took
    response.headers["X-Request-Id"] = rid
    response.headers["X-Content-Type-Options"] = "nosniff"
    if path not in ("/health", "/ready"):
        log.info(json.dumps({"level": "info", "service": "aquora-ml", "request_id": rid, "method": request.method,
                             "route": path, "status": response.status_code, "ms": round(took * 1000)}))
    return response


app.include_router(sites.router, prefix="/v1", tags=["sites"])
app.include_router(intelligence.router, prefix="/v1", tags=["intelligence"])


@app.get("/health", tags=["meta"])
def health() -> dict:
    return {"status": "ok", "service": "aquora-api", "version": __version__,
            "model_loaded": state.model is not None, "demo_loaded": bool(state.demo)}


@app.get("/ready", tags=["meta"])
def ready() -> dict:
    """The service works without the chemistry model (that endpoint answers 503); say which it is."""
    return {"status": "ok", "chemistry_model": "loaded" if state.model is not None else state.model_error}


@app.get("/metrics", include_in_schema=False)
def metrics() -> PlainTextResponse:
    lines = [f"aquora_ml_model_loaded {int(state.model is not None)}"]
    for (path, status), (n, seconds) in sorted(_requests.items()):
        tag = f'{{route="{path}",status="{status}"}}'
        lines += [f"aquora_ml_requests_total{tag} {int(n)}", f"aquora_ml_request_seconds_total{tag} {seconds:.6f}"]
    return PlainTextResponse("\n".join(lines) + "\n")
