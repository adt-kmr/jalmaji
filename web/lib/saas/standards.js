// Drinking-water standards for compliance reports. Each limit is acceptable / permissible (the most tolerated where
// no other source exists). A value above "permissible" fails; between the two it is a "warning".
//
// BIS: IS 10500:2012 with Amendment No. 2 (2018), Tables 1-3 and 6. Where a later amendment relaxed or
//      tightened a value (iron, arsenic), the stricter published figure is kept until a laboratory partner confirms.
// WHO: Guidelines for drinking-water quality, 4th ed. `health: false` marks acceptability (taste, scale), not health.
// This is a screening aid. A certificate of compliance can only come from an accredited laboratory (NABL / ISO 17025).
export const STANDARDS = {
  bis: { name: 'IS 10500:2012 (BIS, India)', limits: {
    ecoli_cfu_100ml: { max: 0, health: true }, ph: { min: 6.5, max: 8.5 }, turbidity_ntu: { max: 1, permissible: 5 }, tds_mg_l: { max: 500, permissible: 2000 },
    hardness_mg_l: { max: 200, permissible: 600 }, chloride_mg_l: { max: 250, permissible: 1000 }, fluoride_mg_l: { max: 1.0, permissible: 1.5, health: true },
    nitrate_mg_l: { max: 45, health: true }, iron_mg_l: { max: 0.3 }, manganese_mg_l: { max: 0.1, permissible: 0.3 }, arsenic_mg_l: { max: 0.01, health: true }, lead_mg_l: { max: 0.01, health: true },
    free_chlorine_mg_l: { min: 0.2, disinfected: true } } },
  who: { name: 'WHO Guidelines for drinking-water quality, 4th ed.', limits: {
    ecoli_cfu_100ml: { max: 0, health: true }, ph: { min: 6.5, max: 8.5 }, turbidity_ntu: { max: 1, permissible: 5 }, tds_mg_l: { max: 600, permissible: 1000 },
    fluoride_mg_l: { max: 1.5, health: true }, nitrate_mg_l: { max: 50, health: true }, iron_mg_l: { max: 0.3 }, manganese_mg_l: { max: 0.08, health: true },
    chloride_mg_l: { max: 250 }, hardness_mg_l: { max: 200, permissible: 500 }, arsenic_mg_l: { max: 0.01, health: true }, lead_mg_l: { max: 0.01, health: true },
    free_chlorine_mg_l: { min: 0.2, max: 5, disinfected: true } } },
};
const ESSENTIAL = ['ecoli_cfu_100ml', 'ph', 'turbidity_ntu'];

/** { status: pass|warning|fail|incomplete, checks[], missing[] }. "pass" needs at least E. coli, pH and turbidity. */
export function checkCompliance(measured, standard = 'who', { disinfected = false } = {}) {
  const std = STANDARDS[standard];
  const checks = [];
  for (const [p, lim] of Object.entries(std.limits)) {
    const v = measured[p];
    if (v == null) continue;
    let status = 'pass';
    if (lim.min != null && v < lim.min && (!lim.disinfected || disinfected)) status = 'fail';   // a residual is only required where water is chlorinated
    if (lim.max != null && v > lim.max) status = lim.permissible != null && v <= lim.permissible ? 'warning' : 'fail';
    checks.push({ parameter: p, value: v, min: lim.min ?? null, max: lim.max ?? null, permissible: lim.permissible ?? null, health: !!lim.health, status });
  }
  const missing = ESSENTIAL.filter((p) => measured[p] == null);
  const status = checks.some((c) => c.status === 'fail') ? 'fail' : missing.length ? 'incomplete' : checks.some((c) => c.status === 'warning') ? 'warning' : 'pass';
  return { standard, standard_name: std.name, status, checks, missing };
}
