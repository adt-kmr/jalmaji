# Audit of the original application

State before this work (commit `48d1c68`): Express app and vanilla front end, optional FastAPI service, LiveKit voice agent, 16-site pilot from live public data, JSON files for storage. 43 Node and 29 Python tests passed. It was a good demonstration and could not be sold or safely exposed.

| Severity | Finding | Now |
|---|---|---|
| Critical | Water could be called "safe" without any microbiology test | Fixed |
| Critical | One anonymous Field Kit post could turn a site green | Public tests can only tighten a verdict until staff review them |
| Critical | Measured poisons (fluoride, arsenic, nitrate …) were ignored or forgotten | "Unsafe" for a year or until a newer value is good |
| Critical | No accounts, customers, database or billing | Built |
| Critical | Anyone could approve actions in the Ops console; phone webhook open | Staff only; secret address |
| Critical | Data and model licences do not allow commercial use | Enforced switches; **rights still to be obtained** |
| Critical | Pages claimed that health districts and supervisors had been told | Texts corrected |
| High | A damaged JSON file silently reset the store | PostgreSQL |
| High | Public answers contained GPS positions and notes | Removed |
| High | Voice caller ids could be guessed back to phone numbers | Keyed hash |
| High | Unbounded caches and rate-limit table; no graceful stop, logs or metrics | Fixed |
| High | Open proxy to the model API; model file loaded unchecked; Docker build trained from data missing in a clean clone | Key, checksum, no training in the image |
| High | Old data shown without a mark | Marked with its age |
| Medium | "Works offline" without a service worker | Added |
| Medium | Coordinates sent to a map server at mail.ru | Removed; servers configurable |
| Medium | Outdated privacy page | Rewritten; needs a lawyer |
| Low | No linting, pinned images or pinned Python packages | Added |

Found while testing the new deployment, and fixed: web did not stop cleanly under load; a database outage took the public pages down as well; the backup image had unpatched packages.
