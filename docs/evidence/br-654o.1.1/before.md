# Pack-race balance report

8 cars at paces [1000,966,931,897,863,829,794,760] over 20 bank tracks; an effect is read over 8.0 s.

## Pack

| measure | value |
|---|---|
| Lead changes per race | 6.35 |
| Overtakes per car per race | 11.01 |
| Finishing spread, median (s) | 27.0 |
| Last car's gap to the leader, median (s) | 21.07 |
| Last car's worst gap, median race (s) | 36.92 |
| Last car's worst gap, any race (s) | 57.85 |
| Races where the car last at one third passed someone after | 1.0 |
| Races the fastest bot won | 0.35 |
| Weapon hits | 1371 |
| Hits within 3 s of the last on the same car | 0 |
| Shortest gap between two hits on one car (s) | 3.0 |

## Items

Gain: seconds the user gains per use. Loss: seconds a car it hits loses (median; p90). Value: a buff's gain; a weapon's hits per use x loss.

| item | draws f/m/b | uses | hits | hit rate | in range | gain (f/m/b) | loss (f/m/b) | loss p90 | value (s) |
|---|---|---|---|---|---|---|---|---|---|
| boomerang | 214/210/31 | 410 | 243 | 0.49 | 0.66 | -0.07 (-0.1/-0.12/0.06) | 1.44 (1.57/1.35/0.82) | 7.05 | 0.85 |
| bunger | 0/133/105 | 225 | 85 | 0.34 | 0.47 | 0.01 (-0.01/-0.15/0.07) | 2.46 (3.82/2.29/2.54) | 7.77 | 0.93 |
| esky | 370/103/0 | 409 | 236 | 0.58 | 0.6 | -0.17 (-0.34/-0.0/-1.08) | 0.23 (0.29/0.22/0.01) | 3.56 | 0.13 |
| magpie | 0/80/218 | 295 | 220 | 0.75 | 0.75 | 0.12 (0.05/-0.08/0.17) | 3.82 (4.02/4.03/1.42) | 7.97 | 2.85 |
| pie | 254/126/0 | 345 | 331 | 0.55 | 0.59 | -0.15 (-0.2/0.03/-3.49) | 0.72 (0.44/0.64/1.62) | 6.48 | 0.69 |
| sanga | 313/207/83 | 545 | 0 | - | - | 0.7 (0.56/0.83/0.74) | - (-/-/-) | - | 0.7 |
| thong | 72/175/161 | 392 | 256 | 0.65 | 0.77 | 0.05 (-0.07/0.02/0.2) | 0.98 (0.87/0.98/1.27) | 6.48 | 0.64 |
| tinnie | 91/174/204 | 436 | 0 | - | - | 0.81 (0.65/0.83/0.94) | - (-/-/-) | - | 0.81 |

## Envelopes (assets/items/balance.json)

| envelope | value | min | max | |
|---|---|---|---|---|
| boomerang: value per use (s) | 0.85 | 0.3 | 4.0 | ok |
| boomerang: a hit costs, median (s) | 1.44 | - | 3.0 | ok |
| boomerang: lands when used in range | 0.66 | 0.5 | - | ok |
| bunger: value per use (s) | 0.93 | 0.3 | 4.0 | ok |
| bunger: a hit costs, median (s) | 2.46 | - | 3.0 | ok |
| bunger: lands when used in range | 0.47 | 0.5 | - | BROKEN |
| esky: value per use (s) | 0.13 | 0.3 | 4.0 | BROKEN |
| esky: a hit costs, median (s) | 0.23 | - | 3.0 | ok |
| magpie: value per use (s) | 2.85 | 0.3 | 4.0 | ok |
| magpie: a hit costs, median (s) | 3.82 | - | 3.0 | BROKEN |
| magpie: lands when used in range | 0.75 | 0.5 | - | ok |
| pie: value per use (s) | 0.69 | 0.3 | 4.0 | ok |
| pie: a hit costs, median (s) | 0.72 | - | 3.0 | ok |
| sanga: value per use (s) | 0.7 | 0.3 | 4.0 | ok |
| thong: value per use (s) | 0.64 | 0.3 | 4.0 | ok |
| thong: a hit costs, median (s) | 0.98 | - | 3.0 | ok |
| thong: lands when used in range | 0.77 | 0.5 | - | ok |
| tinnie: value per use (s) | 0.81 | 0.3 | 4.0 | ok |
| hits inside the hit shield | 0 | - | 0 | ok |
| lead changes per race | 6.35 | 3.5 | - | ok |
| last car's gap, median (s) | 21.07 | - | 25.0 | ok |
| last car's worst gap, median race (s) | 36.92 | - | 42.0 | ok |
| races where the last car passed someone | 1.0 | 0.9 | - | ok |
| races the fastest bot won | 0.35 | 0.5 | - | BROKEN |

## Races

| seed | laps | lap (m) | winner (s) | winner's pace | lead changes | overtakes | finish spread (s) | last gap median/worst (s) | last car's passes |
|---|---|---|---|---|---|---|---|---|---|
| 0 | 2 | 1890.0 | 153.9 | 966 | 4 | 48 | 25.8 | 30.34/40.5 | 7 |
| 1 | 3 | 1130.0 | 163.2 | 829 | 11 | 64 | 29.7 | 37.72/49.08 | 1 |
| 2 | 2 | 1966.0 | 173.9 | 1000 | 0 | 87 | 26.4 | 38.45/54.06 | 2 |
| 3 | 2 | 2184.0 | 148.5 | 966 | 2 | 41 | 24.6 | 23.92/32.51 | 3 |
| 4 | 2 | 2384.0 | 204.0 | 931 | 7 | 77 | 17.4 | 21.07/37.01 | 10 |
| 5 | 2 | 2276.0 | 152.2 | 1000 | 3 | 45 | 37.6 | 21.05/35.62 | 4 |
| 6 | 2 | 2357.0 | 201.6 | 1000 | 8 | 86 | 49.8 | 22.93/45.08 | 10 |
| 7 | 3 | 1480.0 | 215.0 | 931 | 4 | 110 | 37.1 | 17.45/33.77 | 16 |
| 8 | 3 | 1457.0 | 153.8 | 966 | 3 | 90 | 45.8 | 19.64/36.92 | 8 |
| 9 | 5 | 862.0 | 197.6 | 1000 | 6 | 68 | 33.2 | 30.94/38.75 | 2 |
| 10 | 3 | 1435.0 | 198.5 | 966 | 2 | 112 | 38.2 | 22.55/57.85 | 7 |
| 11 | 2 | 2293.0 | 189.7 | 897 | 10 | 124 | 16.2 | 16.59/26.55 | 12 |
| 12 | 2 | 2413.0 | 166.4 | 1000 | 3 | 52 | 19.6 | 24.12/35.36 | 2 |
| 13 | 2 | 2492.0 | 170.1 | 966 | 4 | 62 | 34.6 | 18.48/39.29 | 4 |
| 14 | 5 | 769.0 | 158.5 | 897 | 5 | 80 | 22.2 | 15.93/24.15 | 8 |
| 15 | 2 | 2381.0 | 227.8 | 794 | 28 | 232 | 27.7 | 13.86/39.94 | 23 |
| 16 | 3 | 1186.0 | 153.4 | 1000 | 5 | 54 | 27.0 | 20.84/31.74 | 7 |
| 17 | 2 | 2228.0 | 159.5 | 931 | 5 | 69 | 26.4 | 24.28/33.57 | 6 |
| 18 | 2 | 1980.0 | 148.8 | 1000 | 5 | 99 | 23.3 | 19.0/33.39 | 7 |
| 19 | 2 | 2405.0 | 215.6 | 966 | 12 | 161 | 22.6 | 19.87/35.29 | 8 |

