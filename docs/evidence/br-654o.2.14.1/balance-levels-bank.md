# Pack-race balance report

8 cars from the front of the grid (easy -1000, easy +0, easy +1000, normal -1000, normal +0, normal +1000, hard -1000, hard +1000), over 4 bank tracks; an effect is read over 8.0 s.

## Pack

| measure | value |
|---|---|
| Lead changes per race | 1.25 |
| Overtakes per car per race | 4.53 |
| Finishing spread, median (s) | 61.4 |
| Last car's gap to the leader, median (s) | 32.69 |
| Last car's worst gap, median race (s) | 54.37 |
| Last car's worst gap, any race (s) | 75.61 |
| Races where the car last at one third passed someone after | 0.75 |
| Races the fastest bot won | 1.0 |
| Races a Hard bot won | 1.0 |
| Weapon hits | 215 |
| Hits within 3 s of the last on the same car | 0 |
| Shortest gap between two hits on one car (s) | 3.2 |
| Weapon hits per race | 53.75 |
| Takedowns per race | 2.75 |
| Takedowns per race: a spin just after the attacker's weapon hit | 0.0 |
| Takedowns per race: a spin after a ram | 1.0 |
| Takedowns per race: a wreck after the attacker's weapon hit | 1.25 |
| Takedowns per race: a wreck after a ram | 0.5 |
| Boost meters takedowns paid per race | 0.2 |

## Items

Gain: seconds the user gains per use. Loss: seconds a car it hits loses (median; p90). Value: a buff's gain; a weapon's hits per use x loss.

| item | draws f/m/b | uses | hits | hit rate | in range | gain (f/m/b) | loss (f/m/b) | loss p90 | value (s) |
|---|---|---|---|---|---|---|---|---|---|
| boomerang | 48/34/2 | 75 | 37 | 0.39 | 0.67 | -0.0 (-0.03/0.04/-0.11) | 0.42 (0.35/0.38/0.46) | 2.97 | 0.21 |
| bunger | 0/31/20 | 50 | 13 | 0.24 | 0.48 | 0.0 (0.69/0.0/0.0) | 0.72 (1.61/1.5/0.51) | 2.1 | 0.19 |
| esky | 77/22/0 | 90 | 65 | 0.72 | 0.74 | -0.05 (0.04/-0.15/-) | 0.41 (0.5/0.38/0.37) | 1.6 | 0.29 |
| magpie | 0/17/37 | 53 | 28 | 0.53 | 0.53 | -0.01 (-0.29/-0.16/0.05) | 1.6 (1.59/2.3/-) | 2.53 | 0.85 |
| pie | 48/26/0 | 64 | 45 | 0.5 | 0.58 | 0.0 (-0.06/0.08/-) | 1.02 (1.0/1.2/0.89) | 2.9 | 0.71 |
| sanga | 40/40/17 | 95 | 0 | - | - | 0.64 (0.54/0.7/0.8) | - (-/-/-) | - | 0.64 |
| thong | 22/23/29 | 65 | 27 | 0.42 | 0.73 | -0.08 (-0.31/-0.48/-0.06) | 0.85 (1.14/0.69/0.85) | 2.38 | 0.35 |
| tinnie | 26/23/32 | 79 | 0 | - | - | 0.67 (0.61/0.8/0.66) | - (-/-/-) | - | 0.67 |

## Envelopes (assets/items/balance.json)

| envelope | value | min | max | |
|---|---|---|---|---|
| boomerang: value per use (s) | 0.21 | 0.15 | 4.0 | ok |
| boomerang: a hit costs, median (s) | 0.42 | - | 2.5 | ok |
| boomerang: lands when used in range | 0.67 | 0.3 | - | ok |
| bunger: value per use (s) | 0.19 | 0.15 | 4.0 | ok |
| bunger: a hit costs, median (s) | 0.72 | - | 2.5 | ok |
| bunger: lands when used in range | 0.48 | 0.3 | - | ok |
| esky: value per use (s) | 0.29 | 0.15 | 4.0 | ok |
| esky: a hit costs, median (s) | 0.41 | - | 2.5 | ok |
| magpie: value per use (s) | 0.85 | 0.15 | 4.0 | ok |
| magpie: a hit costs, median (s) | 1.6 | - | 2.5 | ok |
| magpie: lands when used in range | 0.53 | 0.3 | - | ok |
| pie: value per use (s) | 0.71 | 0.15 | 4.0 | ok |
| pie: a hit costs, median (s) | 1.02 | - | 2.5 | ok |
| sanga: value per use (s) | 0.64 | 0.15 | 4.0 | ok |
| thong: value per use (s) | 0.35 | 0.15 | 4.0 | ok |
| thong: a hit costs, median (s) | 0.85 | - | 2.5 | ok |
| thong: lands when used in range | 0.73 | 0.3 | - | ok |
| tinnie: value per use (s) | 0.67 | 0.15 | 4.0 | ok |
| hits inside the hit shield | 0 | - | 0 | ok |
| lead changes per race | 1.25 | 2.5 | - | BROKEN |
| last car's gap, median (s) | 32.69 | - | 27.0 | BROKEN |
| last car's worst gap, median race (s) | 54.37 | - | 42.0 | BROKEN |
| races where the last car passed someone | 0.75 | 0.5 | - | ok |
| races the fastest bot won | 1.0 | - | - | ok |

## Races

| seed | laps | lap (m) | winner (s) | winner | lead changes | overtakes | finish spread (s) | last gap median/worst (s) | last car's passes |
|---|---|---|---|---|---|---|---|---|---|
| 0 | 2 | 1890.0 | 134.6 | hard +1000 | 0 | 58 | 61.4 | 25.27/51.1 | 6 |
| 1 | 3 | 1130.0 | 140.8 | hard +1000 | 2 | 29 | 59.2 | 32.69/54.37 | 2 |
| 2 | 2 | 1966.0 | 175.5 | hard +1000 | 2 | 30 | 64.7 | 37.41/75.61 | 0 |
| 3 | 2 | 2184.0 | 131.1 | hard +1000 | 1 | 28 | 56.1 | 31.13/46.28 | 3 |
