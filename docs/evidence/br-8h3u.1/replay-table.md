# br-8h3u.1 real-flight replay: before (HEAD 79327ff6 rig) and after

Three real Cruz flights (real-flights.json) replayed at 60 Hz through each rig, every chase preset and tile shape. Level drift: the most the body's middle (0.65 m up the car) moves from its grounded screen height (a second before the lip) while the body is within 30 degrees of level; after, not counting frames where the keep-in holds the lowest corner at -0.96 and so raises the car. Lowest corner: the keep-in box (camera.json keepIn) at its lowest on screen (-1 is the tile's bottom edge). Measured by a scratch replay script (same rig bundles, same metrics as web/host/tests/air-camera.test.mjs).

| flight | preset | tile | rig | level drift of the middle (NDC) | lowest corner (NDC) | frames the middle is off the tile | max aim step (deg/frame) | reversing frames |
|---|---|---|---|---|---|---|---|---|
| gap-overrotate | near | 16:9 | before | 0.247 | behind the camera | 40 / 315 | 163.5 | 68 |
| gap-overrotate | near | 16:9 | after | 0.013 | -0.960 | 0 / 315 | 0.7 | 0 |
| gap-overrotate | near | 8:9 | before | 0.247 | behind the camera | 55 / 315 | 163.5 | 68 |
| gap-overrotate | near | 8:9 | after | 0.013 | -0.960 | 0 / 315 | 0.7 | 0 |
| gap-overrotate | near | 32:9 | before | 0.247 | behind the camera | 37 / 315 | 163.5 | 68 |
| gap-overrotate | near | 32:9 | after | 0.013 | -0.960 | 0 / 315 | 0.7 | 0 |
| gap-overrotate | near | 1:1 | before | 0.247 | behind the camera | 51 / 315 | 163.5 | 68 |
| gap-overrotate | near | 1:1 | after | 0.013 | -0.960 | 0 / 315 | 0.7 | 0 |
| gap-overrotate | near | 9:16 | before | 0.247 | behind the camera | 68 / 315 | 163.5 | 68 |
| gap-overrotate | near | 9:16 | after | 0.013 | -0.960 | 0 / 315 | 0.7 | 0 |
| gap-overrotate | mid | 16:9 | before | 0.172 | behind the camera | 41 / 315 | 161.7 | 68 |
| gap-overrotate | mid | 16:9 | after | 0.013 | -0.960 | 0 / 315 | 0.5 | 0 |
| gap-overrotate | mid | 8:9 | before | 0.172 | behind the camera | 56 / 315 | 161.7 | 68 |
| gap-overrotate | mid | 8:9 | after | 0.013 | -0.960 | 0 / 315 | 0.5 | 0 |
| gap-overrotate | mid | 32:9 | before | 0.172 | behind the camera | 39 / 315 | 161.7 | 68 |
| gap-overrotate | mid | 32:9 | after | 0.013 | -0.960 | 0 / 315 | 0.5 | 0 |
| gap-overrotate | mid | 1:1 | before | 0.172 | behind the camera | 53 / 315 | 161.7 | 68 |
| gap-overrotate | mid | 1:1 | after | 0.013 | -0.960 | 0 / 315 | 0.5 | 0 |
| gap-overrotate | mid | 9:16 | before | 0.172 | behind the camera | 68 / 315 | 161.7 | 68 |
| gap-overrotate | mid | 9:16 | after | 0.013 | -0.960 | 0 / 315 | 0.5 | 0 |
| gap-overrotate | far | 16:9 | before | 0.116 | behind the camera | 51 / 315 | 160.2 | 68 |
| gap-overrotate | far | 16:9 | after | 0.021 | -0.960 | 0 / 315 | 0.5 | 0 |
| gap-overrotate | far | 8:9 | before | 0.116 | behind the camera | 69 / 315 | 160.2 | 68 |
| gap-overrotate | far | 8:9 | after | 0.021 | -0.960 | 0 / 315 | 0.5 | 0 |
| gap-overrotate | far | 32:9 | before | 0.116 | behind the camera | 50 / 315 | 160.2 | 68 |
| gap-overrotate | far | 32:9 | after | 0.021 | -0.960 | 0 / 315 | 0.5 | 0 |
| gap-overrotate | far | 1:1 | before | 0.116 | behind the camera | 66 / 315 | 160.2 | 68 |
| gap-overrotate | far | 1:1 | after | 0.021 | -0.960 | 0 / 315 | 0.5 | 0 |
| gap-overrotate | far | 9:16 | before | 0.116 | behind the camera | 83 / 315 | 160.2 | 68 |
| gap-overrotate | far | 9:16 | after | 0.021 | -0.960 | 0 / 315 | 0.5 | 0 |
| tabletop | near | 16:9 | before | 0.063 | -1.467 | 0 / 316 | 1.8 | 0 |
| tabletop | near | 16:9 | after | 0.013 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | near | 8:9 | before | 0.063 | -1.467 | 0 / 316 | 1.8 | 0 |
| tabletop | near | 8:9 | after | 0.013 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | near | 32:9 | before | 0.063 | -1.467 | 0 / 316 | 1.8 | 0 |
| tabletop | near | 32:9 | after | 0.013 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | near | 1:1 | before | 0.063 | -1.467 | 0 / 316 | 1.8 | 0 |
| tabletop | near | 1:1 | after | 0.013 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | near | 9:16 | before | 0.063 | -1.467 | 0 / 316 | 1.8 | 0 |
| tabletop | near | 9:16 | after | 0.013 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | mid | 16:9 | before | 0.057 | -1.277 | 0 / 316 | 1.7 | 0 |
| tabletop | mid | 16:9 | after | 0.017 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | mid | 8:9 | before | 0.057 | -1.277 | 0 / 316 | 1.7 | 0 |
| tabletop | mid | 8:9 | after | 0.017 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | mid | 32:9 | before | 0.057 | -1.277 | 0 / 316 | 1.7 | 0 |
| tabletop | mid | 32:9 | after | 0.017 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | mid | 1:1 | before | 0.057 | -1.277 | 0 / 316 | 1.7 | 0 |
| tabletop | mid | 1:1 | after | 0.017 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | mid | 9:16 | before | 0.057 | -1.277 | 0 / 316 | 1.7 | 0 |
| tabletop | mid | 9:16 | after | 0.017 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | far | 16:9 | before | 0.052 | -1.106 | 0 / 316 | 1.7 | 0 |
| tabletop | far | 16:9 | after | 0.023 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | far | 8:9 | before | 0.052 | -1.106 | 0 / 316 | 1.7 | 0 |
| tabletop | far | 8:9 | after | 0.023 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | far | 32:9 | before | 0.052 | -1.106 | 0 / 316 | 1.7 | 0 |
| tabletop | far | 32:9 | after | 0.023 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | far | 1:1 | before | 0.052 | -1.106 | 0 / 316 | 1.7 | 0 |
| tabletop | far | 1:1 | after | 0.023 | -0.960 | 0 / 316 | 1.5 | 0 |
| tabletop | far | 9:16 | before | 0.052 | -1.106 | 0 / 316 | 1.7 | 0 |
| tabletop | far | 9:16 | after | 0.023 | -0.960 | 0 / 316 | 1.5 | 0 |
| long-gap-overrotate | near | 16:9 | before | 0.190 | behind the camera | 20 / 289 | 163.5 | 115 |
| long-gap-overrotate | near | 16:9 | after | 0.004 | -0.960 | 0 / 289 | 1.0 | 0 |
| long-gap-overrotate | near | 8:9 | before | 0.190 | behind the camera | 27 / 289 | 163.5 | 115 |
| long-gap-overrotate | near | 8:9 | after | 0.004 | -0.960 | 0 / 289 | 1.0 | 0 |
| long-gap-overrotate | near | 32:9 | before | 0.190 | behind the camera | 20 / 289 | 163.5 | 115 |
| long-gap-overrotate | near | 32:9 | after | 0.004 | -0.960 | 0 / 289 | 1.0 | 0 |
| long-gap-overrotate | near | 1:1 | before | 0.190 | behind the camera | 26 / 289 | 163.5 | 115 |
| long-gap-overrotate | near | 1:1 | after | 0.004 | -0.960 | 0 / 289 | 1.0 | 0 |
| long-gap-overrotate | near | 9:16 | before | 0.190 | behind the camera | 32 / 289 | 163.5 | 115 |
| long-gap-overrotate | near | 9:16 | after | 0.004 | -0.960 | 0 / 289 | 1.0 | 0 |
| long-gap-overrotate | mid | 16:9 | before | 0.152 | behind the camera | 21 / 289 | 161.6 | 115 |
| long-gap-overrotate | mid | 16:9 | after | 0.013 | -0.960 | 0 / 289 | 0.7 | 0 |
| long-gap-overrotate | mid | 8:9 | before | 0.152 | behind the camera | 27 / 289 | 161.6 | 115 |
| long-gap-overrotate | mid | 8:9 | after | 0.013 | -0.960 | 0 / 289 | 0.7 | 0 |
| long-gap-overrotate | mid | 32:9 | before | 0.152 | behind the camera | 21 / 289 | 161.6 | 115 |
| long-gap-overrotate | mid | 32:9 | after | 0.013 | -0.960 | 0 / 289 | 0.7 | 0 |
| long-gap-overrotate | mid | 1:1 | before | 0.152 | behind the camera | 26 / 289 | 161.6 | 115 |
| long-gap-overrotate | mid | 1:1 | after | 0.013 | -0.960 | 0 / 289 | 0.7 | 0 |
| long-gap-overrotate | mid | 9:16 | before | 0.152 | behind the camera | 32 / 289 | 161.6 | 115 |
| long-gap-overrotate | mid | 9:16 | after | 0.013 | -0.960 | 0 / 289 | 0.7 | 0 |
| long-gap-overrotate | far | 16:9 | before | 0.062 | behind the camera | 26 / 289 | 160.2 | 115 |
| long-gap-overrotate | far | 16:9 | after | 0.021 | -0.960 | 0 / 289 | 0.7 | 0 |
| long-gap-overrotate | far | 8:9 | before | 0.062 | behind the camera | 34 / 289 | 160.2 | 115 |
| long-gap-overrotate | far | 8:9 | after | 0.021 | -0.960 | 0 / 289 | 0.7 | 0 |
| long-gap-overrotate | far | 32:9 | before | 0.062 | behind the camera | 26 / 289 | 160.2 | 115 |
| long-gap-overrotate | far | 32:9 | after | 0.021 | -0.960 | 0 / 289 | 0.7 | 0 |
| long-gap-overrotate | far | 1:1 | before | 0.062 | behind the camera | 32 / 289 | 160.2 | 115 |
| long-gap-overrotate | far | 1:1 | after | 0.021 | -0.960 | 0 / 289 | 0.7 | 0 |
| long-gap-overrotate | far | 9:16 | before | 0.062 | behind the camera | 40 / 289 | 160.2 | 115 |
| long-gap-overrotate | far | 9:16 | after | 0.021 | -0.960 | 0 / 289 | 0.7 | 0 |
