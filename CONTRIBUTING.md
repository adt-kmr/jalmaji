# Contributing to JalMaji

Thank you for helping make water safer. Contributions of every kind are welcome: code, translations, field-testing feedback, data partnerships.

## Getting set up

```bash
make install      # or follow the Quick start in README.md
make test
```

## Ground rules

1. **Safety rules are sacred.** Changes to `jalmaji/risk.py`, `jalmaji/wqi.py` or `web/lib/assess.js` must keep the hard rules: any E. coli means at least *boil*; no microbiology test means never *safe*. Update the Python **and** the JavaScript, with tests for both.
2. **Report metrics honestly.** Evaluate models with grouped (by-location) cross-validation and report the numbers as they are. Do not report random-split scores.
3. **Bilingual by default.** Every new UI string must be added to `web/public/i18n-fr.js`. Keys are the English text.
4. **No third-party scripts, fonts or trackers** in the web app. The strict CSP depends on it.
5. **No personal data.** Do not add fields that collect names, phone numbers or individual health records.
6. **Label synthetic data.** Anything generated must say so in the UI and the docs.

## Workflow

- Create a branch from `main`, keep pull requests focused, and describe *why* the change is needed.
- Run `make lint test` before opening a PR. CI runs the same checks.
- Use clear commit messages in the imperative mood ("Add Pidgin alert templates").

## Ideas we would love help with

- Connectors: CHIRPS rainfall, GloFAS, DHIS2, Africa's Talking SMS
- Alert translations into Pidgin, Fulfulde, Ewondo, Duala and Swahili
- Re-training the chemistry model on African samples
- Conformal prediction intervals for the forecaster
