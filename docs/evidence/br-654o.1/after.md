# Pack-race balance report

8 cars at paces [1000,966,931,897,863,829,794,760] over 20 bank tracks; an effect is read over 8.0 s.

## Pack

| measure | value |
|---|---|
| Lead changes per race | 3.9 |
| Overtakes per car per race | 9.63 |
| Finishing spread, median (s) | 33.0 |
| Last car's gap to the leader, median (s) | 23.22 |
| Last car's worst gap, median race (s) | 36.07 |
| Last car's worst gap, any race (s) | 73.84 |
| Races where the car last at one third passed someone after | 1.0 |
| Races the fastest bot won | 0.4 |
| Weapon hits | 1370 |
| Hits within 3 s of the last on the same car | 0 |
| Shortest gap between two hits on one car (s) | 3.0 |

## Items

Gain: seconds the user gains per use. Loss: seconds a car it hits loses (median; p90). Value: a buff's gain; a weapon's hits per use x loss.

| item | draws f/m/b | uses | hits | hit rate | in range | gain (f/m/b) | loss (f/m/b) | loss p90 | value (s) |
|---|---|---|---|---|---|---|---|---|---|
| boomerang | 227/224/27 | 440 | 249 | 0.47 | 0.67 | -0.01 (-0.04/0.01/0.04) | 1.31 (1.09/1.62/0.79) | 6.73 | 0.74 |
| bunger | 0/121/128 | 236 | 94 | 0.36 | 0.52 | 0.01 (-0.09/-0.12/0.08) | 1.99 (0.67/2.07/0.67) | 7.87 | 0.79 |
| esky | 377/93/0 | 410 | 265 | 0.65 | 0.63 | -0.03 (-0.05/0.01/-0.02) | 0.26 (0.25/0.27/0.31) | 3.72 | 0.17 |
| magpie | 0/75/207 | 279 | 183 | 0.66 | 0.66 | 0.14 (-0.05/0.05/0.18) | 3.88 (3.88/7.08/-0.76) | 7.87 | 2.54 |
| pie | 249/132/0 | 343 | 333 | 0.56 | 0.59 | -0.09 (-0.09/-0.12/0.71) | 0.59 (0.23/0.76/1.91) | 5.99 | 0.57 |
| sanga | 322/187/87 | 544 | 0 | - | - | 0.7 (0.65/0.8/0.73) | - (-/-/-) | - | 0.7 |
| thong | 77/180/169 | 403 | 246 | 0.61 | 0.75 | 0.0 (-0.16/0.0/0.04) | 1.04 (1.05/1.28/0.27) | 7.46 | 0.63 |
| tinnie | 96/157/210 | 431 | 0 | - | - | 0.78 (0.62/0.83/0.84) | - (-/-/-) | - | 0.78 |

## Envelopes (assets/items/balance.json)

| envelope | value | min | max | |
|---|---|---|---|---|
| boomerang: value per use (s) | 0.74 | 0.3 | 4.0 | ok |
| boomerang: a hit costs, median (s) | 1.31 | - | 3.0 | ok |
| boomerang: lands when used in range | 0.67 | 0.5 | - | ok |
| bunger: value per use (s) | 0.79 | 0.3 | 4.0 | ok |
| bunger: a hit costs, median (s) | 1.99 | - | 3.0 | ok |
| bunger: lands when used in range | 0.52 | 0.5 | - | ok |
| esky: value per use (s) | 0.17 | 0.3 | 4.0 | BROKEN |
| esky: a hit costs, median (s) | 0.26 | - | 3.0 | ok |
| magpie: value per use (s) | 2.54 | 0.3 | 4.0 | ok |
| magpie: a hit costs, median (s) | 3.88 | - | 3.0 | BROKEN |
| magpie: lands when used in range | 0.66 | 0.5 | - | ok |
| pie: value per use (s) | 0.57 | 0.3 | 4.0 | ok |
| pie: a hit costs, median (s) | 0.59 | - | 3.0 | ok |
| sanga: value per use (s) | 0.7 | 0.3 | 4.0 | ok |
| thong: value per use (s) | 0.63 | 0.3 | 4.0 | ok |
| thong: a hit costs, median (s) | 1.04 | - | 3.0 | ok |
| thong: lands when used in range | 0.75 | 0.5 | - | ok |
| tinnie: value per use (s) | 0.78 | 0.3 | 4.0 | ok |
| hits inside the hit shield | 0 | - | 0 | ok |
| lead changes per race | 3.9 | 3.5 | - | ok |
| last car's gap, median (s) | 23.22 | - | 25.0 | ok |
| last car's worst gap, median race (s) | 36.07 | - | 42.0 | ok |
| races where the last car passed someone | 1.0 | 0.9 | - | ok |
| races the fastest bot won | 0.4 | 0.5 | - | BROKEN |

## Races

| seed | laps | lap (m) | winner (s) | winner's pace | lead changes | overtakes | finish spread (s) | last gap median/worst (s) | last car's passes |
|---|---|---|---|---|---|---|---|---|---|
| 0 | 2 | 1890.0 | 159.5 | 931 | 5 | 53 | 11.5 | 26.58/42.14 | 3 |
| 1 | 3 | 1130.0 | 156.1 | 1000 | 4 | 62 | 41.8 | 44.91/57.63 | 1 |
| 2 | 2 | 1966.0 | 173.1 | 1000 | 0 | 75 | 47.6 | 34.69/53.62 | 2 |
| 3 | 2 | 2184.0 | 146.5 | 1000 | 3 | 65 | 47.1 | 25.0/44.63 | 6 |
| 4 | 2 | 2384.0 | 208.4 | 863 | 6 | 66 | 19.6 | 29.11/50.58 | 6 |
| 5 | 2 | 2276.0 | 152.4 | 1000 | 3 | 53 | 33.1 | 21.08/34.16 | 6 |
| 6 | 2 | 2357.0 | 205.9 | 1000 | 8 | 107 | 32.4 | 13.14/36.07 | 6 |
| 7 | 3 | 1480.0 | 215.0 | 931 | 4 | 103 | 39.5 | 17.45/33.77 | 14 |
| 8 | 3 | 1457.0 | 153.7 | 966 | 3 | 82 | 29.6 | 17.29/32.11 | 8 |
| 9 | 5 | 862.0 | 190.5 | 966 | 7 | 52 | 33.0 | 31.63/35.31 | 1 |
| 10 | 3 | 1435.0 | 203.3 | 1000 | 3 | 126 | 50.0 | 23.22/54.79 | 10 |
| 11 | 2 | 2293.0 | 174.8 | 931 | 2 | 80 | 25.0 | 22.09/28.11 | 3 |
| 12 | 2 | 2413.0 | 153.4 | 966 | 2 | 75 | 45.5 | 26.37/50.94 | 6 |
| 13 | 2 | 2492.0 | 183.2 | 966 | 4 | 74 | 31.2 | 25.9/73.84 | 3 |
| 14 | 5 | 769.0 | 151.9 | 863 | 5 | 65 | 24.9 | 17.79/24.38 | 3 |
| 15 | 2 | 2381.0 | 196.1 | 863 | 3 | 70 | 34.9 | 30.11/35.01 | 1 |
| 16 | 3 | 1186.0 | 156.3 | 863 | 5 | 58 | 16.9 | 19.95/25.41 | 7 |
| 17 | 2 | 2228.0 | 146.1 | 1000 | 1 | 58 | 39.2 | 18.32/43.86 | 2 |
| 18 | 2 | 1980.0 | 135.6 | 1000 | 3 | 93 | 27.8 | 15.77/31.64 | 6 |
| 19 | 2 | 2405.0 | 205.1 | 931 | 7 | 124 | 22.3 | 13.78/32.33 | 7 |
