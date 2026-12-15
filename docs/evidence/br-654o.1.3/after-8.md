# Pack-race balance report

8 cars at paces [1000,966,931,897,863,829,794,760] over 20 bank tracks; an effect is read over 8.0 s.

## Pack

| measure | value |
|---|---|
| Lead changes per race | 4.7 |
| Overtakes per car per race | 8.3 |
| Finishing spread, median (s) | 28.2 |
| Last car's gap to the leader, median (s) | 20.4 |
| Last car's worst gap, median race (s) | 33.52 |
| Last car's worst gap, any race (s) | 49.34 |
| Races where the car last at one third passed someone after | 0.85 |
| Races the fastest bot won | 0.3 |
| Weapon hits | 1467 |
| Hits within 3 s of the last on the same car | 0 |
| Shortest gap between two hits on one car (s) | 3.0 |
| Weapon hits per race | 73.35 |
| Takedowns per race | 10.5 |
| Takedowns per race: a spin just after the attacker's weapon hit | 0.3 |
| Takedowns per race: a spin after a ram | 3.15 |
| Takedowns per race: a wreck after the attacker's weapon hit | 3.95 |
| Takedowns per race: a wreck after a ram | 3.1 |
| Boost meters takedowns paid per race | 0.0 |

## Items

Gain: seconds the user gains per use. Loss: seconds a car it hits loses (median; p90). Value: a buff's gain; a weapon's hits per use x loss.

| item | draws f/m/b | uses | hits | hit rate | in range | gain (f/m/b) | loss (f/m/b) | loss p90 | value (s) |
|---|---|---|---|---|---|---|---|---|---|
| boomerang | 235/206/28 | 430 | 286 | 0.56 | 0.74 | -0.12 (-0.05/-0.33/0.09) | 0.59 (0.53/0.71/0.5) | 5.81 | 0.4 |
| bunger | 0/119/118 | 224 | 83 | 0.32 | 0.45 | 0.01 (0.29/-0.04/0.03) | 1.08 (1.08/1.2/0.98) | 7.86 | 0.4 |
| esky | 389/101/0 | 429 | 276 | 0.64 | 0.66 | -0.3 (-0.42/-0.26/-0.97) | 0.57 (0.55/0.56/0.68) | 3.17 | 0.37 |
| magpie | 0/69/211 | 274 | 194 | 0.71 | 0.71 | 0.14 (0.34/0.13/0.14) | 1.46 (1.47/0.97/1.33) | 6.02 | 1.04 |
| pie | 266/128/0 | 364 | 401 | 0.63 | 0.64 | -0.12 (-0.03/-0.19/0.08) | 0.95 (0.82/1.02/0.95) | 2.76 | 1.04 |
| sanga | 299/201/103 | 561 | 0 | - | - | 0.76 (0.73/0.78/0.75) | - (-/-/-) | - | 0.76 |
| thong | 69/160/168 | 374 | 227 | 0.61 | 0.74 | 0.0 (-0.34/0.03/0.01) | 1.17 (1.36/1.11/1.26) | 6.31 | 0.71 |
| tinnie | 107/160/197 | 430 | 0 | - | - | 0.75 (0.66/0.62/0.88) | - (-/-/-) | - | 0.75 |

## Envelopes (assets/items/balance.json)

| envelope | value | min | max | |
|---|---|---|---|---|
| boomerang: value per use (s) | 0.4 | 0.3 | 4.0 | ok |
| boomerang: a hit costs, median (s) | 0.59 | - | 3.0 | ok |
| boomerang: lands when used in range | 0.74 | 0.5 | - | ok |
| bunger: value per use (s) | 0.4 | 0.3 | 4.0 | ok |
| bunger: a hit costs, median (s) | 1.08 | - | 3.0 | ok |
| bunger: lands when used in range | 0.45 | 0.5 | - | BROKEN |
| esky: value per use (s) | 0.37 | 0.3 | 4.0 | ok |
| esky: a hit costs, median (s) | 0.57 | - | 3.0 | ok |
| magpie: value per use (s) | 1.04 | 0.3 | 4.0 | ok |
| magpie: a hit costs, median (s) | 1.46 | - | 3.0 | ok |
| magpie: lands when used in range | 0.71 | 0.5 | - | ok |
| pie: value per use (s) | 1.04 | 0.3 | 4.0 | ok |
| pie: a hit costs, median (s) | 0.95 | - | 3.0 | ok |
| sanga: value per use (s) | 0.76 | 0.3 | 4.0 | ok |
| thong: value per use (s) | 0.71 | 0.3 | 4.0 | ok |
| thong: a hit costs, median (s) | 1.17 | - | 3.0 | ok |
| thong: lands when used in range | 0.74 | 0.5 | - | ok |
| tinnie: value per use (s) | 0.75 | 0.3 | 4.0 | ok |
| hits inside the hit shield | 0 | - | 0 | ok |
| lead changes per race | 4.7 | 3.5 | - | ok |
| last car's gap, median (s) | 20.4 | - | 25.0 | ok |
| last car's worst gap, median race (s) | 33.52 | - | 42.0 | ok |
| races where the last car passed someone | 0.85 | 0.9 | - | BROKEN |
| races the fastest bot won | 0.3 | 0.5 | - | BROKEN |

## Races

| seed | laps | lap (m) | winner (s) | winner's pace | lead changes | overtakes | finish spread (s) | last gap median/worst (s) | last car's passes |
|---|---|---|---|---|---|---|---|---|---|
| 0 | 2 | 1890.0 | 163.6 | 897 | 9 | 83 | 14.4 | 16.45/33.67 | 4 |
| 1 | 3 | 1130.0 | 151.7 | 966 | 8 | 65 | 14.6 | 21.34/29.92 | 5 |
| 2 | 2 | 1966.0 | 184.5 | 1000 | 0 | 50 | 28.6 | 39.49/49.34 | 0 |
| 3 | 2 | 2184.0 | 145.5 | 966 | 2 | 37 | 28.2 | 22.01/30.73 | 0 |
| 4 | 2 | 2384.0 | 190.8 | 931 | 4 | 92 | 32.1 | 16.78/33.24 | 4 |
| 5 | 2 | 2276.0 | 173.7 | 966 | 2 | 66 | 34.2 | 20.4/36.1 | 5 |
| 6 | 2 | 2357.0 | 192.0 | 1000 | 4 | 78 | 48.0 | 25.82/49.28 | 4 |
| 7 | 3 | 1480.0 | 195.5 | 1000 | 6 | 76 | 47.8 | 32.58/44.53 | 4 |
| 8 | 3 | 1457.0 | 164.2 | 863 | 1 | 88 | 15.6 | 15.81/22.71 | 7 |
| 9 | 5 | 862.0 | 199.0 | 966 | 10 | 68 | 15.9 | 16.22/24.25 | 2 |
| 10 | 3 | 1435.0 | 196.2 | 1000 | 5 | 73 | 16.6 | 24.67/38.8 | 1 |
| 11 | 2 | 2293.0 | 177.6 | 931 | 6 | 78 | 19.3 | 27.28/34.85 | 8 |
| 12 | 2 | 2413.0 | 156.8 | 966 | 3 | 58 | 39.8 | 26.78/43.75 | 3 |
| 13 | 2 | 2492.0 | 153.3 | 1000 | 3 | 47 | 38.5 | 18.93/33.52 | 4 |
| 14 | 5 | 769.0 | 153.5 | 931 | 7 | 56 | 33.7 | 15.63/24.13 | 3 |
| 15 | 2 | 2381.0 | 189.1 | 897 | 5 | 54 | 21.4 | 24.57/30.12 | 0 |
| 16 | 3 | 1186.0 | 150.7 | 966 | 3 | 52 | 23.1 | 20.29/24.88 | 4 |
| 17 | 2 | 2228.0 | 157.3 | 966 | 4 | 63 | 22.6 | 17.66/28.84 | 3 |
| 18 | 2 | 1980.0 | 145.1 | 897 | 5 | 67 | 18.4 | 11.75/19.27 | 7 |
| 19 | 2 | 2405.0 | 188.9 | 1000 | 7 | 77 | 31.8 | 15.44/36.97 | 2 |
