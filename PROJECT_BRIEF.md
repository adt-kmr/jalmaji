# JalMaji: Project Brief

**Every drop, known.** An AI water-safety early-warning system for Cameroon, built to scale across Africa.

| | |
|---|---|
| **Theme** | UN Sustainable Development Goal 6: Clean Water and Sanitation (targets 6.1, 6.3, 6.4, 6.5) |
| **Name** | *Jal* (जल, Hindi) + *Maji* (Swahili): both mean "water". The name comes from an India–Africa partnership and points to one shared goal. |
| **Pilot country** | Cameroon: 16 water points, 10 regions, 6 river basins |
| **Stage** | Working MVP. Models, API, web app and offline Field Kit work end to end; the 16-site pilot runs on live public data (the research series in `jalmaji/cameroon.py` stay synthetic) |
| **Users** | Water utilities, district health teams, NGOs and donors, community testers, households |

---

## 1. Problem statement

### The exact problem

> **People in Cameroon, and across sub-Saharan Africa, drink water that nobody has tested, and they learn it was unsafe only when people fall sick.**
>
> Water-quality monitoring is slow, expensive and concentrated in a few cities. A rural district may wait weeks for a single laboratory result. Rain-driven contamination and cholera outbreaks move in days. No single tool turns the scattered signals that already exist into a timely, trusted, local decision of the form *"is this water point safe today, and what should we do?"* Those signals are satellite imagery, rainfall, field tests and clinic reports.

### Why it matters in Cameroon

Figures below are approximate. Exact values, years and links are in [§12 Sources](#12-sources).

- **Access gap.** A large share of Cameroonians, and most rural households, rely on rivers, springs, unprotected wells and kiosks. Coverage of *safely managed* drinking water and *basic* sanitation is far below the SDG 6 target, and the rural–urban gap is wide (WHO/UNICEF JMP).
- **Cholera keeps returning.** Cameroon had a major cholera outbreak in 2021–2023, with **more than 20,000 reported cases and several hundred deaths** across the Littoral, Centre, South-West and the Far North (WHO). Outbreaks follow the rains, when the first heavy downpours wash latrine and market waste into sources.
- **Climate and conflict pressure.** In the Far North, Lake Chad's open-water area has **shrunk dramatically since the 1960s** (often cited as ~90%; UNEP/FAO). Farmers, herders and towns compete for the water that is left, and displacement concentrates people around fragile sources.
- **Monitoring is thin.** Laboratory capacity is concentrated in Yaoundé and Douala. Utilities monitor piped networks, but the rivers, springs and wells that most rural people use are rarely tested.
- **Two official languages.** Any public-health message must work in **English and French**, on basic phones, often offline.

### Why it matters across Africa

Sub-Saharan Africa has **the largest number of people without basic drinking water of any region, roughly 400 million people** (JMP). Diarrhoeal disease from unsafe water, sanitation and hygiene remains a leading cause of death in children under five. The same pattern of rain, contamination, outbreak and late response repeats from the Lake Chad basin to the Great Lakes. The same data that JalMaji uses exists everywhere: free satellite imagery, global climate grids, DHIS2 health reporting and community volunteers.

### Who feels the problem

| Stakeholder | Today | With JalMaji |
|---|---|---|
| **Household** | Guesses from colour and smell. Clear water can still carry cholera. | Types the water-point code, or receives an SMS: *"Boil first, because heavy rain and bacteria were found."* |
| **Community tester / health volunteer** | Paper forms, no feedback, results lost | Instant verdict on the phone, even offline; readings sync when the network returns |
| **District health officer** | Learns of contamination from clinic admissions | Sees ranked alerts **before** cases rise, with reasons they can audit |
| **Utility / basin authority** | Monitors its network, has no view of raw sources; drought rationing is political | National map, forecasts, anomaly alerts, and a transparent drought-allocation model |
| **NGO / donor** | Hard to target WASH spending or prove impact | Risk-ranked sites to target and a monitoring record to report impact |

---

## 2. The solution

JalMaji is a **water-safety intelligence layer**. It reads four kinds of signal, turns them into one explainable **Safety Score** per water point, and delivers a clear action to the people who need it.

```
 SENSE                      PREDICT                     VERIFY                    ACT
 Landsat / Sentinel-2  ──►  Chemistry model (XGBoost)   Community field tests ──► Safety Score + reasons
 TerraClimate rainfall ──►  30-day WQI forecast    ──►  (pH, turbidity, E. coli)  ──► Dashboard · SMS · radio
 River gauges          ──►  Streamflow quantiles        Anomaly detection         ──► Drought allocation
 District health data  ──►  Outbreak signal                                       ──► Boil / avoid advice EN·FR
```

**Design principles**

1. **Grounded.** Field tests outrank predictions. Satellites cannot see bacteria, so a satellite estimate is only a first screen.
2. **Cautious by rule.** If E. coli is found, the point can never be shown as safe, whatever the averages say. Without a microbiology test, a point can show *caution* at best.
3. **Explainable.** Every score lists its *drivers* and how many points each one cost.
4. **Honest.** Every score shows its confidence, and the system says when data is old or missing.
5. **Local and offline-first.** Bilingual EN/FR, alerts that fit in one SMS, and a Field Kit that works with no signal.
6. **Private by design.** Community reports are anonymous; health data is used only as district totals.

---

