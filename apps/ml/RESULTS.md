# Monthly expiry forecast evaluation

CatBoost did not reliably improve on either baseline. Its median missed settlement by 4.07% on average. The historical median missed by 4.06% and unchanged spot by 4.02%. CatBoost beat the historical median in 14 of 32 quarters. The paired 95% interval for the difference in error spans -0.049 to +0.070 percentage points.

The seven-quantile pinball loss was 0.012196 for CatBoost and 0.012244 for history. The estimated 0.39% improvement is inconclusive. CatBoost narrowed the average 80% range from 12.79% to 11.42% of spot, but its coverage fell from 80.69% to 76.16%. In 2020 both methods missed the target substantially. Recalibrate on past settled observations and test on fresh periods before exposing probabilities.

These results cover 21,439 out-of-sample entries across 95 monthly expiries, January 2019 through November 20, 2026. The final CPU model trained on 31,896 rows is separate. No options profitability was tested. [Methods](README.md#quarterly-evaluation) and [machine-readable results](evaluation.json).

## Calendar days to expiry

Errors are mean absolute percentage errors. Coverage targets 80%.

| Group | Rows | CatBoost error | History error | Spot error | CatBoost coverage | History coverage |
|---|---:|---:|---:|---:|---:|---:|
| 1-7 | 4927 | 2.11% | 2.08% | 2.05% | 76.56% | 81.90% |
| 8-14 | 4899 | 3.59% | 3.51% | 3.47% | 76.61% | 80.61% |
| 15-21 | 5041 | 4.56% | 4.53% | 4.49% | 76.99% | 81.19% |
| 22-35 | 6572 | 5.54% | 5.61% | 5.55% | 74.89% | 79.47% |

## Observation year

Errors are mean absolute percentage errors. Coverage targets 80%.

| Group | Rows | CatBoost error | History error | Spot error | CatBoost coverage | History coverage |
|---|---:|---:|---:|---:|---:|---:|
| 2019 | 2659 | 4.10% | 4.20% | 4.13% | 72.32% | 76.16% |
| 2020 | 2772 | 6.62% | 6.58% | 6.56% | 62.84% | 64.50% |
| 2021 | 2676 | 3.92% | 3.81% | 3.77% | 76.16% | 83.11% |
| 2022 | 2728 | 4.05% | 4.04% | 3.95% | 80.46% | 79.84% |
| 2023 | 2706 | 2.89% | 2.88% | 2.88% | 81.26% | 91.46% |
| 2024 | 2739 | 3.59% | 3.60% | 3.57% | 78.82% | 81.93% |
| 2025 | 2739 | 2.96% | 2.97% | 2.97% | 83.21% | 90.18% |
| 2026 | 2420 | 4.47% | 4.43% | 4.32% | 74.09% | 78.35% |

## Underlying

Errors are mean absolute percentage errors. Coverage targets 80%.

| Group | Rows | CatBoost error | History error | Spot error | CatBoost coverage | History coverage |
|---|---:|---:|---:|---:|---:|---:|
| AXISBANK | 1956 | 4.86% | 4.84% | 4.80% | 72.80% | 79.96% |
| BHARTIARTL | 1879 | 3.78% | 3.77% | 3.73% | 77.43% | 82.06% |
| ICICIBANK | 1956 | 3.98% | 3.91% | 3.87% | 76.74% | 87.17% |
| INFY | 1956 | 4.37% | 4.40% | 4.35% | 72.70% | 74.49% |
| LT | 1956 | 3.97% | 3.88% | 3.88% | 79.45% | 82.82% |
| M&M | 1956 | 4.92% | 4.89% | 4.87% | 71.78% | 75.92% |
| MARUTI | 1956 | 4.22% | 4.25% | 4.18% | 72.55% | 78.78% |
| NIFTY | 1956 | 2.52% | 2.50% | 2.47% | 81.95% | 79.50% |
| SBIN | 1956 | 4.75% | 4.71% | 4.66% | 73.11% | 82.92% |
| SUNPHARMA | 1956 | 3.55% | 3.61% | 3.51% | 82.92% | 88.04% |
| TCS | 1956 | 3.87% | 3.95% | 3.91% | 76.38% | 76.02% |
