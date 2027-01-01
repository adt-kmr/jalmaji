# Model operations

The one trained model in production estimates river chemistry (alkalinity, conductivity, phosphorus) from climate. It is a **screening signal** with 22% weight, and it can never make water "safe". [MODEL_CARD.md](MODEL_CARD.md) has its details.

## Life cycle

| Step | How |
|---|---|
| Train | `python scripts/train_water_quality.py` (fixed seeds; data in [DATA.md](DATA.md) is not redistributable) |
| Export | `python scripts/export_model_js.py` writes the trees and check rows |
| Register | `node scripts/model.js register <version> <file> "<rights>"`. Versions never change afterwards |
| Judge | `node scripts/model.js evaluate <version>` |
| Approve | `node scripts/model.js promote <version> --approved-by "Name"`, commit, deploy |
| Go back | `node scripts/model.js rollback --approved-by "Name"`, commit, deploy |

`web/lib/model/registry.json` records checksum, training data, rights, metrics and approver. Git is the registry, because there is one small model. MLflow would add a server to look after and nothing we need.

**Gate.** No target's error (on rivers not seen in training) may rise more than 2%; at least one must improve; under 20 ms per prediction; rights recorded; JavaScript results equal Python's.

## At run time

- Checksum verified at start. A bad file means "no chemistry", not a stopped server.
- Missing inputs are filled and reported. Inputs outside the training range lower the weight and show in `aquora_model_feature_outside_total`.
- Non-finite results are dropped.
- Each assessment stores its model version.

## Is it any good?

Weak. On unseen rivers R² is 0.21 (alkalinity), 0.20 (conductivity) and −0.03 (phosphorus: no better than the average). All training rivers are in South Africa. Treat it as a hint and do not advertise it.

`admin.js model-performance` compares stored estimates with verified tests that came later. From about 30 pairs per parameter, act on it: if the error is not clearly below that of simply using the local average, switch the model off (`CHEMISTRY_MODEL_RIGHTS_CONFIRMED=false` with `COMMERCIAL_USE=true`). Customers' own tests are the way to a better, rights-clean model; ask for consent in the contract.

## Language model (optional chat wording)

Off in the production template (`LLM_URL=off`). It chooses a route and words an answer from given facts. Verdicts come from the rules, its output is checked, and when it is slow or down the rules answer alone. If it is an outside service, it receives the user's question: the privacy page says so.

Canary, shadow and A/B serving are not built: there is no traffic yet to compare on.
