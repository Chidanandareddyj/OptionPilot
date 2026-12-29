# CatBoost V2 compared with V1

Across 21,439 matched forecasts and 95 monthly expiries, V2 reduced average absolute percentage error by 0.022 percentage points against V1. Unchanged spot had the lowest point error. The historical model came closest to its 80% coverage target. The paired intervals include zero for V2 versus both simple point forecasts.

The experiment reuses the original evaluation period. Treat these results as exploratory. All percentage errors use actual settlement as denominator. Width is a percentage of entry spot. Lower pinball loss is better.

| Model | Error | Within 2% | 80% coverage | Width | Pinball loss |
|---|---:|---:|---:|---:|---:|
| v2 | 4.052% | 38.295% | 73.898% | 10.891% | 0.0120705 |
| v1 | 4.074% | 37.866% | 76.160% | 11.419% | 0.0121959 |
| hist | 4.064% | 38.519% | 80.694% | 12.787% | 0.0122441 |
| spot | 4.021% | 38.696% | - | - | - |

## Paired differences

V2 minus reference. Negative favors V2. Intervals use 5,000 three-expiry block resamples. MAPE differences are in percentage points.

| Metric | Reference | Difference | 95% interval | Quarters won / 32 |
|---|---|---:|---:|---:|
| mape | v1 | -0.0222475 | -0.0476315 to -0.0002486 | 19 |
| mape | hist | -0.0118475 | -0.0721925 to 0.0504127 | 16 |
| mape | spot | 0.0309646 | -0.0307510 to 0.0925582 | 14 |
| pinball | v1 | -0.0001254 | -0.0002150 to -0.0000372 | 23 |
| pinball | hist | -0.0001736 | -0.0003878 to 0.0000456 | 19 |

## By days

| Group | Rows | V2 error | V1 error | Historical error | Spot error | V2 coverage | V1 coverage |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1-7 | 4927 | 2.096% | 2.109% | 2.076% | 2.048% | 74.142% | 76.558% |
| 8-14 | 4899 | 3.566% | 3.595% | 3.512% | 3.471% | 73.872% | 76.607% |
| 15-21 | 5041 | 4.518% | 4.556% | 4.530% | 4.488% | 74.648% | 76.989% |
| 22-35 | 6572 | 5.524% | 5.536% | 5.609% | 5.552% | 73.159% | 74.893% |

## By year

| Group | Rows | V2 error | V1 error | Historical error | Spot error | V2 coverage | V1 coverage |
|---|---:|---:|---:|---:|---:|---:|---:|
| 2019 | 2659 | 4.100% | 4.098% | 4.198% | 4.134% | 73.938% | 72.320% |
| 2020 | 2772 | 6.557% | 6.618% | 6.576% | 6.565% | 66.306% | 62.843% |
| 2021 | 2676 | 3.913% | 3.921% | 3.812% | 3.773% | 76.943% | 76.158% |
| 2022 | 2728 | 4.018% | 4.047% | 4.044% | 3.951% | 75.367% | 80.462% |
| 2023 | 2706 | 2.880% | 2.889% | 2.880% | 2.876% | 75.868% | 81.264% |
| 2024 | 2739 | 3.542% | 3.588% | 3.602% | 3.568% | 74.297% | 78.824% |
| 2025 | 2739 | 2.951% | 2.961% | 2.971% | 2.967% | 77.766% | 83.206% |
| 2026 | 2420 | 4.457% | 4.472% | 4.425% | 4.324% | 70.496% | 74.091% |

## By symbol

| Group | Rows | V2 error | V1 error | Historical error | Spot error | V2 coverage | V1 coverage |
|---|---:|---:|---:|---:|---:|---:|---:|
| AXISBANK | 1956 | 4.821% | 4.856% | 4.835% | 4.796% | 71.575% | 72.802% |
| BHARTIARTL | 1879 | 3.741% | 3.784% | 3.771% | 3.734% | 73.656% | 77.435% |
| ICICIBANK | 1956 | 3.960% | 3.984% | 3.907% | 3.868% | 74.744% | 76.738% |
| INFY | 1956 | 4.323% | 4.373% | 4.400% | 4.349% | 71.166% | 72.699% |
| LT | 1956 | 3.964% | 3.971% | 3.882% | 3.876% | 75.460% | 79.448% |
| M&M | 1956 | 4.912% | 4.920% | 4.886% | 4.865% | 71.524% | 71.779% |
| MARUTI | 1956 | 4.216% | 4.224% | 4.245% | 4.180% | 73.671% | 72.546% |
| NIFTY | 1956 | 2.496% | 2.517% | 2.502% | 2.469% | 77.607% | 81.953% |
| SBIN | 1956 | 4.710% | 4.750% | 4.708% | 4.664% | 71.421% | 73.108% |
| SUNPHARMA | 1956 | 3.544% | 3.553% | 3.605% | 3.511% | 78.937% | 82.924% |
| TCS | 1956 | 3.874% | 3.874% | 3.951% | 3.908% | 73.108% | 76.380% |

[Method](README.md#derivatives-experiment) and [detailed metrics](comparison.json).
