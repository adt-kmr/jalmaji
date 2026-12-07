"""JalMaji Intelligence API (FastAPI).

Run from the repository root:

    uvicorn api.main:app --reload --port 8000

Interactive docs at http://localhost:8000/docs
"""

from __future__ import annotations

import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from jalmaji import __version__

from .routers import intelligence, sites
from .state import state

app = FastAPI(
    title="JalMaji Intelligence API",
    version=__version__,
    description=(
        "Water-quality intelligence for Cameroon and Africa: satellite + climate chemistry prediction, "
        "a transparent Water Quality Index, the explainable JalMaji Safety Score, anomaly detection and "
        "crisis-aware water allocation. Decision support only — confirm with laboratory tests."
    ),
)

origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["GET", "POST"], allow_headers=["Content-Type"])

app.include_router(sites.router, prefix="/v1", tags=["sites"])
app.include_router(intelligence.router, prefix="/v1", tags=["intelligence"])


@app.get("/health", tags=["meta"])
def health() -> dict:
    return {"status": "ok", "service": "jalmaji-api", "version": __version__,
            "model_loaded": state.model is not None, "demo_loaded": bool(state.demo)}
