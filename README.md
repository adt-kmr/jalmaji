<div align="center">

<img src="web/public/favicon.svg" width="72" alt="JalMaji logo">

# JalMaji

**Every drop, known.** Water-safety intelligence for Cameroon and Africa.

*Jal* (Hindi) + *Maji* (Swahili): two words for water, one mission.

[![SDG 6](https://img.shields.io/badge/UN%20SDG-6%20Clean%20Water%20%26%20Sanitation-26BDE2)](https://sdgs.un.org/goals/goal6)
![Python](https://img.shields.io/badge/python-3.10%2B-3776AB)
![Node](https://img.shields.io/badge/node-20%2B-339933)
![FastAPI](https://img.shields.io/badge/API-FastAPI-009688)
![License](https://img.shields.io/badge/license-Apache--2.0-blue)
![Languages](https://img.shields.io/badge/UI-English%20%C2%B7%20Fran%C3%A7ais-0b7285)

</div>

---

JalMaji gives every water point on Earth a **Safety Score** with plain-language reasons, in English and French, computed **live from public data**. Four stages run in sequence:

1. **Sense.** Nine public sources are queried live, with no API keys:
   - ERA5 climate and rain climatology, plus the GFS 31-member rain ensemble (Open-Meteo);
   - GloFAS river discharge: 10 years of history and a 30-day forecast;
   - World Bank / WHO-UNICEF JMP water and sanitation coverage;
   - WHO cholera reports and Disease Outbreak News;
   - GDACS flood alerts.
2. **Predict.** The JalMaji XGBoost model estimates river chemistry from this month's climate. Live inputs are bias-corrected to the training data, and every estimate reports how much to trust it.
3. **Verify.** A community field test (pH, turbidity, E. coli) always outranks the model. OpenStreetMap shows the mapped water points nearby.
4. **Act.** The verdict (*safe / caution / boil / unsafe*) comes with a 16-day outlook band from the rain ensemble. People get it on a 3D globe, on the dashboard, by **phone call** (no internet, no reading) or by SMS.

The pilot follows **16 real water points in all 10 regions of Cameroon**, refreshed every 3 hours. Any other place on Earth is one click away.

> 📄 **The full project brief is in [PROJECT_BRIEF.md](PROJECT_BRIEF.md).** It covers the problem statement, solution and MVP, data, AI models and honest metrics, tech stack, business model and the X-factor.

