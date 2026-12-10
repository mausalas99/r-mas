# VPO calculator input limits and their sources

Date: 2026-12-08. Code: `public/js/vpo-calc.mjs` (`RANGES`, `WARN_RANGES`).

A limit here only catches a typing mistake. It must not reject a value that a real ward
patient can have. Where two sources differ, the wider value is used. A value outside the
limit shows «Falta: …» and the scale is not calculated.

Most lab limits below are the **measuring range of an analyzer**. It is the range the
instrument can report. It is not a clinical "compatible with life" range.

| Input | Old limit | Hard limit («Falta», no result) | Warning («Revisa», still calculates) | Source | How it was checked |
| --- | --- | --- | --- | --- | --- |
| Edad (years) | 1 to 120 | 18 to 120 | none | Owner decision 2026-12-08, adults only | no source needed |
| Duración (h) | 0.1 to 24 | not changed | none | **No source found** | not checked |
| SpO₂ (%) | 30 to 100 | 1 to 100 | none | S1 | data sheet read (S1) |
| Hemoglobina (g/dL) | 2 to 25 | 0 to 27.7 | below 0.4 | S2, W1 | data sheet read (S2); full text read (W1) |
| Creatinina (mg/dL) | 0.1 to 25 | 0.06 to 150 | above 73.8 | S3, S4, W2 | data sheets read (S3, S4); full text read (W2) |
| Peso (kg) | 20 to 350 | not changed | none | **No source found** | not checked |
| Bilirubina total (mg/dL) | 0.05 to 80 | 0 to 125 | none | S2, S5 | data sheets read (S2, S5) |
| Albúmina (g/dL) | 0.5 to 7 | 0 to 9.4 | none | S6, S7 | data sheet read (S6); third-party copy of the FDA record read (S7) |
| INR | 0.5 to 30 | not changed | none | **No source found** | not checked |
| Sodio (mmol/L) | 90 to 200 | 7 to 350 | below 82 or above 202 | S2, W3, W4 | data sheet read (S2); abstract read (W3); full text read (W4) |

The URL read for each source is under its entry below.

## Warning ranges

Owner decision 2026-12-08: an implausible sodium warns. A warning never blocks and is never
copied into a document. It shows under each calculated scale that reads the value. The range
is the most extreme value found published in a living patient. Hospital critical value lists
were not used: a real sodium of 118 would trigger them.

- **W1.** Esteves ME et al. "Surviving Extreme Anaemia". Eur J Case Rep Intern Med, 2021.
  "The lowest value recorded in a patient who survived was 0.4 g/dl." The paper cites this
  from earlier reports. Full text read:
  <https://smcmediapublishing.com/EJCRIM/article/download/2357/2586?inline=1>
- **W2.** "Highest Recorded Serum Creatinine". Case Rep Nephrol, 2021. "…which increased to a
  serum creatinine of 73.8 mg/dL and BUN of 244 mg/dL prior to initiation of emergent
  dialysis." The patient went home on dialysis. Full text read:
  <https://www.ebi.ac.uk/europepmc/webservices/rest/PMC8531789/fullTextXML>
- **W3.** Iioshi M et al. "Severe hyponatremia during transurethral resection of prostate".
  Masui, 2005. "The serum sodium level 1 and 3 hours after the start of operation was 103
  mEq x l(-1) and 82 mEq x l(-1)". No neurological deficit after. Abstract read:
  <https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=EXT_ID:15852630%20AND%20SRC:MED&format=json&resultType=core>
  - Walker GV, Peterson MC, Cases Journal 2008 (PMC2576187, full text read) cites this case
    as survival at "86 mEq/L". The original abstract says 82, so 82 is used. That paper's own
    patient had 100 mEq/L.
- **W4.** Xiao H et al. "Survival Following Extreme Hypernatraemia…". Case Rep Endocrinol,
  2019. Corrected sodium 202 mmol/L (measured 191): "This resulted in a corrected serum
  sodium of 202 mmol/L." The patient survived. Full text read:
  <https://www.ebi.ac.uk/europepmc/webservices/rest/PMC6930779/fullTextXML>

## Sources

- **S1.** Medtronic. Nellcor bedside SpO₂ patient monitoring system, information sheet,
  02/2025 (US-PM-2500061). Line "Measurement range SpO2: 1% to 100%".
  <https://www.medtronic.com/content/dam/medtronic-wide/public/united-states/products/patient-monitoring/pulse-oximetry/nellcor-bedside-spo2-patient-monitoring-system-info-sheet.pdf>
- **S2.** Radiometer Medical ApS. ABL800 FLEX analyzer specifications, 2024
  (MAPSSS-000188 R4). Table "Measuring range": ctHb 0.00–27.7 g/dL, ctBil 0–1000 µmol/L,
  cNa+ 7–350 mmol/L. Copy hosted by a distributor.
  <https://medhold.co.za/wp-content/uploads/2024/10/MHM-PHA-Radiometer-ABL800-FLEX-MAPSSS000188-Specs_EN_WEB-1.pdf>
- **S3.** Roche Diagnostics. Creatinine plus ver.2 (CREP2) method sheet, 2019-02, V 1.0.
  Section "Measuring range", serum/plasma: 5–2700 µmol/L (0.06–30.5 mg/dL), 1:4 rerun
  above that. Copy hosted by a research study.
  <https://adni.bitbucket.io/reference/docs/ADNI3_URMC_LABDATA/Insert.CREP2.0205168589190c701.V1.en.pdf>
- **S4.** US FDA. 510(k) decision summary K212223 (Siemens Healthcare Diagnostics,
  creatinine). Analytical measuring range 0.15–30.00 mg/dL; extended measuring interval
  up to 150.00 mg/dL for serum and plasma (pages 4 to 5).
  <https://www.accessdata.fda.gov/cdrh_docs/reviews/K212223.pdf>
- **S5.** US FDA. 510(k) K223324 (Abbott, Total Bilirubin2), 2022. Analytical measuring
  interval 0.1–25.0 mg/dL; extended measuring interval 25.0–125.0 mg/dL.
  <https://www.accessdata.fda.gov/cdrh_docs/pdf22/K223324.pdf>
- **S6.** Thermo Fisher Scientific. Albumin Reagent, instructions, 2012. "Linearity
  0 - 60 g/L (0.0 - 6.0 g/dL)".
  <https://documents.thermofisher.com/TFS-Assets/CDD/manuals/Albumin-Reagent-EN.pdf>
- **S7.** FDA 510(k) K203248 (Abbott, Albumin BCG2), 2021. "Analytical measuring interval
  0.3–9.4 g/dL". Read from a third-party copy of the FDA record, not the FDA file.
  <https://fda.innolitics.com/device/K203248>

## Rows with no source

- **Duración.** The scale that uses it (ARISCAT) only gives bands: up to 2 h, 2 to 3 h,
  over 3 h. It gives no highest or lowest value.
- **Peso.** No source with an input range was found.
- **INR.** The ranges found are for hand meters (0.8 to 8.0) and local lab report ceilings
  (8 or 12). Both would reject real values in an overdose, so they do not fit the rule.

## What the wide limits no longer catch

A source range is what an instrument can measure, so some typing mistakes now pass:

- Sodio `14` instead of `140` is accepted, now with a warning. MELD treats it as 125.
- SpO₂ `9` instead of `99` is accepted.
- Hemoglobina, bilirrubina and albúmina accept `0`.
